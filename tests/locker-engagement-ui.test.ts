import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DashboardStats from "../app/staff/_components/DashboardStats";
import LockerEngagementTable from "../app/staff/(protected)/imports/_components/LockerEngagementTable";
import type { LockerEngagementItem } from "../lib/locker-engagement";

test("dashboard open-rate card shows the 30-day label and links to unopened fittings", () => {
  const markup = renderToStaticMarkup(
    createElement(DashboardStats, {
      activeOpportunities: 2,
      activeOpportunitiesDescription: "Mapped opportunities",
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

test("engagement history exposes URL filters, send age, and fitting details", () => {
  const items: LockerEngagementItem[] = [
    {
      sessionId: 31,
      customerName: "Alex Golfer",
      customerEmail: "alex@example.test",
      firstSentAt: new Date("2026-11-20T10:00:00.000Z"),
      state: "unopened",
      latestImportBatchId: 14,
    },
  ];
  const markup = renderToStaticMarkup(
    createElement(LockerEngagementTable, {
      items,
      filter: "unopened",
      now: new Date("2026-11-28T10:00:00.000Z"),
    }),
  );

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
  assert.match(
    markup,
    /class="whitespace-nowrap rounded-sm font-body text-xs font-semibold text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"/,
  );
});
