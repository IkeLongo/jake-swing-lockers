import { parseEmailStrict } from "@/lib/imports/customer-identifiers";
import {
  buildLockerEngagementItems,
  type LockerEngagementCandidate,
  type LockerEngagementItem,
} from "@/lib/locker-engagement";

const DAY_MS = 24 * 60 * 60 * 1000;

export const LOCKER_REMINDER_EVENT_TYPE = "swing_locker_reminder_email";
export const LOCKER_REMINDER_MIN_WAIT_MS = 3 * DAY_MS;
export const LOCKER_REMINDER_COOLDOWN_MS = 7 * DAY_MS;
export const LOCKER_REMINDER_PENDING_TIMEOUT_MS = 15 * 60 * 1000;

export interface LockerReminderCandidate extends LockerEngagementCandidate {
  hasPurchaseRequest: boolean;
  hasVerifiedSwingLockerContact: boolean;
  reminderEvents: readonly {
    status: string;
    createdAt: Date;
  }[];
}

export type LockerReminderIneligibilityReason =
  | "not-finalized"
  | "outside-engagement-cohort"
  | "initial-wait-period"
  | "already-opened"
  | "purchase-request-exists"
  | "reminder-pending"
  | "reminder-cooldown"
  | "invalid-customer-email"
  | "unverified-contact";

export interface LockerReminderEligibility {
  eligible: boolean;
  reason?: LockerReminderIneligibilityReason;
  firstSentAt: Date | null;
  latestSuccessfulReminderAt: Date | null;
  customerEmail: string | null;
}

export interface LockerReminderEngagementItem extends LockerEngagementItem {
  latestSuccessfulReminderAt: Date | null;
  reminderEligible: boolean;
  reminderIneligibilityReason: LockerReminderIneligibilityReason | null;
}

export class LockerReminderRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "LockerReminderRequestError";
  }
}

export function getLockerReminderIneligibilityMessage(
  reason: LockerReminderIneligibilityReason,
): string {
  const messages: Record<LockerReminderIneligibilityReason, string> = {
    "not-finalized": "Fitting is not finalized.",
    "outside-engagement-cohort": "Outside the eligible 30-day tracking cohort.",
    "initial-wait-period": "Wait at least 3 days after the first access send.",
    "already-opened": "Fitting has already been opened.",
    "purchase-request-exists": "A purchase request exists for this fitting.",
    "reminder-pending": "A reminder is already sending.",
    "reminder-cooldown": "A reminder was sent within the last 7 days.",
    "invalid-customer-email": "Customer email is missing or invalid.",
    "unverified-contact": "Swing Locker contact needs verification.",
  };
  return messages[reason];
}

export function createLockerReminderEligibilityError(
  reason: LockerReminderIneligibilityReason,
): LockerReminderRequestError {
  const status =
    reason === "invalid-customer-email" || reason === "unverified-contact"
      ? 422
      : 409;

  return new LockerReminderRequestError(
    getLockerReminderIneligibilityMessage(reason),
    status,
    reason,
  );
}

export function resolveLockerReminderEligibility(
  candidate: LockerReminderCandidate,
  now: Date,
  trackingStartedAt: Date,
): LockerReminderEligibility {
  const latestSuccessfulReminderAt = candidate.reminderEvents
    .filter((event) => event.status === "success")
    .map((event) => event.createdAt)
    .filter((date) => Number.isFinite(date.getTime()))
    .sort((left, right) => right.getTime() - left.getTime())[0] ?? null;

  const engagementItem = buildLockerEngagementItems(
    [candidate],
    now,
    trackingStartedAt,
  )[0];

  if (!engagementItem) {
    return {
      eligible: false,
      reason:
        candidate.status === "finalized"
          ? "outside-engagement-cohort"
          : "not-finalized",
      firstSentAt: null,
      latestSuccessfulReminderAt,
      customerEmail: null,
    };
  }

  const result = (
    reason: LockerReminderIneligibilityReason,
  ): LockerReminderEligibility => ({
    eligible: false,
    reason,
    firstSentAt: engagementItem.firstSentAt,
    latestSuccessfulReminderAt,
    customerEmail: null,
  });

  if (now.getTime() - engagementItem.firstSentAt.getTime() < LOCKER_REMINDER_MIN_WAIT_MS) {
    return result("initial-wait-period");
  }

  if (candidate.lockerFirstViewedAt !== null) {
    return result("already-opened");
  }

  if (candidate.hasPurchaseRequest) {
    return result("purchase-request-exists");
  }

  const hasActivePendingReminder = candidate.reminderEvents.some(
    (event) =>
      event.status === "pending" &&
      now.getTime() - event.createdAt.getTime() <
        LOCKER_REMINDER_PENDING_TIMEOUT_MS,
  );
  if (hasActivePendingReminder) {
    return result("reminder-pending");
  }

  if (
    latestSuccessfulReminderAt &&
    now.getTime() - latestSuccessfulReminderAt.getTime() <
      LOCKER_REMINDER_COOLDOWN_MS
  ) {
    return result("reminder-cooldown");
  }

  const parsedEmail = parseEmailStrict(candidate.client.email);
  if (!parsedEmail.ok || !parsedEmail.value) {
    return result("invalid-customer-email");
  }

  if (!candidate.hasVerifiedSwingLockerContact) {
    return result("unverified-contact");
  }

  return {
    eligible: true,
    firstSentAt: engagementItem.firstSentAt,
    latestSuccessfulReminderAt,
    customerEmail: parsedEmail.value,
  };
}
