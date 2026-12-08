import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStaffSessionFromRequest } from "@/lib/auth/requireStaffSession";
import { createGolfClientIfUnique } from "@/lib/imports/new-customer-review-store";
import type { CustomerSyncAttempt } from "@/lib/ghl/attemptCustomerSync";
import {
  PURCHASE_REQUEST_VALUE_STATUSES,
  toCanonicalPurchaseRequestStatus,
} from "@/lib/purchase-request-status";
import {
  drainPurchaseRequestOpportunityValue,
  enqueuePurchaseRequestOpportunityValue,
} from "@/lib/ghl/purchaseRequestOpportunityValue";

export const maxDuration = 60;
// ── DELETE /api/staff/demo-sessions/[id] ─────────────────────────────────────
//
// Permanently deletes a DemoSession and all session-specific staged data.
//
// Purchase requests and their items are deleted before club tests and the
// session. Purchased or unrecognized request statuses block deletion.
// GolfClient and GHL records are intentionally not deleted.

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  // ── Auth ────────────────────────────────────────────────────────────────────
  const staffSession = await getStaffSessionFromRequest(req);
  if (!staffSession) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  // ── Parse ID ────────────────────────────────────────────────────────────────
  const { id: idStr } = await params;
  const sessionId = parseInt(idStr, 10);
  if (isNaN(sessionId) || sessionId <= 0) {
    return NextResponse.json(
      { error: "Invalid session ID." },
      { status: 400 },
    );
  }

  let confirmation: unknown;
  try {
    confirmation = await req.json();
  } catch {
    return NextResponse.json({ error: "Type DELETE to confirm fitting deletion." }, { status: 400 });
  }
  if (
    !confirmation || typeof confirmation !== "object" ||
    !("confirmation" in confirmation) || confirmation.confirmation !== "DELETE"
  ) {
    return NextResponse.json({ error: "Type DELETE to confirm fitting deletion." }, { status: 400 });
  }

  // ── Cascade delete inside a transaction ─────────────────────────────────────
  let opportunityId: string | null;
  try {
    const result = await db.$transaction(async (tx) => {
      const sessions = await tx.$queryRaw<{ id: number; ghlOpportunityId: string | null }[]>`
        SELECT id, ghlOpportunityId FROM DemoSession WHERE id = ${sessionId} FOR UPDATE
      `;
      const demoSession = sessions[0];
      if (!demoSession) return { status: "not_found" as const };

      const requests = await tx.$queryRaw<{ id: number; status: string }[]>`
        SELECT id, status FROM PurchaseRequest WHERE demoSessionId = ${sessionId} FOR UPDATE
      `;
      if (requests.some((request) => toCanonicalPurchaseRequestStatus(request.status) === "purchased")) {
        return { status: "purchased" as const };
      }
      if (requests.some((request) => toCanonicalPurchaseRequestStatus(request.status) === null)) {
        return { status: "unknown_status" as const };
      }

      const requestIds = requests.map((request) => request.id);
      if (requestIds.length > 0) {
        await tx.purchaseRequestItem.deleteMany({
          where: { purchaseRequestId: { in: requestIds } },
        });
        await tx.purchaseRequest.deleteMany({
          where: { id: { in: requestIds }, demoSessionId: sessionId },
        });
      }

      await tx.ghlSyncEvent.deleteMany({
        where: { demoSessionId: sessionId },
      });

      const batches = await tx.importBatch.findMany({
        where: { demoSessionId: sessionId },
        select: { id: true },
      });
      const batchIds = batches.map((b) => b.id);
      if (batchIds.length > 0) {
        await tx.importClubSummary.deleteMany({
          where: { importBatchId: { in: batchIds } },
        });
        await tx.importRow.deleteMany({
          where: { importBatchId: { in: batchIds } },
        });
        await tx.importBatch.deleteMany({
          where: { id: { in: batchIds } },
        });
      }

      const clubTests = await tx.demoClubTest.findMany({
        where: { demoSessionId: sessionId },
        select: { id: true },
      });
      const clubTestIds = clubTests.map((ct) => ct.id);
      if (clubTestIds.length > 0) {
        await tx.clubTestMetrics.deleteMany({
          where: { clubTestId: { in: clubTestIds } },
        });
        await tx.demoClubTest.deleteMany({
          where: { id: { in: clubTestIds } },
        });
      }

      let valueOpportunityId: string | null = null;
      if (
        demoSession.ghlOpportunityId &&
        requests.some((request) =>
          (PURCHASE_REQUEST_VALUE_STATUSES as readonly string[]).includes(request.status)
        )
      ) {
        const remainingSessions = await tx.$queryRaw<{ id: number }[]>`
          SELECT id FROM DemoSession
          WHERE BINARY ghlOpportunityId = BINARY ${demoSession.ghlOpportunityId}
            AND id <> ${sessionId}
          LIMIT 1
        `;
        if (remainingSessions.length > 0) {
          valueOpportunityId = await enqueuePurchaseRequestOpportunityValue(tx, sessionId);
        }
      }

      await tx.demoSession.delete({ where: { id: sessionId } });
      return { status: "deleted" as const, opportunityId: valueOpportunityId };
    });
    if (result.status === "not_found") {
      return NextResponse.json({ error: "Demo session not found." }, { status: 404 });
    }
    if (result.status === "purchased") {
      return NextResponse.json(
        { error: "This fitting cannot be deleted because it has a Purchased purchase request. Review the purchase request before deleting the fitting." },
        { status: 409 },
      );
    }
    if (result.status === "unknown_status") {
      return NextResponse.json(
        { error: "This fitting cannot be deleted because a purchase request has an unrecognized status. Review the purchase request before deleting the fitting." },
        { status: 409 },
      );
    }
    opportunityId = result.opportunityId;
  } catch (err) {
    console.error("[DELETE /api/staff/demo-sessions/[id]]", err);
    return NextResponse.json(
      { error: "Failed to delete demo session. Please try again." },
      { status: 500 },
    );
  }

  const warnings: string[] = [];
  if (opportunityId) {
    try {
      if (await drainPurchaseRequestOpportunityValue(opportunityId) === "queued") {
        warnings.push("The GHL opportunity value update is queued; reconciliation may be required if the earlier attempt does not finish.");
      }
    } catch (error) {
      console.error("[DELETE /api/staff/demo-sessions/[id]] Opportunity value sync failed:", error);
      warnings.push("The fitting was deleted, but the GHL opportunity value could not be updated. Review the opportunity value and sync state before retrying.");
    }
  }
  return NextResponse.json({ success: true, warnings });
}

