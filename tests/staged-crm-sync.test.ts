import assert from "node:assert/strict";
import { test } from "node:test";
import {
  syncStagedFittingToGHL,
  CreationNeedsReconciliationError,
  type StagedSyncBatch,
  type StagedSyncDeps,
  type SyncOpportunityValidation,
} from "../lib/ghl/syncStagedFitting";
import { ContactNeedsReviewError } from "../lib/ghl/resolveStagedContact";
import { GhlApiError } from "../lib/ghl/client";
import {
  computeApprovalSignature,
  resolveBatchLocalIdentity,
  type GhlReviewSnapshot,
} from "../lib/imports/ghl-contact-approval";
import {
  buildFittingNote,
  buildGolfDemoCustomFields,
  buildGolfDemoSummaries,
  golfDemoOpportunityName,
  type SyncSessionInfo,
} from "../lib/ghl/golfDemoSyncContent";
import { createGolfDemoOpportunity } from "../lib/ghl/opportunities";

// Field IDs are env-driven; configure one so the custom-field step runs.
process.env.GHL_SWINGLOCKER_CF_SWING_LOCKER_URL = "cf-url";

function makeBatch(over: Partial<StagedSyncBatch> = {}, sessionOver: Record<string, unknown> = {}): StagedSyncBatch {
  const batch: StagedSyncBatch = {
    id: 1,
    parserMode: "trackman-result",
    status: "finalized",
    customerResolution: "new",
    selectedGolfClientId: null,
    proposedFirstName: "Ann",
    proposedLastName: "Lee",
    proposedEmail: "a@b.co",
    proposedPhone: null,
    ghlContactDecision: null,
    approvedGhlContactId: null,
    ghlContactApprovalSignature: null,
    ghlContactReviewSnapshot: null,
    opportunityResolution: "new",
    selectedGhlOpportunityId: null,
    demoSession: {
      id: 7,
      status: "finalized",
      lockerToken: "tok",
      demoDate: new Date("2026-05-08T12:00:00Z"),
      salesRep: "Rep",
      currentClub: null,
      ghlOpportunityId: null,
      ghlSyncStatus: null,
      ghlSyncState: null,
      ghlLockerReadyTagAddedAt: null,
      importBatches: [{ id: 1, status: "finalized", createdAt: new Date("2026-05-09T15:00:00Z") }],
      clubTests: [
        { clubRole: "demo", clubType: "7i", brand: "Ping", model: "G430", isRecommended: false, estimatedPrice: { toNumber: () => 1000 } },
      ],
      client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-new" },
      ...sessionOver,
    },
    ...over,
  } as StagedSyncBatch;
  return "ghlContactDecision" in over || !batch.demoSession
    ? batch
    : approveBatch(batch, "new", null);
}

function approveBatch(
  batch: StagedSyncBatch,
  decision: "existing" | "new",
  contactId: string | null,
): StagedSyncBatch {
  const client = batch.demoSession!.client;
  const identity = resolveBatchLocalIdentity(batch, client);
  assert.ok(identity);
  const snapshot: GhlReviewSnapshot = {
    v: 1,
    discoverySignature: "a".repeat(64),
    incomplete: false,
    candidates: [],
    acknowledgedDiscrepancies: [],
    acknowledgedCandidateIds: [],
  };
  return {
    ...batch,
    ghlContactDecision: decision,
    approvedGhlContactId: contactId,
    ghlContactApprovalSignature: computeApprovalSignature({
      identity,
      decision,
      approvedContactId: contactId,
      snapshot,
    }),
    ghlContactReviewSnapshot: snapshot,
  };
}

function cloneBatch(b: StagedSyncBatch): StagedSyncBatch {
  const s = b.demoSession;
  return {
    ...b,
    demoSession: s && {
      ...s,
      client: { ...s.client },
      clubTests: s.clubTests.map((c) => ({ ...c })),
    },
  };
}

interface Calls {
  contactCreates: number;
  createOpportunity: number;
  validate: number;
  fields: number;
  fieldValues: { id: string; value: string }[];
  tags: number;
  notes: { sessionId: number; opportunityId: string; body: string }[];
  order: string[];
  failedRetryable: boolean[];
  verifiedContacts: string[];
  newContactResolutions: number;
  validatedContactIds: string[];
  newContactInputs: { firstName: string | null; lastName: string | null; email: string | null; phone: string | null }[];
}

