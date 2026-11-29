import { parseEmailStrict } from "@/lib/imports/customer-identifiers";
import {
  buildLockerEngagementItems,
  type LockerEngagementCandidate,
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

export function createLockerReminderEligibilityError(
  reason: LockerReminderIneligibilityReason,
): LockerReminderRequestError {
  const messages: Record<LockerReminderIneligibilityReason, string> = {
    "not-finalized": "Only finalized fittings are eligible for a reminder.",
    "outside-engagement-cohort":
      "This fitting is not in the eligible 30-day Swing Locker engagement cohort.",
    "initial-wait-period":
      "At least three days must pass after the first successful access send before a reminder can be sent.",
    "already-opened": "This fitting has already been opened.",
    "purchase-request-exists":
      "A purchase request exists for this fitting, so a reminder is not needed.",
    "reminder-pending":
      "A reminder is already being sent for this fitting. Please wait before trying again.",
    "reminder-cooldown":
      "A reminder was successfully sent within the last seven days.",
    "invalid-customer-email":
      "The customer does not have a valid email address for a reminder.",
    "unverified-contact":
      "The customer's Swing Locker contact could not be verified.",
  };
  const status =
    reason === "invalid-customer-email" || reason === "unverified-contact"
      ? 422
      : 409;

  return new LockerReminderRequestError(messages[reason], status, reason);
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
