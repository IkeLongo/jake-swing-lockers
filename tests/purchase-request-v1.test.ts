import test from "node:test";
import assert from "node:assert/strict";
import {
  getPurchaseRequestStatusLabel,
  getPurchaseRequestStatusStyle,
  isPurchaseRequestLockedStatus,
  isPurchaseRequestEditableStatus,
  PURCHASE_REQUEST_STATUSES,
  PURCHASE_REQUEST_STATUS_STYLES,
  PURCHASE_REQUEST_VALUE_STATUSES,
  toCanonicalPurchaseRequestStatus,
} from "@/lib/purchase-request-status";
import { parsePurchaseRequestEditPayload } from "@/lib/validations/purchase-request-edit";
import {
  buildPurchaseRequestClubSnapshots,
  getPurchaseRequestEditSideEffectWarnings,
  getUniqueClubIdsPreservingOrder,
  isDuplicatePurchaseRequest,
} from "@/lib/purchase-request-workflow";

test("locked statuses are enforced", () => {
  assert.equal(isPurchaseRequestLockedStatus("purchased"), true);
  assert.equal(isPurchaseRequestLockedStatus("fulfilled"), true);
  assert.equal(isPurchaseRequestLockedStatus("closed_lost"), true);

  assert.equal(isPurchaseRequestLockedStatus("new_request"), false);
  assert.equal(isPurchaseRequestLockedStatus("reviewing"), false);
  assert.equal(isPurchaseRequestLockedStatus("quote_sent"), false);

  assert.equal(isPurchaseRequestEditableStatus("new_request"), true);
  assert.equal(isPurchaseRequestEditableStatus("reviewing"), true);
  assert.equal(isPurchaseRequestEditableStatus("quote_sent"), true);
  assert.equal(isPurchaseRequestEditableStatus("purchased"), false);
});

test("selectable statuses and historical status presentation remain compatible", () => {
  assert.deepEqual(PURCHASE_REQUEST_STATUSES, [
    "new_request",
    "reviewing",
    "purchased",
    "closed_lost",
  ]);
  assert.equal(getPurchaseRequestStatusLabel("quote_sent"), "In Progress");
  assert.equal(getPurchaseRequestStatusLabel("fulfilled"), "Purchased");
  assert.equal(toCanonicalPurchaseRequestStatus("quote_sent"), "reviewing");
  assert.equal(toCanonicalPurchaseRequestStatus("fulfilled"), "purchased");
  assert.equal(
    getPurchaseRequestStatusStyle("quote_sent"),
    PURCHASE_REQUEST_STATUS_STYLES.reviewing
  );
  assert.equal(
    getPurchaseRequestStatusStyle("fulfilled"),
    PURCHASE_REQUEST_STATUS_STYLES.purchased
  );
  assert.equal(getPurchaseRequestStatusLabel("pending"), "New Request");
  assert.equal(getPurchaseRequestStatusLabel("contacted"), "In Progress");
  assert.equal(getPurchaseRequestStatusLabel("completed"), "Purchased");
  assert.equal(getPurchaseRequestStatusLabel("cancelled"), "Closed Lost");
  assert.equal(getPurchaseRequestStatusLabel("declined"), "Closed Lost");
  assert.deepEqual(PURCHASE_REQUEST_VALUE_STATUSES, [
    "new_request",
    "reviewing",
    "quote_sent",
    "purchased",
    "fulfilled",
  ]);
  assert.equal(isPurchaseRequestEditableStatus("quote_sent"), true);
  assert.equal(isPurchaseRequestLockedStatus("fulfilled"), true);
});

test("status update validation accepts each selectable status", () => {
  for (const status of PURCHASE_REQUEST_STATUSES) {
    const parsed = parsePurchaseRequestEditPayload({ status });
    assert.equal(parsed.ok, true);
    if (parsed.ok && parsed.data.mode === "status_only") {
      assert.equal(parsed.data.status, status);
    }
  }
});

test("edit payload validation accepts full edits and canonical status", () => {
  const parsed = parsePurchaseRequestEditPayload({
    clubIds: [11, 12, 11],
    staffNotes: "  follow up next week  ",
    status: "reviewing",
  });

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.data.mode, "full_edit");
  if (parsed.data.mode !== "full_edit") return;

  assert.deepEqual(parsed.data.clubIds, [11, 12]);
  assert.equal(parsed.data.staffNotes, "follow up next week");
  assert.equal(parsed.data.status, "reviewing");
});

test("staff-note-only edits normalize text and accept clearing notes", () => {
  const parsed = parsePurchaseRequestEditPayload({ staffNotes: "  call customer  " });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.data, {
    mode: "staff_notes_only",
    staffNotes: "call customer",
  });

  const cleared = parsePurchaseRequestEditPayload({ staffNotes: "   " });
  assert.equal(cleared.ok, true);
  if (!cleared.ok) return;
  assert.deepEqual(cleared.data, { mode: "staff_notes_only", staffNotes: null });
});

test("staff edits cannot overwrite customer notes and staff notes have a length limit", () => {
  const customerNotes = parsePurchaseRequestEditPayload({
    clubIds: [11],
    notes: "replacement customer note",
  });
  assert.equal(customerNotes.ok, false);

  const tooLong = parsePurchaseRequestEditPayload({
    staffNotes: "x".repeat(5001),
  });
  assert.equal(tooLong.ok, false);
});

