import assert from "node:assert/strict";
import { after, test } from "node:test";
import { NextRequest } from "next/server";
import { signStaffSessionToken } from "../lib/auth/session";

type State = {
  session: { id: number; ghlOpportunityId: string | null } | null;
  requests: { id: number; status: string }[];
  items: { id: number; purchaseRequestId: number }[];
  events: number[];
  batches: number[];
  clubs: number[];
  metrics: number[];
};

const originalSecret = process.env.SESSION_SECRET;
const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
const originalFetch = globalThis.fetch;
const originalToken = process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN;
const originalReadOnly = process.env.GHL_OPPORTUNITY_READ_ONLY;
process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";
process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN = "test-token";
delete process.env.GHL_OPPORTUNITY_READ_ONLY;
globalThis.fetch = async () => { throw new Error("Unexpected network request"); };
const fakePrisma: Record<string, unknown> = {};
Object.defineProperty(globalThis, "prisma", {
  configurable: true,
  writable: true,
  value: fakePrisma,
});
after(() => {
  if (originalSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = originalSecret;
  if (originalToken === undefined) delete process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN;
  else process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN = originalToken;
  if (originalReadOnly === undefined) delete process.env.GHL_OPPORTUNITY_READ_ONLY;
  else process.env.GHL_OPPORTUNITY_READ_ONLY = originalReadOnly;
  globalThis.fetch = originalFetch;
  if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
  else Reflect.deleteProperty(globalThis, "prisma");
});

function installDatabase(statuses: string[], failAtSessionDelete = false, hasSibling = false) {
  let state: State = {
    session: { id: 14, ghlOpportunityId: "missing-opportunity" },
    requests: statuses.map((status, index) => ({ id: index + 11, status })),
    items: statuses.map((_, index) => ({ id: index + 21, purchaseRequestId: index + 11 })),
    events: [31],
    batches: [41],
    clubs: [51],
    metrics: [61],
  };
  const operations: string[] = [];
  let valueEventStatus: "queued" | "pending" | "success" | "failed" | null = null;
  let valueEventMessage: string | null = null;
  const updateValueEvent = async ({ data }: { data: { message?: string; status?: "success" | "failed" } }) => {
    if (data.message) valueEventMessage = data.message;
    if (data.status) valueEventStatus = data.status;
    return { count: 1 };
  };
  fakePrisma.ghlSyncEvent = { updateMany: updateValueEvent };
  fakePrisma.staffUser = {
    async findUnique() { return { id: 1, role: "sales_rep", isActive: true }; },
  };
  fakePrisma.$transaction = async (fn: (tx: object) => Promise<unknown>) => {
    const draft = structuredClone(state);
    const tx = {
      async $queryRaw(parts: TemplateStringsArray) {
        const sql = parts.join("?");
        if (sql.includes("FROM PurchaseRequest")) {
          assert.match(sql, /FOR UPDATE/);
          return draft.requests;
        }
        if (sql.includes("AND id <>")) return hasSibling ? [{ id: 15 }] : [];
        if (sql.includes("FROM GhlSyncEvent")) {
          return valueEventStatus === "queued" || valueEventStatus === "pending"
            ? [{ id: 99, status: valueEventStatus, message: valueEventMessage }]
            : [];
        }
        if (sql.includes("BINARY ghlOpportunityId")) return [{ id: 15 }];
        assert.match(sql, /FROM DemoSession[\s\S]*FOR UPDATE/);
        return draft.session ? [draft.session] : [];
      },
      purchaseRequestItem: {
        async deleteMany({ where }: { where: { purchaseRequestId: { in: number[] } } }) {
          operations.push("items");
          draft.items = draft.items.filter((item) => !where.purchaseRequestId.in.includes(item.purchaseRequestId));
        },
      },
      purchaseRequest: {
        async deleteMany({ where }: { where: { id: { in: number[] }; demoSessionId: number } }) {
          operations.push("requests");
          assert.equal(where.demoSessionId, 14);
          draft.requests = draft.requests.filter((request) => !where.id.in.includes(request.id));
        },
      },
      ghlSyncEvent: {
        async deleteMany() { operations.push("events"); draft.events = []; },
        async create({ data }: { data: { message: string } }) {
          operations.push("queue-value");
          valueEventStatus = "queued";
          valueEventMessage = data.message;
        },
        async update() { valueEventStatus = "pending"; },
        updateMany: updateValueEvent,
      },
      importBatch: {
        async findMany() { return draft.batches.map((id) => ({ id })); },
        async deleteMany() { operations.push("batches"); draft.batches = []; },
      },
      importClubSummary: { async deleteMany() { operations.push("summaries"); } },
      importRow: { async deleteMany() { operations.push("rows"); } },
      demoClubTest: {
        async findMany() { return draft.clubs.map((id) => ({ id })); },
        async deleteMany() {
          operations.push("clubs");
          assert.equal(draft.items.length, 0);
          draft.clubs = [];
        },
      },
      clubTestMetrics: { async deleteMany() { operations.push("metrics"); draft.metrics = []; } },
      demoSession: {
        async findUniqueOrThrow() {
          return { ghlOpportunityId: draft.session?.ghlOpportunityId ?? null };
        },
        async delete() {
          operations.push("session");
          if (failAtSessionDelete) throw new Error("Simulated database failure");
          assert.equal(draft.requests.length, 0);
          draft.session = null;
        },
      },
    };
    const result = await fn(tx);
    state = draft;
    return result;
  };
  fakePrisma.$queryRaw = async () => [{ requestCount: BigInt(1), total: 125 }];
  return { getState: () => state, operations, getValueEventStatus: () => valueEventStatus };
}

function request(authenticated = true, confirmation = "DELETE") {
  const token = signStaffSessionToken({ staffUserId: 1, expiresAt: Date.now() + 60_000 });
  return new NextRequest("http://localhost/api/staff/demo-sessions/14", {
    method: "DELETE",
    headers: {
      "content-type": "application/json",
      ...(authenticated ? { cookie: `staff_session=${token}` } : {}),
    },
    body: JSON.stringify({ confirmation }),
  });
}

const params = { params: Promise.resolve({ id: "14" }) };

test("deletes a fitting and eligible request items and requests atomically", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  for (const statuses of [
    [],
    ["new_request", "reviewing", "closed_lost"],
    ["pending", "contacted", "quote_sent", "cancelled", "declined"],
  ]) {
    const db = installDatabase(statuses);
    const response = await DELETE(request(), params);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, warnings: [] });
    assert.deepEqual(db.getState(), {
      session: null, requests: [], items: [], events: [], batches: [], clubs: [], metrics: [],
    });
    if (statuses.length) {
      assert.ok(db.operations.indexOf("items") < db.operations.indexOf("requests"));
      assert.ok(db.operations.indexOf("requests") < db.operations.indexOf("clubs"));
    }
    assert.equal(db.operations.at(-1), "session");
  }
});

