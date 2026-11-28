import { type NextRequest, NextResponse } from "next/server";
import { getSwingLockerSessionFromRequest } from "@/lib/auth/requireSwingLockerSession";
import { db } from "@/lib/db";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = getSwingLockerSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id)) {
    return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
  }
  const sessionId = Number(id);
  if (!Number.isSafeInteger(sessionId)) {
    return NextResponse.json({ error: "Invalid session ID" }, { status: 400 });
  }

  try {
    await db.demoSession.updateMany({
      where: {
        id: sessionId,
        clientId: session.golfClientId,
        status: "finalized",
        lockerFirstViewedAt: null,
      },
      data: { lockerFirstViewedAt: new Date() },
    });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("[locker-view] Failed to persist fitting view:", error);
    return NextResponse.json(
      { error: "Unable to record fitting view" },
      { status: 500 },
    );
  }
}