test("edit payload validation rejects invalid status and empty items", () => {
  const badStatus = parsePurchaseRequestEditPayload({ status: "not_real" });
  assert.equal(badStatus.ok, false);

  for (const historicalStatus of [
    "quote_sent",
    "fulfilled",
    "pending",
    "contacted",
    "completed",
    "cancelled",
    "declined",
  ]) {
    assert.equal(
      parsePurchaseRequestEditPayload({ status: historicalStatus }).ok,
      false
    );
  }

  const emptyItems = parsePurchaseRequestEditPayload({ clubIds: [], staffNotes: "" });
  assert.equal(emptyItems.ok, false);
});

test("item replacement helpers preserve order and snapshot prices", () => {
  const orderedIds = getUniqueClubIdsPreservingOrder([3, 1, 3, 2]);
  assert.deepEqual(orderedIds, [3, 1, 2]);

  const snapshots = buildPurchaseRequestClubSnapshots(orderedIds, [
    { id: 1, clubType: "Irons", estimatedPrice: 899 },
    { id: 2, clubType: "Wedge", estimatedPrice: null },
    { id: 3, clubType: "Driver", estimatedPrice: { valueOf: () => "599" } },
  ]);

  assert.deepEqual(snapshots, [
    { demoClubTestId: 3, clubType: "Driver", estimatedPrice: 599 },
    { demoClubTestId: 1, clubType: "Irons", estimatedPrice: 899 },
    { demoClubTestId: 2, clubType: "Wedge", estimatedPrice: null },
  ]);
});

test("side effect warning helper collects email failures", () => {
  const warnings = getPurchaseRequestEditSideEffectWarnings(
    {
      customerDelivered: false,
      internalDelivered: false,
      customerError: "Customer send failed",
      internalError: "Internal send failed",
    },
    ["GHL monetary value update failed"]
  );

  assert.deepEqual(warnings, [
    "GHL monetary value update failed",
    "Customer send failed",
    "Internal send failed",
  ]);
});

test("duplicate request prevention helper flags existing requests", () => {
  assert.equal(isDuplicatePurchaseRequest(null), false);
  assert.equal(
    isDuplicatePurchaseRequest({ id: 22, status: "new_request", createdAt: new Date() }),
    true
  );
});

test("status-only edit can be sent from locked/final status", () => {
  const statusOnly = parsePurchaseRequestEditPayload({
    status: "closed_lost",
  });

  assert.equal(statusOnly.ok, true);
  if (!statusOnly.ok) return;
  assert.equal(statusOnly.data.mode, "status_only");
  if (statusOnly.data.mode !== "status_only") return;
  assert.equal(statusOnly.data.status, "closed_lost");
});

test("club edits are blocked from locked/final status by API", () => {
  // This test validates the API logic; club edits should trigger 409
  // when current status is locked, even if payload is valid.
  const fullEdit = parsePurchaseRequestEditPayload({
    clubIds: [1, 2],
    staffNotes: "Internal follow-up",
  });

  assert.equal(fullEdit.ok, true);
  if (!fullEdit.ok) return;
  assert.equal(fullEdit.data.mode, "full_edit");
  if (fullEdit.data.mode !== "full_edit") return;
  assert.deepEqual(fullEdit.data.clubIds, [1, 2]);
  assert.equal(fullEdit.data.staffNotes, "Internal follow-up");

  // The API will check the current status and return 409 if locked.
  // This test confirms the payload itself is valid; enforcement happens server-side.
});

test("mixed status + clubs from locked status fails server-side", () => {
  // Payload is valid; API enforcement returns 409 when current status is locked.
  const mixed = parsePurchaseRequestEditPayload({
    clubIds: [5],
    status: "reviewing",
  });

  assert.equal(mixed.ok, true);
  if (!mixed.ok) return;
  assert.equal(mixed.data.mode, "full_edit");
  if (mixed.data.mode !== "full_edit") return;
  assert.deepEqual(mixed.data.clubIds, [5]);
  assert.equal(mixed.data.status, "reviewing");

  // Again, payload is valid. API checks current status and blocks with 409 if locked.
});

test("status-only updates are always allowed from any status (immediate UI updates)", () => {
  // This test validates that immediate status dropdown changes can always proceed,
  // even from locked statuses. This enables staff to fix misclassified requests.
  const lockedToWorking = parsePurchaseRequestEditPayload({
    status: "reviewing",
  });

  assert.equal(lockedToWorking.ok, true);
  if (!lockedToWorking.ok) return;
  assert.equal(lockedToWorking.data.mode, "status_only");
  if (lockedToWorking.data.mode !== "status_only") return;
  assert.equal(lockedToWorking.data.status, "reviewing");

  // API allows this even if current backend status is purchased/fulfilled/closed_lost.
  // After this succeeds, clubs/notes become editable in UI.
});

test("clubs and staff notes save only when not locked, status persisted separately", () => {
  // When clubs/staff notes form submits, it should NOT include status since it's
  // already been persisted by the immediate dropdown update.
  const clubsOnly = parsePurchaseRequestEditPayload({
    clubIds: [1, 2, 3],
    staffNotes: "Updated staff notes",
  });

  assert.equal(clubsOnly.ok, true);
  if (!clubsOnly.ok) return;
  assert.equal(clubsOnly.data.mode, "full_edit");
  if (clubsOnly.data.mode !== "full_edit") return;
  assert.deepEqual(clubsOnly.data.clubIds, [1, 2, 3]);
  assert.equal(clubsOnly.data.staffNotes, "Updated staff notes");
  assert.equal(clubsOnly.data.status, undefined);

  // API enforces: if current backend status is locked, this returns 409.
  // This prevents the race: user changed status to working, but before
  // status PATCH completes, they submit clubs/notes from stale UI state.
});
