import assert from "node:assert/strict";
import { after, test } from "node:test";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { signStaffSessionToken } from "../lib/auth/session";
import SessionDetailsCard from "../app/staff/(protected)/imports/[id]/map/_components/SessionDetailsCard";

const originalSecret = process.env.SESSION_SECRET;
process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";
const fakePrisma: Record<string, unknown> = {};
const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
Object.defineProperty(globalThis, "prisma", {
  configurable: true,
  writable: true,
  value: fakePrisma,
});

after(() => {
  if (originalSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = originalSecret;
  if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
  else Reflect.deleteProperty(globalThis, "prisma");
});

function installPrisma(prisma: object) {
  for (const key of Object.keys(fakePrisma)) delete fakePrisma[key];
  Object.assign(fakePrisma, prisma);
}

function staffRequest(url: string, method: string, body?: unknown) {
  const token = signStaffSessionToken({
    staffUserId: 1,
    expiresAt: Date.now() + 60_000,
  });
  return new NextRequest(url, {
    method,
    headers: {
      cookie: `staff_session=${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test("draft creation defaults assigned staff to the active creator", async () => {
  const created: { data?: Record<string, unknown> } = {};
  installPrisma({
    staffUser: {
      async findUnique() {
        return { id: 1, name: "Creator", isActive: true };
      },
    },
    golfClient: {
      async findUnique() {
        return { id: 2, firstName: "A", lastName: "Golfer" };
      },
    },
    demoSession: {
      async create({ data }: { data: Record<string, unknown> }) {
        created.data = data;
        return {
          id: 3,
          status: "draft",
          demoDate: new Date("2026-11-11T00:00:00.000Z"),
          lockerToken: "token",
        };
      },
    },
  });

  const { POST } = await import("../app/api/staff/demo-sessions/route");
  const response = await POST(
    staffRequest("http://localhost/api/staff/demo-sessions", "POST", {
      existingGolfClientId: 2,
      demoDate: "2026-11-11",
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(created.data?.assignedStaffUserId, 1);
});

test("legacy import confirmation defaults ownership to the active creator", async () => {
  const created: { data?: Record<string, unknown> } = {};
  const tx = {
    async $queryRaw() {
      return [{ id: 4, parserMode: "generic", demoSessionId: null }];
    },
    importBatch: {
      async update() { return { id: 4 }; },
    },
    demoSession: {
      async create({ data }: { data: Record<string, unknown> }) {
        created.data = data;
        return {
          id: 3,
          lockerToken: "token",
          demoDate: new Date("2026-11-11T00:00:00.000Z"),
          salesRep: "Creator",
          notes: null,
        };
      },
    },
  };
  installPrisma({
    async $transaction(fn: (transaction: typeof tx) => Promise<unknown>) {
      return fn(tx);
    },
    staffUser: {
      async findUnique() {
        return { id: 1, name: "Creator", isActive: true };
      },
    },
    importBatch: {
      async findUnique() {
        return { id: 4, parserMode: "generic", demoSessionId: null };
      },
    },
    golfClient: {
      async findUnique() {
        return { id: 2, firstName: "A", lastName: "Golfer" };
      },
    },
  });

  const { POST } = await import(
    "../app/api/staff/imports/[id]/confirm/route"
  );
  const response = await POST(
    staffRequest(
      "http://localhost/api/staff/imports/4/confirm",
      "POST",
      { existingGolfClientId: 2, demoDate: "2026-11-11" },
    ),
    { params: Promise.resolve({ id: "4" }) },
  );
  assert.equal(response.status, 200);
  assert.equal(created.data?.assignedStaffUserId, 1);
});

test("legacy confirmation does not create a fitting if the import was deleted or linked", async () => {
  let lockedBatch: { id: number; parserMode: string; demoSessionId: number | null } | null = null;
  let created = 0;
  const tx = {
    async $queryRaw(parts: TemplateStringsArray) {
      assert.match(parts.join("?"), /FROM ImportBatch[\s\S]*FOR UPDATE/);
      return lockedBatch ? [lockedBatch] : [];
    },
    demoSession: { async create() { created++; } },
    importBatch: { async update() { throw new Error("Unexpected update"); } },
  };
  installPrisma({
    staffUser: { async findUnique() { return { id: 1, name: "Creator", isActive: true }; } },
    importBatch: { async findUnique() { return { id: 4, parserMode: "generic", demoSessionId: null }; } },
    golfClient: { async findUnique() { return { id: 2, firstName: "A", lastName: "Golfer" }; } },
    async $transaction(fn: (transaction: typeof tx) => Promise<unknown>) { return fn(tx); },
  });
  const { POST } = await import("../app/api/staff/imports/[id]/confirm/route");
  const confirm = () => POST(
    staffRequest("http://localhost/api/staff/imports/4/confirm", "POST", {
      existingGolfClientId: 2,
      demoDate: "2026-11-11",
    }),
    { params: Promise.resolve({ id: "4" }) },
  );
  assert.equal((await confirm()).status, 404);
  lockedBatch = { id: 4, parserMode: "generic", demoSessionId: 9 };
  assert.equal((await confirm()).status, 409);
  lockedBatch = { id: 4, parserMode: "trackman-result", demoSessionId: null };
  const staged = await confirm();
  assert.equal(staged.status, 409);
  assert.equal((await staged.json()).code, "staged_workflow_required");
  assert.equal(created, 0);
});

test("active staff can assign and reassign a finalized session without touching fitting state", async () => {
  const assignments: number[] = [];
  const existingSession = { id: 7, status: "finalized" };
  const staff = new Map([
    [1, { id: 1, isActive: true }],
    [2, { id: 2, name: "Owner Two", isActive: true }],
    [3, { id: 3, name: "Owner Three", isActive: true }],
  ]);
  installPrisma({
    staffUser: {
      async findUnique({ where }: { where: { id: number } }) {
        return staff.get(where.id) ?? null;
      },
    },
    demoSession: {
      async findUnique() {
        return existingSession;
      },
      async update({ data }: { data: { assignedStaffUserId: number } }) {
        assignments.push(data.assignedStaffUserId);
      },
    },
  });

  const { PATCH } = await import(
    "../app/api/staff/demo-sessions/[id]/assignment/route"
  );
  for (const assignedStaffUserId of [2, 3]) {
    const response = await PATCH(
      staffRequest(
        "http://localhost/api/staff/demo-sessions/7/assignment",
        "PATCH",
        { assignedStaffUserId },
      ),
      { params: Promise.resolve({ id: "7" }) },
    );
    assert.equal(response.status, 200);
  }
  assert.deepEqual(assignments, [2, 3]);
  assert.deepEqual(existingSession, { id: 7, status: "finalized" });
});

test("assignment rejects invalid or inactive target staff and inactive actors", async () => {
  let target: { id: number; name: string | null; isActive: boolean } | null = null;
  let actorActive = true;
  let writes = 0;
  installPrisma({
    staffUser: {
      async findUnique({ where }: { where: { id: number } }) {
        if (where.id === 1) return { id: 1, isActive: actorActive };
        return target;
      },
    },
    demoSession: {
      async findUnique() {
        return { id: 7 };
      },
      async update() {
        writes++;
      },
    },
  });
  const { PATCH } = await import(
    "../app/api/staff/demo-sessions/[id]/assignment/route"
  );
  const request = (assignedStaffUserId: unknown) =>
    staffRequest(
      "http://localhost/api/staff/demo-sessions/7/assignment",
      "PATCH",
      { assignedStaffUserId },
    );

  assert.equal((await PATCH(request("2"), { params: Promise.resolve({ id: "7" }) })).status, 400);
  assert.equal((await PATCH(request(99), { params: Promise.resolve({ id: "7" }) })).status, 404);
  target = { id: 2, name: "Inactive", isActive: false };
  assert.equal((await PATCH(request(2), { params: Promise.resolve({ id: "7" }) })).status, 400);
  actorActive = false;
  target = { id: 2, name: "Active", isActive: true };
  assert.equal((await PATCH(request(2), { params: Promise.resolve({ id: "7" }) })).status, 401);
  assert.equal(writes, 0);
});

test("general PATCH still blocks edits to finalized sessions", async () => {
  let updates = 0;
  installPrisma({
    staffUser: {
      async findUnique() {
        return { id: 1, role: "sales_rep", isActive: true };
      },
    },
    demoSession: {
      async findUnique() {
        return { id: 7, status: "finalized", clientId: 2 };
      },
      async update() {
        updates++;
      },
    },
  });
  const { PATCH } = await import("../app/api/staff/demo-sessions/[id]/route");
  const response = await PATCH(
    staffRequest("http://localhost/api/staff/demo-sessions/7", "PATCH", {
      demoDate: "2026-11-11",
      notes: "Should remain locked",
    }),
    { params: Promise.resolve({ id: "7" }) },
  );
  assert.equal(response.status, 409);
  assert.equal(updates, 0);
});

test("historical unassigned fittings remain visibly unassigned and inactive owners are identified", () => {
  const initial = {
    firstName: "A",
    lastName: "Golfer",
    email: "",
    phone: "",
    demoDate: "2026-11-11T00:00:00.000Z",
    notes: "",
  };
  const unassigned = renderToStaticMarkup(
    createElement(SessionDetailsCard, {
      sessionId: 7,
      sessionStatus: "finalized",
      assignedStaffUser: null,
      activeStaffMembers: [{ id: 2, name: "Active Owner" }],
      initial,
    }),
  );
  assert.match(unassigned, /Unassigned/);
  assert.match(unassigned, /Active Owner/);

  const inactive = renderToStaticMarkup(
    createElement(SessionDetailsCard, {
      sessionId: 8,
      sessionStatus: "finalized",
      assignedStaffUser: { id: 3, name: "Former Owner", isActive: false },
      activeStaffMembers: [{ id: 2, name: "Active Owner" }],
      initial,
    }),
  );
  assert.match(inactive, /Former Owner \(Inactive\)/);
  assert.match(inactive, /Active Owner/);
});
