import test from "node:test";
import assert from "node:assert/strict";
import {
  FAILED_ACCESS_INVITE_EVENT_TYPE,
  SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
} from "@/lib/locker-engagement";
import {
  LOCKER_REMINDER_COOLDOWN_MS,
  LOCKER_REMINDER_MIN_WAIT_MS,
  LOCKER_REMINDER_PENDING_TIMEOUT_MS,
  LOCKER_REMINDER_EVENT_TYPE,
  resolveLockerReminderEligibility,
  type LockerReminderCandidate,
} from "@/lib/locker-reminders";

const now = new Date("2026-03-10T12:00:00.000Z");
const trackingStartedAt = new Date("2026-01-01T00:00:00.000Z");

function makeCandidate(
  overrides: Partial<LockerReminderCandidate> = {},
): LockerReminderCandidate {
  const firstSentAt = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000);
  return {
    id: 26,
    status: "finalized",
    lockerFirstViewedAt: null,
    client: {
      firstName: "Alex",
      lastName: "Golfer",
      email: "alex@example.com",
    },
    ghlSyncEvents: [
      {
        eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
        status: "success",
        createdAt: firstSentAt,
      },
    ],
    importBatches: [{ id: 9 }],
    hasPurchaseRequest: false,
    hasVerifiedSwingLockerContact: true,
    reminderEvents: [],
    ...overrides,
  };
}

function resolve(
  candidate: LockerReminderCandidate,
  at = now,
  cutoff = trackingStartedAt,
) {
  return resolveLockerReminderEligibility(candidate, at, cutoff);
}

test("requires a finalized fitting in the rolling 30-day tracking cohort", () => {
  const firstSentAt = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const exactBoundary = makeCandidate({
    ghlSyncEvents: [{
      eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
      status: "success",
      createdAt: firstSentAt,
    }],
  });
  assert.equal(resolve(exactBoundary).eligible, true);

  const tooOld = makeCandidate({
    ghlSyncEvents: [{
      eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
      status: "success",
      createdAt: new Date(firstSentAt.getTime() - 1),
    }],
  });
  assert.equal(resolve(tooOld).reason, "outside-engagement-cohort");
  assert.equal(resolve(makeCandidate({ status: "reviewing" })).reason, "not-finalized");

  const beforeTracking = makeCandidate({
    ghlSyncEvents: [{
      eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
      status: "success",
      createdAt: new Date(trackingStartedAt.getTime() - 1),
    }],
  });
  assert.equal(resolve(beforeTracking).reason, "outside-engagement-cohort");
});

test("requires at least three days after the first successful access send", () => {
  const sendAt = new Date(now.getTime() - LOCKER_REMINDER_MIN_WAIT_MS);
  const candidate = makeCandidate({
    ghlSyncEvents: [{
      eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
      status: "success",
      createdAt: sendAt,
    }],
  });
  assert.equal(resolve(candidate).eligible, true);

  const oneMillisecondEarly = makeCandidate({
    ghlSyncEvents: [{
      eventType: SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
      status: "success",
      createdAt: new Date(sendAt.getTime() + 1),
    }],
  });
  assert.equal(resolve(oneMillisecondEarly).reason, "initial-wait-period");
});

test("unsent and failed initial invitations are outside the engagement cohort", () => {
  const unsent = makeCandidate({ ghlSyncEvents: [] });
  const failed = makeCandidate({
    ghlSyncEvents: [{
      eventType: FAILED_ACCESS_INVITE_EVENT_TYPE,
      status: "error",
      createdAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
    }],
  });
  assert.equal(resolve(unsent).reason, "outside-engagement-cohort");
  assert.equal(resolve(failed).reason, "outside-engagement-cohort");
});

test("opened fittings and fittings with any purchase request are suppressed", () => {
  assert.equal(
    resolve(makeCandidate({ lockerFirstViewedAt: new Date(now.getTime() - 1) })).reason,
    "already-opened",
  );
  assert.equal(
    resolve(makeCandidate({ hasPurchaseRequest: true })).reason,
    "purchase-request-exists",
  );
});

test("a successful reminder blocks for seven days, with the exact boundary eligible", () => {
  const justInsideCooldown = makeCandidate({
    reminderEvents: [{
      status: "success",
      createdAt: new Date(now.getTime() - LOCKER_REMINDER_COOLDOWN_MS + 1),
    }],
  });
  assert.equal(resolve(justInsideCooldown).reason, "reminder-cooldown");

  const atCooldownBoundary = makeCandidate({
    reminderEvents: [{
      status: "success",
      createdAt: new Date(now.getTime() - LOCKER_REMINDER_COOLDOWN_MS),
    }],
  });
  assert.equal(resolve(atCooldownBoundary).eligible, true);
});

test("latest reminder date uses the most recent success and ignores failed sends", () => {
  const latestSuccess = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const result = resolve(makeCandidate({
    reminderEvents: [
      {
        status: "success",
        createdAt: new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000),
      },
      { status: "success", createdAt: latestSuccess },
      { status: "error", createdAt: new Date(now.getTime() - 1000) },
    ],
  }));

  assert.equal(result.latestSuccessfulReminderAt, latestSuccess);
  assert.equal(result.reason, "reminder-cooldown");
});

test("failed attempts may be retried and an active pending attempt blocks repeats", () => {
  const failed = makeCandidate({
    reminderEvents: [{
      status: "error",
      createdAt: new Date(now.getTime() - 1000),
    }],
  });
  assert.equal(resolve(failed).eligible, true);

  const pending = makeCandidate({
    reminderEvents: [{
      status: "pending",
      createdAt: new Date(now.getTime() - 1000),
    }],
  });
  assert.equal(resolve(pending).reason, "reminder-pending");

  const abandonedPending = makeCandidate({
    reminderEvents: [{
      status: "pending",
      createdAt: new Date(now.getTime() - LOCKER_REMINDER_PENDING_TIMEOUT_MS),
    }],
  });
  assert.equal(resolve(abandonedPending).eligible, true);
});

test("requires a valid customer email and a verified Swing Locker contact", () => {
  assert.equal(
    resolve(makeCandidate({ client: { firstName: "Alex", lastName: null, email: "bad" } })).reason,
    "invalid-customer-email",
  );
  assert.equal(
    resolve(makeCandidate({ hasVerifiedSwingLockerContact: false })).reason,
    "unverified-contact",
  );
});

test("eligibility remains independent per fitting and ignores lifecycle classifications", () => {
  const fittingA = {
    ...makeCandidate(),
    id: 26,
    fittingStage: "Purchased",
    opportunityStatus: "inactive",
  };
  const fittingB = {
    ...makeCandidate({ lockerFirstViewedAt: new Date(now.getTime() - 1000) }),
    id: 27,
    fittingStage: "Considering Purchase",
    opportunityStatus: "active",
  };

  assert.equal(resolve(fittingA).eligible, true);
  assert.equal(resolve(fittingB).reason, "already-opened");
  assert.equal(LOCKER_REMINDER_EVENT_TYPE, "swing_locker_reminder_email");
});
