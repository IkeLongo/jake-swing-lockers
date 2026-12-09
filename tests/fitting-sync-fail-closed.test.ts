import assert from "node:assert/strict";
import { after, test } from "node:test";
import { NextRequest } from "next/server";
import { Prisma } from "../app/generated/prisma/client";
import { signStaffSessionToken } from "../lib/auth/session";
import { computeApprovalSignature, resolveBatchLocalIdentity, type GhlReviewSnapshot } from "../lib/imports/ghl-contact-approval";

test("legacy and staged entry points keep uncertain claims and release safe outcomes", async (t) => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  const originalFetch = globalThis.fetch;
  const keys = [
    "SESSION_SECRET", "GHL_SWINGLOCKER_LOCATION_ID", "GHL_SWINGLOCKER_PRIVATE_TOKEN",
    "GHL_SWINGLOCKER_PIPELINE_ID", "GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID",
    "GHL_CUSTOMER_CONTACT_SYNC_ENABLED",
    "GHL_FITTING_NOTE_AUTHOR_USER_ID",
    "APP_BASE_URL", "GHL_SWINGLOCKER_CF_SWING_LOCKER_URL", "NODE_ENV",
  ] as const;
  const env = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    SESSION_SECRET: "test-only-session-secret-at-least-32-characters",
    GHL_SWINGLOCKER_LOCATION_ID: "location",
    GHL_SWINGLOCKER_PRIVATE_TOKEN: "test-token",
    GHL_SWINGLOCKER_PIPELINE_ID: "pipeline",
    GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID: "stage",
    GHL_CUSTOMER_CONTACT_SYNC_ENABLED: "false",
    GHL_FITTING_NOTE_AUTHOR_USER_ID: "author",
    APP_BASE_URL: "https://app.example.test/",
    GHL_SWINGLOCKER_CF_SWING_LOCKER_URL: "locker-field",
  });
  after(() => {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      if (env[key] === undefined) delete process.env[key];
      else Reflect.set(process.env, key, env[key]);
    }
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
  });

  const client = {
    id: 3, firstName: "Ann", lastName: "Lee", email: "ann@example.test", phone: null,
    ghlContactId: "contact", ghlContactCreationState: null, syncState: null,
  };
  const session = {
    id: 7, clientId: 3, status: "finalized", lockerToken: "token", demoDate: new Date(),
    salesRep: null, currentClub: null, ghlOpportunityId: null as string | null,
    ghlSyncStatus: null as string | null, ghlSyncError: null as string | null,
    ghlSyncState: null as unknown, ghlLockerReadyTagAddedAt: null as Date | null,
    updatedAt: new Date(), clubTests: [],
    importBatches: [] as { id: number; status: string; createdAt: Date }[], client,
  };
  const snapshot: GhlReviewSnapshot = {
    v: 1, discoverySignature: "a".repeat(64), incomplete: false,
    candidates: [], acknowledgedDiscrepancies: [], acknowledgedCandidateIds: [],
  };
  const batch = {
    id: 1, parserMode: "trackman-result", status: "finalized", demoSessionId: 7,
    customerResolution: "existing", selectedGolfClientId: 3,
    proposedFirstName: null, proposedLastName: null, proposedEmail: null, proposedPhone: null,
    opportunityResolution: "existing", selectedGhlOpportunityId: "opp" as string | null,
    ghlContactDecision: "existing" as const, approvedGhlContactId: "contact",
    ghlContactApprovalSignature: "", ghlContactReviewSnapshot: snapshot,
    demoSession: session,
  };
  batch.ghlContactApprovalSignature = computeApprovalSignature({
    identity: resolveBatchLocalIdentity(batch, client)!, decision: "existing",
    approvedContactId: "contact", snapshot,
  });
  let failLegacyLoad = false;
  let failStagedLoad = false;
  let failSyncedOnce = false;
  let advanceCustomerVersion = false;
  let loseCustomerCompletion = false;
  let siblingState: unknown = null;
  let workerState: null | {
    workStatus: string; desiredVersion: number; syncedVersion: number;
    claimedVersion: number | null; claimToken: string | null; leaseExpiresAt: Date | null;
    creationAttemptId: null; creationAttemptVersion: null;
    creationAttemptStatus: null; creationAttemptedAt: null;
    retryDue: number | null; leaseValid: number | null;
    contactVerificationStatus?: string; verifiedGhlLocationId?: string;
  } = null;
  const fake = {
    async $transaction<T>(fn: (tx: object) => Promise<T>): Promise<T> { return fn(this); },
    staffUser: {
      async findUnique() {
        return { id: 1, role: "sales_rep", isActive: true };
      },
    },
    async $queryRaw(strings: TemplateStringsArray) {
      const query = strings.join("?");
      if (query.includes("FROM GolfClientSyncState")) {
        if (query.includes("WHERE workStatus")) {
          return workerState?.workStatus === "pending" ? [{ golfClientId: 3 }] : [];
        }
        return workerState ? [workerState] : [];
      }
      if (query.includes("SELECT id, ghlSyncState")) {
        return [
          { id: 7, ghlSyncState: structuredClone(session.ghlSyncState) },
          { id: 8, ghlSyncState: structuredClone(siblingState) },
        ];
      }
      return [{ id: 7 }];
    },
    async $executeRaw(strings: TemplateStringsArray, ...values: (string | number)[]) {
      const query = strings.join("?");
      assert.ok(workerState);
      if (query.includes("attemptCount = attemptCount + 1")) {
        Object.assign(workerState, {
          workStatus: "processing", claimToken: values[0],
          claimedVersion: workerState.desiredVersion, leaseExpiresAt: new Date(), leaseValid: 1,
        });
      } else if (query.includes("contactVerificationStatus = 'verified'")) {
        Object.assign(workerState, {
          contactVerificationStatus: "verified", verifiedGhlLocationId: values[0],
        });
      } else if (query.includes("SET syncedVersion")) {
        if (loseCustomerCompletion) return 0;
        Object.assign(workerState, {
          syncedVersion: workerState.claimedVersion,
          workStatus: workerState.desiredVersion > workerState.claimedVersion! ? "pending" : "synced",
          claimToken: null, claimedVersion: null, leaseExpiresAt: null, leaseValid: null,
        });
      } else if (query.includes("SET lastAttemptAt")) {
        return 1;
      } else {
        throw new Error(`Unexpected worker query: ${query}`);
      }
      return 1;
    },
    demoSession: {
      async findUniqueOrThrow() {
        return { ghlSyncState: structuredClone(session.ghlSyncState), ghlOpportunityId: session.ghlOpportunityId };
      },
      async findUnique(args: { select?: { clientId?: boolean } }) {
        if (args.select?.clientId) return { clientId: 3 };
        if (failLegacyLoad) throw new Error("local read failed");
        return session;
      },
      async update({ data }: { data: Record<string, unknown> }) {
        if (failSyncedOnce && data.ghlSyncStatus === "synced") {
          failSyncedOnce = false;
          throw new Error("sync completion failed");
        }
        Object.assign(session, data);
        if (data.ghlSyncState === Prisma.DbNull) session.ghlSyncState = null;
      },
      async findMany() {
        return workerState?.workStatus === "synced" &&
          workerState.contactVerificationStatus === "verified" &&
          session.ghlSyncStatus === "failed" && session.importBatches.length === 1
          ? [{ id: session.id, updatedAt: session.updatedAt, importBatches: [{ id: 1 }] }]
          : [];
      },
      async updateMany({ data }: { data: { updatedAt: Date } }) {
        session.updatedAt = data.updatedAt;
        return { count: 1 };
      },
    },
    golfClient: {
      async findMany() { return []; },
      async findUnique(args: { select?: { firstName?: boolean } }) {
        return args.select?.firstName ? client : { id: 3 };
      },
      async findUniqueOrThrow() { return client; },
      async update() {},
    },
    golfClientSyncState: {
      async findUniqueOrThrow() { return workerState; },
    },
    importBatch: {
      async findUnique({ select }: { select: { parserMode?: boolean } }) {
        if (select.parserMode && failStagedLoad) throw new Error("local read failed");
        return select.parserMode ? batch : { demoSessionId: 7 };
      },
    },
    ghlSyncEvent: { async create() {} },
  };
  Object.defineProperty(globalThis, "prisma", { configurable: true, writable: true, value: fake });
  let mode: "success" | "opportunity-timeout" | "opportunity-abort" | "opportunity-rejected" | "tag-timeout" | "contact-unavailable" = "success";
  let contactGate: Promise<void> | null = null;
  let contactStarted: (() => void) | null = null;
  const calls: string[] = [];
  const noteBodies: string[] = [];
  const fieldUpdates: { id: string; value: string }[][] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    const contact = { id: "contact", locationId: "location", firstName: "Ann", lastName: "Lee", email: "ann@example.test" };
    if (url.pathname === "/contacts/lookup") return Response.json({ contacts: [contact] });
    if (url.pathname === "/contacts/contact" && method === "GET") {
      if (mode === "contact-unavailable") return Response.json({ error: "unavailable" }, { status: 503 });
      if (advanceCustomerVersion) {
        assert.ok(workerState);
        workerState.desiredVersion++;
        advanceCustomerVersion = false;
      }
      contactStarted?.();
      if (contactGate) await contactGate;
      return Response.json({ contact });
    }
    if (url.pathname === "/contacts/contact" && method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { customFields?: { id: string; value: string }[] };
      if (body.customFields) fieldUpdates.push(body.customFields);
      return Response.json({ contact });
    }
    if (url.pathname === "/opportunities/opp" && method === "GET") {
      return Response.json({
        opportunity: {
          id: "opp",
          contactId: "contact",
          locationId: "location",
          pipelineId: "pipeline",
          pipelineStageId: "stage",
          status: "open",
        },
      });
    }
    if (url.pathname === "/opportunities/" && method === "POST") {
      if (mode === "opportunity-timeout") throw new Error("response timed out");
      if (mode === "opportunity-abort") {
        assert.ok(init?.signal);
        await new Promise<void>((_resolve, reject) => {
          const keepAlive = setTimeout(() => reject(new Error("abort signal did not fire")), 1000);
          init.signal!.addEventListener("abort", () => {
            clearTimeout(keepAlive);
            reject(new Error("request timed out"));
          }, { once: true });
        });
      }
      if (mode === "opportunity-rejected") return Response.json({ error: "rejected" }, { status: 400 });
      return Response.json({ opportunity: { id: "opp" } });
    }
    if (url.pathname === "/contacts/contact/tags" && method === "POST") {
      if (mode === "tag-timeout") throw new Error("response timed out");
      return Response.json({});
    }
    if (url.pathname === "/notes/" && method === "POST") {
      noteBodies.push((JSON.parse(String(init?.body)) as { body: string }).body);
      return Response.json({ note: { id: "note" } });
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`);
  };

  const { syncGolfDemoToGHL } = await import("../lib/ghl/syncGolfDemo");
  const { POST } = await import("../app/api/staff/imports/[id]/crm-sync/route");
  const token = signStaffSessionToken({ staffUserId: 1, expiresAt: Date.now() + 60_000 });
  const request = () => new NextRequest("http://localhost/api/staff/imports/1/crm-sync", {
    method: "POST", headers: { cookie: `staff_session=${token}` },
  });
  const runStaged = () => POST(request(), { params: Promise.resolve({ id: "1" }) });
  const reset = () => {
    session.ghlSyncState = null;
    session.ghlSyncStatus = null;
    session.ghlSyncError = null;
    session.ghlOpportunityId = null;
    session.ghlLockerReadyTagAddedAt = null;
    calls.length = 0;
    noteBodies.length = 0;
    fieldUpdates.length = 0;
  };

  reset();
  Object.assign(process.env, { NODE_ENV: "production", APP_BASE_URL: "http://localhost:3000" });
  const badLegacyUrl = await syncGolfDemoToGHL(7);
  assert.equal(badLegacyUrl.success, false);
  assert.match(badLegacyUrl.error ?? "", /APP_BASE_URL/);
  assert.equal(calls.length, 0);
  reset();
  session.ghlOpportunityId = "opp";
  const badStagedUrl = await runStaged();
  assert.match((await badStagedUrl.json()).error, /APP_BASE_URL/);
  assert.equal(calls.length, 0);
  if (env.NODE_ENV === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
  else Object.assign(process.env, { NODE_ENV: env.NODE_ENV });
  process.env.APP_BASE_URL = "https://app.example.test/";

  for (const marker of [
    { fittingClaim: { token: "interrupted" } },
    { contact: { status: "creating" } },
    { opportunity: { status: "creating" } },
  ]) {
    reset();
    session.ghlSyncState = { version: 1, ...marker };
    assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, true);
    const blocked = await runStaged();
    assert.equal(blocked.status, 409);
    const body = await blocked.json();
    assert.equal(body.status, "failed");
    assert.equal(body.code, "sync-needs-reconciliation");
    assert.equal(body.retryable, false);
    assert.match(body.error, /staff review/i);
    assert.equal(calls.length, 0);
  }

  reset();
  siblingState = { version: 1, fittingClaim: { token: "prior-uncertain-contact" } };
  assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, true);
  assert.equal((await runStaged()).status, 409);
  assert.equal(calls.length, 0);
  siblingState = null;

  reset();
  Object.assign(client, { ghlContactCreationState: { status: "creating" } });
  assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, true);
  assert.equal(calls.length, 0);
  Object.assign(client, { ghlContactCreationState: null });
  reset();
  session.ghlOpportunityId = "opp";
  Object.assign(client, { syncState: { desiredVersion: 1, creationAttemptStatus: "unknown" } });
  const customerBlocked = await runStaged();
  assert.equal((await customerBlocked.json()).code, "creation-needs-reconciliation");
  assert.equal(calls.length, 0);
  Object.assign(client, { syncState: null });

  reset();
  failLegacyLoad = true;
  assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, undefined);
  assert.equal(session.ghlSyncState, null);
  failLegacyLoad = false;
  failStagedLoad = true;
  assert.equal((await runStaged()).status, 503);
  assert.equal(session.ghlSyncState, null);
  assert.equal(calls.length, 0);
  failStagedLoad = false;

  reset();
  Object.assign(client, { ghlContactId: null });
  const unlinked = await syncGolfDemoToGHL(7);
  assert.equal(unlinked.success, false);
  assert.match(unlinked.error!, /no saved GHL contact/i);
  assert.equal(session.ghlSyncState, null);
  assert.equal(calls.length, 0);
  Object.assign(client, { ghlContactId: "contact" });

  reset();
  client.email = "invalid";
  const invalid = await syncGolfDemoToGHL(7);
  assert.equal(invalid.success, false);
  assert.equal(invalid.requiresReconciliation, undefined);
  assert.equal(session.ghlSyncState, null);
  assert.equal(calls.length, 0);
  client.email = "ann@example.test";

  reset();
  delete process.env.GHL_SWINGLOCKER_PIPELINE_ID;
  const missingConfig = await syncGolfDemoToGHL(7);
  assert.equal(missingConfig.success, false);
  assert.equal(missingConfig.requiresReconciliation, undefined);
  assert.equal(session.ghlSyncState, null);
  assert.equal(calls.some((call) => call === "POST /opportunities/"), false);
  process.env.GHL_SWINGLOCKER_PIPELINE_ID = "pipeline";

  reset();
  delete process.env.GHL_FITTING_NOTE_AUTHOR_USER_ID;
  assert.equal((await syncGolfDemoToGHL(7)).success, false);
  assert.equal(calls.length, 0);
  reset();
  session.ghlOpportunityId = "opp";
  assert.equal((await (await runStaged()).json()).status, "failed");
  assert.equal(calls.length, 0);
  process.env.GHL_FITTING_NOTE_AUTHOR_USER_ID = "author";

  reset();
  mode = "opportunity-rejected";
  assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, undefined);
  assert.equal(session.ghlSyncState, null);

  reset();
  mode = "opportunity-timeout";
  assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, true);
  assert.ok(session.ghlSyncState);
  assert.equal((await syncGolfDemoToGHL(7)).requiresReconciliation, true);
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 1);

  reset();
  mode = "success";
  session.importBatches = [{ id: 55, status: "finalized", createdAt: new Date("2026-05-09T15:00:00Z") }];
  assert.equal((await syncGolfDemoToGHL(7)).success, true);
  assert.ok(fieldUpdates.some((fields) => fields.some((field) =>
    field.id === "locker-field" && field.value === "https://app.example.test/swing-locker/token"
  )));
  assert.deepEqual(session.ghlSyncState, { version: 1, fittingNote: { status: "created", opportunityId: "opp", noteId: "note" } });
  assert.match(noteBodies[0], /Upload Date: 2026-05-09/);
  assert.match(noteBodies[0], /\/staff\/imports\/55\/map/);
  session.importBatches = [];

  reset();
  session.ghlOpportunityId = "opp";
  mode = "tag-timeout";
  const timeout = await runStaged();
  const timeoutBody = await timeout.json();
  assert.equal(timeoutBody.code, "sync-needs-reconciliation");
  assert.equal(timeoutBody.retryable, false);
  assert.ok(session.ghlSyncState);
  assert.equal((await runStaged()).status, 409);
  assert.equal(calls.filter((call) => call === "POST /contacts/contact/tags").length, 1);

  reset();
  session.ghlOpportunityId = "opp";
  mode = "success";
  const success = await runStaged();
  assert.equal(success.status, 200);
  assert.equal((await success.json()).status, "synced");
  assert.ok(fieldUpdates.some((fields) => fields.some((field) =>
    field.id === "locker-field" && field.value === "https://app.example.test/swing-locker/token"
  )));
  assert.deepEqual(session.ghlSyncState, { version: 1, fittingNote: { status: "created", opportunityId: "opp", noteId: "note" } });

  reset();
  session.ghlOpportunityId = "opp";
  failSyncedOnce = true;
  const failedAfterNote = await runStaged();
  assert.equal((await failedAfterNote.json()).retryable, true);
  assert.equal(calls.filter((call) => call === "POST /notes/").length, 1);
  assert.equal((await (await runStaged()).json()).status, "synced");
  assert.equal(calls.filter((call) => call === "POST /notes/").length, 1);

  reset();
  process.env.GHL_CUSTOMER_CONTACT_SYNC_ENABLED = "true";
  workerState = {
    workStatus: "synced", desiredVersion: 1, syncedVersion: 1,
    claimedVersion: null, claimToken: null, leaseExpiresAt: null,
    creationAttemptId: null, creationAttemptVersion: null,
    creationAttemptStatus: null, creationAttemptedAt: null,
    retryDue: null, leaseValid: null,
  };
  Object.assign(client, { syncState: workerState });
  assert.equal((await syncGolfDemoToGHL(7)).success, true);
  assert.deepEqual(session.ghlSyncState, { version: 1, fittingNote: { status: "created", opportunityId: "opp", noteId: "note" } });

  const { db } = await import("../lib/db");
  const { runClaimedStagedFittingSync } = await import("../lib/ghl/runClaimedStagedFittingSync");
  const { runPendingFittingSyncBatch } = await import("../lib/ghl/runPendingFittingSyncBatch");
  const { runCustomerContactSyncBatch } = await import("../lib/ghl/runCustomerContactSyncBatch");
  const { processCustomerContactSync } = await import("../lib/ghl/customerContactSyncProcessor");
  const recover = () => runClaimedStagedFittingSync(db, 1, 7, { recovery: true, requestTimeoutMs: 5_000 });
  Object.assign(workerState, {
    contactVerificationStatus: "verified", verifiedGhlLocationId: "location",
  });

  const existingNote = { status: "created", opportunityId: "opp", noteId: "note" };
  await t.test("a not-yet-due customer retry releases the fitting claim without a remote write", async () => {
    reset();
    session.ghlSyncState = { version: 1, fittingNote: existingNote };
    session.ghlOpportunityId = "opp";
    Object.assign(workerState, {
      workStatus: "retryable_failed", retryDue: 0, desiredVersion: 1, syncedVersion: 0,
    });
    const result = await syncGolfDemoToGHL(7);
    assert.equal(result.error, "Customer contact sync is unavailable.");
    assert.equal(result.requiresReconciliation, undefined);
    assert.deepEqual(session.ghlSyncState, { version: 1, fittingNote: existingNote });
    assert.equal(calls.length, 0);
  });
  await t.test("a no-write customer deferral releases the fitting for automatic recovery", async () => {
    reset();
    session.ghlSyncState = { version: 1, fittingNote: existingNote };
    session.ghlOpportunityId = "opp";
    session.ghlLockerReadyTagAddedAt = new Date();
    session.importBatches = [{ id: 1, status: "finalized", createdAt: new Date() }];
    Object.assign(workerState, {
      workStatus: "pending", desiredVersion: 1, syncedVersion: 0,
      contactVerificationStatus: "unverified", verifiedGhlLocationId: undefined,
    });
    advanceCustomerVersion = true;
    const deferred = await syncGolfDemoToGHL(7);
    assert.equal(deferred.error, "Customer contact sync is unavailable.");
    assert.equal(deferred.requiresReconciliation, undefined);
    assert.equal(workerState.workStatus, "pending");
    assert.equal(workerState.desiredVersion, 2);
    assert.deepEqual(session.ghlSyncState, { version: 1, fittingNote: existingNote });
    assert.equal(calls.some((call) => call.startsWith("PUT ") || call.startsWith("POST ")), false);

    const customerRecovery = await runCustomerContactSyncBatch(1);
    assert.equal(customerRecovery.summary.succeeded, 1);
    assert.equal(workerState.workStatus, "synced");
    assert.equal(workerState.syncedVersion, 2);
    assert.equal(workerState.contactVerificationStatus, "verified");
    const fittingRecovery = await runPendingFittingSyncBatch({ stopStartingAfterMs: 1000 });
    assert.equal(fittingRecovery.succeeded, 1);
    assert.equal(session.ghlSyncStatus, "synced");
    assert.equal(client.ghlContactId, "contact");
    assert.equal(session.ghlOpportunityId, "opp");
    assert.deepEqual(session.ghlSyncState, { version: 1, fittingNote: existingNote });
    assert.equal(calls.filter((call) => call.startsWith("POST ")).length, 0);
  });
  await t.test("an unavailable customer result after a remote write retains the fitting claim", async () => {
    reset();
    session.ghlSyncState = { version: 1, fittingNote: existingNote };
    session.ghlOpportunityId = "opp";
    Object.assign(workerState, {
      workStatus: "pending", desiredVersion: 1, syncedVersion: 0,
      claimedVersion: null, claimToken: null, leaseExpiresAt: null, leaseValid: null,
    });
    loseCustomerCompletion = true;
    const lostClaim = await syncGolfDemoToGHL(7);
    assert.equal(lostClaim.requiresReconciliation, true);
    assert.equal(calls.filter((call) => call === "PUT /contacts/contact").length, 1);
    assert.ok((session.ghlSyncState as { fittingClaim?: unknown }).fittingClaim);
    const blockedCustomer = await processCustomerContactSync(3);
    assert.equal(blockedCustomer.status, "unavailable");
    if (blockedCustomer.status === "unavailable") assert.match(blockedCustomer.message!, /fitting sync/i);
    assert.equal((await recover()).status, "blocked");
    assert.equal(calls.filter((call) => call.startsWith("POST ")).length, 0);
  });
  loseCustomerCompletion = false;
  Object.assign(workerState, {
    workStatus: "synced", desiredVersion: 1, syncedVersion: 1,
    claimedVersion: null, claimToken: null, leaseExpiresAt: null, leaseValid: null,
    contactVerificationStatus: "verified", verifiedGhlLocationId: "location",
  });
  session.importBatches = [];

  reset();
  Object.assign(client, { ghlContactId: null });
  assert.equal((await recover()).status, "skipped");
  assert.equal(calls.length, 0);
  assert.equal(session.ghlSyncState, null);
  Object.assign(client, { ghlContactId: "contact" });
  session.ghlOpportunityId = "opp";
  const existing = await runPendingFittingSyncBatch({ stopStartingAfterMs: 1000 }, {
    async listCandidates() { return [{ id: 7, updatedAt: new Date(), importBatches: [{ id: 1 }] }]; },
    async rotate() { return true; },
    async sync() { return recover(); },
  });
  assert.equal(existing.succeeded, 1);
  assert.equal(calls.filter((call) => call === "GET /opportunities/opp").length, 1);
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 0);

  reset();
  batch.opportunityResolution = "new";
  batch.selectedGhlOpportunityId = null;
  const created = await recover();
  assert.ok(created.status === "result" && created.result.ok);
  assert.equal(session.ghlOpportunityId, "opp");
  assert.equal((await recover()).status, "skipped");
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 1);

  reset();
  mode = "opportunity-timeout";
  const uncertain = await recover();
  assert.ok(uncertain.status === "result" && !uncertain.result.ok &&
    uncertain.result.status === "failed" && !uncertain.result.retryable);
  assert.equal((await recover()).status, "blocked");
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 1);

  reset();
  mode = "opportunity-abort";
  const aborted = await runClaimedStagedFittingSync(db, 1, 7, { recovery: true, requestTimeoutMs: 20 });
  assert.ok(aborted.status === "result" && !aborted.result.ok &&
    aborted.result.status === "failed" && !aborted.result.retryable);
  assert.equal((await recover()).status, "blocked");
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 1);

  reset();
  mode = "contact-unavailable";
  const temporary = await recover();
  assert.ok(temporary.status === "result" && !temporary.result.ok &&
    temporary.result.status === "failed" && temporary.result.retryable);
  assert.equal(session.ghlSyncState, null);
  mode = "success";
  assert.ok((await recover()).status === "result");
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 1);

  reset();
  let releaseContact!: () => void;
  let signalStarted!: () => void;
  contactGate = new Promise<void>((resolve) => { releaseContact = resolve; });
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  contactStarted = signalStarted;
  const firstRecovery = recover();
  await started;
  assert.equal((await recover()).status, "blocked");
  releaseContact();
  assert.ok((await firstRecovery).status === "result");
  contactGate = null;
  contactStarted = null;
  assert.equal(calls.filter((call) => call === "POST /opportunities/").length, 1);
});
