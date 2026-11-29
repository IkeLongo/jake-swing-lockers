import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { calculateFittingValue } from "@/lib/fitting-value";
import { resolveFittingStage } from "@/lib/fitting-stage";
import {
  getNeedsReviewItems,
  isNeedsReviewFilter,
} from "@/lib/queries/fitting-review";
import { getOpportunityMetadataByIds } from "@/lib/pipeline/opportunity-metadata";
import {
  matchesOpportunityHistoryFilter,
  parseOpportunityHistoryFilter,
} from "@/lib/pipeline/stages";
import FittingReviewItemsTable from "./_components/FittingReviewItemsTable";
import DeleteBatchButton from "./_components/DeleteBatchButton";
import OpportunityDrawerWrapper from "./_components/OpportunityDrawerWrapper";
import LockerEngagementTable from "./_components/LockerEngagementTable";
import { parseLockerEngagementFilter } from "@/lib/locker-engagement";
import { getLockerEngagementData } from "@/lib/queries/locker-engagement";

export const metadata: Metadata = {
  title: "Fitting History — Jake Swing Lockers Staff",
  robots: { index: false, follow: false },
};

const BATCH_STATUS_STYLES: Record<string, string> = {
  uploaded: "bg-slate-100 text-slate-600",
  parsed: "bg-blue-100 text-blue-700",
  reviewing: "bg-yellow-100 text-yellow-700",
  approved: "bg-emerald-100 text-emerald-700",
  failed: "bg-red-100 text-red-700",
};

