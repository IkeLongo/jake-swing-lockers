import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStaffSessionFromRequest } from "@/lib/auth/requireStaffSession";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const staffSession = await getStaffSessionFromRequest(req);
  if (!staffSession) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const actor = await db.staffUser.findUnique({
      where: { id: staffSession.staffUserId },
      select: { id: true, isActive: true },
    });
    if (!actor?.isActive) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id } = await params;
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      return NextResponse.json({ error: "Invalid session ID." }, { status: 400 });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !("assignedStaffUserId" in body)
    ) {
      return NextResponse.json(
        { error: "Provide only assignedStaffUserId." },
        { status: 400 },
      );
    }
    const assignedStaffUserId = (body as { assignedStaffUserId: unknown })
      .assignedStaffUserId;
    if (
      typeof assignedStaffUserId !== "number" ||
      !Number.isSafeInteger(assignedStaffUserId) ||
      assignedStaffUserId < 1
    ) {
      return NextResponse.json(
        { error: "assignedStaffUserId must be a positive integer." },
        { status: 400 },
      );
    }

    const existing = await db.demoSession.findUnique({
      where: { id: Number(id) },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Demo session not found." },
        { status: 404 },
      );
    }

    const assignedStaffUser = await db.staffUser.findUnique({
      where: { id: assignedStaffUserId },
      select: { id: true, name: true, isActive: true },
    });
    if (!assignedStaffUser) {
      return NextResponse.json(
        { error: "Assigned staff member not found." },
        { status: 404 },
      );
    }
    if (!assignedStaffUser.isActive) {
      return NextResponse.json(
        { error: "Assigned staff member must be active." },
        { status: 400 },
      );
    }

    await db.demoSession.update({
      where: { id: existing.id },
      data: { assignedStaffUserId: assignedStaffUser.id },
    });
    return NextResponse.json({
      success: true,
      assignedStaffUser: {
        id: assignedStaffUser.id,
        name: assignedStaffUser.name,
        isActive: assignedStaffUser.isActive,
      },
    });
  } catch (error) {
    console.error("[PATCH /api/staff/demo-sessions/[id]/assignment]", error);
    return NextResponse.json(
      { error: "Failed to update the assigned staff member." },
      { status: 500 },
    );
  }
}