// ── PATCH /api/staff/demo-sessions/[id] ──────────────────────────────────────
//
// Updates a DemoSession's demoDate, notes, and optionally reassigns it to a
// different GolfClient.
//
// Body: { demoDate: string (ISO), notes?: string,
//         existingGolfClientId?: number,
//         newClient?: { firstName, lastName, email, phone } }
//
// Client resolution:
//   - existingGolfClientId  → reassign to that existing GolfClient
//   - newClient             → find-or-create by email/phone, then reassign
//   - neither               → keep current clientId unchanged
//
// Safety rules:
//   - Finalized sessions cannot be edited (returns 409).
//   - GolfClient records are NEVER mutated; only DemoSession.clientId changes.

interface PatchSessionBody {
  demoDate?: unknown;
  notes?: unknown;
  existingGolfClientId?: unknown;
  newClient?: unknown;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  // ── Auth ────────────────────────────────────────────────────────────────────
  const staffSession = await getStaffSessionFromRequest(req);
  if (!staffSession) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  // ── Parse ID ────────────────────────────────────────────────────────────────
  const { id: idStr } = await params;
  const sessionId = parseInt(idStr, 10);
  if (isNaN(sessionId) || sessionId <= 0) {
    return NextResponse.json(
      { error: "Invalid session ID." },
      { status: 400 },
    );
  }

  // ── Verify session exists ────────────────────────────────────────────────────
  const existing = await db.demoSession.findUnique({
    where: { id: sessionId },
    select: { id: true, status: true, clientId: true },
  });
  if (!existing) {
    return NextResponse.json(
      { error: "Demo session not found." },
      { status: 404 },
    );
  }

  // ── Block finalized sessions ─────────────────────────────────────────────────
  if (existing.status === "finalized") {
    return NextResponse.json(
      { error: "Finalized sessions cannot be edited." },
      { status: 409 },
    );
  }

