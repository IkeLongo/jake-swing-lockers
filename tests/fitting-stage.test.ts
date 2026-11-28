import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveFittingStage,
  type FittingStageInput,
} from "@/lib/fitting-stage";

function fitting(overrides: Partial<FittingStageInput> = {}): FittingStageInput {
  return {
    status: "finalized",
    needsRefinalization: false,
    accessInviteStatus: null,
    lockerFirstViewedAt: null,
    purchaseRequests: [],
    ...overrides,
  };
}

test("unfinalized reviewable sessions and imports need review", () => {
  assert.equal(resolveFittingStage(fitting({ status: "uploaded" })).stage, "needs_review");
  assert.equal(resolveFittingStage(fitting({ status: "reviewing" })).stage, "needs_review");
  assert.equal(
    resolveFittingStage(fitting({ status: "draft", importBatchStatuses: ["parsed"] })).stage,
    "needs_review",
  );
});

test("reviewable imports on a finalized fitting remain an operational condition", () => {
  const result = resolveFittingStage(
    fitting({ importBatchStatuses: ["reviewing"] }),
  );
  assert.equal(result.stage, "ready_to_send");
  assert.deepEqual(result.operationalConditions, ["review_required"]);
});

test("finalized fittings without an invitation are ready to send", () => {
  assert.equal(resolveFittingStage(fitting()).stage, "ready_to_send");
});

test("pending and failed invitations remain operational conditions", () => {
  const pending = resolveFittingStage(fitting({ accessInviteStatus: "pending" }));
  assert.equal(pending.stage, "ready_to_send");
  assert.deepEqual(pending.operationalConditions, ["invitation_pending"]);

  const failed = resolveFittingStage(fitting({ accessInviteStatus: "failed" }));
  assert.equal(failed.stage, "ready_to_send");
  assert.deepEqual(failed.operationalConditions, ["invitation_failed"]);
});

test("a successful invitation resolves to Locker Sent", () => {
  assert.equal(resolveFittingStage(fitting({ accessInviteStatus: "sent" })).stage, "locker_sent");
});

test("a recorded view resolves finalized fittings to Locker Opened", () => {
  const lockerOpened = new Date("2026-11-29T12:00:00.000Z");
  assert.equal(
    resolveFittingStage(fitting({ lockerFirstViewedAt: lockerOpened })).stage,
    "locker_opened",
  );
  assert.equal(
    resolveFittingStage(
      fitting({
        accessInviteStatus: "sent",
        lockerFirstViewedAt: lockerOpened,
      }),
    ).stage,
    "locker_opened",
  );
});

test("purchase request stages remain above Locker Opened", () => {
  const lockerFirstViewedAt = new Date("2026-11-29T12:00:00.000Z");
  for (const [status, expected] of [
    ["new_request", "considering_purchase"],
    ["purchased", "purchased"],
    ["closed_lost", "closed_no_purchase"],
  ] as const) {
    assert.equal(
      resolveFittingStage(
        fitting({
          lockerFirstViewedAt,
          purchaseRequests: [{ status }],
        }),
      ).stage,
      expected,
      status,
    );
  }
});

test("Locker Opened preserves operational conditions", () => {
  const result = resolveFittingStage(
    fitting({
      needsRefinalization: true,
      accessInviteStatus: "failed",
      lockerFirstViewedAt: new Date("2026-11-29T12:00:00.000Z"),
    }),
  );

  assert.equal(result.stage, "locker_opened");
  assert.ok(result.operationalConditions.includes("needs_refinalization"));
  assert.ok(result.operationalConditions.includes("invitation_failed"));
});

test("historical null view timestamps preserve invitation-based stages", () => {
  assert.equal(
    resolveFittingStage(
      fitting({ accessInviteStatus: "sent", lockerFirstViewedAt: null }),
    ).stage,
    "locker_sent",
  );
  assert.equal(
    resolveFittingStage(fitting({ lockerFirstViewedAt: null })).stage,
    "ready_to_send",
  );
});

