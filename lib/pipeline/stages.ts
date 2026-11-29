import type { PipelineStage } from "./types";

export type OpportunityActivity = "active" | "inactive" | "unknown";
export type OpportunityStageKey =
  | "demo-submitted"
  | "swing-locker-sent"
  | "locker-opened"
  | "engaged"
  | "considering-purchase"
  | "needs-another-fitting"
  | "purchased"
  | "long-term-nurture"
  | "closed-no-purchase";
export type OpportunityHistoryFilter = "all" | "active" | "inactive";
export type OpportunityStageIds = Readonly<
  Partial<Record<OpportunityStageKey, string>>
>;

interface OpportunityStageDefinition {
  key: OpportunityStageKey;
  environmentVariable: string;
  label: string;
  activity: Exclude<OpportunityActivity, "unknown">;
  boardStage?: PipelineStage;
}

export interface OpportunityClassification {
  activity: OpportunityActivity;
  boardStage: PipelineStage | null;
  stageKey: OpportunityStageKey | null;
  configuredStageLabel: string | null;
  reason:
    | "active"
    | "inactive"
    | "unlinked"
    | "missing-opportunity"
    | "missing-pipeline-configuration"
    | "missing-pipeline"
    | "different-pipeline"
    | "missing-status"
    | "closed-status"
    | "missing-stage"
    | "unconfigured-stage";
}

const OPPORTUNITY_STAGE_DEFINITIONS: OpportunityStageDefinition[] = [
  {
    key: "demo-submitted",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID",
    label: "Demo Submitted",
    activity: "active",
    boardStage: "demo",
  },
  {
    key: "swing-locker-sent",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID",
    label: "Swing Locker Sent",
    activity: "active",
    boardStage: "locker-sent",
  },
  {
    key: "locker-opened",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID",
    label: "Locker Opened",
    activity: "active",
    boardStage: "engaged",
  },
  {
    key: "engaged",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_ENGAGED_ID",
    label: "Engaged / In Conversation",
    activity: "active",
    boardStage: "engaged",
  },
  {
    key: "considering-purchase",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID",
    label: "Considering Purchase",
    activity: "active",
    boardStage: "considering",
  },
  {
    key: "needs-another-fitting",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_NEEDS_ANOTHER_FITTING_ID",
    label: "Needs Another Fitting",
    activity: "active",
    boardStage: "considering",
  },
  {
    key: "purchased",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_PURCHASED_ID",
    label: "Purchased",
    activity: "inactive",
  },
  {
    key: "long-term-nurture",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_LONG_TERM_NURTURE_ID",
    label: "Long-Term Nurture",
    activity: "inactive",
  },
  {
    key: "closed-no-purchase",
    environmentVariable: "GHL_SWINGLOCKER_STAGE_CLOSED_NO_PURCHASE_ID",
    label: "Closed - No Purchase",
    activity: "inactive",
  },
];

export function getMissingOpportunityStageConfiguration(): string[] {
  return OPPORTUNITY_STAGE_DEFINITIONS.filter(
    (definition) => !process.env[definition.environmentVariable]?.trim()
  ).map((definition) => definition.environmentVariable);
}

export function getConfiguredOpportunityStageIds(): OpportunityStageIds {
  const stageIds: Partial<Record<OpportunityStageKey, string>> = {};
  for (const definition of OPPORTUNITY_STAGE_DEFINITIONS) {
    const stageId = process.env[definition.environmentVariable]?.trim();
    if (stageId) stageIds[definition.key] = stageId;
  }
  return stageIds;
}

export function resolveOpportunityStageKey(
  pipelineStageId: string | null | undefined,
  stageIds: OpportunityStageIds
): OpportunityStageKey | null {
  const normalizedStageId = pipelineStageId?.trim();
  if (!normalizedStageId) return null;

  const matches = OPPORTUNITY_STAGE_DEFINITIONS.filter(
    (definition) => stageIds[definition.key]?.trim() === normalizedStageId
  );
  return matches.length === 1 ? matches[0].key : null;
}

export function getOpportunityStageActivity(
  stageKey: OpportunityStageKey
): OpportunityActivity {
  return (
    OPPORTUNITY_STAGE_DEFINITIONS.find(
      (definition) => definition.key === stageKey
    )?.activity ?? "unknown"
  );
}

function getConfiguredStageDefinition(
  pipelineStageId: string
): OpportunityStageDefinition | null {
  const stageKey = resolveOpportunityStageKey(
    pipelineStageId,
    getConfiguredOpportunityStageIds()
  );
  return (
    OPPORTUNITY_STAGE_DEFINITIONS.find(
      (definition) => definition.key === stageKey
    ) ?? null
  );
}

export function getConfiguredStageLabel(
  pipelineStageId: string | null | undefined
): string | null {
  if (!pipelineStageId) return null;
  return getConfiguredStageDefinition(pipelineStageId.trim())?.label ?? null;
}

export function mapGhlStageToJlStage(
  pipelineStageId: string | null | undefined
): PipelineStage | null {
  if (!pipelineStageId || typeof pipelineStageId !== "string") return null;
  return (
    getConfiguredStageDefinition(pipelineStageId.trim())?.boardStage ?? null
  );
}

export function classifyGhlOpportunity(
  opportunity:
    | {
        pipelineId?: string | null;
        pipelineStageId?: string | null;
        status?: string | null;
      }
    | null
    | undefined,
  hasLocalFitting = true
): OpportunityClassification {
  const unknown = (
    reason: OpportunityClassification["reason"]
  ): OpportunityClassification => ({
    activity: "unknown",
    boardStage: null,
    stageKey: null,
    configuredStageLabel: null,
    reason,
  });

  if (!hasLocalFitting) {
    return {
      activity: "inactive",
      boardStage: null,
      stageKey: null,
      configuredStageLabel: null,
      reason: "unlinked",
    };
  }
  if (!opportunity) return unknown("missing-opportunity");

  const configuredPipelineId = process.env.GHL_SWINGLOCKER_PIPELINE_ID?.trim();
  if (!configuredPipelineId) {
    return unknown("missing-pipeline-configuration");
  }

  const pipelineId = opportunity.pipelineId?.trim();
  if (!pipelineId) return unknown("missing-pipeline");
  if (pipelineId !== configuredPipelineId) {
    return {
      activity: "inactive",
      boardStage: null,
      stageKey: null,
      configuredStageLabel: null,
      reason: "different-pipeline",
    };
  }

  const status = opportunity.status?.trim().toLowerCase();
  if (!status) return unknown("missing-status");
  if (status !== "open") {
    return {
      activity: "inactive",
      boardStage: null,
      stageKey: null,
      configuredStageLabel: null,
      reason: "closed-status",
    };
  }

  const pipelineStageId = opportunity.pipelineStageId?.trim();
  if (!pipelineStageId) return unknown("missing-stage");

  const definition = getConfiguredStageDefinition(pipelineStageId);
  if (!definition) return unknown("unconfigured-stage");

  return {
    activity: definition.activity,
    boardStage: definition.boardStage ?? null,
    stageKey: definition.key,
    configuredStageLabel: definition.label,
    reason: definition.activity,
  };
}

export function parseOpportunityHistoryFilter(
  value: string | string[] | undefined
): OpportunityHistoryFilter {
  if (value === "active" || value === "inactive") return value;
  return "all";
}

export function matchesOpportunityHistoryFilter(
  activity: OpportunityActivity,
  filter: OpportunityHistoryFilter
): boolean {
  return filter === "all" || activity === filter;
}