export default async function StaffImportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string | string[];
    opportunity?: string | string[];
    engagement?: string | string[];
  }>;
}) {
  const {
    filter,
    opportunity: opportunityFilterParam,
    engagement: engagementParam,
  } = await searchParams;
  if (isNeedsReviewFilter(filter)) {
    const { sessions, unlinkedImports } = await getNeedsReviewItems();
    const reviewItemCount = sessions.length + unlinkedImports.length;

    return (
      <>
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <Link
              href="/staff/dashboard"
              className="mb-6 underline inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground font-body transition-colors"
            >
              ← Back to Dashboard
            </Link>
            <h1 className="text-2xl font-bold tracking-tight text-foreground font-heading">
              Fittings Requiring Review
            </h1>
            <p className="mt-1 text-sm text-muted-foreground font-body">
              {reviewItemCount} imports or fittings need review or re-finalization.
            </p>
          </div>
          <Link
            href="/staff/imports"
            className="shrink-0 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground shadow-xs hover:bg-muted transition-colors font-body"
          >
            All Fitting History
          </Link>
        </div>

        {reviewItemCount === 0 ? (
          <div className="rounded-xl border border-border bg-card px-6 py-12 text-center shadow-sm">
            <p className="font-body text-sm text-muted-foreground">
              No imports or fittings currently require review.
            </p>
          </div>
        ) : (
          <FittingReviewItemsTable
            sessions={sessions}
            unlinkedImports={unlinkedImports}
          />
        )}
      </>
    );
  }

  const engagementFilter = parseLockerEngagementFilter(engagementParam);
  if (engagementFilter) {
    const engagementData = await getLockerEngagementData();

    return (
      <>
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <Link
              href="/staff/dashboard"
              className="mb-6 underline inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground font-body transition-colors"
            >
              ← Back to Dashboard
            </Link>
            <h1 className="text-2xl font-bold tracking-tight text-foreground font-heading">
              Locker Engagement
            </h1>
            <p className="mt-1 text-sm text-muted-foreground font-body">
              First successful access sends from the last 30 days of reliable
              view tracking. All opportunity classifications are included.
            </p>
          </div>
          <Link
            href="/staff/imports"
            className="shrink-0 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground shadow-xs hover:bg-muted transition-colors font-body"
          >
            All Fitting History
          </Link>
        </div>
        <LockerEngagementTable
          items={engagementData.items}
          filter={engagementFilter}
          now={engagementData.now}
        />
      </>
    );
  }

  // Fetch DemoSessions with linked client + import batch summary
  const sessionsRaw = await db.demoSession.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      status: true,
      needsRefinalization: true,
      demoDate: true,
      accessInviteStatus: true,
      lockerFirstViewedAt: true,
      ghlOpportunityId: true,
      purchaseRequests: {
        select: { status: true },
      },
      client: {
        select: {
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      importBatches: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          status: true,
          rowCount: true,
          clubSummaries: {
            select: { 
              includeInReport: true,
              estimatedPrice: true,
            },
          },
        },
      },
    },
  });

  // Transform raw sessions to include pre-calculated club count and fitting value
  const sessions = sessionsRaw.map((session) => {
    const latestBatch = session.importBatches[0] ?? null;
    const fittingValue = calculateFittingValue(latestBatch?.clubSummaries ?? []);

    return {
      ...session,
      clubCount: fittingValue.includedClubCount,
      fittingValue,
      importBatches: session.importBatches.map((batch) => ({
        ...batch,
        clubSummaries: undefined, // Remove raw club data to avoid serialization
      })),
    };
  });

  // Keep finalized opportunity history separate from the shared review queue.
  const finalizedSessions = sessions.filter((s) => s.status === "finalized");
  const opportunityIds = [
    ...new Set(
      finalizedSessions.flatMap((session) =>
        session.ghlOpportunityId ? [session.ghlOpportunityId] : []
      )
    ),
  ];
  const opportunityFilter = parseOpportunityHistoryFilter(
    opportunityFilterParam
  );
  const [reviewItems, legacyBatches, opportunityMetadata] = await Promise.all([
    getNeedsReviewItems(),
    db.importBatch.findMany({
      where: {
        demoSessionId: null,
        status: { in: ["approved", "failed"] },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        originalFileName: true,
        status: true,
        rowCount: true,
        createdAt: true,
      },
    }),
    getOpportunityMetadataByIds(opportunityIds),
  ]);
  const reviewItemCount =
    reviewItems.sessions.length + reviewItems.unlinkedImports.length;
  const historySessions = finalizedSessions.filter((session) => {
    const activity = session.ghlOpportunityId
      ? opportunityMetadata.byOpportunityId[session.ghlOpportunityId]
          ?.activity ?? "unknown"
      : "unknown";
    return matchesOpportunityHistoryFilter(activity, opportunityFilter);
  });
  const reviewableImportStatusesBySessionId = new Map(
    reviewItems.sessions.map((session) => [
      session.id,
      session.importBatches.map((batch) => batch.status),
    ]),
  );
  const historySessionsWithStages = historySessions.map((session) => ({
    ...session,
    fittingStageResolution: resolveFittingStage({
      status: session.status,
      needsRefinalization: session.needsRefinalization,
      accessInviteStatus: session.accessInviteStatus,
      lockerFirstViewedAt: session.lockerFirstViewedAt,
      importBatchStatuses: [
        ...session.importBatches.map((batch) => batch.status),
        ...(reviewableImportStatusesBySessionId.get(session.id) ?? []),
      ],
      purchaseRequests: session.purchaseRequests,
    }),
  }));
  const unknownGroupCount = opportunityIds.filter(
    (id) =>
      opportunityMetadata.byOpportunityId[id]?.activity === "unknown" ||
      !opportunityMetadata.byOpportunityId[id]
  ).length;

  const hasAny =
    sessions.length > 0 || reviewItemCount > 0 || legacyBatches.length > 0;

  return (
    <>
      {/* ── Page header ─────────────────────────────────────────────────────── */}
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <Link
            href="/staff/dashboard"
            className="mb-6 underline inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground font-body transition-colors"
          >
            ← Back to Dashboard
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground font-heading">
            Fitting History
          </h1>
          <p className="mt-1 text-sm text-muted-foreground font-body">
            View and manage customer fitting sessions, organized by sales opportunity.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/staff/imports/debug-parser"
            className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground shadow-xs hover:bg-muted transition-colors font-body"
          >
            Debug parser
          </Link>
          <Link
            href="/staff/demo-sessions/new"
            className="rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm font-semibold shadow-xs hover:bg-primary-hover transition-colors font-body"
          >
            Upload Demo Session
          </Link>
        </div>
      </div>

      <section className="mb-6" aria-label="Opportunity status filters">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Opportunity groups
        </p>
        <div className="flex flex-wrap gap-2">
          {(["all", "active", "inactive"] as const).map((filterValue) => {
            const isSelected = opportunityFilter === filterValue;
            const href =
              filterValue === "all"
                ? "/staff/imports"
                : `/staff/imports?opportunity=${filterValue}`;
            const label =
              filterValue === "all"
                ? "All"
                : filterValue === "active"
                  ? "Active"
                  : "Inactive";

            return (
              <Link
                key={filterValue}
                href={href}
                aria-current={isSelected ? "page" : undefined}
                className={
                  isSelected
                    ? "rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground"
                    : "rounded-full border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-muted"
                }
              >
                {label}
              </Link>
            );
          })}
        </div>
        {unknownGroupCount > 0 && opportunityFilter !== "all" && (
          <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
            {unknownGroupCount} opportunity group
            {unknownGroupCount === 1 ? " could not" : "s could not"} be
            classified and are not included in this filter. Use All to view them.
          </p>
        )}
      </section>

      {/* ── Empty state ─────────────────────────────────────────────────────── */}
      {!hasAny && (
        <div className="rounded-xl border border-dashed border-border bg-card px-8 py-16 text-center">
          <div className="mb-3 text-4xl">👤</div>
          <h2 className="text-base font-semibold text-foreground font-subheading">
            No demo sessions yet
          </h2>
          <p className="mt-1 text-sm text-muted-foreground font-body">
            Create a session for a golfer to get started.
          </p>
          <Link
            href="/staff/demo-sessions/new"
            className="mt-6 inline-block rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm font-semibold hover:bg-primary-hover transition-colors font-body"
          >
            Create first session
          </Link>
        </div>
      )}

      {/* ── Fittings in progress and requiring re-finalization ──────────────── */}
      {reviewItemCount > 0 && (
        <div className="mb-8">
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground font-subheading uppercase tracking-wide">
            Fittings in Progress ({reviewItemCount})
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Includes linked sessions, unlinked reviewable imports, and fittings
            requiring re-finalization.
          </p>
          <FittingReviewItemsTable
            sessions={reviewItems.sessions}
            unlinkedImports={reviewItems.unlinkedImports}
          />
        </div>
      )}

      {/* ── Finalized sessions (grouped by opportunity) ────────────────────── */}
      {historySessions.length > 0 || opportunityFilter !== "all" ? (
        <div className="mb-8">
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground font-subheading uppercase tracking-wide">
            Fittings by Opportunity
          </h2>
          {historySessions.length > 0 ? (
            <OpportunityDrawerWrapper
              sessions={historySessionsWithStages}
              opportunityMetadata={opportunityMetadata.byOpportunityId}
            />
          ) : (
            <div className="rounded-xl border border-border bg-card px-6 py-10 text-center shadow-sm">
              <p className="text-sm text-muted-foreground">
                No fitting groups match this opportunity filter.
              </p>
            </div>
          )}
        </div>
      ) : null}

      {/* ── Legacy uploads (approved or failed batches with no session) ─────── */}
      {legacyBatches.length > 0 && (
        <div className="mb-8">
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground font-subheading uppercase tracking-wide">
            Legacy Uploads
          </h2>
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
            <table className="min-w-full text-sm font-body">
              <thead className="border-b border-border bg-muted">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    File
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Status
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Rows
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Uploaded
                  </th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {legacyBatches.map((batch) => {
                  const statusStyle =
                    BATCH_STATUS_STYLES[batch.status] ??
                    "bg-muted text-muted-foreground";
                  return (
                    <tr key={batch.id} className="border-t border-border hover:bg-card/50 transition-colors">
                      <td className="max-w-xs truncate px-4 py-3 font-medium text-foreground">
                        {batch.originalFileName}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${statusStyle}`}
                        >
                          {batch.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                        {batch.rowCount}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                        {new Date(batch.createdAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-5">
                          <Link
                            href={`/staff/imports/${batch.id}/map`}
                            className="text-sm font-medium text-primary hover:text-primary-hover hover:underline transition-colors"
                          >
                            Review →
                          </Link>
                          <DeleteBatchButton
                            batchId={batch.id}
                            fileName={batch.originalFileName}
                            uploadedDate={new Date(batch.createdAt).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}



