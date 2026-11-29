import { ghlFetch, GhlConfigurationError } from "./client";
import { resolveOpportunityTransition } from "@/lib/pipeline/opportunity-transition";
import {
  classifyGhlOpportunity,
  getConfiguredOpportunityStageIds,
} from "@/lib/pipeline/stages";

const LOCATION_ID = () => {
  const id = process.env.GHL_SWINGLOCKER_LOCATION_ID;
  if (!id) throw new GhlConfigurationError("Missing GHL_SWINGLOCKER_LOCATION_ID environment variable.");
  return id;
};
const PIPELINE_ID = () => {
  const id = process.env.GHL_SWINGLOCKER_PIPELINE_ID;
  if (!id) throw new GhlConfigurationError("Missing GHL_SWINGLOCKER_PIPELINE_ID environment variable.");
  return id;
};
export const STAGE_DEMO_SUBMITTED = () => {
  const id = process.env.GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID;
  if (!id) throw new GhlConfigurationError("Missing GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID environment variable.");
  return id;
};
export const STAGE_SWING_LOCKER_SENT = () => {
  const id = process.env.GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID;
  if (!id) throw new Error("Missing GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID environment variable.");
  return id;
};
export const STAGE_LOCKER_OPENED = () => {
  const id = process.env.GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID;
  if (!id) throw new Error("Missing GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID environment variable.");
  return id;
};
export const STAGE_CONSIDERING_PURCHASE = () => {
  const id = process.env.GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID;
  if (!id) throw new Error("Missing GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID environment variable.");
  return id;
};
export const STAGE_PURCHASED = () => {
  const id = process.env.GHL_SWINGLOCKER_STAGE_PURCHASED_ID;
  if (!id) throw new Error("Missing GHL_SWINGLOCKER_STAGE_PURCHASED_ID environment variable.");
  return id;
};
export const STAGE_CLOSED_NO_PURCHASE = () => {
  const id = process.env.GHL_SWINGLOCKER_STAGE_CLOSED_NO_PURCHASE_ID;
  if (!id) throw new Error("Missing GHL_SWINGLOCKER_STAGE_CLOSED_NO_PURCHASE_ID environment variable.");
  return id;
};

// ── GHL Opportunity shapes (minimal) ─────────────────────────────────────────

export interface GhlOpportunity {
  id: string;
  name: string;
  pipelineId: string;
  pipelineStageId: string;
  contactId: string;
  locationId: string;
  status: string;
  [key: string]: unknown;
}

interface OpportunitiesListResponse {
  opportunities: GhlOpportunity[];
  total: number;
}

export interface GhlOpportunityPipelineStage {
  id: string;
  name: string;
}

export interface GhlOpportunityPipeline {
  id: string;
  name: string;
  stages: GhlOpportunityPipelineStage[];
}

interface OpportunityPipelinesResponse {
  pipelines: GhlOpportunityPipeline[];
}

interface OpportunityCreateResponse {
  opportunity: GhlOpportunity;
}

// ── Search ────────────────────────────────────────────────────────────────────

/**
 * Find an open opportunity for a contact in the configured pipeline.
 * Returns the first matching opportunity or null.
 */
export async function findOpenOpportunityForContact(
  ghlContactId: string
): Promise<GhlOpportunity | null> {
  const params = new URLSearchParams({
    location_id: LOCATION_ID(),
    pipeline_id: PIPELINE_ID(),
    contact_id: ghlContactId,
    status: "open",
    limit: "1",
  });
  const res = await ghlFetch<OpportunitiesListResponse>(
    `/opportunities/search?${params.toString()}`
  );
  return res.opportunities?.[0] ?? null;
}

export async function listOpenOpportunitiesForContact(
  ghlContactId: string,
): Promise<GhlOpportunity[]> {
  const params = new URLSearchParams({
    location_id: LOCATION_ID(),
    pipeline_id: PIPELINE_ID(),
    contact_id: ghlContactId,
    status: "open",
    limit: "100",
  });
  const res = await ghlFetch<OpportunitiesListResponse>(
    `/opportunities/search?${params.toString()}`,
  );
  if (!Array.isArray(res.opportunities)) {
    throw new Error("GHL opportunity search returned an invalid response.");
  }
  const locationId = LOCATION_ID();
  const pipelineId = PIPELINE_ID();
  return res.opportunities.filter(
    (opportunity) =>
      opportunity.contactId === ghlContactId &&
      opportunity.locationId === locationId &&
      opportunity.pipelineId === pipelineId &&
      opportunity.status === "open" &&
      classifyGhlOpportunity(opportunity).activity === "active",
  );
}

export async function getOpportunityPipelines(): Promise<
  GhlOpportunityPipeline[]
> {
  const params = new URLSearchParams({ locationId: LOCATION_ID() });
  const response = await ghlFetch<OpportunityPipelinesResponse>(
    `/opportunities/pipelines?${params.toString()}`
  );
  if (
    !Array.isArray(response.pipelines) ||
    response.pipelines.some(
      (pipeline) =>
        typeof pipeline.id !== "string" ||
        typeof pipeline.name !== "string" ||
        !Array.isArray(pipeline.stages) ||
        pipeline.stages.some(
          (stage) =>
            typeof stage.id !== "string" || typeof stage.name !== "string"
        )
    )
  ) {
    throw new Error("GHL pipeline list returned an invalid response.");
  }
  return response.pipelines;
}

