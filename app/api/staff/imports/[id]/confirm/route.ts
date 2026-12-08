import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { getStaffSessionFromRequest } from "@/lib/auth/requireStaffSession";
import { getLegacyConfirmBlock } from "@/lib/imports/legacy-confirm-guard";
import { createGolfClientIfUnique } from "@/lib/imports/new-customer-review-store";
import type { CustomerSyncAttempt } from "@/lib/ghl/attemptCustomerSync";

export const maxDuration = 60;
// ── Request body types ────────────────────────────────────────────────────────

interface ConfirmBodyBase {
  demoDate: unknown;
  notes?: unknown;
}

interface ConfirmBodyExistingClient extends ConfirmBodyBase {
  existingGolfClientId: unknown;
  firstName?: never;
  lastName?: never;
  email?: never;
  phone?: never;
}

interface ConfirmBodyNewClient extends ConfirmBodyBase {
  existingGolfClientId?: never;
  firstName?: unknown;
  lastName?: unknown;
  email?: unknown;
  phone?: unknown;
}

type ConfirmBody = ConfirmBodyExistingClient | ConfirmBodyNewClient;

// ── Handler ───────────────────────────────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  // ── Auth ────────────────────────────────────────────────────────────────────
  const session = await getStaffSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const creator = await db.staffUser.findUnique({
    where: { id: session.staffUserId },
    select: { id: true, isActive: true, name: true },
  });
  if (!creator?.isActive) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  // ── Resolve batch ID ────────────────────────────────────────────────────────
  const { id } = await params;
  const batchId = parseInt(id, 10);
  if (isNaN(batchId)) {
    return NextResponse.json({ error: "Invalid batch ID." }, { status: 400 });
  }

  // ── Parse body ──────────────────────────────────────────────────────────────
  let body: ConfirmBody;
  try {
    body = (await req.json()) as ConfirmBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // ── Validate demoDate ───────────────────────────────────────────────────────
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

  // ── Validate notes ──────────────────────────────────────────────────────────
  const notes =
    body.notes && typeof body.notes === "string" ? body.notes.trim() : null;

  // ── Verify batch exists and is not already confirmed ─────────────────────────
  const batch = await db.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) {
    return NextResponse.json(
      { error: "Import batch not found." },
      { status: 404 },
    );
  }
  if (batch.demoSessionId !== null) {
    return NextResponse.json(
      { error: "This import has already been confirmed." },
      { status: 409 },
    );
  }

  // Staged imports must not create a customer or session through this legacy route.
  const stagedBlock = getLegacyConfirmBlock(batch);
  if (stagedBlock) {
    return NextResponse.json(
      { error: stagedBlock.error, code: stagedBlock.code },
      { status: stagedBlock.status },
    );
  }

  // ── Resolve GolfClient ───────────────────────────────────────────────────────
  let client: { id: number; firstName: string | null; lastName: string | null };
  let customerSync: CustomerSyncAttempt | null = null;

  if (body.existingGolfClientId !== undefined) {
    // Use an existing client
    const existingId =
      typeof body.existingGolfClientId === "number"
        ? body.existingGolfClientId
        : parseInt(String(body.existingGolfClientId), 10);

    if (isNaN(existingId)) {
      return NextResponse.json(
        { error: "Invalid existingGolfClientId." },
        { status: 400 },
      );
    }

    const found = await db.golfClient.findUnique({
      where: { id: existingId },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!found) {
      return NextResponse.json(
        { error: "GolfClient not found." },
        { status: 404 },
      );
    }
    client = found;
  } else {
    // Create or match a client from provided fields
    const rawFirstName =
      typeof body.firstName === "string" ? body.firstName.trim() : "";
    const rawLastName =
      typeof body.lastName === "string" ? body.lastName.trim() : "";
    const rawEmail =
      typeof body.email === "string" ? body.email.trim() : "";
    const rawPhone =
      typeof body.phone === "string" ? body.phone.trim() : "";

    const hasName = rawFirstName.length > 0 || rawLastName.length > 0;
    const hasContact = rawEmail.length > 0 || rawPhone.length > 0;

    if (!hasName && !hasContact) {
      return NextResponse.json(
        {
          error:
            "Provide either an existing client ID or at least a name and/or contact info for a new client.",
        },
        { status: 400 },
      );
    }

    const result = await createGolfClientIfUnique(db, {
      firstName: rawFirstName || null,
      lastName: rawLastName || null,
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
    client = result.client;
    customerSync = result.customerSync;
  }

  // ── Determine sales rep name for the session ─────────────────────────────────
  const salesRep = creator.name ?? null;

  const result = await db.$transaction(async (tx) => {
    const batches = await tx.$queryRaw<{ id: number; parserMode: string; demoSessionId: number | null }[]>`
      SELECT id, parserMode, demoSessionId FROM ImportBatch WHERE id = ${batchId} FOR UPDATE
    `;
    const lockedBatch = batches[0];
    if (!lockedBatch) return { status: "not_found" as const };
    if (lockedBatch.demoSessionId !== null) return { status: "linked" as const };
    const lockedBlock = getLegacyConfirmBlock(lockedBatch);
    if (lockedBlock) return { status: "blocked" as const, block: lockedBlock };

    const demoSession = await tx.demoSession.create({
      data: {
        clientId: client.id,
        assignedStaffUserId: creator.id,
        lockerToken: randomUUID(),
        demoDate: demoParsed,
        salesRep,
        notes,
        journeyStage: "demo_completed",
      },
      select: {
        id: true,
        lockerToken: true,
        demoDate: true,
        salesRep: true,
        notes: true,
      },
    });
    await tx.importBatch.update({
      where: { id: batchId },
      data: { demoSessionId: demoSession.id, status: "approved" },
    });
    return { status: "created" as const, demoSession };
  });
  if (result.status === "not_found") {
    return NextResponse.json({ error: "Import batch not found." }, { status: 404 });
  }
  if (result.status === "linked") {
    return NextResponse.json({ error: "This import has already been confirmed." }, { status: 409 });
  }
  if (result.status === "blocked") {
    return NextResponse.json(
      { error: result.block.error, code: result.block.code },
      { status: result.block.status },
    );
  }
  const { demoSession } = result;

  // TODO: Create DemoClubTest records (one per ImportClubSummary where includeInReport === true)
  // TODO: Create ClubTestMetrics for each DemoClubTest from ImportClubSummary averages
  // TODO: Generate Swing Locker page and populate demoSession.lockerUrl
  // TODO: Trigger GHL sync (contact create/update + opportunity + locker-ready tag)

  return NextResponse.json({
    success: true,
    demoSessionId: demoSession.id,
    golfClientId: client.id,
    customerSync,
    clientName: [client.firstName, client.lastName].filter(Boolean).join(" ") || null,
    lockerToken: demoSession.lockerToken,
  });
}