  // ── Parse + validate body ────────────────────────────────────────────────────
  let body: PatchSessionBody;
  try {
    body = (await req.json()) as PatchSessionBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.demoDate || typeof body.demoDate !== "string") {
    return NextResponse.json(
      { error: "demoDate is required." },
      { status: 400 },
    );
  }
  const demoParsed = new Date(body.demoDate);
  if (isNaN(demoParsed.getTime())) {
    return NextResponse.json(
      { error: "demoDate must be a valid ISO date string." },
      { status: 400 },
    );
  }

  const notes =
    typeof body.notes === "string" && body.notes.trim()
      ? body.notes.trim()
      : null;

  // ── Resolve new clientId ─────────────────────────────────────────────────────
  let resolvedClientId: number = existing.clientId;
  let customerSync: CustomerSyncAttempt | null = null;

  if (
    body.existingGolfClientId !== undefined &&
    body.existingGolfClientId !== null
  ) {
    // Reassign to an existing GolfClient by ID
    const clientId =
      typeof body.existingGolfClientId === "number"
        ? body.existingGolfClientId
        : parseInt(String(body.existingGolfClientId), 10);
    if (isNaN(clientId) || clientId <= 0) {
      return NextResponse.json(
        { error: "Invalid existingGolfClientId." },
        { status: 400 },
      );
    }
    const clientExists = await db.golfClient.findUnique({
      where: { id: clientId },
      select: { id: true },
    });
    if (!clientExists) {
      return NextResponse.json(
        { error: "The specified client does not exist." },
        { status: 404 },
      );
    }
    resolvedClientId = clientId;
  } else if (body.newClient !== null && typeof body.newClient === "object") {
    // Find-or-create a GolfClient from the supplied fields
    const nc = body.newClient as Record<string, unknown>;
    const firstName =
      typeof nc.firstName === "string" ? nc.firstName.trim() : "";
    const lastName =
      typeof nc.lastName === "string" ? nc.lastName.trim() : "";
    const rawEmail = typeof nc.email === "string" ? nc.email.trim() : "";
    const rawPhone = typeof nc.phone === "string" ? nc.phone.trim() : "";

    if (!firstName) {
      return NextResponse.json(
        { error: "newClient.firstName is required." },
        { status: 400 },
      );
    }
    if (!lastName) {
      return NextResponse.json(
        { error: "newClient.lastName is required." },
        { status: 400 },
      );
    }
    if (!rawEmail && !rawPhone) {
      return NextResponse.json(
        {
          error:
            "At least one of email or phone is required for the new client.",
        },
        { status: 400 },
      );
    }

    const result = await createGolfClientIfUnique(db, {
      firstName,
      lastName,
      email: rawEmail || null,
      phone: rawPhone || null,
    });
    if (result.status === "invalid") {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    if (result.status === "duplicate") {
      return NextResponse.json(
        {
          error: "A customer already matches this email or phone. Select the existing customer instead of creating another.",
          matchingCustomerIds: result.candidates.map((candidate) => candidate.id),
        },
        { status: 409 },
      );
    }
    resolvedClientId = result.client.id;
    customerSync = result.customerSync;
  }

  // ── Update DemoSession ───────────────────────────────────────────────────────
  try {
    await db.demoSession.update({
      where: { id: sessionId },
      data: { demoDate: demoParsed, notes, clientId: resolvedClientId },
    });
  } catch (err) {
    console.error("[PATCH /api/staff/demo-sessions/[id]]", err);
    return NextResponse.json(
      { error: "Failed to update demo session. Please try again." },
      { status: 500 },
    );
  }

  // ── Fetch updated client for response ────────────────────────────────────────
  const client = await db.golfClient.findUnique({
    where: { id: resolvedClientId },
    select: { firstName: true, lastName: true, email: true, phone: true },
  });

  return NextResponse.json({
    success: true,
    customerSync,
    firstName: client?.firstName ?? "",
    lastName: client?.lastName ?? "",
    email: client?.email ?? "",
    phone: client?.phone ?? "",
    demoDate: demoParsed.toISOString(),
    notes,
  });
}
