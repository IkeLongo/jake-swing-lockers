import { toCanonicalPurchaseRequestStatus } from "@/lib/purchase-request-status";
import {
  getOpportunityStageActivity,
  resolveOpportunityStageKey,
  type OpportunityStageIds,
  type OpportunityStageKey,
} from "@/lib/pipeline/stages";

export type OpportunityStatus = "open" | "won" | "lost";

export interface OpportunityTransitionState {
  pipelineStageId?: string | null;
  status?: string | null;
}

export type OpportunityTransitionEvent =
  | { type: "new-opportunity-created" }
  | { type: "fitting-added-to-opportunity" }
  | { type: "fitting-finalized" }
  | { type: "fitting-refinalized" }
  | { type: "fitting-synchronized" }
  | { type: "swing-locker-access-sent" }
  | { type: "otp-authenticated" }
  | { type: "fitting-viewed" }
  | { type: "reminder-sent" }
  | { type: "purchase-request-submitted" }
  | { type: "purchase-request-status-updated" };

export interface OpportunityTransitionInput {
  current: OpportunityTransitionState | null;
  event: OpportunityTransitionEvent;
  stageIds: OpportunityStageIds;
  purchaseRequestStatuses?: readonly string[] | null;
  staffOverride?: boolean;
}

export interface OpportunityTransitionTarget {
  stageKey: OpportunityStageKey;
  pipelineStageId: string;
  status: OpportunityStatus;
}

export type OpportunityTransitionDecision =
  | {
      type: "transition";
      target: OpportunityTransitionTarget;
      reason: string;
    }
  | {
      type: "no-op";
      current: OpportunityTransitionTarget;
      reason: string;
    }
  | {
      type: "refusal";
      reason: string;
    };

const STAGE_STATUS: Record<OpportunityStageKey, OpportunityStatus> = {
  "demo-submitted": "open",
  "swing-locker-sent": "open",
  "locker-opened": "open",
  engaged: "open",
  "considering-purchase": "open",
  "needs-another-fitting": "open",
  purchased: "won",
  "long-term-nurture": "open",
  "closed-no-purchase": "lost",
};

const EARLY_ACTIVE_STAGES = new Set<OpportunityStageKey>([
  "demo-submitted",
  "swing-locker-sent",
  "locker-opened",
  "engaged",
]);

function refusal(reason: string): OpportunityTransitionDecision {
  return { type: "refusal", reason };
}

function resolveCurrentTarget(
  current: OpportunityTransitionState,
  stageIds: OpportunityStageIds
): OpportunityTransitionTarget | OpportunityTransitionDecision {
  const pipelineStageId = current.pipelineStageId?.trim();
  const status = current.status?.trim().toLowerCase();
  if (!pipelineStageId || !status) {
    return refusal("The current opportunity stage or status is missing.");
  }

  const stageKey = resolveOpportunityStageKey(pipelineStageId, stageIds);
  if (!stageKey) {
    return refusal(
      "The current opportunity stage is unconfigured or ambiguously mapped."
    );
  }

  const expectedStatus = STAGE_STATUS[stageKey];
  if (status !== expectedStatus) {
    return refusal(
      `The current opportunity status does not match the ${stageKey} stage.`
    );
  }

  return { stageKey, pipelineStageId, status: expectedStatus };
}

function resolveTarget(
  stageKey: OpportunityStageKey,
  stageIds: OpportunityStageIds
): OpportunityTransitionTarget | OpportunityTransitionDecision {
  const pipelineStageId = stageIds[stageKey]?.trim();
  if (!pipelineStageId) {
    return refusal(`The ${stageKey} stage configuration is missing.`);
  }
  if (resolveOpportunityStageKey(pipelineStageId, stageIds) !== stageKey) {
    return refusal(`The ${stageKey} stage configuration is ambiguous.`);
  }

  return {
    stageKey,
    pipelineStageId,
    status: STAGE_STATUS[stageKey],
  };
}

function noOp(
  current: OpportunityTransitionTarget,
  reason: string
): OpportunityTransitionDecision {
  return { type: "no-op", current, reason };
}

