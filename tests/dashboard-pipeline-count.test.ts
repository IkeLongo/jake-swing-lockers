import assert from "node:assert/strict";
import { test } from "node:test";

function createSession(id: number, opportunityId: string) {
  const date = new Date(`2026-11-${String(id).padStart(2, "0")}T12:00:00.000Z`);
  return {
    id,
    clientId: id,
    ghlOpportunityId: opportunityId,
    demoDate: date,
    status: "finalized",
    needsRefinalization: false,
    salesRep: null,
    notes: null,
    currentClub: null,
    clientGoal: null,
    accessInviteStatus: null,
    accessInviteSentAt: null,
    lockerToken: `token-${id}`,
    lockerUrl: null,
    createdAt: date,
    client: {
      id,
      firstName: `Golfer ${id}`,
      lastName: null,
      email: null,
      phone: null,
    },
    clubTests: [],
    purchaseRequests: [],
    importBatches: [],
  };
}

test("pipeline count uses distinct mapped opportunities and reports incomplete GHL reads", async () => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  const originalFetch = globalThis.fetch;
  const envKeys = [
    "GHL_SWINGLOCKER_PRIVATE_TOKEN",
    "GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID",
    "GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID",
    "GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID",
    "GHL_SWINGLOCKER_STAGE_ENGAGED_ID",
    "GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID",
  ];
  const originalEnv = new Map(
    envKeys.map((key) => [key, process.env[key]] as const)
  );
  let sessions = [
    createSession(1, "opp-a"),
    createSession(2, "opp-a"),
    createSession(3, "opp-b"),
  ];
  const fetchCalls = new Map<string, number>();
  const failedOpportunityIds = new Set<string>();
  const stageByOpportunityId = new Map<string, string>();

  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: {
      demoSession: {
        async findMany() {
          return sessions;
        },
      },
    },
  });
  process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN = "test-token";
  process.env.GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID = "stage-demo";
  process.env.GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID = "stage-sent";
  process.env.GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID = "stage-opened";
  process.env.GHL_SWINGLOCKER_STAGE_ENGAGED_ID = "stage-engaged";
  process.env.GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID =
    "stage-considering";
  globalThis.fetch = async (input) => {
    const opportunityId = new URL(String(input)).pathname.split("/").pop()!;
    fetchCalls.set(opportunityId, (fetchCalls.get(opportunityId) ?? 0) + 1);
    if (failedOpportunityIds.has(opportunityId)) {
      throw new Error("GHL unavailable");
    }

    return new Response(
      JSON.stringify({
        opportunity: {
          id: opportunityId,
          name: opportunityId,
          pipelineId: "test-pipeline",
          pipelineStageId:
            stageByOpportunityId.get(opportunityId) ?? "stage-demo",
          contactId: "test-contact",
          locationId: "test-location",
          status: "open",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const { getPipelineCustomers } = await import("@/lib/queries/pipeline");

    const grouped = await getPipelineCustomers();
    assert.equal(grouped.retrievalComplete, true);
    assert.deepEqual(
      grouped.customers.map((customer) => customer.id),
      ["opp-a", "opp-b"]
    );
    assert.equal(fetchCalls.get("opp-a"), 1);
    assert.equal(fetchCalls.get("opp-b"), 1);

    sessions = [];
    const genuineZero = await getPipelineCustomers();
    assert.deepEqual(genuineZero, {
      customers: [],
      retrievalComplete: true,
    });

    sessions = [createSession(4, "opp-closed")];
    stageByOpportunityId.set("opp-closed", "stage-unmapped");
    const noActiveMappedOpportunities = await getPipelineCustomers();
    assert.equal(noActiveMappedOpportunities.retrievalComplete, true);
    assert.equal(noActiveMappedOpportunities.customers.length, 0);

    sessions = [createSession(5, "opp-ok"), createSession(6, "opp-failed")];
    failedOpportunityIds.add("opp-failed");
    const incomplete = await getPipelineCustomers();
    assert.equal(incomplete.retrievalComplete, false);
    assert.deepEqual(
      incomplete.customers.map((customer) => customer.id),
      ["opp-ok"]
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (originalPrisma) {
      Object.defineProperty(globalThis, "prisma", originalPrisma);
    } else {
      Reflect.deleteProperty(globalThis, "prisma");
    }
  }
});
