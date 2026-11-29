import type { PrismaClient } from "@/app/generated/prisma/client";
import { db } from "@/lib/db";
import {
  resolveOpportunityTransition,
  type OpportunityTransitionDecision,
  type OpportunityTransitionEvent,
} from "@/lib/pipeline/opportunity-transition";
import {
  getConfiguredOpportunityStageIds,
  type OpportunityStageIds,
} from "@/lib/pipeline/stages";
import { isDefiniteGhlNoMutation } from "./client";
import { getOpportunityPurchaseRequestStatuses } from "./purchaseRequestOpportunityFacts";
import {
  getOpportunityByIdStrict,
  getSwingLockerOpportunityConfiguration,
  updateGolfDemoOpportunity,
  type GhlOpportunity,
} from "./opportunities";

const EVENT_TYPE_PREFIX = "opportunity_stage_transition:";
const CLAIM_LEASE_MS = 60_000;

export interface OpportunityTransitionSyncInput {
  demoSessionId: number;
  opportunityId: string;
  expectedContactId: string;
  event: OpportunityTransitionEvent;
  expectedGolfClientId?: number;
  purchaseRequestId?: number;
  staffOverride?: boolean;
  name?: string;
}

export type OpportunityTransitionSyncResult =
  | {
      status: "transitioned" | "no-op";
      decision: OpportunityTransitionDecision;
    }
  | { status: "refused" | "busy"; reason: string }
  | {
      status: "failed";
      error: string;
      requiresReconciliation: boolean;
    };

export interface OpportunityTransitionSyncDependencies {
  getConfiguration(): {
    locationId: string;
    pipelineId: string;
    stageIds: OpportunityStageIds;
  };
  claim(
    input: OpportunityTransitionSyncInput
  ): Promise<
    | { status: "claimed"; eventId: number }
    | { status: "busy"; reason: string }
    | { status: "unlinked"; reason: string }
  >;
  getOpportunity(opportunityId: string): Promise<GhlOpportunity>;
  updateOpportunity(
    opportunityId: string,
    updates: {
      name?: string;
      pipelineStageId?: string;
      status?: string;
    }
  ): Promise<void>;
  getPurchaseRequestStatuses?(
    input: {
      opportunityId: string;
      demoSessionId: number;
      purchaseRequestId: number;
      expectedGolfClientId: number;
    }
  ): Promise<readonly string[]>;
  finish(
    eventId: number,
    status: "success" | "error" | "refused",
    message: string
  ): Promise<void>;
}

function messageFor(
  input: OpportunityTransitionSyncInput,
  reason: string
): string {
  return JSON.stringify({
    opportunityId: input.opportunityId,
    event: input.event.type,
    ...(input.purchaseRequestId !== undefined
      ? { purchaseRequestId: input.purchaseRequestId }
      : {}),
    ...(input.staffOverride ? { staffOverride: true } : {}),
    reason,
  });
}

function isValidOpportunity(
  opportunity: GhlOpportunity,
  input: OpportunityTransitionSyncInput,
  configuration: ReturnType<
    OpportunityTransitionSyncDependencies["getConfiguration"]
  >
): string | null {
  if (opportunity.id !== input.opportunityId) {
    return "GHL returned an opportunity with a different ID.";
  }
  if (opportunity.pipelineId !== configuration.pipelineId) {
    return "The opportunity is not in the configured Swing Locker pipeline.";
  }
  if (opportunity.locationId !== configuration.locationId) {
    return "The opportunity is not in the configured Swing Locker location.";
  }
  if (
    !input.expectedContactId ||
    opportunity.contactId !== input.expectedContactId
  ) {
    return "The opportunity is not associated with the expected customer contact.";
  }
  return null;
}

function refusalReason(decision: OpportunityTransitionDecision): string | null {
  return decision.type === "refusal" ? decision.reason : null;
}

