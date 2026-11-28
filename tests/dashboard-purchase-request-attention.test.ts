import assert from "node:assert/strict";
import { after, test } from "node:test";
import { buildDashboardAttentionItems } from "@/lib/pipeline/dashboard-attention";
import type { PipelineCustomer } from "@/lib/pipeline/types";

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
  const linkedItems = buildDashboardAttentionItems([linkedPipeline], requests);
  assert.equal(linkedItems.length, 4);
  assert.deepEqual(
    linkedItems.map((item) => item.id),
    [
      "purchase-request:201",
      "purchase-request:202",
      "purchase-request:203",
      "purchase-request:204",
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
    []
  );

  assert.deepEqual(
    items.map((item) => item.actionId),
    ["review-demo", "send-swing-locker"]
  );
});