test("purchased, legacy purchased, and unknown statuses block all deletion", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  for (const status of ["purchased", "fulfilled", "completed", "unexpected"]) {
    const db = installDatabase(["closed_lost", status]);
    const before = structuredClone(db.getState());
    const response = await DELETE(request(), params);
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.match(body.error, status === "unexpected" ? /unrecognized status/ : /Purchased/);
    assert.deepEqual(db.getState(), before);
    assert.deepEqual(db.operations, []);
  }
});

test("a later failure rolls back request and fitting deletions", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  const db = installDatabase(["closed_lost"], true);
  const before = structuredClone(db.getState());
  const response = await DELETE(request(), params);
  assert.equal(response.status, 500);
  assert.deepEqual(db.getState(), before);
  assert.ok(db.operations.includes("items"));
  assert.ok(db.operations.includes("session"));
});

test("unauthenticated requests cannot delete a fitting", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  const db = installDatabase(["closed_lost"]);
  const response = await DELETE(request(false), params);
  assert.equal(response.status, 401);
  assert.deepEqual(db.operations, []);
});

test("the server requires the exact DELETE confirmation", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  const db = installDatabase(["closed_lost"]);
  const response = await DELETE(request(true, "delete"), params);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Type DELETE/);
  assert.deepEqual(db.operations, []);
});

test("value-bearing deletions update a shared opportunity without deleting it", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  const db = installDatabase(["reviewing"], false, true);
  const calls: { url: string; method: string | undefined; body: string | null | undefined }[] = [];
  globalThis.fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: typeof init?.body === "string" ? init.body : null,
    });
    return Response.json({});
  };
  try {
    const response = await DELETE(request(), params);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, warnings: [] });
    assert.ok(db.operations.indexOf("queue-value") < db.operations.indexOf("session"));
    assert.equal(db.getValueEventStatus(), "success");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, "PUT");
    assert.deepEqual(JSON.parse(calls[0]!.body!), { monetaryValue: 125 });
  } finally {
    globalThis.fetch = async () => { throw new Error("Unexpected network request"); };
  }
});

test("a failed opportunity value update is reported after the fitting is deleted", async () => {
  const { DELETE } = await import("../app/api/staff/demo-sessions/[id]/route");
  const db = installDatabase(["new_request"], false, true);
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  try {
    const response = await DELETE(request(), params);
    assert.equal(response.status, 200);
    assert.match((await response.json()).warnings[0], /could not be updated/);
    assert.equal(db.getState().session, null);
    assert.equal(db.getValueEventStatus(), "pending");
  } finally {
    globalThis.fetch = async () => { throw new Error("Unexpected network request"); };
  }
});