function harness(batch: StagedSyncBatch) {
  const calls: Calls = {
    contactCreates: 0,
    createOpportunity: 0,
    validate: 0,
    fields: 0,
    fieldValues: [],
    tags: 0,
    notes: [],
    order: [],
    failedRetryable: [],
    verifiedContacts: [],
    newContactResolutions: 0,
    validatedContactIds: [],
    newContactInputs: [],
  };
  const opts = {
    validation: { valid: true } as SyncOpportunityValidation | "throw",
    failAt: null as null | "fields" | "fields-rejected" | "tags" | "tag-marker" | "create-rejected" | "create-ambiguous" | "contact",
  };
  const db = { batch, localWrites: 0 };
  const session = () => db.batch.demoSession!;
  let opportunityPending = false;
  let resolvedNewContact: string | null = null;

  const deps: StagedSyncDeps = {
    loadBatch: async () => cloneBatch(db.batch),
    validateFittingNoteConfiguration: () => {},
    verifyApprovedContact: async (id) => {
      calls.verifiedContacts.push(id);
      if (opts.failAt === "contact") {
        throw new ContactNeedsReviewError("wrong_location", "Contact mismatch.");
      }
    },
    resolveNewContact: async (_input, args) => {
      calls.newContactResolutions++;
      calls.newContactInputs.push(_input);
      if (opts.failAt === "contact") throw new Error("contact down");
      if (resolvedNewContact) {
        if (args.savedGhlContactId !== null) {
          assert.equal(args.savedGhlContactId, resolvedNewContact);
        }
        return { id: resolvedNewContact };
      }
      if (args.savedGhlContactId) {
        throw new ContactNeedsReviewError("identity_conflict", "Old link not reusable.");
      }
      calls.contactCreates++;
      resolvedNewContact = "contact-new";
      session().client.ghlContactId = resolvedNewContact;
      calls.order.push("saveContact");
      return { id: resolvedNewContact };
    },
    saveContactId: async (_c, id) => {
      calls.order.push("saveContact");
      session().client.ghlContactId = id;
    },
    validateOpportunity: async (_id, contactId) => {
      calls.validate++;
      calls.validatedContactIds.push(contactId);
      if (opts.validation === "throw") throw new Error("GHL down");
      return opts.validation;
    },
    createOpportunity: async () => {
      calls.createOpportunity++;
      if (opts.failAt === "create-rejected") {
        throw new GhlApiError(400, "Bad Request", "Invalid opportunity.");
      }
      if (opts.failAt === "create-ambiguous") {
        throw new Error("response lost after remote create");
      }
      return `opp-${calls.createOpportunity}`;
    },
    ensureOpportunityId: (_id, _batchId, _contactId, create) => {
      const existingId = session().ghlOpportunityId;
      if (existingId) return Promise.resolve(existingId);
      if (opportunityPending) {
        return Promise.reject(
          new CreationNeedsReconciliationError("Opportunity creation requires reconciliation."),
        );
      }
      opportunityPending = true;
      return (async () => {
        let created: string;
        try {
          created = await create();
        } catch (error) {
          if (error instanceof GhlApiError && [400, 401, 403, 404, 422, 429].includes(error.status)) {
            opportunityPending = false;
            throw error;
          }
          throw new CreationNeedsReconciliationError("Opportunity creation requires reconciliation.");
        }
        calls.order.push("saveOpp");
        session().ghlOpportunityId = created;
        opportunityPending = false;
        return created;
      })();
    },
    updateContactCustomFields: async (_id, fields) => {
      calls.fields++;
      calls.fieldValues = fields;
      calls.order.push("fields");
      if (opts.failAt === "fields") throw new Error("fields failed");
      if (opts.failAt === "fields-rejected") throw new GhlApiError(429, "Too Many Requests", "");
    },
    addTags: async () => {
      calls.tags++;
      if (opts.failAt === "tags") throw new Error("tags failed");
    },
    markTagsAdded: async () => {
      if (opts.failAt === "tag-marker") throw new Error("database unavailable");
      calls.order.push("tagMarker");
      session().ghlLockerReadyTagAddedAt = new Date();
    },
    ensureFittingNote: async (sessionId, opportunityId, body) => {
      calls.notes.push({ sessionId, opportunityId, body });
      return "note";
    },
    markSynced: async () => {
      session().ghlSyncStatus = "synced";
    },
    markFailed: async (args) => {
      calls.failedRetryable.push(args.retryable);
      session().ghlSyncStatus = "failed";
    },
    now: () => new Date("2030-01-01T00:00:00Z"),
    appBaseUrl: () => "https://app.test",
  };
  return { deps, calls, opts, db };
}

