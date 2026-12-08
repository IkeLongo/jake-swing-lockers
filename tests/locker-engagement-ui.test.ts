import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import DashboardStats from "../app/staff/_components/DashboardStats";
import LockerEngagementTable from "../app/staff/(protected)/imports/_components/LockerEngagementTable";
import type { LockerEngagementFilter } from "../lib/locker-engagement";
import {
  LockerReminderConfirmationDialog,
  LockerReminderFeedback,
  requestLockerReminder,
} from "../app/staff/(protected)/imports/_components/LockerReminderAction";
import type { LockerReminderEngagementItem } from "../lib/locker-reminders";

test("dashboard open-rate card shows the 30-day label and links to unopened fittings", () => {
  const markup = renderToStaticMarkup(
    createElement(DashboardStats, {
      activeOpportunities: 2,
      activeOpportunitiesDescription: "Mapped opportunities",
      missingOpportunityCount: 0,
      needsReview: 1,
      openPurchaseRequests: 3,
      newPurchaseRequests: 2,
      inProgressPurchaseRequests: 1,
      lockerEngagement: {
        openRatePercent: 67,
        openedCount: 2,
        eligibleCount: 3,
        unopenedCount: 1,
      },
    }),
  );

  assert.match(markup, /Locker Open Rate/);
  assert.match(markup, /67%/);
  assert.match(markup, /Last 30 Days/);
  assert.doesNotMatch(markup, /opened · 3 eligible · 1 unopened/);
  assert.match(markup, /href="\/staff\/imports\?engagement=unopened"/);
});

test("dashboard open-rate card keeps the empty-cohort value and 30-day label", () => {
  const markup = renderToStaticMarkup(
    createElement(DashboardStats, {
      activeOpportunities: 0,
      activeOpportunitiesDescription: "Mapped opportunities",
      missingOpportunityCount: 0,
      needsReview: 0,
      openPurchaseRequests: 0,
      newPurchaseRequests: 0,
      inProgressPurchaseRequests: 0,
      lockerEngagement: {
        openRatePercent: null,
        openedCount: 0,
        eligibleCount: 0,
        unopenedCount: 0,
      },
    }),
  );

  assert.match(markup, /Last 30 Days/);
  assert.doesNotMatch(markup, /No eligible fittings/);
  assert.match(markup, /href="\/staff\/imports\?engagement=unopened"/);
});

test("dashboard warns about excluded missing opportunities without hiding retrieval failures", () => {
  const props = {
    activeOpportunities: 2,
    activeOpportunitiesDescription: "Mapped opportunities",
    missingOpportunityCount: 1,
    needsReview: 0,
    openPurchaseRequests: 0,
    newPurchaseRequests: 0,
    inProgressPurchaseRequests: 0,
    lockerEngagement: {
      openRatePercent: null,
      openedCount: 0,
      eligibleCount: 0,
      unopenedCount: 0,
    },
  };
  const complete = renderToStaticMarkup(createElement(DashboardStats, props));
  assert.match(complete, /1 missing GHL opportunity excluded/);
  assert.match(complete, />2<\/div>/);

  const incomplete = renderToStaticMarkup(createElement(DashboardStats, {
    ...props,
    activeOpportunities: null,
    activeOpportunitiesDescription: "GHL retrieval unavailable or incomplete",
    missingOpportunityCount: 2,
  }));
  assert.match(incomplete, /GHL retrieval unavailable or incomplete/);
  assert.match(incomplete, /2 missing GHL opportunities excluded/);
  assert.match(incomplete, />—<\/div>/);
});

const appRouter = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
};

function renderEngagementTable(
  items: LockerReminderEngagementItem[],
  filter: LockerEngagementFilter = "unopened",
) {
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: appRouter },
      createElement(LockerEngagementTable, {
        items,
        filter,
        now: new Date("2026-11-28T10:00:00.000Z"),
      }),
    ),
  );
}

function engagementItem(
  overrides: Partial<LockerReminderEngagementItem> = {},
): LockerReminderEngagementItem {
  return {
    sessionId: 31,
    customerName: "Alex Golfer",
    customerEmail: "alex@example.test",
    firstSentAt: new Date("2026-11-20T10:00:00.000Z"),
    state: "unopened",
    latestImportBatchId: 14,
    latestSuccessfulReminderAt: null,
    reminderEligible: true,
    reminderIneligibilityReason: null,
    ...overrides,
  };
}

