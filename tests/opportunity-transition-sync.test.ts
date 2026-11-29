import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type {
  OpportunityTransitionSyncDependencies,
  OpportunityTransitionSyncInput,
} from "@/lib/ghl/opportunityTransitionSync";
import {
  getOpportunityByIdStrict,
  getSwingLockerOpportunityConfiguration,
  updateGolfDemoOpportunity,
  type GhlOpportunity,
} from "@/lib/ghl/opportunities";
import type { OpportunityStageIds } from "@/lib/pipeline/stages";

const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
Object.defineProperty(globalThis, "prisma", {
  configurable: true,
  writable: true,
  value: {},
});
after(() => {
  if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
  else Reflect.deleteProperty(globalThis, "prisma");
});

let syncModule: typeof import("@/lib/ghl/opportunityTransitionSync");
let purchaseSyncModule: typeof import("@/lib/ghl/purchaseRequestOpportunitySync");
before(async () => {
  syncModule = await import("@/lib/ghl/opportunityTransitionSync");
  purchaseSyncModule = await import("@/lib/ghl/purchaseRequestOpportunitySync");
});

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

function opportunity(overrides: Partial<GhlOpportunity> = {}): GhlOpportunity {
  return {
    id: "opp-1",
    name: "Customer fitting",
    pipelineId: "pipeline-1",
    pipelineStageId: "demo",
    contactId: "contact-1",
    locationId: "location-1",
    status: "open",
    ...overrides,
  };
}

function harness(initial = opportunity()) {
  let current = initial;
  const writes: Record<string, unknown>[] = [];
  const finishes: { status: string; message: string }[] = [];
  const steps: string[] = [];
  let purchaseRequestStatuses: readonly string[] = [];
  const dependencies: OpportunityTransitionSyncDependencies = {
    getConfiguration: () => ({
      locationId: "location-1",
      pipelineId: "pipeline-1",
      stageIds,
    }),
    claim: async () => {
      steps.push("claim");
      return { status: "claimed", eventId: 12 };
    },
    getOpportunity: async () => {
      steps.push("opportunity");
      return current;
    },
    updateOpportunity: async (_id, updates) => {
      writes.push(updates);
      current = { ...current, ...updates };
    },
    getPurchaseRequestStatuses: async () => {
      steps.push("purchase-request-facts");
      return purchaseRequestStatuses;
    },
    finish: async (_id, status, message) => {
      finishes.push({ status, message });
    },
  };
  const input: OpportunityTransitionSyncInput = {
    demoSessionId: 17,
    opportunityId: "opp-1",
    expectedContactId: "contact-1",
    event: { type: "swing-locker-access-sent" },
  };
  return {
    dependencies,
    finishes,
    input,
    getCurrent: () => current,
    setPurchaseRequestStatuses: (statuses: readonly string[]) => {
      purchaseRequestStatuses = statuses;
    },
    steps,
    writes,
  };
}

test("legacy fitting synchronization preserves existing stage and status", async () => {
  const h = harness(
    opportunity({
      name: "Old fitting name",
      pipelineStageId: "considering",
      status: "open",
    })
  );
  const result = await syncModule.synchronizeExistingFittingOpportunity(
    {
      demoSessionId: h.input.demoSessionId,
      opportunityId: h.input.opportunityId,
      expectedContactId: h.input.expectedContactId,
      name: "Updated name",
    },
    h.dependencies
  );

  assert.equal(result.status, "no-op");
  assert.deepEqual(h.writes, [{ name: "Updated name" }]);
  assert.equal(h.getCurrent().pipelineStageId, "considering");
  assert.equal(h.getCurrent().status, "open");
});

test("purchase submission advances an eligible opportunity using coordinator-time request facts", async () => {
  const h = harness();
  h.setPurchaseRequestStatuses(["new_request"]);
  const result = await purchaseSyncModule.syncSubmittedPurchaseRequestOpportunity(
    {
      demoSessionId: 17,
      purchaseRequestId: 23,
      expectedGolfClientId: 41,
      opportunityId: "opp-1",
      expectedContactId: "contact-1",
    },
    h.dependencies
  );

  assert.equal(result.status, "transitioned");
  if (result.status === "transitioned") {
    assert.deepEqual(result.decision.type, "transition");
    if (result.decision.type === "transition") {
      assert.equal(result.decision.target.stageKey, "considering-purchase");
      assert.equal(result.decision.target.status, "open");
    }
  }
  assert.deepEqual(h.writes, [
    { pipelineStageId: "considering", status: "open" },
  ]);
  assert.deepEqual(h.steps, [
    "claim",
    "opportunity",
    "purchase-request-facts",
  ]);
});