test("a fitting waits without remote writes until its customer contact is saved", async () => {
  const h = harness(makeBatch({}, {
    client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: null },
  }));
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok === false && r.code, "customer-sync-pending");
  assert.equal(r.ok === false && r.status === "failed" && r.retryable, true);
  assert.equal(h.calls.contactCreates + h.calls.createOpportunity + h.calls.fields + h.calls.tags, 0);
  assert.equal(h.db.batch.demoSession!.ghlSyncStatus, null);
  h.db.batch.demoSession!.client.ghlContactId = "contact-new";
  const resumed = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(resumed.ok && resumed.ghlContactId, "contact-new");
  assert.equal(h.calls.contactCreates, 0);
  assert.equal(h.calls.createOpportunity, 1);
});

test("customer review and conflicting resolved fitting contact block remote writes", async () => {
  const review = harness(makeBatch({}, {
    client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: null,
      syncState: { desiredVersion: 1, workStatus: "needs_review" } },
  }));
  const reviewed = await syncStagedFittingToGHL(review.deps, 1);
  assert.equal(reviewed.ok === false && reviewed.code, "contact-needs-review");
  assert.equal(review.calls.contactCreates + review.calls.createOpportunity, 0);

  const conflict = harness(makeBatch({}, {
    ghlSyncState: { version: 1, contact: { status: "resolved", batchId: 1, clientId: 3, contactId: "other" } },
  }));
  const blocked = await syncStagedFittingToGHL(conflict.deps, 1);
  assert.equal(blocked.ok === false && blocked.code, "contact-needs-review");
  assert.equal(conflict.calls.verifiedContacts.length + conflict.calls.createOpportunity, 0);
});

test("an existing customer without a contact also waits without creating one", async () => {
  const b = approveBatch(
    makeBatch(
      {
        customerResolution: "existing",
        selectedGolfClientId: 3,
        proposedFirstName: "Wrong",
        proposedLastName: "Person",
        proposedEmail: "wrong@example.net",
        proposedPhone: "+14155550199",
      },
      {
        client: {
          id: 3,
          firstName: "Ann",
          lastName: "Lee",
          email: "ann@example.com",
          phone: "+12105550100",
          ghlContactId: null,
        },
      },
    ),
    "new",
    null,
  );
  const h = harness(b);
  const result = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(result.ok === false && result.code, "customer-sync-pending");
  assert.equal(h.calls.contactCreates, 0);
});

test("existing ghlContactId is reused", async () => {
  const b = approveBatch(
    makeBatch(
      { customerResolution: "existing", selectedGolfClientId: 3 },
      { client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-old" } },
    ),
    "existing",
    "contact-old",
  );
  const h = harness(b);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.ghlContactId, "contact-old");
  assert.equal(h.calls.contactCreates, 0);
  assert.deepEqual(h.calls.verifiedContacts, ["contact-old"]);
});

test("the saved customer contact takes precedence over obsolete approval", async () => {
  const b = approveBatch(
    makeBatch(
      { customerResolution: "existing", selectedGolfClientId: 3 },
      {
        client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-old" },
      },
    ),
    "existing",
    "contact-approved",
  );
  const h = harness(b);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.ghlContactId, "contact-old");
  assert.deepEqual(h.calls.verifiedContacts, ["contact-old"]);
  assert.equal(h.db.batch.demoSession!.client.ghlContactId, "contact-old");
});

test("missing and stale GHL approvals do not block a verified saved contact", async () => {
  const missing = makeBatch({ ghlContactDecision: null });
  const stale = makeBatch();
  stale.ghlContactApprovalSignature = "stale";
  for (const batch of [missing, stale]) {
    const h = harness(batch);
    const r = await syncStagedFittingToGHL(h.deps, 1);
    assert.equal(r.ok, true);
    assert.equal(h.calls.contactCreates, 0);
  }
});