test("engagement history preserves filters, sorting data, view action, and adds reminder column", () => {
  const items: LockerReminderEngagementItem[] = [
    engagementItem(),
  ];
  const markup = renderEngagementTable(items);

  assert.match(markup, /All Sent/);
  assert.match(markup, /Opened/);
  assert.match(markup, /Unopened/);
  assert.match(markup, /href="\/staff\/imports\?engagement=all-sent"/);
  assert.match(markup, /href="\/staff\/imports\?engagement=opened"/);
  assert.match(markup, /href="\/staff\/imports\?engagement=unopened"/);
  assert.match(markup, /Fitting #31/);
  assert.match(markup, /Alex Golfer/);
  assert.match(markup, /8 days/);
  assert.match(markup, /href="\/staff\/imports\/14\/map"/);
  assert.match(markup, /Last Reminder/);
  assert.match(markup, />—<\/td>/);
  assert.match(markup, /Send Reminder/);
  assert.match(
    markup,
    /class="whitespace-nowrap rounded-sm font-body text-xs font-semibold text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"/,
  );
});

test("ineligible unopened fittings show their last reminder and shared cooldown reason", () => {
  const markup = renderEngagementTable([
    engagementItem({
      latestSuccessfulReminderAt: new Date("2026-11-24T10:00:00.000Z"),
      reminderEligible: false,
      reminderIneligibilityReason: "reminder-cooldown",
    }),
  ]);

  assert.match(markup, /Nov 24, 2026/);
  assert.match(markup, /A reminder was sent within the last 7 days/);
  assert.match(markup, /<button[^>]*disabled=""/);
});

test("unverified contacts remain disabled with the shared eligibility explanation", () => {
  const markup = renderEngagementTable([
    engagementItem({
      reminderEligible: false,
      reminderIneligibilityReason: "unverified-contact",
    }),
  ]);

  assert.match(markup, /Swing Locker contact needs verification/);
  assert.match(markup, /<button[^>]*disabled=""/);
});

test("opened fittings display no reminder action", () => {
  const markup = renderEngagementTable([
    engagementItem({
      state: "opened",
      reminderEligible: false,
      reminderIneligibilityReason: "already-opened",
    }),
  ], "all-sent");

  assert.doesNotMatch(markup, /Send Reminder/);
  assert.match(markup, /View Fitting/);
});

test("confirmation dialog shows the customer, fitting, confirmation, and controls", () => {
  const item = engagementItem();
  const markup = renderToStaticMarkup(
    createElement(LockerReminderConfirmationDialog, {
      item,
      sending: false,
      error: null,
      onCancel() {},
      onConfirm() {},
    }),
  );

  assert.match(markup, /role="dialog"/);
  assert.match(markup, /Alex Golfer/);
  assert.match(markup, /alex@example\.test/);
  assert.match(markup, /Fitting #31/);
  assert.match(markup, /Send one reminder email with a link/);
  assert.match(markup, /Cancel/);
  assert.match(markup, /Send Reminder/);
});

test("sending disables confirmation and displays loading; failures are announced", () => {
  const item = engagementItem();
  const loadingMarkup = renderToStaticMarkup(
    createElement(LockerReminderConfirmationDialog, {
      item,
      sending: true,
      error: null,
      onCancel() {},
      onConfirm() {},
    }),
  );
  const failureMarkup = renderToStaticMarkup(
    createElement(LockerReminderConfirmationDialog, {
      item,
      sending: false,
      error: "GHL is unavailable.",
      onCancel() {},
      onConfirm() {},
    }),
  );
  const successMarkup = renderToStaticMarkup(
    createElement(LockerReminderFeedback, {
      kind: "success",
      message: "GHL accepted the reminder email. Inbox delivery is not confirmed.",
    }),
  );

  assert.match(loadingMarkup, /Sending\.\.\./);
  assert.match(loadingMarkup, /disabled=""/);
  assert.match(failureMarkup, /role="alert"/);
  assert.match(failureMarkup, /GHL is unavailable/);
  assert.match(successMarkup, /role="status"/);
  assert.match(successMarkup, /Inbox delivery is not confirmed/);
});

test("reminder requests report mocked success, delivery failure, and server eligibility changes", async () => {
  const sentRequest: Array<{ url: string; method: string | undefined }> = [];
  const success = await requestLockerReminder(31, async (input, init) => {
    sentRequest.push({ url: String(input), method: init?.method });
    return new Response(
      JSON.stringify({
        success: true,
        sentAt: "2026-11-28T12:00:00.000Z",
        message: "GHL accepted the reminder email.",
      }),
      { status: 200 },
    );
  });
  const failure = await requestLockerReminder(31, async () =>
    new Response(JSON.stringify({ error: "GHL unavailable." }), {
      status: 502,
    }),
  );
  const eligibilityChanged = await requestLockerReminder(31, async () =>
    new Response(JSON.stringify({ error: "A reminder was sent recently." }), {
      status: 409,
    }),
  );

  assert.deepEqual(sentRequest, [{
    url: "/api/staff/demo-sessions/31/send-reminder",
    method: "POST",
  }]);
  assert.equal(success.success, true);
  if (success.success) {
    assert.equal(success.sentAt?.toISOString(), "2026-11-28T12:00:00.000Z");
  }
  assert.equal(failure.success, false);
  if (!failure.success) {
    assert.equal(failure.message, "GHL unavailable.");
    assert.equal(failure.eligibilityChanged, false);
  }
  assert.equal(eligibilityChanged.success, false);
  if (!eligibilityChanged.success) {
    assert.equal(eligibilityChanged.eligibilityChanged, true);
  }
});