test("purchase request stage failures are returned without throwing past the saved-request flow", async () => {
  const h = harness();
  h.setPurchaseRequestStatuses(["new_request"]);
  h.dependencies.updateOpportunity = async () => {
    throw new Error("GHL stage write failed");
  };
  const result = await purchaseSyncModule.syncSubmittedPurchaseRequestOpportunity(
    {
      demoSessionId: 17,
      purchaseRequestId: 23,
      expectedGolfClientId: 41,
      expectedContactId: "contact-1",
      opportunityId: "opp-1",
    },
    h.dependencies
  );

  assert.equal(result.status, "failed");
  if (result.status === "failed") {
    assert.match(result.error, /GHL stage write failed/);
  }
  assert.equal(h.finishes.at(-1)?.status, "error");
});

test("submission preserves Needs Another Fitting and inactive opportunity stages", async () => {
  for (const [pipelineStageId, status] of [
    ["another-fitting", "open"],
    ["purchased", "won"],
    ["closed", "lost"],
    ["nurture", "open"],
  ] as const) {
    const h = harness(opportunity({ pipelineStageId, status }));
    h.setPurchaseRequestStatuses(["new_request"]);
    const result =
      await purchaseSyncModule.syncSubmittedPurchaseRequestOpportunity(
        {
          demoSessionId: 17,
          purchaseRequestId: 23,
          expectedGolfClientId: 41,
          opportunityId: "opp-1",
          expectedContactId: "contact-1",
        },
        h.dependencies
      );
    assert.equal(result.status, "no-op");
    assert.deepEqual(h.writes, []);
  }
});

test("status updates use all opportunity facts and align outcome stage and status", async () => {
  for (const [statuses, stage, status] of [
    [["purchased", "closed_lost"], "purchased", "won"],
    [["closed_lost", "closed_lost"], "closed", "lost"],
  ] as const) {
    const h = harness(opportunity({ pipelineStageId: "considering" }));
    h.setPurchaseRequestStatuses(statuses);
    const result = await syncModule.synchronizeOpportunityTransition(
      {
        ...h.input,
        purchaseRequestId: 23,
        expectedGolfClientId: 41,
        event: { type: "purchase-request-status-updated" },
      },
      h.dependencies
    );
    assert.equal(result.status, "transitioned");
    assert.deepEqual(h.writes, [{ pipelineStageId: stage, status }]);
  }
});

test("outstanding, absent, and unknown opportunity facts fail safe without closing", async () => {
  for (const statuses of [
    ["new_request", "closed_lost"],
    ["reviewing", "purchased"],
    [],
  ]) {
    const h = harness(opportunity({ pipelineStageId: "considering" }));
    h.setPurchaseRequestStatuses(statuses);
    const result = await syncModule.synchronizeOpportunityTransition(
      {
        ...h.input,
        purchaseRequestId: 23,
        expectedGolfClientId: 41,
        event: { type: "purchase-request-status-updated" },
      },
      h.dependencies
    );
    assert.equal(result.status, "no-op");
    assert.deepEqual(h.writes, []);
  }

  const unknown = harness(opportunity({ pipelineStageId: "considering" }));
  unknown.setPurchaseRequestStatuses(["purchased", "unknown"]);
  const result = await syncModule.synchronizeOpportunityTransition(
    {
      ...unknown.input,
      purchaseRequestId: 23,
      expectedGolfClientId: 41,
      event: { type: "purchase-request-status-updated" },
    },
    unknown.dependencies
  );
  assert.equal(result.status, "refused");
  assert.deepEqual(unknown.writes, []);
});

test("staff update wrapper closes an opportunity after all requests are resolved", async () => {
  const h = harness(opportunity({ pipelineStageId: "considering" }));
  h.setPurchaseRequestStatuses(["purchased"]);
  const result = await purchaseSyncModule.syncUpdatedPurchaseRequestOpportunity(
    {
      demoSessionId: 17,
      purchaseRequestId: 23,
      expectedGolfClientId: 41,
      opportunityId: "opp-1",
      expectedContactId: "contact-1",
    },
    h.dependencies
  );

  assert.equal(result.status, "transitioned");
  if (result.status === "transitioned" && result.decision.type === "transition") {
    assert.equal(result.decision.target.stageKey, "purchased");
    assert.equal(result.decision.target.status, "won");
  }
  assert.deepEqual(h.writes, [
    { pipelineStageId: "purchased", status: "won" },
  ]);
});

