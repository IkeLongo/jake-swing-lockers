import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStaffSessionFromRequest } from "@/lib/auth/requireStaffSession";
import { finalizeStagedImport } from "@/lib/imports/staged-finalization";
import { createPrismaStagedFinalizeDeps } from "@/lib/imports/staged-finalization-store";
import { attemptCustomerSync } from "@/lib/ghl/attemptCustomerSync";

export const maxDuration = 60;
// POST /api/staff/imports/[id]/finalize
//
// Locally finalizes a staged TrackMan import from the state already stored on
// the ImportBatch, with an explicitly validated assigned staff member.
// The customer contact attempt runs only after the finalization transaction.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const staffSession = await getStaffSessionFromRequest(req);
  if (!staffSession) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
    return NextResponse.json({ error: "Invalid batch ID." }, { status: 400 });
  }
  const batchId = Number(id);

  try {
    let body: Record<string, unknown> = {};
    const rawBody = await req.text();
    if (rawBody) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
      if (Object.keys(body).some((key) => key !== "assignedStaffUserId")) {
        return NextResponse.json({ error: "Unsupported request field." }, { status: 400 });
      }
    }

    const staffUser = await db.staffUser.findUnique({
      where: { id: staffSession.staffUserId },
      select: { id: true, name: true, isActive: true },
    });
    if (!staffUser?.isActive) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const requestedStaffUserId =
      body.assignedStaffUserId === undefined
        ? staffUser.id
        : body.assignedStaffUserId;
    if (
      typeof requestedStaffUserId !== "number" ||
      !Number.isSafeInteger(requestedStaffUserId) ||
      requestedStaffUserId < 1
    ) {
      return NextResponse.json(
        { error: "assignedStaffUserId must be a positive integer." },
        { status: 400 },
      );
    }
    const assignedStaffUser =
      requestedStaffUserId === staffUser.id
        ? staffUser
        : await db.staffUser.findUnique({
            where: { id: requestedStaffUserId },
            select: { id: true, isActive: true },
          });
    if (!assignedStaffUser) {
      return NextResponse.json({ error: "Assigned staff member not found." }, { status: 404 });
    }
    if (!assignedStaffUser.isActive) {
      return NextResponse.json(
        { error: "Assigned staff member must be active." },
        { status: 400 },
      );
    }

    const result = await finalizeStagedImport(
      createPrismaStagedFinalizeDeps(db),
      {
        batchId,
        salesRep: staffUser.name ?? null,
        assignedStaffUserId: assignedStaffUser.id,
      },
    );

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: result.code, retryable: result.retryable },
        { status: result.status },
      );
    }

    const customerSync = await attemptCustomerSync(result.golfClientId);
    return NextResponse.json({
      success: true,
      alreadyFinalized: result.alreadyFinalized,
      demoSessionId: result.demoSessionId,
      golfClientId: result.golfClientId,
      opportunityResolution: result.opportunityResolution,
      ghlOpportunityId: result.ghlOpportunityId,
      clubCount: result.clubCount,
      customerSync,
    });
  } catch (error) {
    console.error("[POST /api/staff/imports/[id]/finalize]", error);
    return NextResponse.json(
      {
        error: "Failed to finalize the fitting. Nothing was saved; please try again.",
        code: "internal_error",
        retryable: true,
      },
      { status: 500 },
    );
  }
}