export async function synchronizeOpportunityTransition(
  input: OpportunityTransitionSyncInput,
  dependencies: OpportunityTransitionSyncDependencies =
    createOpportunityTransitionSyncDependencies(db)
): Promise<OpportunityTransitionSyncResult> {
  let claim: Awaited<ReturnType<OpportunityTransitionSyncDependencies["claim"]>>;
  try {
    claim = await dependencies.claim(input);
  } catch (error) {
    return {
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
      requiresReconciliation: false,
    };
  }
  if (claim.status === "busy") {
    return { status: "busy", reason: claim.reason };
  }
  if (claim.status === "unlinked") {
    return { status: "refused", reason: claim.reason };
  }

  let writeAttempted = false;
  try {
    const configuration = dependencies.getConfiguration();
    const opportunity = await dependencies.getOpportunity(input.opportunityId);
    const invalidReason = isValidOpportunity(opportunity, input, configuration);
    if (invalidReason) {
      await dependencies.finish(
        claim.eventId,
        "refused",
        messageFor(input, invalidReason)
      );
      return { status: "refused", reason: invalidReason };
    }

    let purchaseRequestStatuses: readonly string[] | undefined;
    if (
      input.event.type === "purchase-request-submitted" ||
      input.event.type === "purchase-request-status-updated"
    ) {
      if (
        typeof input.expectedGolfClientId !== "number" ||
        !Number.isSafeInteger(input.expectedGolfClientId) ||
        input.expectedGolfClientId <= 0 ||
        typeof input.purchaseRequestId !== "number" ||
        !Number.isSafeInteger(input.purchaseRequestId) ||
        input.purchaseRequestId <= 0 ||
        !dependencies.getPurchaseRequestStatuses
      ) {
        const reason =
          "Purchase request synchronization requires validated request and customer associations.";
        await dependencies.finish(
          claim.eventId,
          "refused",
          messageFor(input, reason)
        );
        return { status: "refused", reason };
      }
      purchaseRequestStatuses = await dependencies.getPurchaseRequestStatuses({
        opportunityId: input.opportunityId,
        demoSessionId: input.demoSessionId,
        purchaseRequestId: input.purchaseRequestId,
        expectedGolfClientId: input.expectedGolfClientId,
      });
    }

    const decision = resolveOpportunityTransition({
      current: {
        pipelineStageId: opportunity.pipelineStageId,
        status: opportunity.status,
      },
      event: input.event,
      stageIds: configuration.stageIds,
      purchaseRequestStatuses,
      staffOverride: input.staffOverride,
    });
    const decisionRefusal = refusalReason(decision);
    if (decisionRefusal) {
      await dependencies.finish(
        claim.eventId,
        "refused",
        messageFor(input, decisionRefusal)
      );
      return { status: "refused", reason: decisionRefusal };
    }

    const updates: {
      name?: string;
      pipelineStageId?: string;
      status?: string;
    } = {};
    if (input.name !== undefined && opportunity.name !== input.name) {
      updates.name = input.name;
    }
    if (decision.type === "transition") {
      updates.pipelineStageId = decision.target.pipelineStageId;
      updates.status = decision.target.status;
    }

    if (Object.keys(updates).length > 0) {
      writeAttempted = true;
      await dependencies.updateOpportunity(input.opportunityId, updates);
    }

    await dependencies.finish(
      claim.eventId,
      "success",
      messageFor(input, decision.reason)
    );
    return {
      status: decision.type === "transition" ? "transitioned" : "no-op",
      decision,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await dependencies.finish(claim.eventId, "error", messageFor(input, message));
    } catch (finishError) {
      console.error(
        "[opportunity-transition] Failed to record synchronization error:",
        finishError
      );
    }
    return {
      status: "failed",
      error: message,
      requiresReconciliation:
        writeAttempted && !isDefiniteGhlNoMutation(error),
    };
  }
}

export function synchronizeExistingFittingOpportunity(
  input: Omit<OpportunityTransitionSyncInput, "event">,
  dependencies?: OpportunityTransitionSyncDependencies
): Promise<OpportunityTransitionSyncResult> {
  return synchronizeOpportunityTransition(
    { ...input, event: { type: "fitting-synchronized" } },
    dependencies
  );
}

function parseOpportunityId(message: string | null): string | null {
  if (!message) return null;
  try {
    const parsed: unknown = JSON.parse(message);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "opportunityId" in parsed &&
      typeof parsed.opportunityId === "string"
    ) {
      return parsed.opportunityId;
    }
  } catch {
    return null;
  }
  return null;
}

