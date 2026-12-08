import {
  getOpportunityByIdStrict,
  getOpportunityPipelines,
} from "@/lib/ghl/opportunities";
import { GhlApiError } from "@/lib/ghl/client";
import {
  classifyGhlOpportunity,
  type OpportunityActivity,
  type OpportunityStageKey,
} from "./stages";
import type { PipelineStage } from "./types";

export interface OpportunityMetadata {
  opportunityId: string;
  opportunityName: string | null;
  activity: OpportunityActivity;
  boardStage: PipelineStage | null;
  stageKey: OpportunityStageKey | null;
  pipelineName: string | null;
  stageLabel: string | null;
  configuredStageLabel: string | null;
  status: string | null;
}

export interface OpportunityMetadataResult {
  byOpportunityId: Record<string, OpportunityMetadata>;
  retrievalComplete: boolean;
  missingOpportunityCount: number;
}

export async function getOpportunityMetadataByIds(
  opportunityIds: readonly string[]
): Promise<OpportunityMetadataResult> {
  const uniqueIds = [...new Set(opportunityIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return { byOpportunityId: {}, retrievalComplete: true, missingOpportunityCount: 0 };
  }

  const [pipelinesResult, opportunities] = await Promise.all([
    getOpportunityPipelines()
      .then((pipelines) => pipelines)
      .catch((error: unknown) => {
        console.warn("[getOpportunityMetadataByIds] GHL pipelines unavailable", {
          errorType: error instanceof Error ? error.name : "UnknownError",
        });
        return null;
      }),
    Promise.all(
      uniqueIds.map(async (opportunityId) => {
        try {
          const opportunity = await getOpportunityByIdStrict(opportunityId);
          if (opportunity.id !== opportunityId) {
            throw new Error("GHL returned a different opportunity.");
          }
          return { opportunityId, opportunity, missing: false };
        } catch (error: unknown) {
          const missing = error instanceof GhlApiError && error.status === 404;
          console.warn(
            missing
              ? "[getOpportunityMetadataByIds] GHL opportunity not found"
              : "[getOpportunityMetadataByIds] GHL opportunity unavailable",
            { opportunityId, errorType: error instanceof Error ? error.name : "UnknownError" }
          );
          return { opportunityId, opportunity: null, missing };
        }
      })
    ),
  ]);

  const pipelines = pipelinesResult ?? [];
  const byOpportunityId: Record<string, OpportunityMetadata> = {};
  let retrievalComplete = pipelinesResult !== null;
  let missingOpportunityCount = 0;

  for (const { opportunityId, opportunity, missing } of opportunities) {
    if (!opportunity) {
      if (missing) missingOpportunityCount += 1;
      else retrievalComplete = false;
      byOpportunityId[opportunityId] = {
        opportunityId,
        opportunityName: null,
        activity: "unknown",
        boardStage: null,
        stageKey: null,
        pipelineName: null,
        stageLabel: null,
        configuredStageLabel: null,
        status: null,
      };
      continue;
    }

    const classification = classifyGhlOpportunity(opportunity);
    if (classification.activity === "unknown") {
      retrievalComplete = false;
    }

    const pipeline = pipelines.find(
      (candidate) => candidate.id === opportunity.pipelineId
    );
    const stage = pipeline?.stages.find(
      (candidate) => candidate.id === opportunity.pipelineStageId
    );

    byOpportunityId[opportunityId] = {
      opportunityId,
      opportunityName: opportunity.name ?? null,
      activity: classification.activity,
      boardStage: classification.boardStage,
      stageKey: classification.stageKey,
      pipelineName: pipeline?.name ?? null,
      stageLabel: stage?.name ?? null,
      configuredStageLabel: classification.configuredStageLabel,
      status: typeof opportunity.status === "string" ? opportunity.status : null,
    };
  }

  return { byOpportunityId, retrievalComplete, missingOpportunityCount };
}
