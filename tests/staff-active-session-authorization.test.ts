import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { after, test } from "node:test";
import { NextRequest } from "next/server";
import { NextFetchEvent } from "next/dist/server/web/spec-extension/fetch-event";
import { signStaffSessionToken } from "../lib/auth/session";

const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
const originalSecret = process.env.SESSION_SECRET;
const originalNodeEnv = process.env.NODE_ENV;
const originalDebugSecret = process.env.DEBUG_SETUP_SECRET;

let staffRecord: { id: number; role: "admin" | "sales_rep"; isActive: boolean } | null = {
  id: 1,
  role: "sales_rep",
  isActive: true,
};
let staffReads = 0;
const fakeDb = {
  staffUser: {
    async findUnique(args: {
      where: { id: number };
      select: { id: true; role: true; isActive: true };
    }) {
      staffReads++;
      assert.equal(args.where.id, 1);
      assert.deepEqual(args.select, { id: true, role: true, isActive: true });
      return staffRecord;
    },
  },
};

Object.defineProperty(globalThis, "prisma", {
  configurable: true,
  writable: true,
  value: fakeDb,
});
process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";

const nextHeaders: typeof import("next/headers") = createRequire(
  resolve("tests", "staff-active-session-authorization.test.ts"),
)("next/headers");

const payload = { staffUserId: 1, expiresAt: Date.now() + 60_000 };
const token = signStaffSessionToken(payload);
const requestWithToken = (url = "http://localhost/api/staff") =>
  new NextRequest(url, { headers: { cookie: `staff_session=${token}` } });

after(() => {
  if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
  else Reflect.deleteProperty(globalThis, "prisma");
  if (originalSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = originalSecret;
  if (originalNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
  else Reflect.set(process.env, "NODE_ENV", originalNodeEnv);
  if (originalDebugSecret === undefined) delete process.env.DEBUG_SETUP_SECRET;
  else process.env.DEBUG_SETUP_SECRET = originalDebugSecret;
});

test("staff API sessions require a current active staff account", async () => {
  const {
    getActiveStaffSessionFromRequest,
    getStaffSessionFromRequest,
  } = await import("../lib/auth/requireStaffSession");

  staffRecord = { id: 1, role: "sales_rep", isActive: true };
  assert.deepEqual(await getStaffSessionFromRequest(requestWithToken()), payload);
  assert.deepEqual(
    await getActiveStaffSessionFromRequest(requestWithToken()),
    {
      valid: true,
      payload,
      staffUserId: 1,
      role: "sales_rep",
    },
  );
  assert.equal(staffReads, 2);

  staffRecord = { id: 1, role: "sales_rep", isActive: false };
  assert.equal(await getStaffSessionFromRequest(requestWithToken()), null);
  assert.deepEqual(
    await getActiveStaffSessionFromRequest(requestWithToken()),
    { valid: false, reason: "inactive" },
  );

  staffRecord = null;
  assert.equal(await getStaffSessionFromRequest(requestWithToken()), null);
});

test("admin authorization preserves active and role checks", async () => {
  const { requireAdminStaffSession } = await import(
    "../lib/auth/requireAdminStaffSession"
  );
  const request = requestWithToken();

  staffRecord = { id: 1, role: "admin", isActive: true };
  assert.deepEqual(await requireAdminStaffSession(request), {
    valid: true,
    staffUserId: 1,
  });

  staffRecord = { id: 1, role: "sales_rep", isActive: true };
  assert.deepEqual(await requireAdminStaffSession(request), {
    valid: false,
    reason: "not_admin",
  });

  staffRecord = { id: 1, role: "admin", isActive: false };
  assert.deepEqual(await requireAdminStaffSession(request), {
    valid: false,
    reason: "inactive",
  });
});

test("inactive staff are redirected from protected pages without a login loop", async (t) => {
  t.mock.method(nextHeaders, "cookies", async () => ({
    get(name: string) {
      assert.equal(name, "staff_session");
      return { value: token };
    },
  }));
  staffRecord = { id: 1, role: "sales_rep", isActive: false };

  const { default: StaffProtectedLayout } = await import(
    "../app/staff/(protected)/layout"
  );
  await assert.rejects(
    StaffProtectedLayout({ children: null }),
    (error: unknown) => {
      if (
        !(error instanceof Error) ||
        !("digest" in error) ||
        typeof error.digest !== "string"
      ) {
        return false;
      }
      assert.match(error.digest, /\/staff\/login\?inactive=1/);
      return true;
    },
  );

  const { proxy } = await import("../proxy");
  const inactiveLoginRequest = requestWithToken(
    "http://localhost/staff/login?inactive=1",
  );
  const response = await proxy(
    inactiveLoginRequest,
    new NextFetchEvent({
      request: inactiveLoginRequest,
      page: "/staff/login",
      context: undefined,
    }),
  );
  assert.ok(response);
  assert.equal(response.headers.get("x-middleware-next"), "1");
});

test("GHL debug endpoints are unavailable in production before external work", async (t) => {
  Reflect.set(process.env, "NODE_ENV", "production");
  let fetchCalls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCalls++;
    throw new Error("Production debug routes must not make external requests");
  });

  const [customFields, pipelineStages, syncDemo] = await Promise.all([
    import("../app/api/debug/ghl/custom-fields/route"),
    import("../app/api/debug/ghl/pipeline-stages/route"),
    import("../app/api/debug/ghl/sync-demo/route"),
  ]);
  const customFieldsResponse = await customFields.GET(
    new NextRequest("http://localhost/api/debug/ghl/custom-fields"),
  );
  const pipelineStagesResponse = await pipelineStages.GET(
    new NextRequest("http://localhost/api/debug/ghl/pipeline-stages"),
  );
  const syncDemoResponse = await syncDemo.POST(
    new NextRequest("http://localhost/api/debug/ghl/sync-demo", {
      method: "POST",
      body: "invalid json",
    }),
  );

  assert.deepEqual(
    [
      customFieldsResponse.status,
      pipelineStagesResponse.status,
      syncDemoResponse.status,
    ],
    [404, 404, 404],
  );
  assert.equal(fetchCalls, 0);
});

test("GHL debug endpoints retain their development secret checks", async () => {
  Reflect.set(process.env, "NODE_ENV", "development");
  process.env.DEBUG_SETUP_SECRET = "test-only-debug-secret";

  const [customFields, pipelineStages, syncDemo] = await Promise.all([
    import("../app/api/debug/ghl/custom-fields/route"),
    import("../app/api/debug/ghl/pipeline-stages/route"),
    import("../app/api/debug/ghl/sync-demo/route"),
  ]);
  const customFieldsResponse = await customFields.GET(
    new NextRequest("http://localhost/api/debug/ghl/custom-fields?secret=wrong"),
  );
  const pipelineStagesResponse = await pipelineStages.GET(
    new NextRequest("http://localhost/api/debug/ghl/pipeline-stages?secret=wrong"),
  );
  const syncDemoResponse = await syncDemo.POST(
    new NextRequest("http://localhost/api/debug/ghl/sync-demo?secret=wrong", {
      method: "POST",
    }),
  );

  assert.deepEqual(
    [
      customFieldsResponse.status,
      pipelineStagesResponse.status,
      syncDemoResponse.status,
    ],
    [401, 401, 401],
  );
});
