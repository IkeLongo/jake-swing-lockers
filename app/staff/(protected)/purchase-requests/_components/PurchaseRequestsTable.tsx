"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PurchaseRequestSummary } from "@/lib/queries/purchase-requests";
import {
  PURCHASE_REQUEST_STATUS_STYLES,
  PURCHASE_REQUEST_STATUSES,
  PURCHASE_REQUEST_STATUS_LABELS,
  matchesPurchaseRequestStatusFilter,
  parsePurchaseRequestStatusFilter,
  toCanonicalPurchaseRequestStatus,
  type PurchaseRequestStatusFilter,
  type PurchaseRequestStatus,
} from "@/lib/purchase-request-status";

interface Props {
  initialRequests: PurchaseRequestSummary[];
  currentStaffUserId: number;
  initialStatusFilter: PurchaseRequestStatusFilter;
}

type StaffFilter = string;

interface RowDateDebug {
  rawSessionDateValueFromDb: string;
  serializedValuePassedToClient: string;
  browserTimezone: string;
  parsedJsDateIsoString: string;
  finalFormattedDisplayValue: string;
}

const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;

function getStaffDisplayName(
  staff: NonNullable<PurchaseRequestSummary["assignedStaffUser"]>
): string {
  return staff.name?.trim() || `Staff member #${staff.id}`;
}

function fmtDate(date: Date | string, utc = false): string {
  return new Date(date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(utc ? { timeZone: "UTC" } : {}),
  });
}