test("access advances Demo Submitted, then avoids a redundant resend PUT", async () => {
  const h = harness();
  const result = await syncModule.synchronizeOpportunityTransition(h.input, h.dependencies);

  assert.equal(result.status, "transitioned");
  assert.deepEqual(h.writes, [{ pipelineStageId: "sent", status: "open" }]);

  const resend = await syncModule.synchronizeOpportunityTransition(
    h.input,
    h.dependencies
  );
  assert.equal(resend.status, "no-op");
  assert.equal(h.writes.length, 1);
});

test("re-finalization preserves an existing opportunity stage and status", async () => {
  const h = harness(
    opportunity({
      pipelineStageId: "considering",
      status: "open",
    })
  );
  const result = await syncModule.synchronizeOpportunityTransition(
    { ...h.input, event: { type: "fitting-refinalized" } },
    h.dependencies
  );
  assert.equal(result.status, "no-op");
  assert.deepEqual(h.writes, []);
  assert.equal(h.getCurrent().pipelineStageId, "considering");
  assert.equal(h.getCurrent().status, "open");
});

test("resending access preserves more advanced stages", async () => {
  for (const [pipelineStageId, status] of [
    ["opened", "open"],
    ["engaged", "open"],
    ["considering", "open"],
    ["another-fitting", "open"],
  ] as const) {
    const h = harness(opportunity({ pipelineStageId, status }));
    const result = await syncModule.synchronizeOpportunityTransition(
      h.input,
      h.dependencies
    );
    assert.equal(result.status, "no-op");
    assert.deepEqual(h.writes, []);
  }
});

test("inactive and unknown stages or statuses never produce a write", async () => {
  for (const [pipelineStageId, status] of [
    ["purchased", "won"],
    ["closed", "lost"],
    ["nurture", "open"],
  ] as const) {
    const h = harness(opportunity({ pipelineStageId, status }));
    const result = await syncModule.synchronizeOpportunityTransition(
      h.input,
      h.dependencies
    );
    assert.equal(result.status, "no-op");
    assert.deepEqual(h.writes, []);
  }

  const unknown = harness(opportunity({ pipelineStageId: "unmapped" }));
  assert.equal(
    (await syncModule.synchronizeOpportunityTransition(
      unknown.input,
      unknown.dependencies
    )).status,
    "refused"
  );
  assert.deepEqual(unknown.writes, []);

  const unexpectedStatus = harness(opportunity({ status: "closed" }));
  assert.equal(
    (await syncModule.synchronizeOpportunityTransition(
      unexpectedStatus.input,
      unexpectedStatus.dependencies
    )).status,
    "refused"
  );
  assert.deepEqual(unexpectedStatus.writes, []);
});

test("opportunity identity, pipeline, location, and contact are validated", async () => {
  for (const mismatch of [
    { id: "other-opportunity" },
    { pipelineId: "other-pipeline" },
    { locationId: "other-location" },
    { contactId: "other-contact" },
  ]) {
    const h = harness(opportunity(mismatch));
    const result = await syncModule.synchronizeOpportunityTransition(
      h.input,
      h.dependencies
    );
    assert.equal(result.status, "refused");
    assert.deepEqual(h.writes, []);
  }
});

test("failed stage writes are explicit and carry reconciliation uncertainty", async () => {
  const h = harness();
  h.dependencies.updateOpportunity = async () => {
    throw new Error("GHL request timed out");
  };

  const result = await syncModule.synchronizeOpportunityTransition(
    h.input,
    h.dependencies
  );
  assert.equal(result.status, "failed");
  if (result.status === "failed") {
    assert.equal(result.requiresReconciliation, true);
    assert.match(result.error, /timed out/);
  }
  assert.equal(h.finishes.at(-1)?.status, "error");
});

