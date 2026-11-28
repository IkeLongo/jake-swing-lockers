import assert from "node:assert/strict";
import { after, test } from "node:test";

test("purchase request edits preserve customer notes and staff-note-only writes skip value sync", async () => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  after(() => {
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
  });
  const events: unknown[] = [];
  let replacementData: unknown;
  const updateCalls: unknown[] = [];
  let storedStatus = "quote_sent";
  const inactiveOwner = { id: 42, name: "Taylor Staff", isActive: false };
  const fake = {
    async $transaction<T>(fn: (tx: never) => Promise<T>) { return fn(fake as never); },
    purchaseRequest: {
      async findUnique({ select }: { select: { items?: unknown; golfClient?: unknown } }) {
        if (select.golfClient) {
          return {
            id: 8,
            status: storedStatus,
            notes: "Original customer note",
            staffNotes: null,
            createdAt: new Date("2026-01-01T00:00:00Z"),
            updatedAt: new Date("2026-01-01T00:00:00Z"),
            golfClientId: 1,
            demoSessionId: 7,
            golfClient: { firstName: "Alex", lastName: "Golfer", email: null, phone: null },
            demoSession: {
              demoDate: new Date("2026-01-01T00:00:00Z"),
              status: "finalized",
              assignedStaffUser: inactiveOwner,
              clubTests: [],
            },
            items: [],
          };
        }
        return select.items
          ? { id: 8, status: storedStatus, demoSessionId: 7, items: [{ demoClubTestId: 11 }] }
          : { demoSessionId: 7 };
      },
      async findMany() {
        const baseRow = {
          status: storedStatus,
          notes: null,
          createdAt: new Date("2026-01-01T00:00:00Z"),
          golfClientId: 1,
          demoSessionId: 7,
          golfClient: { firstName: "Alex", lastName: "Golfer", email: null },
          _count: { items: 1 },
        };
        return [
          {
            ...baseRow,
            id: 8,
            demoSession: {
              demoDate: new Date("2026-01-01T00:00:00Z"),
              assignedStaffUser: inactiveOwner,
            },
          },
          {
            ...baseRow,
            id: 9,
            demoSession: {
              demoDate: new Date("2026-01-02T00:00:00Z"),
              assignedStaffUser: null,
            },
          },
        ];
      },
      async update({ data }: { data: unknown }) {
        replacementData = data;
        updateCalls.push(data);
        if (
          data &&
          typeof data === "object" &&
          "status" in data &&
          typeof data.status === "string"
        ) {
          storedStatus = data.status;
        }
        return { id: 8, status: storedStatus };
      },
      async create() { return { id: 8 }; },
    },
    demoClubTest: {
      async findMany({ where }: { where: { id: { in: number[] } } }) {
        return [
          { id: 11, clubType: "Driver", clubRole: "demo", tags: [], availableForPurchase: false, estimatedPrice: 999 },
          { id: 12, clubType: "Wedge", clubRole: "demo", tags: [], availableForPurchase: true, estimatedPrice: 25 },
          { id: 13, clubType: "Iron", clubRole: "demo", tags: [], availableForPurchase: false, estimatedPrice: 30 },
        ].filter((club) => where.id.in.includes(club.id));
      },
    },
    demoSession: {
      async findUniqueOrThrow() { return { ghlOpportunityId: "opp-A" }; },
    },
    ghlSyncEvent: {
      async create({ data }: { data: unknown }) { events.push(data); },
    },
  };
  Object.defineProperty(globalThis, "prisma", { configurable: true, writable: true, value: fake });
  const {
    createPurchaseRequest,
    replacePurchaseRequestItems,
    updatePurchaseRequestStaffNotes,
    updatePurchaseRequestStatus,
    getPurchaseRequestDetail,
    listAllPurchaseRequests,
  } = await import("../lib/queries/purchase-requests");

  const historicalRequest = await getPurchaseRequestDetail(8);
  assert.equal(historicalRequest?.notes, "Original customer note");
  assert.equal(historicalRequest?.staffNotes, null);
  assert.equal(historicalRequest?.status, "quote_sent");
  assert.deepEqual(historicalRequest?.demoSession.assignedStaffUser, inactiveOwner);

  const summaries = await listAllPurchaseRequests();
  assert.deepEqual(summaries[0]?.assignedStaffUser, inactiveOwner);
  assert.equal(summaries[1]?.assignedStaffUser, null);

  const replacement = await replacePurchaseRequestItems(8, {
    demoClubTestIds: [11, 12], staffNotes: "Internal follow-up",
  });
  assert.equal(replacement.ok, true);
  if (replacement.ok) assert.equal(replacement.status, "quote_sent");
  assert.deepEqual(replacementData, {
    staffNotes: "Internal follow-up",
    items: {
      deleteMany: { demoClubTestId: { notIn: [11, 12] } },
      create: [{ demoClubTestId: 12, clubType: "Wedge", estimatedPrice: 25 }],
    },
  });
  assert.equal((replacementData as Record<string, unknown>).status, undefined);
  const rejected = await replacePurchaseRequestItems(8, {
    demoClubTestIds: [11, 13], staffNotes: "Internal follow-up",
  });
  assert.equal(rejected.ok, false);

  const staffNotesUpdate = await updatePurchaseRequestStaffNotes(8, "Private staff note");
  assert.deepEqual(staffNotesUpdate, { id: 8, status: "quote_sent" });
  assert.deepEqual(updateCalls[1], { staffNotes: "Private staff note" });
  assert.equal(events.length, 1);

  const status = await updatePurchaseRequestStatus(8, "closed_lost");
  assert.equal(status?.opportunityId, "opp-A");
  const created = await createPurchaseRequest(1, 7, [
    { demoClubTestId: 11, clubType: "Driver", estimatedPrice: null },
  ]);
  assert.equal(created.opportunityId, "opp-A");
  assert.deepEqual(events, Array.from({ length: 3 }, () => ({
    eventType: "purchase_request_opportunity_value", status: "queued", message: '{"opportunityId":"opp-A"}',
  })));
});