test("a new-contact approval cannot cause a second contact", async () => {
  const b = makeBatch({}, {
    client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-old" },
  });
  const h = harness(b);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.ghlContactId, "contact-old");
  assert.equal(h.calls.contactCreates, 0);
});

test("new-contact approval cannot sync to an existing opportunity", async () => {
  const b = makeBatch(
    {
      customerResolution: "existing",
      selectedGolfClientId: 3,
      opportunityResolution: "existing",
      selectedGhlOpportunityId: "opp-x",
    },
    {
      ghlOpportunityId: "opp-x",
      client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: null },
    },
  );
  const h = harness(b);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.code, "customer-sync-pending");
  assert.equal(h.calls.verifiedContacts.length + h.calls.contactCreates, 0);
  assert.equal(h.calls.validate + h.calls.createOpportunity, 0);
});

test("contact and opportunity IDs are persisted before later steps", async () => {
  const h = harness(makeBatch());
  await syncStagedFittingToGHL(h.deps, 1);
  assert.deepEqual(h.calls.order, ["saveOpp", "fields", "tagMarker"]);
  assert.ok(h.calls.fieldValues.some((field) =>
    field.id === "cf-url" && field.value === "https://app.test/swing-locker/tok"
  ));
  assert.deepEqual(h.calls.notes, [{
    sessionId: 7,
    opportunityId: "opp-1",
    body: "Fitting Date: 2026-05-08\nUpload Date: 2026-05-09\nDemo Session ID: 7\nClub Category: 7i\nIndividual Club Tests: 1\nClub Details:\n- Ping G430: $1,000.00\nView Fitting Details: https://app.test/staff/imports/1/map",
  }]);
});

test("fitting note lists individual finalized tests and their prices", () => {
  const fitting: SyncSessionInfo = {
    id: 7,
    demoDate: new Date("2026-05-08T12:00:00Z"),
    salesRep: null,
    currentClub: null,
    clubTests: [
      { clubRole: "demo", clubType: "7Iron", brand: "Ping", model: "G430", isRecommended: false, estimatedPrice: { toNumber: () => 1234.5 } },
      { clubRole: "demo", clubType: "7Iron", brand: "Ping", model: "G430", isRecommended: false, estimatedPrice: null },
      { clubRole: "demo", clubType: "3Wood", brand: null, model: null, isRecommended: false, estimatedPrice: { toNumber: () => 0 } },
      { clubRole: "current", clubType: "Driver", brand: "Old", model: "Club", isRecommended: false, estimatedPrice: { toNumber: () => 99 } },
    ],
  };
  assert.equal(
    buildFittingNote(fitting, "https://app.test/", [
      { id: 55, status: "finalized", createdAt: new Date("2026-05-09T15:00:00Z") },
    ], 55),
    [
      "Fitting Date: 2026-05-08",
      "Upload Date: 2026-05-09",
      "Demo Session ID: 7",
      "Club Category: 7 Iron, 3 Wood",
      "Individual Club Tests: 3",
      "Club Details:",
      "- Ping G430: $1,234.50",
      "- Ping G430: Price not entered",
      "- Club 3: $0.00",
      "View Fitting Details: https://app.test/staff/imports/55/map",
    ].join("\n"),
  );
});

test("fitting note omits upload information when the import association is missing or ambiguous", () => {
  const fitting = makeBatch().demoSession!;
  const batch = { id: 55, status: "finalized", createdAt: new Date("2026-05-09T15:00:00Z") };
  for (const [batches, expectedId] of [
    [[], undefined],
    [[batch, { ...batch, id: 56 }], undefined],
    [[{ ...batch, status: "reviewing" }], undefined],
    [[batch], 56],
  ] as const) {
    const note = buildFittingNote(fitting, "https://app.test", batches, expectedId);
    assert.doesNotMatch(note, /Upload Date:|View Fitting Details:/);
    assert.match(note, /Demo Session ID: 7/);
  }
});