test("the existing opportunity-scoped event claim coordinates different fittings", async () => {
  const sessions = [
    { id: 17, opportunityId: "opp-A" },
    { id: 18, opportunityId: "opp-A" },
    { id: 19, opportunityId: "opp-B" },
  ];
  const events: {
    id: number;
    eventType: string;
    status: string;
    message: string;
    createdAt: Date;
  }[] = [];
  let eventId = 0;
  const fakeDatabase = {
    async $transaction<T>(callback: (tx: never) => Promise<T>): Promise<T> {
      return callback(fakeDatabase as never);
    },
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join("?");
      if (sql.includes("FROM DemoSession")) {
        return sessions
          .filter((session) => session.opportunityId === values[0])
          .map(({ id }) => ({ id }));
      }
      if (sql.includes("FROM GhlSyncEvent")) {
        return events
          .filter((event) => {
            if (event.status !== "pending") return false;
            try {
              const message: unknown = JSON.parse(event.message);
              if (
                typeof message !== "object" ||
                message === null ||
                !("opportunityId" in message) ||
                typeof message.opportunityId !== "string" ||
                !message.opportunityId
              ) {
                return true;
              }
              return message.opportunityId === values[1];
            } catch {
              return true;
            }
          })
          .map(({ id, message, createdAt }) => ({ id, message, createdAt }));
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    ghlSyncEvent: {
      async create({ data }: { data: { eventType: string; status: string; message: string } }) {
        const event = {
          id: ++eventId,
          ...data,
          createdAt: new Date(),
        };
        events.push(event);
        return event;
      },
      async update({
        where,
        data,
      }: {
        where: { id: number };
        data: { status: string; message: string };
      }) {
        const event = events.find((item) => item.id === where.id);
        assert.ok(event);
        Object.assign(event, data);
        return event;
      },
    },
  };
  const dependencies = syncModule.createOpportunityTransitionSyncDependencies(
    fakeDatabase as never
  );
  const claim = (demoSessionId: number, opportunityId: string) =>
    dependencies.claim({
      demoSessionId,
      opportunityId,
      expectedContactId: "contact",
      event: { type: "swing-locker-access-sent" },
    });

  assert.equal((await claim(17, "opp-A")).status, "claimed");
  assert.equal((await claim(18, "opp-A")).status, "busy");
  assert.equal((await claim(19, "opp-B")).status, "claimed");

  events[0]!.createdAt = new Date(Date.now() - 61_000);
  assert.equal((await claim(18, "opp-A")).status, "claimed");
  assert.equal(events[0]!.status, "error");

  events.push({
    id: ++eventId,
    eventType: "opportunity_stage_transition:unknown",
    status: "pending",
    message: "invalid JSON",
    createdAt: new Date(),
  });
  assert.equal((await claim(19, "opp-B")).status, "unlinked");
});

test("the existing GHL read-only safeguard blocks stage writes", async (t) => {
  const environment = [
    "GHL_OPPORTUNITY_READ_ONLY",
    "GHL_SWINGLOCKER_PRIVATE_TOKEN",
    "GHL_SWINGLOCKER_LOCATION_ID",
    "GHL_SWINGLOCKER_PIPELINE_ID",
    "GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID",
    "GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID",
  ] as const;
  const originalEnvironment = new Map(
    environment.map((key) => [key, process.env[key]] as const)
  );
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  process.env.GHL_OPPORTUNITY_READ_ONLY = "true";
  process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN = "test-token";
  process.env.GHL_SWINGLOCKER_LOCATION_ID = "location-1";
  process.env.GHL_SWINGLOCKER_PIPELINE_ID = "pipeline-1";
  process.env.GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID = "demo";
  process.env.GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID = "sent";
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return Response.json({ opportunity: opportunity() });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const dependencies: OpportunityTransitionSyncDependencies = {
    getConfiguration: () => ({
      ...getSwingLockerOpportunityConfiguration(),
      stageIds: {
        "demo-submitted": process.env.GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID,
        "swing-locker-sent": process.env.GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID,
      },
    }),
    claim: async () => ({ status: "claimed", eventId: 12 }),
    getOpportunity: (id) => getOpportunityByIdStrict(id),
    updateOpportunity: (id, updates) => updateGolfDemoOpportunity(id, updates),
    finish: async () => {},
  };
  const result = await syncModule.synchronizeOpportunityTransition(
    {
      demoSessionId: 17,
      opportunityId: "opp-1",
      expectedContactId: "contact-1",
      event: { type: "swing-locker-access-sent" },
    },
    dependencies
  );

  assert.equal(result.status, "failed");
  if (result.status === "failed") {
    assert.equal(result.requiresReconciliation, false);
    assert.match(result.error, /read-only mode blocks/);
  }
  assert.equal(fetchCalls, 1);
});
