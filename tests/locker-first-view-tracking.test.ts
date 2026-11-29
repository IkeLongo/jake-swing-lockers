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
  const environment = [
    "SESSION_SECRET",
    "GHL_SWINGLOCKER_PRIVATE_TOKEN",
    "GHL_SWINGLOCKER_LOCATION_ID",
    "GHL_SWINGLOCKER_PIPELINE_ID",
    "GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID",
    "GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID",
    "GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID",
  ] as const;
  const originalEnvironment = new Map(
    environment.map((key) => [key, process.env[key]] as const)
  );
  process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";
  process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN = "test-token";
  process.env.GHL_SWINGLOCKER_LOCATION_ID = "test-location";
  process.env.GHL_SWINGLOCKER_PIPELINE_ID = "test-pipeline";
  process.env.GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID = "demo";
  process.env.GHL_SWINGLOCKER_STAGE_SWING_LOCKER_SENT_ID = "sent";
  process.env.GHL_SWINGLOCKER_STAGE_LOCKER_OPENED_ID = "opened";
  const sessions = new Map([
    [11, {
      clientId: 7,
      status: "finalized",
      lockerFirstViewedAt: null as Date | null,
      ghlOpportunityId: "shared-opportunity",
      contactId: "contact-7",
    }],
    [12, {
      clientId: 7,
      status: "finalized",
      lockerFirstViewedAt: null as Date | null,
      ghlOpportunityId: "shared-opportunity",
      contactId: "contact-7",
    }],
    [13, {
      clientId: 7,
      status: "uploaded",
      lockerFirstViewedAt: null as Date | null,
      ghlOpportunityId: "shared-opportunity",
      contactId: "contact-7",
    }],
    [14, {
      clientId: 7,
      status: "finalized",
      lockerFirstViewedAt: null as Date | null,
      ghlOpportunityId: "other-opportunity",
      contactId: "contact-7",
    }],
    [15, {
      clientId: 7,
      status: "finalized",
      lockerFirstViewedAt: null as Date | null,
      ghlOpportunityId: "retry-opportunity",
      contactId: "contact-7",
    }],
  ]);
  const opportunities = new Map([
    ["shared-opportunity", {
      id: "shared-opportunity",
      name: "Shared",
      pipelineId: "test-pipeline",
      pipelineStageId: "demo",
      contactId: "contact-7",
      locationId: "test-location",
      status: "open",
    }],
    ["other-opportunity", {
      id: "other-opportunity",
      name: "Other",
      pipelineId: "test-pipeline",
      pipelineStageId: "demo",
      contactId: "contact-7",
      locationId: "test-location",
      status: "open",
    }],
    ["retry-opportunity", {
      id: "retry-opportunity",
      name: "Retry",
      pipelineId: "test-pipeline",
      pipelineStageId: "demo",
      contactId: "contact-7",
      locationId: "test-location",
      status: "open",
    }],
  ]);
  const events: {
    id: number;
    demoSessionId: number;
    eventType: string;
    status: string;
    message: string;
    createdAt: Date;
  }[] = [];
  let eventId = 0;
  let updateCalls = 0;
  let failNextOpportunityRead = false;
  const originalFetch = globalThis.fetch;
  const fetchCalls: { method: string; opportunityId: string }[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    const opportunityId = url.pathname.split("/").pop() ?? "";
    const method = init?.method ?? "GET";
    fetchCalls.push({ method, opportunityId });
    const opportunity = opportunities.get(opportunityId);
    if (!opportunity) return Response.json({}, { status: 404 });
    if (method === "GET") {
      if (failNextOpportunityRead) {
        failNextOpportunityRead = false;
        return Response.json({ message: "temporary GHL failure" }, { status: 503 });
      }
      return Response.json({ opportunity });
    }
    if (method === "PUT") {
      Object.assign(opportunity, JSON.parse(String(init?.body)) as object);
      return Response.json({ opportunity });
    }
    return Response.json({}, { status: 405 });
  }) as typeof fetch;
  const fakePrisma = {
    async $transaction<T>(callback: (tx: never) => Promise<T>): Promise<T> {
      return callback(fakePrisma as never);
    },
    async $queryRaw(
      strings: TemplateStringsArray,
      ...values: unknown[]
    ) {
      const sql = strings.join("?");
      if (sql.includes("FROM DemoSession")) {
        return [...sessions.entries()]
          .filter(([, record]) => record.ghlOpportunityId === values[0])
          .map(([id]) => ({ id }));
      }
      if (sql.includes("FROM GhlSyncEvent")) {
        const prefix = String(values[0]).replace(/%$/, "");
        return events
          .filter((event) =>
            event.eventType.startsWith(prefix) &&
            event.status === "pending" &&
            JSON.parse(event.message).opportunityId === values[1]
          )
          .map(({ id, message, createdAt }) => ({ id, message, createdAt }));
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    demoSession: {
      async findFirst({
        where,
      }: {
        where: { id: number; clientId: number; status: string };
      }) {
        const record = sessions.get(where.id);
        if (
          !record ||
          record.clientId !== where.clientId ||
          record.status !== where.status
        ) return null;
        return {
          id: where.id,
          ghlOpportunityId: record.ghlOpportunityId,
          lockerFirstViewedAt: record.lockerFirstViewedAt,
          status: record.status,
          client: { ghlContactId: record.contactId },
        };
      },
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
    ghlSyncEvent: {
      async findFirst({
        where,
      }: {
        where: { demoSessionId: number; eventType: string };
      }) {
        const event = events
          .filter(
            (item) =>
              item.demoSessionId === where.demoSessionId &&
              item.eventType === where.eventType
          )
          .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())[0];
        return event
          ? { status: event.status, createdAt: event.createdAt }
          : null;
      },
      async create({ data }: { data: Omit<(typeof events)[number], "id" | "createdAt"> }) {
        const event = {
          ...data,
          id: ++eventId,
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
      async updateMany({
        where,
        data,
      }: {
        where: { id: number; status: string; eventType: { startsWith: string } };
        data: { status: string; message: string };
      }) {
        const event = events.find(
          (item) =>
            item.id === where.id &&
            item.status === where.status &&
            item.eventType.startsWith(where.eventType.startsWith)
        );
        if (!event) return { count: 0 };
        Object.assign(event, data);
        return { count: 1 };
      },
    },
  };
  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: fakePrisma,
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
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
  assert.equal(opportunities.get("shared-opportunity")?.pipelineStageId, "opened");
  assert.equal(
    fetchCalls.filter((request) => request.method === "PUT").length,
    1
  );
  assert.equal((await call(11, 7)).status, 204);
  assert.equal(sessions.get(11)?.lockerFirstViewedAt, firstView);
  assert.equal(sessions.get(12)?.lockerFirstViewedAt, null);
  assert.equal(fetchCalls.length, 2);

  assert.equal((await call(12, 7)).status, 204);
  assert.ok(sessions.get(12)?.lockerFirstViewedAt instanceof Date);
  assert.equal(sessions.get(11)?.lockerFirstViewedAt, firstView);
  assert.equal(fetchCalls.filter((request) => request.method === "PUT").length, 1);

  assert.equal((await call(14, 7)).status, 204);
  assert.equal(opportunities.get("other-opportunity")?.pipelineStageId, "opened");
  assert.equal(opportunities.get("shared-opportunity")?.pipelineStageId, "opened");
  failNextOpportunityRead = true;
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await call(15, 7)).status, 204);
    assert.ok(sessions.get(15)?.lockerFirstViewedAt instanceof Date);
    assert.equal(opportunities.get("retry-opportunity")?.pipelineStageId, "demo");
    const failedViewEvent = events.find(
      (event) =>
        event.demoSessionId === 15 &&
        event.eventType.endsWith("fitting-viewed")
    );
    assert.equal(failedViewEvent?.status, "error");

    failedViewEvent!.createdAt = new Date(Date.now() - 61_000);
    assert.equal((await call(15, 7)).status, 204);
    assert.equal(opportunities.get("retry-opportunity")?.pipelineStageId, "opened");
    assert.equal(
      events.filter(
        (event) =>
          event.demoSessionId === 15 &&
          event.eventType.endsWith("fitting-viewed")
      ).at(-1)?.status,
      "success"
    );
  } finally {
    console.warn = originalWarn;
  }
});
