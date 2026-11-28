import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { signStaffSessionToken } from "../lib/auth/session";
import LockerFirstViewTracker from "../app/swing-locker/dashboard/sessions/[id]/_components/LockerFirstViewTracker";
import { signSwingLockerSessionToken } from "../lib/auth/swing-locker-session";

test("server rendering for prefetched fitting UI does not send a view request", (t) => {
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests += 1;
    return new Response(null, { status: 204 });
  });

  renderToStaticMarkup(
    createElement(LockerFirstViewTracker, { sessionId: 11 }),
  );
  assert.equal(requests, 0);
});

test("customer first-view endpoint enforces ownership and records each fitting once", async (t) => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  const originalSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";
  const sessions = new Map([
    [11, {
      clientId: 7,
      status: "finalized",
      lockerFirstViewedAt: null as Date | null,
      opportunityId: "shared-opportunity",
    }],
    [12, {
      clientId: 7,
      status: "finalized",
      lockerFirstViewedAt: null as Date | null,
      opportunityId: "shared-opportunity",
    }],
    [13, {
      clientId: 7,
      status: "uploaded",
      lockerFirstViewedAt: null as Date | null,
      opportunityId: "shared-opportunity",
    }],
  ]);
  let updateCalls = 0;
  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: {
      demoSession: {
        async updateMany({
          where,
          data,
        }: {
          where: {
            id: number;
            clientId: number;
            status: "finalized";
            lockerFirstViewedAt: null;
          };
          data: { lockerFirstViewedAt: Date };
        }) {
          updateCalls += 1;
          const record = sessions.get(where.id);
          if (
            !record ||
            record.clientId !== where.clientId ||
            record.status !== where.status ||
            record.lockerFirstViewedAt !== where.lockerFirstViewedAt
          ) {
            return { count: 0 };
          }
          record.lockerFirstViewedAt = data.lockerFirstViewedAt;
          return { count: 1 };
        },
      },
    },
  });
  t.after(() => {
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
    if (originalSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSecret;
  });

  const { POST } = await import(
    "../app/api/swing-locker/sessions/[id]/view/route"
  );
  const tokenFor = (golfClientId: number) =>
    signSwingLockerSessionToken({
      golfClientId,
      expiresAt: Date.now() + 60_000,
    });
  const request = (sessionId: number, golfClientId?: number) =>
    new NextRequest(
      `http://localhost/api/swing-locker/sessions/${sessionId}/view`,
      {
        method: "POST",
        headers: golfClientId === undefined
          ? {}
          : {
              cookie: `swing_locker_session=${tokenFor(golfClientId)}`,
            },
      },
    );
  const call = (sessionId: number, golfClientId?: number) =>
    POST(request(sessionId, golfClientId), {
      params: Promise.resolve({ id: String(sessionId) }),
    });

  assert.equal((await call(11)).status, 401);
  assert.equal(updateCalls, 0);
  const staffToken = signStaffSessionToken({
    staffUserId: 1,
    expiresAt: Date.now() + 60_000,
  });
  const staffPreviewRequest = new NextRequest(
    "http://localhost/api/swing-locker/sessions/11/view",
    {
      method: "POST",
      headers: { cookie: `staff_session=${staffToken}` },
    },
  );
  assert.equal(
    (await POST(staffPreviewRequest, {
      params: Promise.resolve({ id: "11" }),
    })).status,
    401,
  );
  assert.equal(updateCalls, 0);
  assert.equal((await call(11, 8)).status, 204);
  assert.equal(sessions.get(11)?.lockerFirstViewedAt, null);
  assert.equal((await call(13, 7)).status, 204);
  assert.equal(sessions.get(13)?.lockerFirstViewedAt, null);

  assert.equal((await call(11, 7)).status, 204);
  const firstView = sessions.get(11)?.lockerFirstViewedAt;
  assert.ok(firstView instanceof Date);
  assert.equal((await call(11, 7)).status, 204);
  assert.equal(sessions.get(11)?.lockerFirstViewedAt, firstView);
  assert.equal(sessions.get(12)?.lockerFirstViewedAt, null);

  assert.equal((await call(12, 7)).status, 204);
  assert.ok(sessions.get(12)?.lockerFirstViewedAt instanceof Date);
  assert.equal(sessions.get(11)?.lockerFirstViewedAt, firstView);
});