test("staged sync omits an ambiguous import link without changing the opportunity", async () => {
  const h = harness(makeBatch({}, {
    importBatches: [
      { id: 1, status: "finalized", createdAt: new Date("2026-05-09T15:00:00Z") },
      { id: 2, status: "finalized", createdAt: new Date("2026-05-10T15:00:00Z") },
    ],
  }));
  assert.equal((await syncStagedFittingToGHL(h.deps, 1)).ok, true);
  assert.equal(h.calls.notes[0].opportunityId, "opp-1");
  assert.doesNotMatch(h.calls.notes[0].body, /Upload Date:|View Fitting Details:/);
});

test("definitive field rejection keeps the opportunity ID and safely retries", async () => {
  const h = harness(makeBatch());
  h.opts.failAt = "fields-rejected";
  const first = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(first.ok, false);
  assert.equal(first.ok === false && first.status === "failed" && first.retryable, true);
  assert.equal(h.db.batch.demoSession!.ghlOpportunityId, "opp-1");
  assert.equal(h.db.batch.demoSession!.ghlSyncStatus, "failed");

  h.opts.failAt = null;
  const second = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(second.ok && second.ghlOpportunityId, "opp-1");
  assert.equal(h.calls.createOpportunity, 1);
  assert.equal(h.calls.contactCreates, 0);
});

test("a definitive opportunity rejection can safely retry", async () => {
  const h = harness(makeBatch());
  h.opts.failAt = "create-rejected";
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok === false && r.status, "failed");
  assert.equal(h.db.batch.demoSession!.ghlOpportunityId, null);
  h.opts.failAt = null;
  const again = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(again.ok, true);
});

test("an ambiguous opportunity response blocks retry until reconciliation", async () => {
  const h = harness(makeBatch());
  h.opts.failAt = "create-ambiguous";
  const first = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(first.ok, false);
  assert.equal(first.ok === false && first.code, "creation-needs-reconciliation");
  if (first.ok || first.status !== "failed") assert.fail("expected a failed reconciliation result");
  assert.equal(first.retryable, false);
  assert.equal(h.db.batch.demoSession!.ghlOpportunityId, null);

  h.opts.failAt = null;
  const retry = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(retry.ok, false);
  assert.equal(retry.ok === false && retry.code, "creation-needs-reconciliation");
  assert.equal(h.calls.createOpportunity, 1);
});

test("existing opportunity: validated read-only, never created or updated", async () => {
  const b = approveBatch(
    makeBatch(
      {
        customerResolution: "existing",
        selectedGolfClientId: 3,
        opportunityResolution: "existing",
        selectedGhlOpportunityId: "opp-x",
      },
      {
        ghlOpportunityId: "opp-x",
        client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-approved" },
      },
    ),
    "existing",
    "contact-approved",
  );
  const h = harness(b);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.ghlOpportunityId, "opp-x");
  assert.deepEqual(h.calls.verifiedContacts, ["contact-approved"]);
  assert.equal(h.calls.validate, 1);
  assert.deepEqual(h.calls.validatedContactIds, ["contact-approved"]);
  assert.equal(h.calls.createOpportunity, 0);
  assert.equal(h.calls.fields, 1);
});

test("existing opportunity validation failures are recorded, not retryable", async () => {
  for (const reason of ["not_found", "not_relevant"] as const) {
    const b = approveBatch(
      makeBatch(
        {
          customerResolution: "existing",
          selectedGolfClientId: 3,
          opportunityResolution: "existing",
          selectedGhlOpportunityId: "opp-x",
        },
        {
          ghlOpportunityId: "opp-x",
          client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-old" },
        },
      ),
      "existing",
      "contact-old",
    );
    const h = harness(b);
    h.opts.validation = { valid: false, reason };
    const r = await syncStagedFittingToGHL(h.deps, 1);
    assert.equal(r.ok === false && r.status === "failed" && r.retryable, false);
    assert.equal(h.db.batch.demoSession!.ghlSyncStatus, "failed");
    assert.equal(h.calls.tags, 0);
  }
});

test("existing opportunity owned by another GHL contact is rejected", async () => {
  const b = approveBatch(
    makeBatch(
      {
        customerResolution: "existing",
        selectedGolfClientId: 3,
        opportunityResolution: "existing",
        selectedGhlOpportunityId: "opp-x",
      },
      {
        ghlOpportunityId: "opp-x",
        client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-approved" },
      },
    ),
    "existing",
    "contact-approved",
  );
  const h = harness(b);
  h.opts.validation = { valid: false, reason: "not_relevant" };
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok, false);
  assert.deepEqual(h.calls.validatedContactIds, ["contact-approved"]);
  assert.equal(h.calls.createOpportunity, 0);
  assert.equal(h.db.batch.demoSession!.ghlOpportunityId, "opp-x");
});