test("re-finalization is reported without erasing invitation or purchase progress", () => {
  const sent = resolveFittingStage(
    fitting({ needsRefinalization: true, accessInviteStatus: "sent" }),
  );
  assert.equal(sent.stage, "locker_sent");
  assert.deepEqual(sent.operationalConditions, ["needs_refinalization"]);

  const considering = resolveFittingStage(
    fitting({
      needsRefinalization: true,
      purchaseRequests: [{ status: "new_request" }],
    }),
  );
  assert.equal(considering.stage, "considering_purchase");
  assert.ok(considering.operationalConditions.includes("needs_refinalization"));
});

test("open request statuses resolve to Considering Purchase", () => {
  for (const status of ["new_request", "reviewing", "quote_sent", "pending", "contacted"]) {
    assert.equal(
      resolveFittingStage(fitting({ purchaseRequests: [{ status }] })).stage,
      "considering_purchase",
      status,
    );
  }
});

test("purchased statuses and supported aliases resolve to Purchased", () => {
  for (const status of ["purchased", "fulfilled", "completed"]) {
    assert.equal(
      resolveFittingStage(fitting({ purchaseRequests: [{ status }] })).stage,
      "purchased",
      status,
    );
  }
});

test("closed-lost statuses and supported aliases resolve to Closed No Purchase", () => {
  for (const status of ["closed_lost", "cancelled", "declined"]) {
    assert.equal(
      resolveFittingStage(fitting({ purchaseRequests: [{ status }] })).stage,
      "closed_no_purchase",
      status,
    );
  }
});

test("open requests take precedence over purchased requests", () => {
  assert.equal(
    resolveFittingStage(
      fitting({
        purchaseRequests: [
          { status: "purchased" },
          { status: "new_request" },
        ],
      }),
    ).stage,
    "considering_purchase",
  );
});

test("Purchased takes precedence over Closed Lost when no open requests exist", () => {
  assert.equal(
    resolveFittingStage(
      fitting({
        purchaseRequests: [
          { status: "purchased" },
          { status: "closed_lost" },
        ],
      }),
    ).stage,
    "purchased",
  );
});

test("all requests must be Closed Lost to resolve to Closed No Purchase", () => {
  assert.equal(
    resolveFittingStage(
      fitting({
        purchaseRequests: [
          { status: "closed_lost" },
          { status: "cancelled" },
        ],
      }),
    ).stage,
    "closed_no_purchase",
  );
  assert.equal(
    resolveFittingStage(
      fitting({
        purchaseRequests: [
          { status: "closed_lost" },
          { status: "unknown" },
        ],
      }),
    ).stage,
    "ready_to_send",
  );
});

test("failed and unexpected fitting statuses are conditions, not sales-stage overrides", () => {
  const failed = resolveFittingStage(
    fitting({
      status: "failed",
      purchaseRequests: [{ status: "reviewing" }],
    }),
  );
  assert.equal(failed.stage, "considering_purchase");
  assert.ok(failed.operationalConditions.includes("fitting_failed"));

  const unexpected = resolveFittingStage(
    fitting({
      status: "future_status",
      purchaseRequests: [{ status: "purchased" }],
    }),
  );
  assert.equal(unexpected.stage, "purchased");
  assert.ok(unexpected.operationalConditions.includes("unexpected_fitting_status"));

  const noSalesProgress = resolveFittingStage(fitting({ status: "failed" }));
  assert.equal(noSalesProgress.stage, null);
  assert.ok(noSalesProgress.operationalConditions.includes("fitting_failed"));
});

test("a non-finalized fitting without review work has no fitting stage", () => {
  const result = resolveFittingStage(fitting({ status: "draft" }));
  assert.equal(result.stage, null);
  assert.deepEqual(result.operationalConditions, ["not_finalized"]);
});

test("fittings linked to the same opportunity resolve independently", () => {
  const lockerSent = fitting({ accessInviteStatus: "sent" });
  const considering = fitting({ purchaseRequests: [{ status: "reviewing" }] });
  const opened = fitting({
    lockerFirstViewedAt: new Date("2026-11-29T12:00:00.000Z"),
  });

  assert.equal(resolveFittingStage(lockerSent).stage, "locker_sent");
  assert.equal(resolveFittingStage(considering).stage, "considering_purchase");
  assert.equal(resolveFittingStage(opened).stage, "locker_opened");
});
