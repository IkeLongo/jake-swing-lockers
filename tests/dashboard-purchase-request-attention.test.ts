import assert from "node:assert/strict";
import { after, test } from "node:test";
import { buildDashboardAttentionItems } from "@/lib/pipeline/dashboard-attention";
import type { PipelineCustomer } from "@/lib/pipeline/types";
import { SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE } from "@/lib/locker-engagement";
import {
  resolveLockerReminderEligibility,
  type LockerReminderCandidate,
  type LockerReminderEngagementItem,
} from "@/lib/locker-reminders";

const attentionNow = new Date("2026-03-10T12:00:00.000Z");
const trackingStartedAt = new Date("2026-01-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function createPipelineCustomer(
  overrides: Partial<PipelineCustomer> = {}
): PipelineCustomer {
  return {
    id: "opp-shared",
    name: "Pipeline Customer",
    stage: "considering",
    fittingType: "Driver Fitting",
    status: "Considering purchase",
    demo: {
      id: 8,
      type: "Driver Fitting",
      date: "Jan 2, 2026",
      status: "finalized",
      needsRefinalization: false,
      viewUrl: "/staff/demo-sessions/8/upload",
    },
    swingLocker: { inviteStatus: "sent", sentAt: "Jan 2, 2026" },
    purchaseRequest: {
      id: 202,
      status: "new_request",
      createdAt: "2026-01-02T00:00:00.000Z",
      viewUrl: "/staff/purchase-requests/202",
    },
    ...overrides,
  };
}

function createResolvedLockerReminderItem(
  sessionId: number,
  overrides: {
    firstSentAt?: Date;
    lockerFirstViewedAt?: Date | null;
    hasPurchaseRequest?: boolean;
    reminderEvents?: LockerReminderCandidate["reminderEvents"];
  } = {}
): LockerReminderEngagementItem {
  const firstSentAt =
    overrides.firstSentAt ?? new Date(attentionNow.getTime() - 9 * DAY_MS);
  const candidate: LockerReminderCandidate = {
    id: sessionId,
    status: "finalized",
    lockerFirstViewedAt: overrides.lockerFirstViewedAt ?? null,
    client: {
      firstName: "Alex",
      lastName: "Golfer",
      email: "alex@example.test",
    },
    ghlSyncEvents: [
      {
        eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
        status: "success",
        createdAt: firstSentAt,
      },
    ],
    importBatches: [],
    hasPurchaseRequest: overrides.hasPurchaseRequest ?? false,
    hasVerifiedSwingLockerContact: true,
    reminderEvents: overrides.reminderEvents ?? [],
  };
  const eligibility = resolveLockerReminderEligibility(
    candidate,
    attentionNow,
    trackingStartedAt
  );

  return {
    sessionId,
    customerName: "Alex Golfer",
    customerEmail: candidate.client.email,
    firstSentAt,
    state: candidate.lockerFirstViewedAt === null ? "unopened" : "opened",
    latestImportBatchId: null,
    latestSuccessfulReminderAt: eligibility.latestSuccessfulReminderAt,
    reminderEligible: eligibility.eligible,
    reminderIneligibilityReason: eligibility.reason ?? null,
  };
}

