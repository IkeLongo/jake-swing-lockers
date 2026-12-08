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
    "GHL_SWINGLOCKER_LOCATION_ID",
    "GHL_SWINGLOCKER_PIPELINE_ID",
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
  const responseStatusByOpportunityId = new Map<string, number>();
  const malformedOpportunityIds = new Set<string>();
  const stageByOpportunityId = new Map<string, string>();
  let pipelineCatalogRequests = 0;
  let failPipelineCatalog = false;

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
  process.env.GHL_SWINGLOCKER_LOCATION_ID = "test-location";
  process.env.GHL_SWINGLOCKER_PIPELINE_ID = "test-pipeline";
  process.env.GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID = "stage-demo";
  process.env.GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID = "stage-sent";
  process.env.GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID = "stage-opened";
  process.env.GHL_SWINGLOCKER_STAGE_ENGAGED_ID = "stage-engaged";
  process.env.GHL_SWINGLOCKER_STAGE_CONSIDERING_PURCHASE_ID =
    "stage-considering";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/opportunities/pipelines") {
      pipelineCatalogRequests += 1;
      if (failPipelineCatalog) throw new Error("GHL pipeline catalog unavailable");
      return new Response(
        JSON.stringify({
          pipelines: [
            {
              id: "test-pipeline",
              name: "Golf Demo Sales Pipeline",
              stages: [
                { id: "stage-demo", name: "Demo Submitted" },
                { id: "stage-sent", name: "Swing Locker Sent" },
                { id: "stage-opened", name: "Locker Opened" },
                { id: "stage-engaged", name: "Engaged" },
                { id: "stage-considering", name: "Considering Purchase" },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    const opportunityId = url.pathname.split("/").pop()!;
    fetchCalls.set(opportunityId, (fetchCalls.get(opportunityId) ?? 0) + 1);
    if (failedOpportunityIds.has(opportunityId)) {
      throw new Error("GHL unavailable");
    }
    const responseStatus = responseStatusByOpportunityId.get(opportunityId);
    if (responseStatus !== undefined) {
      return new Response("GHL error", { status: responseStatus });
    }
    if (malformedOpportunityIds.has(opportunityId)) {
      return Response.json({ opportunity: null });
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
    assert.equal(grouped.missingOpportunityCount, 0);
    assert.deepEqual(
      grouped.customers.map((customer) => customer.id),
      ["opp-a", "opp-b"]
    );
    assert.equal(fetchCalls.get("opp-a"), 1);
    assert.equal(fetchCalls.get("opp-b"), 1);
    assert.equal(pipelineCatalogRequests, 1);

    sessions = [];
    const genuineZero = await getPipelineCustomers();
    assert.deepEqual(genuineZero, {
      customers: [],
      retrievalComplete: true,
      missingOpportunityCount: 0,
    });

    sessions = [
      createSession(8, "opp-ok"),
      createSession(9, "opp-missing"),
      createSession(10, "opp-missing"),
    ];
    responseStatusByOpportunityId.set("opp-missing", 404);
    const missing = await getPipelineCustomers();
    assert.equal(missing.retrievalComplete, true);
    assert.equal(missing.missingOpportunityCount, 1);
    assert.deepEqual(missing.customers.map((customer) => customer.id), ["opp-ok"]);
    assert.equal(fetchCalls.get("opp-missing"), 1);

    sessions = [createSession(11, "opp-missing")];
    const onlyMissing = await getPipelineCustomers();
    assert.equal(onlyMissing.retrievalComplete, true);
    assert.equal(onlyMissing.missingOpportunityCount, 1);
    assert.equal(onlyMissing.customers.length, 0);

    sessions = [createSession(4, "opp-closed")];
    stageByOpportunityId.set("opp-closed", "stage-unmapped");
    const noActiveMappedOpportunities = await getPipelineCustomers();
    assert.equal(noActiveMappedOpportunities.retrievalComplete, false);
    assert.equal(noActiveMappedOpportunities.customers.length, 0);

    sessions = [createSession(5, "opp-ok"), createSession(6, "opp-failed")];
    failedOpportunityIds.add("opp-failed");
    const incomplete = await getPipelineCustomers();
    assert.equal(incomplete.retrievalComplete, false);
    assert.deepEqual(
      incomplete.customers.map((customer) => customer.id),
      ["opp-ok"]
    );

    sessions = [createSession(12, "opp-missing"), createSession(13, "opp-failure")];
    for (const status of [400, 401, 403, 429, 500, 503]) {
      responseStatusByOpportunityId.set("opp-failure", status);
      const failure = await getPipelineCustomers();
      assert.equal(failure.retrievalComplete, false, `HTTP ${status}`);
      assert.equal(failure.missingOpportunityCount, 1, `HTTP ${status}`);
    }

    responseStatusByOpportunityId.delete("opp-failure");
    malformedOpportunityIds.add("opp-failure");
    const malformed = await getPipelineCustomers();
    assert.equal(malformed.retrievalComplete, false);
    assert.equal(malformed.missingOpportunityCount, 1);

    sessions = [createSession(7, "opp-catalog-failed")];
    failPipelineCatalog = true;
    const catalogUnavailable = await getPipelineCustomers();
    assert.equal(catalogUnavailable.retrievalComplete, false);
    assert.deepEqual(
      catalogUnavailable.customers.map((customer) => customer.id),
      ["opp-catalog-failed"]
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