test("existing opportunity GHL outage is retryable", async () => {
  const b = approveBatch(
    makeBatch(
      {
        customerResolution: "existing",
        selectedGolfClientId: 3,
        opportunityResolution: "existing",
        selectedGhlOpportunityId: "opp-x",
      },
      {
        ghlOpportunityId: "opp-x",
        client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-old" },
      },
    ),
    "existing",
    "contact-old",
  );
  const h = harness(b);
  h.opts.validation = "throw";
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok === false && r.status === "failed" && r.retryable, true);
});

test("tags are not re-added after success; already-synced is a no-op", async () => {
  const h = harness(makeBatch());
  await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(h.calls.tags, 1);
  const again = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(again.ok && again.alreadySynced, true);
  assert.equal(h.calls.tags, 1);
  assert.equal(h.calls.fields, 1);
  assert.equal(h.calls.createOpportunity, 1);
});

test("uncertain field or tag writes require reconciliation", async () => {
  for (const failAt of ["fields", "tags", "tag-marker"] as const) {
    const h = harness(makeBatch());
    h.opts.failAt = failAt;
    const result = await syncStagedFittingToGHL(h.deps, 1);
    assert.equal(result.ok, false);
    if (result.ok || result.status !== "failed") assert.fail("expected failure");
    assert.equal(result.code, "sync-needs-reconciliation");
    assert.equal(result.retryable, false);
    assert.deepEqual(h.calls.failedRetryable, [false]);
    assert.equal(h.db.batch.demoSession!.ghlLockerReadyTagAddedAt, null);
  }
});

test("staged sync refuses unresolved creation markers before any remote work", async () => {
  for (const marker of [
    { contact: { status: "creating" } },
    { opportunity: { status: "creating" } },
    { contact: { status: "unknown" } },
  ]) {
    const h = harness(makeBatch({}, { ghlSyncState: { version: 1, ...marker } }));
    const result = await syncStagedFittingToGHL(h.deps, 1);
    assert.equal(result.ok, false);
    if (result.ok || result.status !== "failed") assert.fail("expected failure");
    assert.equal(result.code, "creation-needs-reconciliation");
    assert.equal(h.calls.newContactResolutions + h.calls.createOpportunity + h.calls.fields + h.calls.tags, 0);
  }
  for (const customerState of [
    { ghlContactCreationState: { status: "creating" } },
    { syncState: { desiredVersion: 1, creationAttemptStatus: "unknown" } },
  ]) {
    const b = makeBatch();
    Object.assign(b.demoSession!.client, customerState);
    const h = harness(b);
    const result = await syncStagedFittingToGHL(h.deps, 1);
    assert.equal(result.ok === false && result.code, "creation-needs-reconciliation");
    assert.equal(h.calls.newContactResolutions + h.calls.createOpportunity + h.calls.fields + h.calls.tags, 0);
  }
});

test("tags already applied are not re-added when a later step is retried", async () => {
  const h = harness(makeBatch({}, { ghlLockerReadyTagAddedAt: new Date(), ghlSyncStatus: "failed", ghlOpportunityId: "opp-9" }));
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.ghlOpportunityId, "opp-9");
  assert.equal(h.calls.tags, 0);
  assert.equal(h.calls.createOpportunity, 0);
});

test("already-synced legacy linked sessions remain a no-op without new approval fields", async () => {
  const b = makeBatch(
    {
      ghlContactDecision: null,
      approvedGhlContactId: null,
      ghlContactApprovalSignature: null,
      ghlContactReviewSnapshot: null,
    },
    {
      ghlSyncStatus: "synced",
      ghlOpportunityId: "opp-legacy",
      ghlLockerReadyTagAddedAt: new Date(),
      client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-legacy" },
    },
  );
  const h = harness(b);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.alreadySynced, true);
  assert.equal(h.calls.verifiedContacts.length + h.calls.createOpportunity, 0);
});