test("local request counts and attention stay independent of GHL and preserve open statuses", async () => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  after(() => {
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
  });

  const statuses = [
    "new_request",
    "pending",
    "new_request",
    "new_request",
    "reviewing",
    "contacted",
    "quote_sent",
    "purchased",
    "fulfilled",
    "closed_lost",
    "cancelled",
  ];
  const inactiveOwner = { id: 4, name: "Jordan Staff", isActive: false };
  const requestRows = [
    {
      id: 201,
      status: "new_request",
      golfClientId: 31,
      golfClient: { firstName: "Alex", lastName: "Golfer" },
      demoSession: {
        ghlOpportunityId: null,
        assignedStaffUser: inactiveOwner,
      },
      items: [{ estimatedPrice: 125.5 }, { estimatedPrice: null }],
    },
    {
      id: 202,
      status: "pending",
      golfClientId: 32,
      golfClient: { firstName: "Bea", lastName: "Golfer" },
      demoSession: {
        ghlOpportunityId: "opp-shared",
        assignedStaffUser: null,
      },
      items: [{ estimatedPrice: null }],
    },
    {
      id: 203,
      status: "new_request",
      golfClientId: 32,
      golfClient: { firstName: "Bea", lastName: "Golfer" },
      demoSession: {
        ghlOpportunityId: "opp-shared",
        assignedStaffUser: { id: 5, name: "Taylor Staff", isActive: true },
      },
      items: [{ estimatedPrice: 50 }],
    },
    {
      id: 204,
      status: "new_request",
      golfClientId: 33,
      golfClient: { firstName: "Casey", lastName: "Golfer" },
      demoSession: {
        ghlOpportunityId: "opp-inactive",
        assignedStaffUser: null,
      },
      items: [{ estimatedPrice: null }],
    },
  ];

  const fakePrisma = {
    purchaseRequest: {
      async findMany(query: {
        where?: unknown;
        select?: Record<string, unknown>;
      }) {
        if (
          query.select &&
          Object.keys(query.select).length === 1 &&
          query.select.status === true
        ) {
          return statuses.map((status) => ({ status }));
        }

        const where = query.where as
          | { status?: { in?: string[] } }
          | undefined;
        const includedStatuses = where?.status?.in ?? [];
        return requestRows.filter((request) =>
          includedStatuses.includes(request.status)
        );
      },
    },
  };
  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: fakePrisma,
  });

  const {
    getPurchaseRequestDashboardStats,
    listNewPurchaseRequestAttentionSummaries,
  } = await import("@/lib/queries/purchase-requests");

  const initialStats = await getPurchaseRequestDashboardStats();
  assert.deepEqual(initialStats, {
    newRequestCount: 4,
    inProgressCount: 3,
    openRequestCount: 7,
  });

  const requests = await listNewPurchaseRequestAttentionSummaries();
  assert.deepEqual(requests.map((request) => request.id), [201, 202, 203, 204]);
  assert.equal(requests[0]?.ghlOpportunityId, null);
  assert.deepEqual(requests[0]?.assignedStaffUser, inactiveOwner);
  assert.equal(requests[0]?.estimatedSubtotal, 125.5);
  assert.equal(requests[0]?.missingPriceCount, 1);
  assert.equal(requests[1]?.estimatedSubtotal, null);
  assert.equal(requests[1]?.missingPriceCount, 1);

  const requestsWithoutPipeline = buildDashboardAttentionItems([], requests);
  assert.equal(requestsWithoutPipeline.length, 4);
  assert.equal(
    requestsWithoutPipeline[0]?.href,
    "/staff/purchase-requests/201"
  );
  assert.match(requestsWithoutPipeline[0]?.reason ?? "", /Jordan Staff \(Inactive\)/);
  assert.match(requestsWithoutPipeline[0]?.reason ?? "", /\$125\.50/);
  assert.match(requestsWithoutPipeline[0]?.reason ?? "", /incomplete/);
  assert.match(requestsWithoutPipeline[1]?.reason ?? "", /Unassigned/);
  assert.match(requestsWithoutPipeline[1]?.reason ?? "", /subtotal unavailable/);

  const linkedPipeline = createPipelineCustomer();
  const linkedItems = buildDashboardAttentionItems(
    [linkedPipeline],
    requests,
    [createResolvedLockerReminderItem(26)],
    attentionNow
  );
  assert.equal(linkedItems.length, 5);
  assert.deepEqual(
    linkedItems.map((item) => item.id),
    [
      "purchase-request:201",
      "purchase-request:202",
      "purchase-request:203",
      "purchase-request:204",
      "locker-reminder:26",
    ]
  );

  requestRows[0]!.status = "reviewing";
  statuses[0] = "reviewing";
  const updatedStats = await getPurchaseRequestDashboardStats();
  assert.deepEqual(updatedStats, {
    newRequestCount: 3,
    inProgressCount: 4,
    openRequestCount: 7,
  });
  const updatedRequests = await listNewPurchaseRequestAttentionSummaries();
  assert.deepEqual(
    buildDashboardAttentionItems([], updatedRequests).map((item) => item.id),
    ["purchase-request:202", "purchase-request:203", "purchase-request:204"]
  );
});

test("fitting review and Swing Locker follow-up attention remain available", () => {
  const items = buildDashboardAttentionItems(
    [
      createPipelineCustomer({
        id: "opp-review-demo",
        stage: "demo",
        demo: {
          id: 9,
          type: "Driver Fitting",
          date: "Jan 2, 2026",
          status: "reviewing",
          needsRefinalization: false,
          viewUrl: "/staff/demo-sessions/9/upload",
        },
        purchaseRequest: undefined,
      }),
      createPipelineCustomer({
        id: "opp-send-locker",
        stage: "demo",
        swingLocker: { inviteStatus: "pending" },
        purchaseRequest: undefined,
      }),
    ],
    [],
    [createResolvedLockerReminderItem(26)],
    attentionNow
  );

  assert.deepEqual(
    items.map((item) => item.actionId),
    ["review-demo", "send-swing-locker", "locker-follow-up"]
  );
});

test("locker reminder attention uses resolved per-fitting eligibility and preserves follow-up details", () => {
  const eligibleItem = createResolvedLockerReminderItem(26);
  const eligibleWithLastReminder = createResolvedLockerReminderItem(27, {
    firstSentAt: new Date(attentionNow.getTime() - 10 * DAY_MS),
    reminderEvents: [{
      status: "success",
      createdAt: new Date(attentionNow.getTime() - 9 * DAY_MS),
    }],
  });
  const openedItem = createResolvedLockerReminderItem(28, {
    lockerFirstViewedAt: new Date(attentionNow.getTime() - 1000),
  });
  const purchaseRequestItem = createResolvedLockerReminderItem(29, {
    hasPurchaseRequest: true,
  });
  const cooldownItem = createResolvedLockerReminderItem(30, {
    reminderEvents: [{
      status: "success",
      createdAt: new Date(attentionNow.getTime() - 2 * DAY_MS),
    }],
  });

  assert.equal(eligibleItem.reminderEligible, true);
  assert.equal(eligibleWithLastReminder.reminderEligible, true);
  assert.equal(openedItem.reminderIneligibilityReason, "already-opened");
  assert.equal(
    purchaseRequestItem.reminderIneligibilityReason,
    "purchase-request-exists"
  );
  assert.equal(cooldownItem.reminderIneligibilityReason, "reminder-cooldown");

  const items = buildDashboardAttentionItems(
    [],
    [],
    [
      eligibleItem,
      eligibleWithLastReminder,
      openedItem,
      purchaseRequestItem,
      cooldownItem,
    ],
    attentionNow
  );

  assert.deepEqual(
    items.map((item) => item.id),
    ["locker-reminder:26", "locker-reminder:27"]
  );
  assert.equal(items[0]?.customerName, "Alex Golfer");
  assert.equal(items[0]?.context, "Fitting #26");
  assert.match(items[0]?.reason ?? "", /9 days since access was sent/);
  assert.equal(items[0]?.actionLabel, "Locker Follow-Up");
  assert.equal(items[0]?.href, "/staff/imports?engagement=unopened");
  assert.match(items[1]?.reason ?? "", /Last reminder: Mar 1, 2026/);
});
