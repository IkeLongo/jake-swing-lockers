import { db } from "@/lib/db";
import {
  buildLockerEngagementItems,
  FAILED_ACCESS_INVITE_EVENT_TYPE,
  getLockerEngagementWindow,
  SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
  summarizeLockerEngagement,
} from "@/lib/locker-engagement";

const LOCKER_VIEW_TRACKING_MIGRATION =
  "20261129120000_add_locker_first_viewed_at";

export async function getLockerTrackingStartedAt(): Promise<Date> {
  const migrations = await db.$queryRaw<
    Array<{ trackingStartedAt: Date | null }>
  >`
    SELECT MIN(finished_at) AS trackingStartedAt
    FROM _prisma_migrations
    WHERE migration_name = ${LOCKER_VIEW_TRACKING_MIGRATION}
      AND finished_at IS NOT NULL
      AND rolled_back_at IS NULL
  `;
  const trackingStartedAt = migrations[0]?.trackingStartedAt;
  if (!trackingStartedAt) {
    throw new Error(
      "Locker engagement is unavailable because the fitting view-tracking migration has not been applied.",
    );
  }

  return trackingStartedAt;
}

export async function getLockerEngagementData(now = new Date()) {
  const trackingStartedAt = await getLockerTrackingStartedAt();
  const { start: windowStart } = getLockerEngagementWindow(
    now,
    trackingStartedAt,
  );
  const candidates = await db.demoSession.findMany({
    where: {
      status: "finalized",
      ghlSyncEvents: {
        some: {
          eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
          status: "success",
          createdAt: { gte: windowStart, lte: now },
        },
      },
    },
    select: {
      id: true,
      status: true,
      lockerFirstViewedAt: true,
      client: {
        select: { firstName: true, lastName: true, email: true },
      },
      ghlSyncEvents: {
        where: {
          eventType: {
            in: [
              SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
              FAILED_ACCESS_INVITE_EVENT_TYPE,
            ],
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { eventType: true, status: true, createdAt: true },
      },
      importBatches: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { id: true },
      },
    },
  });

  const items = buildLockerEngagementItems(
    candidates,
    now,
    trackingStartedAt,
  );
  return {
    items,
    stats: summarizeLockerEngagement(items),
    now,
  };
}