test("a contact needing review fails the sync non-retryably without touching the fitting", async () => {
  const h = harness(makeBatch());
  h.deps.verifyApprovedContact = async () => {
    throw new ContactNeedsReviewError("multiple_matches", "Multiple GHL contacts match.");
  };
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok, false);
  if (r.ok || r.status !== "failed") return assert.fail("expected failed");
  assert.equal(r.retryable, false);
  assert.equal(r.code, "contact-needs-review");
  assert.deepEqual(h.calls.failedRetryable, [false]);
  assert.equal(h.calls.createOpportunity, 0);
  assert.equal(h.db.batch.demoSession!.client.ghlContactId, "contact-new");
  assert.equal(h.db.batch.demoSession!.status, "finalized");
  assert.equal(h.db.batch.demoSession!.ghlSyncStatus, "failed");
});

test("preconditions are rejected", async () => {
  const cases: [StagedSyncBatch, string][] = [
    [makeBatch({ status: "reviewing" }), "not_finalized"],
    [makeBatch({ demoSession: null }), "no_session"],
    [makeBatch({ parserMode: "other" }), "not_eligible"],
    [makeBatch({ opportunityResolution: null }), "invalid_opportunity_state"],
    [makeBatch({ opportunityResolution: "new", selectedGhlOpportunityId: "opp-x" }), "invalid_opportunity_state"],
    [makeBatch({ opportunityResolution: "existing", selectedGhlOpportunityId: "opp-x" }), "invalid_opportunity_state"],
  ];
  for (const [batch, code] of cases) {
    const h = harness(batch);
    const r = await syncStagedFittingToGHL(h.deps, 1);
    assert.equal(r.ok === false && r.status === "rejected" && r.code, code);
    assert.equal(h.calls.contactCreates + h.calls.createOpportunity, 0);
  }
  const h = harness(makeBatch());
  h.deps.loadBatch = async () => null;
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok === false && r.status === "rejected" && r.httpStatus, 404);
});

test("simultaneous new-opportunity syncs create one opportunity", async () => {
  const h = harness(makeBatch());
  const results = await Promise.all([
    syncStagedFittingToGHL(h.deps, 1),
    syncStagedFittingToGHL(h.deps, 1),
    syncStagedFittingToGHL(h.deps, 1),
  ]);
  assert.ok(results.every((r) => r.ok || r.code === "creation-needs-reconciliation"));
  assert.equal(h.calls.createOpportunity, 1);
  assert.equal(h.db.batch.demoSession!.ghlOpportunityId, "opp-1");
});

test("CRM failure leaves local fitting data untouched", async () => {
  const b = makeBatch();
  const before = cloneBatch(b).demoSession!;
  const h = harness(b);
  h.opts.failAt = "contact";
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok, false);
  const after = h.db.batch.demoSession!;
  assert.equal(h.db.batch.status, "finalized");
  assert.equal(after.status, "finalized");
  assert.deepEqual(after.clubTests, before.clubTests);
  assert.equal(after.ghlOpportunityId, null);
});

// ── Legacy preservation ─────────────────────────────────────────────────────

const session: SyncSessionInfo = {
  id: 7,
  demoDate: new Date("2026-05-08T12:00:00Z"),
  salesRep: "Rep",
  currentClub: "Old 7i",
  clubTests: [
    { clubRole: "demo", clubType: "7i", brand: "Ping", model: "G430", isRecommended: true, estimatedPrice: { toNumber: () => 199.999 } },
    { clubRole: "demo", clubType: "8i", brand: null, model: null, isRecommended: false, estimatedPrice: { toNumber: () => 100 } },
    { clubRole: "current", clubType: "7i", brand: null, model: null, isRecommended: false, estimatedPrice: null },
  ],
};

test("shared builders reproduce the legacy summary/field output", () => {
  const s = buildGolfDemoSummaries(session);
  assert.deepEqual(s, {
    recommendedClubSummary: "Ping G430",
    currentClubSummary: "7i",
    demoClubCount: 2,
  });
  const fields = buildGolfDemoCustomFields(session, s, "https://x/l", "T", {
    GHL_SWINGLOCKER_CF_SWING_LOCKER_URL: "f1",
    GHL_SWINGLOCKER_CF_LATEST_DEMO_DATE: "f2",
    GHL_SWINGLOCKER_CF_DEMO_FOLLOWUP_STATUS: "f3",
    GHL_SWINGLOCKER_CF_LAST_DEMO_SUBMITTED_AT: "f4",
  });
  assert.deepEqual(fields, [
    { id: "f1", value: "https://x/l" },
    { id: "f2", value: "2026-05-08" },
    { id: "f3", value: "pending" },
    { id: "f4", value: "T" },
  ]);
  assert.equal(golfDemoOpportunityName({ firstName: "Ann", lastName: null }), "Ann - Golf Demo");
  assert.equal(golfDemoOpportunityName({ firstName: null, lastName: null }), "- Golf Demo");
});