function transitionTo(
  current: OpportunityTransitionTarget,
  stageKey: OpportunityStageKey,
  stageIds: OpportunityStageIds,
  reason: string
): OpportunityTransitionDecision {
  if (current.stageKey === stageKey) {
    return noOp(current, `The opportunity is already at ${stageKey}.`);
  }

  const target = resolveTarget(stageKey, stageIds);
  if ("type" in target) return target;
  return { type: "transition", target, reason };
}

function resolvePurchaseOutcome(
  input: OpportunityTransitionInput,
  current: OpportunityTransitionTarget
): OpportunityTransitionDecision {
  const statuses = input.purchaseRequestStatuses;
  if (!statuses) {
    return refusal(
      "Opportunity-wide purchase request statuses are required for an outcome transition."
    );
  }
  if (statuses.length === 0) {
    return noOp(current, "There are no purchase requests to resolve.");
  }

  const canonicalStatuses = statuses.map(toCanonicalPurchaseRequestStatus);
  if (canonicalStatuses.some((status) => status === null)) {
    return refusal(
      "At least one opportunity purchase request has an unrecognized status."
    );
  }

  if (
    canonicalStatuses.some(
      (status) => status === "new_request" || status === "reviewing"
    )
  ) {
    return noOp(
      current,
      "An unresolved purchase request prevents an opportunity outcome."
    );
  }

  if (input.staffOverride) {
    return noOp(
      current,
      "The staff override prevents automatic opportunity outcomes."
    );
  }

  if (canonicalStatuses.includes("purchased")) {
    return transitionTo(
      current,
      "purchased",
      input.stageIds,
      "All opportunity purchase requests are resolved and at least one is purchased."
    );
  }

  return transitionTo(
    current,
    "closed-no-purchase",
    input.stageIds,
    "All opportunity purchase requests are closed lost."
  );
}

export function resolveOpportunityTransition(
  input: OpportunityTransitionInput
): OpportunityTransitionDecision {
  if (input.event.type === "new-opportunity-created") {
    if (input.current) {
      return refusal(
        "A new opportunity transition requires an absent current opportunity."
      );
    }
    const target = resolveTarget("demo-submitted", input.stageIds);
    if ("type" in target) return target;
    return {
      type: "transition",
      target,
      reason: "New opportunities begin at Demo Submitted with open status.",
    };
  }

  if (!input.current) {
    return refusal(
      "A current opportunity is required for this transition event."
    );
  }

  const current = resolveCurrentTarget(input.current, input.stageIds);
  if ("type" in current) return current;

  const activity = getOpportunityStageActivity(current.stageKey);
  if (activity === "unknown") {
    return refusal("The current opportunity stage has no activity classification.");
  }
  if (activity === "inactive") {
    return noOp(current, "Routine events do not change inactive opportunities.");
  }

  switch (input.event.type) {
    case "swing-locker-access-sent":
      if (current.stageKey === "demo-submitted") {
        return transitionTo(
          current,
          "swing-locker-sent",
          input.stageIds,
          "Sending Swing Locker access advances Demo Submitted to Swing Locker Sent."
        );
      }
      return noOp(current, "Sending access does not regress the current stage.");

    case "fitting-viewed":
      if (
        current.stageKey === "demo-submitted" ||
        current.stageKey === "swing-locker-sent"
      ) {
        return transitionTo(
          current,
          "locker-opened",
          input.stageIds,
          "An individual fitting view advances the early opportunity stage to Locker Opened."
        );
      }
      return noOp(current, "Viewing a fitting does not regress the current stage.");

    case "purchase-request-submitted":
      if (EARLY_ACTIVE_STAGES.has(current.stageKey)) {
        return transitionTo(
          current,
          "considering-purchase",
          input.stageIds,
          "Purchase request submission advances an earlier active opportunity stage."
        );
      }
      return noOp(
        current,
        "Purchase request submission preserves the current opportunity stage."
      );

    case "purchase-request-status-updated":
      return resolvePurchaseOutcome(input, current);

    case "fitting-added-to-opportunity":
    case "fitting-finalized":
    case "fitting-refinalized":
    case "fitting-synchronized":
    case "otp-authenticated":
    case "reminder-sent":
      return noOp(current, "This event does not change opportunity stage.");
  }
}