export type OpportunitySelectionValidation =
  | { valid: true; opportunity: GhlOpportunity }
  | { valid: false; reason: "not_found" | "not_relevant" };

export async function validateOpportunitySelection(
  opportunityId: string,
  ghlContactId: string,
  signal?: AbortSignal,
): Promise<OpportunitySelectionValidation> {
  const res = await ghlFetch<{ opportunity?: GhlOpportunity | null }>(
    `/opportunities/${encodeURIComponent(opportunityId)}`,
    { signal },
  ).catch((error: unknown) => {
    if (
      error instanceof Error &&
      /^GHL API error: 404\b/.test(error.message)
    ) {
      return null;
    }
    throw error;
  });
  const opportunity = res?.opportunity;
  if (!opportunity) return { valid: false, reason: "not_found" };

  if (
    opportunity.contactId !== ghlContactId ||
    opportunity.locationId !== LOCATION_ID() ||
    opportunity.pipelineId !== PIPELINE_ID() ||
    opportunity.status !== "open" ||
    classifyGhlOpportunity(opportunity).activity !== "active"
  ) {
    return { valid: false, reason: "not_relevant" };
  }

  return { valid: true, opportunity };
}

/**
 * Fetch a specific opportunity by ID.
 * Used to check current stage before deciding whether to move stages.
 */
export async function getOpportunityById(
  opportunityId: string,
  signal?: AbortSignal,
): Promise<GhlOpportunity | null> {
  try {
    const res = await ghlFetch<{ opportunity: GhlOpportunity }>(
      `/opportunities/${opportunityId}`,
      { signal },
    );
    return res.opportunity ?? null;
  } catch {
    return null;
  }
}

export async function getOpportunityByIdStrict(
  opportunityId: string,
  signal?: AbortSignal,
): Promise<GhlOpportunity> {
  const res = await ghlFetch<{ opportunity?: GhlOpportunity | null }>(
    `/opportunities/${encodeURIComponent(opportunityId)}`,
    { signal },
  );
  const opportunity = res.opportunity;
  if (
    !opportunity ||
    typeof opportunity.id !== "string" ||
    typeof opportunity.name !== "string" ||
    typeof opportunity.pipelineId !== "string" ||
    typeof opportunity.pipelineStageId !== "string" ||
    typeof opportunity.contactId !== "string" ||
    typeof opportunity.locationId !== "string" ||
    typeof opportunity.status !== "string"
  ) {
    throw new Error("GHL returned an incomplete opportunity record.");
  }
  return opportunity;
}

export function getSwingLockerOpportunityConfiguration(): {
  locationId: string;
  pipelineId: string;
} {
  return { locationId: LOCATION_ID(), pipelineId: PIPELINE_ID() };
}

// ── Create / Update ───────────────────────────────────────────────────────────

export interface OpportunityInput {
  name: string;
  contactId: string;
  monetaryValue?: number;
}

export async function createGolfDemoOpportunity(
  input: OpportunityInput,
  signal?: AbortSignal,
): Promise<string> {
  const decision = resolveOpportunityTransition({
    current: null,
    event: { type: "new-opportunity-created" },
    stageIds: getConfiguredOpportunityStageIds(),
  });
  if (decision.type !== "transition") {
    throw new GhlConfigurationError(
      decision.type === "refusal"
        ? decision.reason
        : "New opportunity creation did not resolve to an initial stage."
    );
  }

  const res = await ghlFetch<OpportunityCreateResponse>("/opportunities/", {
    method: "POST",
    signal,
    body: JSON.stringify({
      pipelineId: PIPELINE_ID(),
      locationId: LOCATION_ID(),
      pipelineStageId: decision.target.pipelineStageId,
      contactId: input.contactId,
      name: input.name,
      status: decision.target.status,
      ...(input.monetaryValue !== undefined
        ? { monetaryValue: input.monetaryValue }
        : {}),
    }),
  });
  return res.opportunity.id;
}

export async function updateGolfDemoOpportunity(
  opportunityId: string,
  updates: Partial<OpportunityInput> & {
    pipelineStageId?: string;
    status?: string;
  },
  signal?: AbortSignal,
): Promise<void> {
  await ghlFetch<unknown>(`/opportunities/${encodeURIComponent(opportunityId)}`, {
    method: "PUT",
    signal,
    body: JSON.stringify({
      ...(updates.name !== undefined ? { name: updates.name } : {}),
      ...(updates.pipelineStageId !== undefined
        ? { pipelineStageId: updates.pipelineStageId }
        : {}),
      ...(updates.status !== undefined ? { status: updates.status } : {}),
      ...(updates.monetaryValue !== undefined
        ? { monetaryValue: updates.monetaryValue }
        : {}),
    }),
  });
}
