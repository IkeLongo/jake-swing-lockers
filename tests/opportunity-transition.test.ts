import assert from "node:assert/strict";
import { test } from "node:test";
import {
  resolveOpportunityTransition,
  type OpportunityTransitionEvent,
  type OpportunityTransitionState,
} from "@/lib/pipeline/opportunity-transition";
import type { OpportunityStageIds, OpportunityStageKey } from "@/lib/pipeline/stages";

const stageIds: OpportunityStageIds = {
  "demo-submitted": "demo",
  "swing-locker-sent": "sent",
  "locker-opened": "opened",
  engaged: "engaged",
  "considering-purchase": "considering",
  "needs-another-fitting": "another-fitting",
  purchased: "purchased",
  "long-term-nurture": "nurture",
  "closed-no-purchase": "closed",
};

const statusByStage: Record<OpportunityStageKey, string> = {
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

function state(stageKey: OpportunityStageKey): OpportunityTransitionState {
  return {
    pipelineStageId: stageIds[stageKey],
    status: statusByStage[stageKey],
  };
}

function decide(
  event: OpportunityTransitionEvent,
  currentStage: OpportunityStageKey | null,
  options: {
    stageIds?: OpportunityStageIds;
    purchaseRequestStatuses?: readonly string[] | null;
    staffOverride?: boolean;
  } = {}
) {
  return resolveOpportunityTransition({
    current: currentStage ? state(currentStage) : null,
    event,
    stageIds: options.stageIds ?? stageIds,
    purchaseRequestStatuses: options.purchaseRequestStatuses,
    staffOverride: options.staffOverride,
  });
}

test("new opportunities begin at Demo Submitted with open status", () => {
  assert.deepEqual(
    decide({ type: "new-opportunity-created" }, null),
    {
      type: "transition",
      target: {
        stageKey: "demo-submitted",
        pipelineStageId: "demo",
        status: "open",
      },
      reason: "New opportunities begin at Demo Submitted with open status.",
    }
  );
});

test("access and actual fitting views only advance their allowed early stages", () => {
  const transitions = [
    decide({ type: "swing-locker-access-sent" }, "demo-submitted"),
    decide({ type: "fitting-viewed" }, "demo-submitted"),
    decide({ type: "fitting-viewed" }, "swing-locker-sent"),
    decide({ type: "purchase-request-submitted" }, "engaged"),
  ];

  for (const decision of transitions) {
    assert.equal(decision.type, "transition");
    if (decision.type === "transition") {
      assert.equal(decision.target.status, "open");
    }
  }
});

test("resending access and routine fitting events never regress advanced stages", () => {
  for (const stage of [
    "locker-opened",
    "engaged",
    "considering-purchase",
    "needs-another-fitting",
  ] as const) {
    const decision = decide({ type: "swing-locker-access-sent" }, stage);
    assert.equal(decision.type, "no-op");
    if (decision.type === "no-op") assert.equal(decision.current.stageKey, stage);
  }

  for (const event of [
    { type: "fitting-finalized" },
    { type: "fitting-refinalized" },
    { type: "fitting-synchronized" },
    { type: "fitting-added-to-opportunity" },
    { type: "otp-authenticated" },
    { type: "reminder-sent" },
  ] as const) {
    const decision = decide(event, "considering-purchase");
    assert.equal(decision.type, "no-op");
    if (decision.type === "no-op") {
      assert.equal(decision.current.stageKey, "considering-purchase");
    }
  }
});

test("OTP authentication does not open a stage, but an individual fitting view can", () => {
  assert.equal(decide({ type: "otp-authenticated" }, "demo-submitted").type, "no-op");
  const viewDecision = decide({ type: "fitting-viewed" }, "swing-locker-sent");
  assert.equal(viewDecision.type, "transition");
  if (viewDecision.type === "transition") {
    assert.equal(viewDecision.target.stageKey, "locker-opened");
  }
});

test("Needs Another Fitting is preserved by routine and purchase submission events", () => {
  for (const event of [
    { type: "fitting-finalized" },
    { type: "swing-locker-access-sent" },
    { type: "fitting-viewed" },
    { type: "purchase-request-submitted" },
  ] as const) {
    const decision = decide(event, "needs-another-fitting");
    assert.equal(decision.type, "no-op");
    if (decision.type === "no-op") {
      assert.equal(decision.current.stageKey, "needs-another-fitting");
    }
  }
});

test("inactive opportunities are preserved and unknown states are refused", () => {
  for (const stage of [
    "purchased",
    "closed-no-purchase",
    "long-term-nurture",
  ] as const) {
    assert.equal(
      decide({ type: "swing-locker-access-sent" }, stage).type,
      "no-op"
    );
  }

  const nurture = decide({ type: "reminder-sent" }, "long-term-nurture");
  assert.equal(nurture.type, "no-op");
  if (nurture.type === "no-op") {
    assert.equal(nurture.current.status, "open");
  }

  const unknownStage = resolveOpportunityTransition({
    current: { pipelineStageId: "unmapped", status: "open" },
    event: { type: "fitting-viewed" },
    stageIds,
  });
  assert.equal(unknownStage.type, "refusal");

  const missingCurrent = decide({ type: "fitting-viewed" }, null);
  assert.equal(missingCurrent.type, "refusal");
});

test("any outstanding opportunity request prevents an automatic outcome", () => {
  for (const statuses of [
    ["new_request", "closed_lost"],
    ["reviewing", "purchased"],
  ]) {
    const decision = decide(
      { type: "purchase-request-status-updated" },
      "considering-purchase",
      { purchaseRequestStatuses: statuses }
    );
    assert.equal(decision.type, "no-op");
  }
});

test("resolved mixed outcomes choose Purchased with won status", () => {
  const decision = decide(
    { type: "purchase-request-status-updated" },
    "considering-purchase",
    { purchaseRequestStatuses: ["purchased", "closed_lost"] }
  );
  assert.equal(decision.type, "transition");
  if (decision.type === "transition") {
    assert.deepEqual(decision.target, {
      stageKey: "purchased",
      pipelineStageId: "purchased",
      status: "won",
    });
  }
});

test("all Closed Lost requests choose Closed - No Purchase with lost status", () => {
  const decision = decide(
    { type: "purchase-request-status-updated" },
    "considering-purchase",
    { purchaseRequestStatuses: ["closed_lost", "closed_lost"] }
  );
  assert.equal(decision.type, "transition");
  if (decision.type === "transition") {
    assert.deepEqual(decision.target, {
      stageKey: "closed-no-purchase",
      pipelineStageId: "closed",
      status: "lost",
    });
  }
});

test("no requests and an explicit staff override prevent automatic outcomes", () => {
  const noRequests = decide(
    { type: "purchase-request-status-updated" },
    "considering-purchase",
    { purchaseRequestStatuses: [] }
  );
  assert.equal(noRequests.type, "no-op");

  const overridden = decide(
    { type: "purchase-request-status-updated" },
    "considering-purchase",
    {
      purchaseRequestStatuses: ["purchased"],
      staffOverride: true,
    }
  );
  assert.equal(overridden.type, "no-op");
});

test("missing and ambiguous target configuration is refused", () => {
  const missingTarget = { ...stageIds };
  delete missingTarget["swing-locker-sent"];
  assert.equal(
    decide(
      { type: "swing-locker-access-sent" },
      "demo-submitted",
      { stageIds: missingTarget }
    ).type,
    "refusal"
  );

  const ambiguousTarget = {
    ...stageIds,
    "locker-opened": stageIds["swing-locker-sent"],
  };
  assert.equal(
    decide(
      { type: "swing-locker-access-sent" },
      "demo-submitted",
      { stageIds: ambiguousTarget }
    ).type,
    "refusal"
  );
});

test("unexpected opportunity statuses and misaligned stage/status pairs are refused", () => {
  const unexpected = resolveOpportunityTransition({
    current: { pipelineStageId: "demo", status: "closed" },
    event: { type: "swing-locker-access-sent" },
    stageIds,
  });
  assert.equal(unexpected.type, "refusal");

  const misaligned = resolveOpportunityTransition({
    current: { pipelineStageId: "purchased", status: "open" },
    event: { type: "fitting-viewed" },
    stageIds,
  });
  assert.equal(misaligned.type, "refusal");
});

test("legacy purchase statuses are canonicalized and unknown request statuses are refused", () => {
  const legacyPurchased = decide(
    { type: "purchase-request-status-updated" },
    "considering-purchase",
    { purchaseRequestStatuses: ["fulfilled"] }
  );
  assert.equal(legacyPurchased.type, "transition");

  const unknown = decide(
    { type: "purchase-request-status-updated" },
    "considering-purchase",
    { purchaseRequestStatuses: ["mystery"] }
  );
  assert.equal(unknown.type, "refusal");
});
