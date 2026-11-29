import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLockerEngagementItems,
  filterLockerEngagementItems,
  getLockerEngagementWindow,
  parseLockerEngagementFilter,
  summarizeLockerEngagement,
  type LockerEngagementCandidate,
} from "../lib/locker-engagement";

const now = new Date("2026-11-28T18:00:00.000Z");
const trackingStartedAt = new Date("2026-10-01T00:00:00.000Z");

function candidate(
  id: number,
  overrides: Partial<LockerEngagementCandidate> = {},
): LockerEngagementCandidate {
  return {
    id,
    status: "finalized",
    lockerFirstViewedAt: null,
    client: {
      firstName: `Customer ${id}`,
      lastName: "Example",
      email: `customer${id}@example.test`,
    },
    ghlSyncEvents: [],
    importBatches: [{ id: id + 100 }],
    ...overrides,
  };
}

function successfulSend(at: Date) {
  return {
    eventType: "access_invite_email_tag_success",
    status: "success",
    createdAt: at,
  };
}

function failedSend(at: Date) {
  return {
    eventType: "access_invite_failed",
    status: "error",
    createdAt: at,
  };
}

test("the cohort uses a rolling 30-day window with inclusive start and end", () => {
  const { start, end } = getLockerEngagementWindow(now, trackingStartedAt);
  const items = buildLockerEngagementItems(
    [
      candidate(1, { ghlSyncEvents: [successfulSend(start)] }),
      candidate(2, {
        ghlSyncEvents: [
          successfulSend(new Date(start.getTime() - 1)),
        ],
      }),
      candidate(3, { ghlSyncEvents: [successfulSend(end)] }),
      candidate(4, {
        ghlSyncEvents: [
          successfulSend(new Date(end.getTime() + 1)),
        ],
      }),
    ],
    now,
    trackingStartedAt,
  );

  assert.deepEqual(items.map((item) => item.sessionId), [1, 3]);
});

test("opened and unopened fittings produce accurate counts and percentage", () => {
  const items = buildLockerEngagementItems(
    [
      candidate(1, {
        lockerFirstViewedAt: new Date("2026-11-20T00:00:00.000Z"),
        ghlSyncEvents: [successfulSend(new Date("2026-11-15T00:00:00.000Z"))],
      }),
      candidate(2, {
        ghlSyncEvents: [successfulSend(new Date("2026-11-16T00:00:00.000Z"))],
      }),
    ],
    now,
    trackingStartedAt,
  );

  assert.deepEqual(summarizeLockerEngagement(items), {
    openRatePercent: 50,
    openedCount: 1,
    eligibleCount: 2,
    unopenedCount: 1,
  });
});

test("no eligible fittings produces an unavailable percentage and zero counts", () => {
  const stats = summarizeLockerEngagement(
    buildLockerEngagementItems([], now, trackingStartedAt),
  );

  assert.deepEqual(stats, {
    openRatePercent: null,
    openedCount: 0,
    eligibleCount: 0,
    unopenedCount: 0,
  });
});

test("invitations before reliable view tracking are excluded", () => {
  const trackingStart = new Date("2026-11-20T00:00:00.000Z");
  const items = buildLockerEngagementItems(
    [
      candidate(1, {
        lockerFirstViewedAt: new Date("2026-11-21T00:00:00.000Z"),
        ghlSyncEvents: [
          successfulSend(new Date(trackingStart.getTime() - 1)),
        ],
      }),
      candidate(2, {
        ghlSyncEvents: [successfulSend(trackingStart)],
      }),
    ],
    now,
    trackingStart,
  );

  assert.deepEqual(items.map((item) => item.sessionId), [2]);
});

