import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyGhlOpportunity,
  matchesOpportunityHistoryFilter,
  parseOpportunityHistoryFilter,
} from "@/lib/pipeline/stages";

const stageEnvironment = {
  GHL_SWINGLOCKER_PIPELINE_ID: "pipeline",
  GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID: "demo",
  GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID: "sent",
  GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID: "opened",
  GHL_SWINGLOCKER_STAGE_ENGAGED_ID: "engaged",
  GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID: "considering",
  GHL_SWINGLOCKER_STAGE_NEEDS_ANOTHER_FITTING_ID: "another-fitting",
  GHL_SWINGLOCKER_STAGE_PURCHASED_ID: "purchased",
  GHL_SWINGLOCKER_STAGE_LONG_TERM_NURTURE_ID: "nurture",
  GHL_SWINGLOCKER_STAGE_CLOSED_NO_PURCHASE_ID: "closed",
};

function withStageEnvironment(callback: () => void) {
  const original = new Map(
    Object.keys(stageEnvironment).map(
      (key) => [key, process.env[key]] as const
    )
  );
  Object.assign(process.env, stageEnvironment);

  try {
    callback();
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("configured open stages classify and map consistently", () => {
  withStageEnvironment(() => {
    const activeStages = [
      ["demo", "demo-submitted", "demo", "Demo Submitted"],
      ["sent", "swing-locker-sent", "locker-sent", "Swing Locker Sent"],
      ["opened", "locker-opened", "engaged", "Locker Opened"],
      ["engaged", "engaged", "engaged", "Engaged / In Conversation"],
      [
        "considering",
        "considering-purchase",
        "considering",
        "Considering Purchase",
      ],
      [
        "another-fitting",
        "needs-another-fitting",
        "considering",
        "Needs Another Fitting",
      ],
    ] as const;

    for (const [
      pipelineStageId,
      stageKey,
      boardStage,
      configuredStageLabel,
    ] of activeStages) {
      assert.deepEqual(
        classifyGhlOpportunity({
          pipelineId: "pipeline",
          pipelineStageId,
          status: "open",
        }),
        {
          activity: "active",
          boardStage,
          stageKey,
          configuredStageLabel,
          reason: "active",
        }
      );
    }
  });
});

test("purchased, nurture, and closed stages are inactive even when open", () => {
  withStageEnvironment(() => {
    for (const pipelineStageId of ["purchased", "nurture", "closed"]) {
      const result = classifyGhlOpportunity({
        pipelineId: "pipeline",
        pipelineStageId,
        status: "open",
      });
      assert.equal(result.activity, "inactive");
      assert.equal(result.reason, "inactive");
    }
  });
});

test("unavailable or unrecognized opportunity data stays unknown", () => {
  withStageEnvironment(() => {
    assert.equal(classifyGhlOpportunity(null).activity, "unknown");
    assert.equal(
      classifyGhlOpportunity({
        pipelineId: "pipeline",
        pipelineStageId: "unknown-stage",
        status: "open",
      }).activity,
      "unknown"
    );
    assert.equal(
      classifyGhlOpportunity({
        pipelineId: "pipeline",
        pipelineStageId: "demo",
        status: null,
      }).activity,
      "unknown"
    );
    assert.equal(
      classifyGhlOpportunity(
        {
          pipelineId: "pipeline",
          pipelineStageId: "demo",
          status: "open",
        },
        false
      ).reason,
      "unlinked"
    );
  });
});

test("history filters include only their classification and all includes unknown", () => {
  assert.equal(parseOpportunityHistoryFilter("active"), "active");
  assert.equal(parseOpportunityHistoryFilter("inactive"), "inactive");
  assert.equal(parseOpportunityHistoryFilter(["active"]), "all");
  assert.equal(matchesOpportunityHistoryFilter("active", "active"), true);
  assert.equal(matchesOpportunityHistoryFilter("inactive", "active"), false);
  assert.equal(matchesOpportunityHistoryFilter("unknown", "inactive"), false);
  assert.equal(matchesOpportunityHistoryFilter("unknown", "all"), true);
});
