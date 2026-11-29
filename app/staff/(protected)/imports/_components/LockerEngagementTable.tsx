"use client";

import Link from "next/link";
import { useState } from "react";
import {
  filterLockerEngagementItems,
  LOCKER_ENGAGEMENT_FILTERS,
  type LockerEngagementFilter,
} from "@/lib/locker-engagement";
import type { LockerReminderEngagementItem } from "@/lib/locker-reminders";
import LockerReminderAction from "./LockerReminderAction";

const FILTER_LABELS: Record<LockerEngagementFilter, string> = {
  "all-sent": "All Sent",
  opened: "Opened",
  unopened: "Unopened",
};

function formatSentAt(date: Date): string {
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

function formatReminderAt(date: Date | null): string {
  return date ? formatSentAt(date) : "—";
}

function formatTimeSinceSent(sentAt: Date, now: Date): string {
  const elapsedDays = Math.floor(
    Math.max(0, now.getTime() - sentAt.getTime()) / (24 * 60 * 60 * 1000),
  );
  return elapsedDays === 0
    ? "Less than 1 day"
    : `${elapsedDays} day${elapsedDays === 1 ? "" : "s"}`;
}

function getDetailsHref(
  item: LockerReminderEngagementItem,
  filter: LockerEngagementFilter,
): string {
  if (item.latestImportBatchId !== null) {
    return `/staff/imports/${item.latestImportBatchId}/map`;
  }

  const returnHref = `/staff/imports?engagement=${filter}`;
  return `/staff/demo-sessions/${item.sessionId}/preview-locker?from=${encodeURIComponent(returnHref)}`;
}

export default function LockerEngagementTable({
  items,
  filter,
  now,
}: {
  items: readonly LockerReminderEngagementItem[];
  filter: LockerEngagementFilter;
  now: Date;
}) {
  const [lastReminderOverrides, setLastReminderOverrides] = useState<
    Record<number, Date>
  >({});
  const filteredItems = filterLockerEngagementItems(items, filter);
  const handleReminderSent = (sessionId: number, sentAt: Date | null) => {
    if (!sentAt) return;
    setLastReminderOverrides((current) => ({ ...current, [sessionId]: sentAt }));
  };

  return (
    <>
      <nav
        aria-label="Locker engagement filters"
        className="mb-5 flex flex-wrap gap-2"
      >
        {LOCKER_ENGAGEMENT_FILTERS.map((filterValue) => (
          <Link
            key={filterValue}
            href={`/staff/imports?engagement=${filterValue}`}
            aria-current={filterValue === filter ? "page" : undefined}
            className={
              filterValue === filter
                ? "rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground"
                : "rounded-full border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted"
            }
          >
            {FILTER_LABELS[filterValue]}
          </Link>
        ))}
      </nav>

      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-10 text-center shadow-sm">
          <p className="text-sm text-muted-foreground">
            {items.length === 0
              ? "No eligible finalized fittings were first sent access during the last 30 days of reliable tracking."
              : `No ${FILTER_LABELS[filter].toLowerCase()} fittings match the last 30 days.`}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
          <table className="min-w-full text-sm font-body">
            <thead className="border-b border-border bg-muted">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Fitting
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Customer
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Access Sent
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Time Since Sent
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Engagement
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Last Reminder
                </th>
                <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredItems.map((item) => (
                <tr key={item.sessionId} className="hover:bg-muted/40">
                  <td className="px-4 py-3 font-medium text-foreground">
                    Fitting #{item.sessionId}
                  </td>
                  <td className="px-4 py-3 text-card-foreground">
                    <span className="block font-medium">{item.customerName}</span>
                    {item.customerEmail && (
                      <span className="block text-xs text-muted-foreground">
                        {item.customerEmail}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {formatSentAt(item.firstSentAt)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {formatTimeSinceSent(item.firstSentAt, now)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        item.state === "opened"
                          ? "inline-flex rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-foreground"
                          : "inline-flex rounded-full border border-accent/40 bg-accent/15 px-2.5 py-1 text-xs font-semibold text-foreground"
                      }
                    >
                      {item.state === "opened" ? "Opened" : "Unopened"}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                    {formatReminderAt(
                      lastReminderOverrides[item.sessionId] ??
                        item.latestSuccessfulReminderAt,
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-col items-end gap-2">
                      <LockerReminderAction
                        item={item}
                        onSent={handleReminderSent}
                      />
                      <Link
                        href={getDetailsHref(item, filter)}
                        className="whitespace-nowrap rounded-sm font-body text-xs font-semibold text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        View Fitting
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