test("fitting lifecycle and opportunity classification do not affect engagement eligibility", () => {
  const lifecycleStages = [
    "Needs Review",
    "Ready to Send",
    "Locker Sent",
    "Locker Opened",
    "Considering Purchase",
    "Purchased",
    "Closed – No Purchase",
  ];
  const candidates = lifecycleStages.map((lifecycleStage, index) =>
    Object.assign(
      candidate(index + 1, {
        lockerFirstViewedAt:
          index % 2 === 0 ? null : new Date("2026-11-20T00:00:00.000Z"),
        ghlSyncEvents: [
          successfulSend(new Date("2026-11-15T00:00:00.000Z")),
        ],
      }),
      {
        resolvedFittingStage: lifecycleStage,
        ghlOpportunityStage: index % 2 === 0 ? "Purchased" : "Demo Submitted",
        opportunityClassification: index % 2 === 0 ? "inactive" : "active",
      },
    ),
  );

  const items = buildLockerEngagementItems(
    candidates,
    now,
    trackingStartedAt,
  );

  assert.deepEqual(
    items.map((item) => item.sessionId),
    lifecycleStages.map((_, index) => index + 1),
  );
  assert.equal(filterLockerEngagementItems(items, "opened").length, 3);
  assert.equal(filterLockerEngagementItems(items, "unopened").length, 4);
});

test("unsent and failed initial invitations without a success event are excluded", () => {
  const items = buildLockerEngagementItems(
    [
      candidate(1),
      candidate(2, {
        ghlSyncEvents: [failedSend(new Date("2026-11-15T00:00:00.000Z"))],
      }),
    ],
    now,
    trackingStartedAt,
  );

  assert.deepEqual(items, []);
});

test("a resend does not reset the first successful send or restart its window", () => {
  const originalInWindow = new Date("2026-11-10T00:00:00.000Z");
  const resend = new Date("2026-11-27T00:00:00.000Z");
  const originalOutOfWindow = new Date("2026-10-20T00:00:00.000Z");
  const items = buildLockerEngagementItems(
    [
      candidate(1, {
        ghlSyncEvents: [
          successfulSend(resend),
          successfulSend(originalInWindow),
          failedSend(resend),
        ],
      }),
      candidate(2, {
        ghlSyncEvents: [
          successfulSend(resend),
          successfulSend(originalOutOfWindow),
        ],
      }),
      candidate(3, {
        status: "finalized",
        ghlSyncEvents: [successfulSend(originalInWindow)],
      }),
    ],
    now,
    trackingStartedAt,
  );

  assert.deepEqual(items.map((item) => item.sessionId), [1, 3]);
  assert.equal(items[0]?.firstSentAt, originalInWindow);
});

test("multiple fittings are counted independently and ordered by first send", () => {
  const sharedOpportunityCandidates = [
    Object.assign(
      candidate(22, {
        ghlSyncEvents: [successfulSend(new Date("2026-11-20T00:00:00.000Z"))],
      }),
      { ghlOpportunityId: "shared-opportunity" },
    ),
    Object.assign(
      candidate(21, {
        ghlSyncEvents: [successfulSend(new Date("2026-11-10T00:00:00.000Z"))],
      }),
      { ghlOpportunityId: "shared-opportunity" },
    ),
  ];
  const items = buildLockerEngagementItems(
    sharedOpportunityCandidates,
    now,
    trackingStartedAt,
  );

  assert.equal(
    sharedOpportunityCandidates[0]?.ghlOpportunityId,
    sharedOpportunityCandidates[1]?.ghlOpportunityId,
  );
  assert.deepEqual(items.map((item) => item.sessionId), [21, 22]);
  assert.equal(summarizeLockerEngagement(items).eligibleCount, 2);
});

test("dashboard counts and URL engagement filters use the same cohort", () => {
  const items = buildLockerEngagementItems(
    [
      candidate(1, {
        lockerFirstViewedAt: now,
        ghlSyncEvents: [successfulSend(new Date("2026-11-10T00:00:00.000Z"))],
      }),
      candidate(2, {
        ghlSyncEvents: [successfulSend(new Date("2026-11-11T00:00:00.000Z"))],
      }),
    ],
    now,
    trackingStartedAt,
  );
  const stats = summarizeLockerEngagement(items);

  assert.equal(filterLockerEngagementItems(items, "all-sent").length, stats.eligibleCount);
  assert.equal(filterLockerEngagementItems(items, "opened").length, stats.openedCount);
  assert.equal(filterLockerEngagementItems(items, "unopened").length, stats.unopenedCount);
  assert.equal(parseLockerEngagementFilter("unopened"), "unopened");
  assert.equal(parseLockerEngagementFilter(["opened", "unopened"]), "opened");
  assert.equal(parseLockerEngagementFilter("unknown"), null);
});
