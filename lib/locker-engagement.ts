export const LOCKER_ENGAGEMENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE =
  "access_invite_email_tag_success";
export const FAILED_ACCESS_INVITE_EVENT_TYPE = "access_invite_failed";

export const LOCKER_ENGAGEMENT_FILTERS = [
  "all-sent",
  "opened",
  "unopened",
] as const;

export type LockerEngagementFilter =
  (typeof LOCKER_ENGAGEMENT_FILTERS)[number];

export type LockerEngagementState = "opened" | "unopened";

export interface LockerEngagementCandidate {
  id: number;
  status: string;
  lockerFirstViewedAt: Date | null;
  client: {
    firstName: string | null;
    lastName: string | null;
    email: string | null;
  };
  ghlSyncEvents: readonly {
    eventType: string;
    status: string;
    createdAt: Date;
  }[];
  importBatches: readonly { id: number }[];
}

export interface LockerEngagementItem {
  sessionId: number;
  customerName: string;
  customerEmail: string | null;
  firstSentAt: Date;
  state: LockerEngagementState;
  latestImportBatchId: number | null;
}

export interface LockerEngagementStats {
  openRatePercent: number | null;
  openedCount: number;
  eligibleCount: number;
  unopenedCount: number;
}

export function parseLockerEngagementFilter(
  value: string | string[] | undefined,
): LockerEngagementFilter | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (
    candidate === "all-sent" ||
    candidate === "opened" ||
    candidate === "unopened"
  ) {
    return candidate;
  }
  return null;
}

export function getLockerEngagementWindow(
  now: Date,
  trackingStartedAt: Date,
): { start: Date; end: Date } {
  return {
    start: new Date(
      Math.max(
        now.getTime() - LOCKER_ENGAGEMENT_WINDOW_MS,
        trackingStartedAt.getTime(),
      ),
    ),
    end: now,
  };
}

export function buildLockerEngagementItems(
  candidates: readonly LockerEngagementCandidate[],
  now: Date,
  trackingStartedAt: Date,
): LockerEngagementItem[] {
  const window = getLockerEngagementWindow(now, trackingStartedAt);

  return candidates
    .flatMap((candidate) => {
      if (candidate.status !== "finalized") return [];

      const firstSuccessfulSend = candidate.ghlSyncEvents
        .filter(
          (event) =>
            event.eventType === SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE &&
            event.status === "success",
        )
        .map((event) => event.createdAt)
        .filter((date) => Number.isFinite(date.getTime()))
        .sort((left, right) => left.getTime() - right.getTime())[0];

      if (
        !firstSuccessfulSend ||
        firstSuccessfulSend < window.start ||
        firstSuccessfulSend > window.end
      ) {
        return [];
      }

      const state: LockerEngagementState =
        candidate.lockerFirstViewedAt === null ? "unopened" : "opened";
      return [{
        sessionId: candidate.id,
        customerName:
          [candidate.client.firstName, candidate.client.lastName]
            .filter(Boolean)
            .join(" ") ||
          candidate.client.email ||
          "Unknown Customer",
        customerEmail: candidate.client.email,
        firstSentAt: firstSuccessfulSend,
        state,
        latestImportBatchId: candidate.importBatches[0]?.id ?? null,
      }];
    })
    .sort(
      (left, right) =>
        left.firstSentAt.getTime() - right.firstSentAt.getTime() ||
        left.sessionId - right.sessionId,
    );
}

export function summarizeLockerEngagement(
  items: readonly LockerEngagementItem[],
): LockerEngagementStats {
  const openedCount = items.filter((item) => item.state === "opened").length;
  const eligibleCount = items.length;
  const unopenedCount = eligibleCount - openedCount;

  return {
    openRatePercent:
      eligibleCount === 0
        ? null
        : Math.round((openedCount / eligibleCount) * 100),
    openedCount,
    eligibleCount,
    unopenedCount,
  };
}

export function filterLockerEngagementItems(
  items: readonly LockerEngagementItem[],
  filter: LockerEngagementFilter,
): LockerEngagementItem[] {
  if (filter === "all-sent") return [...items];
  return items.filter((item) => item.state === filter);
}