test("new opportunities use the centralized initial stage and open status", async () => {
  const env = {
    GHL_SWINGLOCKER_PRIVATE_TOKEN: "t",
    GHL_SWINGLOCKER_LOCATION_ID: "loc",
    GHL_SWINGLOCKER_PIPELINE_ID: "pipe",
    GHL_SWINGLOCKER_STAGE_DEMO_SUBMITTED_ID: "stage",
  };
  const originalEnv = new Map(
    Object.keys(env).map((key) => [key, process.env[key]] as const),
  );
  Object.assign(process.env, env);
  const original = globalThis.fetch;
  const requests: { url: string; method: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    requests.push({ url, method: init?.method ?? "GET", body: JSON.parse((init?.body as string) ?? "{}") });
    return new Response(JSON.stringify({ opportunity: { id: "new-1" } }), { status: 200 });
  }) as typeof fetch;
  try {
    const created = await createGolfDemoOpportunity({ name: "N", contactId: "c" });
    assert.equal(created, "new-1");
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.method, "POST");
    assert.deepEqual(requests[0]!.body, {
      pipelineId: "pipe",
      locationId: "loc",
      pipelineStageId: "stage",
      contactId: "c",
      name: "N",
      status: "open",
    });
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

function recordCreateNames(h: ReturnType<typeof harness>): string[] {
  const names: string[] = [];
  const original = h.deps.createOpportunity;
  h.deps.createOpportunity = async (input) => {
    assert.equal("monetaryValue" in input, false);
    names.push(input.name);
    return original(input);
  };
  return names;
}

test("a new opportunity is created with the persisted proposed name", async () => {
  const h = harness(makeBatch({ proposedOpportunityName: "  Ann Lee — Driver Fitting — Nov 5, 2026 " }));
  const names = recordCreateNames(h);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok, true);
  assert.deepEqual(names, ["Ann Lee — Driver Fitting — Nov 5, 2026"]);
});

test("a batch without a proposed name falls back to the legacy opportunity name", async () => {
  const h = harness(makeBatch());
  const names = recordCreateNames(h);
  await syncStagedFittingToGHL(h.deps, 1);
  assert.deepEqual(names, ["Ann Lee - Golf Demo"]);
});

test("a definitive rejection retries with the same persisted name", async () => {
  const h = harness(makeBatch({ proposedOpportunityName: "Ann Lee — Golf Fitting — Nov 5, 2026" }));
  const names = recordCreateNames(h);
  h.opts.failAt = "create-rejected";
  const first = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(first.ok, false);
  h.opts.failAt = null;
  const second = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(second.ok, true);
  assert.deepEqual(names, [
    "Ann Lee — Golf Fitting — Nov 5, 2026",
    "Ann Lee — Golf Fitting — Nov 5, 2026",
  ]);
});

test("an existing opportunity is never renamed or created, whatever name is stored", async () => {
  const b = approveBatch(
    makeBatch(
      {
        customerResolution: "existing",
        selectedGolfClientId: 3,
        opportunityResolution: "existing",
        selectedGhlOpportunityId: "opp-x",
        proposedOpportunityName: "Should be ignored",
      },
      {
        ghlOpportunityId: "opp-x",
        client: { id: 3, firstName: "Ann", lastName: "Lee", email: "a@b.co", phone: null, ghlContactId: "contact-approved" },
      },
    ),
    "existing",
    "contact-approved",
  );
  const h = harness(b);
  const names = recordCreateNames(h);
  const r = await syncStagedFittingToGHL(h.deps, 1);
  assert.equal(r.ok && r.ghlOpportunityId, "opp-x");
  assert.deepEqual(names, []);
  assert.equal(h.calls.createOpportunity, 0);
});