export function createOpportunityTransitionSyncDependencies(
  client: PrismaClient
): OpportunityTransitionSyncDependencies {
  return {
    getConfiguration: () => ({
      ...getSwingLockerOpportunityConfiguration(),
      stageIds: getConfiguredOpportunityStageIds(),
    }),
    claim: (input) =>
      client.$transaction(async (tx) => {
        const sessions = await tx.$queryRaw<{ id: number }[]>`
          SELECT id FROM DemoSession
          WHERE BINARY ghlOpportunityId = BINARY ${input.opportunityId}
          ORDER BY id FOR UPDATE
        `;
        if (!sessions.some((session) => session.id === input.demoSessionId)) {
          return {
            status: "unlinked" as const,
            reason: "The fitting is not linked to this GHL opportunity.",
          };
        }

        // The linked fitting locks above serialize writers for this opportunity;
        // keep this event lookup non-locking so unrelated opportunities do not contend.
        const pending = await tx.$queryRaw<{
          id: number;
          message: string | null;
          createdAt: Date;
        }[]>`
          SELECT id, message, createdAt FROM GhlSyncEvent
          WHERE eventType LIKE ${`${EVENT_TYPE_PREFIX}%`} AND status = 'pending'
            AND (
              COALESCE(JSON_TYPE(JSON_EXTRACT(
                CASE WHEN JSON_VALID(message) THEN message ELSE '{}' END,
                '$.opportunityId'
              )), '') <> 'STRING'
              OR JSON_UNQUOTE(JSON_EXTRACT(
                CASE WHEN JSON_VALID(message) THEN message ELSE '{}' END,
                '$.opportunityId'
              )) = ''
              OR BINARY JSON_UNQUOTE(JSON_EXTRACT(
                CASE WHEN JSON_VALID(message) THEN message ELSE '{}' END,
                '$.opportunityId'
              )) = BINARY ${input.opportunityId}
            )
          ORDER BY id
        `;
        const now = Date.now();
        let isBusy = false;
        for (const event of pending) {
          const claimedOpportunityId = parseOpportunityId(event.message);
          if (!claimedOpportunityId) {
            return {
              status: "unlinked" as const,
              reason:
                "An opportunity stage transition claim has invalid metadata and requires reconciliation.",
            };
          }
          if (claimedOpportunityId !== input.opportunityId) continue;
          if (now - event.createdAt.getTime() < CLAIM_LEASE_MS) {
            isBusy = true;
            continue;
          }
          await tx.ghlSyncEvent.update({
            where: { id: event.id },
            data: {
              status: "error",
              message: JSON.stringify({
                opportunityId: input.opportunityId,
                reason: "The stage transition claim expired before completion.",
              }),
            },
          });
        }

        const eventType = `${EVENT_TYPE_PREFIX}${input.event.type}`;
        if (isBusy) {
          await tx.ghlSyncEvent.create({
            data: {
              demoSessionId: input.demoSessionId,
              eventType,
              status: "busy",
              message: messageFor(
                input,
                "Another fitting is synchronizing this opportunity."
              ),
            },
          });
          return {
            status: "busy" as const,
            reason: "Another fitting is synchronizing this opportunity.",
          };
        }

        const event = await tx.ghlSyncEvent.create({
          data: {
            demoSessionId: input.demoSessionId,
            eventType,
            status: "pending",
            message: JSON.stringify({
              opportunityId: input.opportunityId,
              event: input.event.type,
              ...(input.purchaseRequestId !== undefined
                ? { purchaseRequestId: input.purchaseRequestId }
                : {}),
              ...(input.staffOverride ? { staffOverride: true } : {}),
            }),
          },
        });
        return { status: "claimed" as const, eventId: event.id };
      }, { maxWait: 10_000, timeout: 30_000 }),
    getOpportunity: (opportunityId) =>
      getOpportunityByIdStrict(opportunityId, AbortSignal.timeout(10_000)),
    updateOpportunity: (opportunityId, updates) =>
      updateGolfDemoOpportunity(
        opportunityId,
        updates,
        AbortSignal.timeout(10_000)
      ),
    getPurchaseRequestStatuses: (input) =>
      getOpportunityPurchaseRequestStatuses(input, client),
    finish: async (eventId, status, message) => {
      const result = await client.ghlSyncEvent.updateMany({
        where: {
          id: eventId,
          status: "pending",
          eventType: { startsWith: EVENT_TYPE_PREFIX },
        },
        data: { status, message },
      });
      if (result.count !== 1) {
        throw new Error("The opportunity stage transition claim changed.");
      }
    },
  };
}

export async function getLatestFittingViewStageSync(
  demoSessionId: number
): Promise<{ status: string; createdAt: Date } | null> {
  return db.ghlSyncEvent.findFirst({
    where: {
      demoSessionId,
      eventType: `${EVENT_TYPE_PREFIX}fitting-viewed`,
    },
    orderBy: { createdAt: "desc" },
    select: { status: true, createdAt: true },
  });
}
