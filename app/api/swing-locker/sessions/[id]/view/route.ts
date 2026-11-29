import { type NextRequest, NextResponse } from "next/server";
import { getSwingLockerSessionFromRequest } from "@/lib/auth/requireSwingLockerSession";
import { db } from "@/lib/db";
import {
  getLatestFittingViewStageSync,
  synchronizeOpportunityTransition,
} from "@/lib/ghl/opportunityTransitionSync";

const VIEW_STAGE_SYNC_RETRY_DELAY_MS = 60_000;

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
    const fitting = await db.demoSession.findFirst({
      where: {
        id: sessionId,
        clientId: session.golfClientId,
        status: "finalized",
      },
      select: {
        id: true,
        ghlOpportunityId: true,
        lockerFirstViewedAt: true,
        client: { select: { ghlContactId: true } },
      },
    });
    if (!fitting) return new NextResponse(null, { status: 204 });

    const firstView = await db.demoSession.updateMany({
      where: {
        id: sessionId,
        clientId: session.golfClientId,
        status: "finalized",
        lockerFirstViewedAt: null,
      },
      data: { lockerFirstViewedAt: new Date() },
    });

    if (fitting.ghlOpportunityId && fitting.client.ghlContactId) {
      const lastAttempt =
        firstView.count === 0
          ? await getLatestFittingViewStageSync(sessionId)
          : null;
      const shouldRetry =
        !lastAttempt ||
        (["error", "busy", "pending"].includes(lastAttempt.status) &&
          Date.now() - lastAttempt.createdAt.getTime() >=
            VIEW_STAGE_SYNC_RETRY_DELAY_MS);

      if (firstView.count > 0 || shouldRetry) {
        const transition = await synchronizeOpportunityTransition({
          demoSessionId: sessionId,
          opportunityId: fitting.ghlOpportunityId,
          expectedContactId: fitting.client.ghlContactId,
          event: { type: "fitting-viewed" },
        });
        if (
          transition.status === "failed" ||
          transition.status === "refused" ||
          transition.status === "busy"
        ) {
          console.warn(
            "[locker-view] Opportunity stage synchronization did not complete:",
            transition.status === "failed"
              ? transition.error
              : transition.reason
          );
        }
      }
    }

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("[locker-view] Failed to persist fitting view:", error);
    return NextResponse.json(
      { error: "Unable to record fitting view" },
      { status: 500 },
    );
  }
}