function formatSessionDateOnly(date: Date | string): string {
  const raw = typeof date === "string" ? date : date.toISOString();
  const match = ISO_DATE_PREFIX.exec(raw);

  if (!match) {
    return fmtDate(date, true);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // Parse explicit Y/M/D parts so calendar dates don't shift across browser timezones.
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function PurchaseRequestsTable({
  initialRequests,
  currentStaffUserId,
  initialStatusFilter,
}: Props) {
  const debugDatesEnabled = process.env.NEXT_PUBLIC_DEBUG_DATES === "true";
  const router = useRouter();
  const [requests, setRequests] = useState(initialRequests);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<PurchaseRequestStatusFilter>(initialStatusFilter);
  const [staffFilter, setStaffFilter] = useState<StaffFilter>("all");

  const assignedStaffOptions = useMemo(() => {
    const staffById = new Map<
      number,
      NonNullable<PurchaseRequestSummary["assignedStaffUser"]>
    >();
    for (const request of requests) {
      if (request.assignedStaffUser) {
        staffById.set(request.assignedStaffUser.id, request.assignedStaffUser);
      }
    }

    return [...staffById.values()].sort((a, b) =>
      getStaffDisplayName(a).localeCompare(getStaffDisplayName(b))
    );
  }, [requests]);

  const summaryCounts = useMemo(() => {
    const counts = { new_request: 0, reviewing: 0, purchased: 0 };
    for (const request of requests) {
      const canonicalStatus = toCanonicalPurchaseRequestStatus(request.status);
      if (
        canonicalStatus === "new_request" ||
        canonicalStatus === "reviewing" ||
        canonicalStatus === "purchased"
      ) {
        counts[canonicalStatus] += 1;
      }
    }
    return counts;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    return requests.filter((request) => {
      if (
        normalizedQuery &&
        !request.clientName.toLowerCase().includes(normalizedQuery)
      ) {
        return false;
      }

      if (!matchesPurchaseRequestStatusFilter(request.status, statusFilter)) {
        return false;
      }

      const assignedStaffUserId = request.assignedStaffUser?.id ?? null;
      if (staffFilter === "mine" && assignedStaffUserId !== currentStaffUserId) {
        return false;
      }
      if (staffFilter === "unassigned" && assignedStaffUserId !== null) {
        return false;
      }
      if (
        staffFilter !== "all" &&
        staffFilter !== "mine" &&
        staffFilter !== "unassigned" &&
        String(assignedStaffUserId) !== staffFilter
      ) {
        return false;
      }

      return true;
    });
  }, [
    currentStaffUserId,
    requests,
    searchQuery,
    staffFilter,
    statusFilter,
  ]);

  const dateDebugById = useMemo<Record<number, RowDateDebug>>(() => {
    if (!debugDatesEnabled) return {};

    const browserTimezone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || "Unknown/Unresolved";

    return Object.fromEntries(
      requests.map((req) => {
        const serializedValuePassedToClient =
          req.dateDebug?.serializedDemoDateForClient ??
          (typeof req.demoDate === "string"
            ? req.demoDate
            : new Date(req.demoDate).toISOString());

        const parsed = new Date(req.demoDate);
        const parsedJsDateIsoString = Number.isNaN(parsed.getTime())
          ? "Invalid Date"
          : parsed.toISOString();

        const sessionDateSourceForDisplay =
          req.dateDebug?.rawDemoDateFromDb ?? serializedValuePassedToClient;
        const finalFormattedDisplayValue = formatSessionDateOnly(
          sessionDateSourceForDisplay
        );

        return [
          req.id,
          {
            rawSessionDateValueFromDb:
              req.dateDebug?.rawDemoDateFromDb ?? "(not provided)",
            serializedValuePassedToClient,
            browserTimezone,
            parsedJsDateIsoString,
            finalFormattedDisplayValue,
          },
        ];
      })
    );
  }, [debugDatesEnabled, requests]);

  useEffect(() => {
    if (!debugDatesEnabled || process.env.NODE_ENV === "production") return;

    for (const req of requests) {
      const debug = dateDebugById[req.id];
      if (!debug) continue;

      console.debug("[date-debug][client] purchase request row", {
        requestId: req.id,
        ...debug,
      });
    }
  }, [dateDebugById, debugDatesEnabled, requests]);

  async function handleStatusChange(
    requestId: number,
    newStatus: PurchaseRequestStatus
  ) {
    const request = requests.find((r) => r.id === requestId);
    if (!request) return;

    const currentStatus = toCanonicalPurchaseRequestStatus(request.status);
    if (newStatus === currentStatus) return;

    setUpdatingId(requestId);
    setStatusError(null);

    try {
      const res = await fetch(`/api/staff/purchase-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!res.ok) {
        setStatusError(data.error ?? "Failed to update status.");
        return;
      }

      setRequests((prev) =>
        prev.map((r) =>
          r.id === requestId ? { ...r, status: newStatus } : r
        )
      );
      router.refresh();
    } catch {
      setStatusError("Network error while updating status.");
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {statusError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 dark:border-red-900/30 dark:bg-red-950/20">
          <p className="font-body text-xs text-red-600 dark:text-red-400">{statusError}</p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { label: "New Requests", value: summaryCounts.new_request },
          { label: "In Progress", value: summaryCounts.reviewing },
          { label: "Purchased", value: summaryCounts.purchased },
        ].map((summary) => (
          <div
            key={summary.label}
            className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
          >
            <p className="font-body text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {summary.label}
            </p>
            <p className="mt-1 font-heading text-xl font-bold tabular-nums text-foreground">
              {summary.value}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1.5 lg:col-span-2">
          <span className="font-body text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Search Customer
          </span>
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search by customer name"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-body text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Status
          </span>
          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(parsePurchaseRequestStatusFilter(event.target.value))
            }
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open Requests</option>
            {PURCHASE_REQUEST_STATUSES.map((status) => (
              <option key={status} value={status}>
                {PURCHASE_REQUEST_STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-body text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Assigned Staff
          </span>
          <select
            value={staffFilter}
            onChange={(event) => setStaffFilter(event.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <option value="all">All Staff</option>
            <option value="mine">Assigned to Me</option>
            <option value="unassigned">Unassigned</option>
            {assignedStaffOptions
              .filter((staff) => staff.id !== currentStaffUserId)
              .map((staff) => (
                <option key={staff.id} value={staff.id}>
                  {getStaffDisplayName(staff)}
                  {staff.isActive ? "" : " (Inactive)"}
                </option>
              ))}
          </select>
        </label>
      </div>

      {filteredRequests.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center shadow-sm">
          <p className="font-body text-sm text-muted-foreground">
            {requests.length === 0
              ? "No purchase requests yet."
              : "No requests match the current filters."}
          </p>
          {requests.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("all");
                setStaffFilter("all");
              }}
              className="mt-3 font-body text-sm font-semibold text-foreground underline underline-offset-2 hover:text-primary"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-sm font-body">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Customer
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Session Date
                  </th>
                  <th className="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Clubs
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Status
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Assigned Staff
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Submitted
                  </th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredRequests.map((req) => {
                  const rowDateDebug = dateDebugById[req.id];
                  const assignedStaff = req.assignedStaffUser;

                  return (
                    <Fragment key={req.id}>
                      <tr className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-medium text-foreground">
                          {req.clientName}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {formatSessionDateOnly(
                            req.dateDebug?.rawDemoDateFromDb ?? req.demoDate
                          )}
                        </td>
                        <td className="px-4 py-3 text-center text-muted-foreground">
                          {req.itemCount}
                        </td>
                        <td className="px-4 py-3">
                          {(() => {
                            const canonicalStatus =
                              toCanonicalPurchaseRequestStatus(req.status) ??
                              "new_request";

                            return (
                              <select
                                value={canonicalStatus}
                                disabled={updatingId === req.id}
                                onChange={(event) => {
                                  handleStatusChange(
                                    req.id,
                                    event.target.value as PurchaseRequestStatus
                                  );
                                }}
                                className={`rounded-lg border border-transparent px-2.5 py-1 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50 font-body dark:focus:ring-primary/40 ${
                                  PURCHASE_REQUEST_STATUS_STYLES[canonicalStatus]
                                }`}
                              >
                                {PURCHASE_REQUEST_STATUSES.map((status) => (
                                  <option key={status} value={status}>
                                    {PURCHASE_REQUEST_STATUS_LABELS[status]}
                                  </option>
                                ))}
                              </select>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          {assignedStaff ? (
                            <span
                              className={
                                assignedStaff.isActive
                                  ? "text-foreground"
                                  : "text-muted-foreground"
                              }
                            >
                              {getStaffDisplayName(assignedStaff)}
                              {!assignedStaff.isActive && (
                                <span className="ml-1 font-semibold text-amber-700 dark:text-amber-300">
                                  (Inactive)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Unassigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                          {fmtDate(req.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Link
                            href={`/staff/purchase-requests/${req.id}`}
                            className="whitespace-nowrap font-body text-xs font-semibold text-foreground underline underline-offset-2 decoration-border hover:text-primary hover:decoration-primary"
                          >
                            View →
                          </Link>
                        </td>
                      </tr>
                      {debugDatesEnabled && rowDateDebug ? (
                        <tr className="bg-amber-50/70 dark:bg-amber-950/20">
                          <td colSpan={7} className="px-4 py-2">
                            <details>
                              <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                                Date debug (request #{req.id})
                              </summary>
                              <div className="mt-2 grid gap-1 text-[11px] text-amber-900 dark:text-amber-100">
                                <div>
                                  raw session date value from database/API: {rowDateDebug.rawSessionDateValueFromDb}
                                </div>
                                <div>
                                  serialized value passed to client: {rowDateDebug.serializedValuePassedToClient}
                                </div>
                                <div>browser timezone: {rowDateDebug.browserTimezone}</div>
                                <div>parsed JS Date ISO string: {rowDateDebug.parsedJsDateIsoString}</div>
                                <div>final formatted display value: {rowDateDebug.finalFormattedDisplayValue}</div>
                              </div>
                            </details>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
