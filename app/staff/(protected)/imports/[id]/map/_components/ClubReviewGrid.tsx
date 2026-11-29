"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconAlertTriangle, IconArrowUpRight, IconX } from "@tabler/icons-react";
import { AnimatePresence, animate, motion, useReducedMotion } from "motion/react";
import { useOutsideClick } from "@/hooks/use-outside-click";
import { buildClubFlightModel } from "@/lib/golf/flight/modeledFlight";
import { toModeledShotInput } from "@/lib/golf/flight/shotReviewFlightInput";
import { yardsToFeet } from "@/lib/golf/flight/units";
import type { ShotReviewMeasurements } from "@/lib/imports/golfShotMeasurements";
import type { FittingVisualizationData } from "@/lib/imports/fittingVisualizationData";
import {
  buildClubComparisonMetricRows,
  buildFittingClubLegend,
  buildFittingFlightModel,
  createClubColorMap,
  formatClubResultMetric,
  isFittingVisualizationData,
} from "./reviewFittingDashboardState";
import {
  ClubFlightVisualization,
  FLIGHT_PALETTE,
} from "@/app/_components/visualizations/ClubFlightVisualization";
import {
  canSelectTest,
  getComparisonGroupForSummary,
  getComparisonSelectionForSummary,
  getCurrentForTest,
  toCurrentTestsSelection,
  type SetCurrentTestsResponse,
} from "./clubComparison";
import type { SerializedClubSummary } from "./clubSummaryTypes";
import { ReviewFittingDashboard } from "./ReviewFittingDashboard";

interface ShotReviewShot {
  id: number;
  rowIndex: number;
  included: boolean;
  clubSpeed: string | null;
  ballSpeed: string | null;
  spinRate: string | null;
  carry: string | null;
  total: string | null;
  normalizationIssues: string[];
  measurementData: ShotReviewMeasurements;
}

interface ShotReviewResponse {
  shots: ShotReviewShot[];
}

export type ShotReviewSummaryMetrics = Pick<
  SerializedClubSummary,
  | "shotCount"
  | "avgClubSpeed"
  | "avgBallSpeed"
  | "avgSpinRate"
  | "avgMaxHeight"
  | "avgCarry"
  | "avgTotal"
  | "validClubSpeedCount"
  | "validBallSpeedCount"
  | "validSpinRateCount"
  | "validMaxHeightCount"
  | "validCarryCount"
  | "validTotalCount"
>;

interface ShotReviewPatchResponse {
  success: true;
  shot: { id: number; included: boolean };
  summary: { id: number } & ShotReviewSummaryMetrics;
}

interface ClubReviewGridProps {
  batchId: number;
  parserMode?: string;
  summaries: SerializedClubSummary[];
  toggling: Set<number>;
  onIdentitySaved: (
    summaryId: number,
    identity: ClubIdentity,
  ) => void;
  onToggleInclude: (summaryId: number, currentIncluded: boolean) => void;
  onToggleSale: (summaryId: number, availableForPurchase: boolean) => void;
  onSaveTests: (
    currentSummaryId: number,
    testSummaryIds: number[],
  ) => Promise<SetCurrentTestsResponse>;
  onPriceSaved: (summaryId: number, price: number | null) => void;
  onShotSummaryUpdated: (
    summaryId: number,
    metrics: ShotReviewSummaryMetrics,
  ) => void;
  onShotSavingChange: (saving: boolean) => void;
}

const sharedTransition = { type: "spring", stiffness: 260, damping: 28 } as const;

const summaryCountKeys = [
  "shotCount",
  "validClubSpeedCount",
  "validBallSpeedCount",
  "validSpinRateCount",
  "validMaxHeightCount",
  "validCarryCount",
  "validTotalCount",
] as const;

const summaryAverageKeys = [
  "avgClubSpeed",
  "avgBallSpeed",
  "avgSpinRate",
  "avgMaxHeight",
  "avgCarry",
  "avgTotal",
] as const;

function isShotReviewPatchResponse(
  value: unknown,
): value is ShotReviewPatchResponse {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const result = value as Record<string, unknown>;
  if (
    result.success !== true ||
    result.shot === null ||
    typeof result.shot !== "object" ||
    Array.isArray(result.shot) ||
    result.summary === null ||
    typeof result.summary !== "object" ||
    Array.isArray(result.summary)
  ) {
    return false;
  }

  const shot = result.shot as Record<string, unknown>;
  const summary = result.summary as Record<string, unknown>;
  return (
    typeof shot.id === "number" &&
    Number.isSafeInteger(shot.id) &&
    typeof shot.included === "boolean" &&
    typeof summary.id === "number" &&
    Number.isSafeInteger(summary.id) &&
    summaryCountKeys.every(
      (key) =>
        typeof summary[key] === "number" &&
        Number.isSafeInteger(summary[key]) &&
        (summary[key] as number) >= 0,
    ) &&
    summaryAverageKeys.every(
      (key) =>
        summary[key] === null ||
        (typeof summary[key] === "number" &&
          Number.isFinite(summary[key])),
    )
  );
}

function apiErrorMessage(value: unknown): string | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const error = (value as Record<string, unknown>).error;
  return typeof error === "string" ? error : null;
}

function metric(value: number | null, decimals = 1): string {
  return value === null ? "—" : value.toFixed(decimals);
}

function shotMetric(value: string | null, decimals = 1): string {
  if (value === null || value.trim() === "") return "—";
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return "—";
  return decimals === 0
    ? Math.round(numericValue).toLocaleString()
    : numericValue.toFixed(decimals);
}

function shotCountLabel(count: number): string {
  return `${count} ${count === 1 ? "shot" : "shots"}`;
}

export function ClubReviewGrid({
  batchId,
  parserMode,
  summaries,
  toggling,
  onIdentitySaved,
  onToggleInclude,
  onToggleSale,
  onSaveTests,
  onPriceSaved,
  onShotSummaryUpdated,
  onShotSavingChange,
}: ClubReviewGridProps) {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [shotData, setShotData] = useState<Record<number, ShotReviewResponse>>({});
  const [shotErrors, setShotErrors] = useState<Record<number, string>>({});
  const [shotActionErrors, setShotActionErrors] = useState<
    Record<number, string>
  >({});
  const [savingShotIds, setSavingShotIds] = useState<Set<number>>(new Set());
  const [loadingIds, setLoadingIds] = useState<Set<number>>(new Set());
  const [visualizationData, setVisualizationData] =
    useState<FittingVisualizationData | null>(null);
  const [visualizationLoading, setVisualizationLoading] = useState(false);
  const [visualizationError, setVisualizationError] = useState<string | null>(
    null,
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const requestsRef = useRef(new Map<number, AbortController>());
  const savingShotIdsRef = useRef(new Set<number>());
  const visualizationRequestRef = useRef<AbortController | null>(null);
  const visualizationLoadedBatchIdRef = useRef<number | null>(null);
  const visualizationRequestBatchIdRef = useRef<number | null>(null);
  const dashboardInclusionOverridesRef = useRef(new Map<string, boolean>());

  const expandedSummary =
    summaries.find((summary) => summary.id === expandedId) ?? null;
  const colorsBySummaryId = useMemo(
    () =>
      createClubColorMap(
        summaries.map((summary) => summary.id),
        FLIGHT_PALETTE,
      ),
    [summaries],
  );
  const closeSummary = useCallback(() => {
    setExpandedId(null);
  }, []);

  useOutsideClick(panelRef, closeSummary);

  const loadVisualizationData = useCallback(
    (force = false) => {
      if (parserMode !== "trackman-result") return;
      if (
        !force &&
        (visualizationLoadedBatchIdRef.current === batchId ||
          visualizationRequestBatchIdRef.current === batchId)
      ) {
        return;
      }

      visualizationRequestRef.current?.abort();
      const controller = new AbortController();
      visualizationRequestRef.current = controller;
      visualizationRequestBatchIdRef.current = batchId;
      setVisualizationLoading(true);
      setVisualizationError(null);
      setVisualizationData(null);
      dashboardInclusionOverridesRef.current.clear();

      void fetch(`/api/staff/imports/${batchId}/visualization-data`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          const result: unknown = await response.json().catch(() => null);
          if (!response.ok) {
            throw new Error(
              apiErrorMessage(result) ??
                "Could not load fitting visualization data.",
            );
          }
          if (!isFittingVisualizationData(result)) {
            throw new Error(
              "The fitting visualization response was invalid. Please try again.",
            );
          }
          visualizationLoadedBatchIdRef.current = batchId;
          setVisualizationData({
            shots: result.shots.map((shot) => ({
              ...shot,
              included:
                dashboardInclusionOverridesRef.current.get(shot.shotId) ??
                shot.included,
            })),
          });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setVisualizationError(
            error instanceof Error
              ? error.message
              : "Could not load fitting visualization data.",
          );
        })
        .finally(() => {
          if (visualizationRequestRef.current === controller) {
            visualizationRequestRef.current = null;
            visualizationRequestBatchIdRef.current = null;
            setVisualizationLoading(false);
          }
        });
    },
    [batchId, parserMode],
  );

  useEffect(() => {
    loadVisualizationData();
  }, [loadVisualizationData]);

  const loadShots = useCallback(
    (summaryId: number, force = false) => {
      if (parserMode !== "trackman-result") return;
      if (!force && (shotData[summaryId] || loadingIds.has(summaryId))) return;

      requestsRef.current.get(summaryId)?.abort();
      const controller = new AbortController();
      requestsRef.current.set(summaryId, controller);
      setLoadingIds((current) => new Set(current).add(summaryId));
      setShotErrors((current) => {
        const next = { ...current };
        delete next[summaryId];
        return next;
      });

      void fetch(
        `/api/staff/imports/${batchId}/club-summaries/${summaryId}/shots`,
        { signal: controller.signal },
      )
        .then(async (response) => {
          const result = (await response.json()) as
            | ShotReviewResponse
            | { error?: string };
          if (!response.ok) {
            throw new Error(
              "error" in result && result.error
                ? result.error
                : "Could not load shots for this club.",
            );
          }
          if (
            !("shots" in result) ||
            !Array.isArray(result.shots) ||
            !result.shots.every(
              (shot) =>
                shot !== null &&
                typeof shot === "object" &&
                Array.isArray(shot.normalizationIssues) &&
                shot.normalizationIssues.every(
                  (issue) => typeof issue === "string",
                ),
            )
          ) {
            throw new Error("The shot response was incomplete. Please try again.");
          }
          setShotData((current) => ({ ...current, [summaryId]: result }));
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setShotErrors((current) => ({
            ...current,
            [summaryId]:
              error instanceof Error
                ? error.message
                : "Could not load shots for this club.",
          }));
        })
        .finally(() => {
          if (requestsRef.current.get(summaryId) === controller) {
            requestsRef.current.delete(summaryId);
            setLoadingIds((current) => {
              const next = new Set(current);
              next.delete(summaryId);
              return next;
            });
          }
        });
    },
    [batchId, loadingIds, parserMode, shotData],
  );

  async function handleShotInclusionChange(
    summaryId: number,
    shot: ShotReviewShot,
    included: boolean,
  ) {
    if (savingShotIdsRef.current.has(shot.id)) return;

    savingShotIdsRef.current.add(shot.id);
    onShotSavingChange(true);
    setSavingShotIds((current) => new Set(current).add(shot.id));
    setShotActionErrors((current) => {
      const next = { ...current };
      delete next[shot.id];
      return next;
    });

    try {
      const response = await fetch(
        `/api/staff/imports/${batchId}/club-summaries/${summaryId}/shots/${shot.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ included }),
        },
      );
      const result: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          apiErrorMessage(result) ?? "Could not update this shot.",
        );
      }
      if (
        !isShotReviewPatchResponse(result) ||
        result.shot.id !== shot.id ||
        result.shot.included !== included ||
        result.summary.id !== summaryId
      ) {
        throw new Error("The shot update response was invalid. Please try again.");
      }

      setShotData((current) => {
        const cached = current[summaryId];
        if (!cached) return current;
        return {
          ...current,
          [summaryId]: {
            ...cached,
            shots: cached.shots.map((cachedShot) =>
              cachedShot.id === shot.id
                ? { ...cachedShot, included: result.shot.included }
                : cachedShot,
            ),
          },
        };
      });
      dashboardInclusionOverridesRef.current.set(
        String(shot.id),
        result.shot.included,
      );
      setVisualizationData((current) =>
        current
          ? {
              ...current,
              shots: current.shots.map((dashboardShot) =>
                dashboardShot.shotId === String(shot.id)
                  ? { ...dashboardShot, included: result.shot.included }
                  : dashboardShot,
              ),
            }
          : current,
      );
      onShotSummaryUpdated(summaryId, result.summary);
    } catch (error: unknown) {
      setShotActionErrors((current) => ({
        ...current,
        [shot.id]:
          error instanceof Error
            ? error.message
            : "Could not update this shot. Please try again.",
      }));
    } finally {
      savingShotIdsRef.current.delete(shot.id);
      if (savingShotIdsRef.current.size === 0) onShotSavingChange(false);
      setSavingShotIds((current) => {
        const next = new Set(current);
        next.delete(shot.id);
        return next;
      });
    }
  }

  function openSummary(summaryId: number, trigger: HTMLElement) {
    returnFocusRef.current = trigger;
    setExpandedId(summaryId);
    loadShots(summaryId);
  }

  useEffect(
    () => () => {
      requestsRef.current.forEach((controller) => controller.abort());
      requestsRef.current.clear();
      visualizationRequestRef.current?.abort();
      visualizationRequestRef.current = null;
      visualizationRequestBatchIdRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (expandedId === null) return;

    const previousHtmlOverflow = document.documentElement.style.overflow;
    const previousBodyOverflow = document.body.style.overflow;
    const previousBodyPaddingRight = document.body.style.paddingRight;
    const viewportScrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;
    if (viewportScrollbarWidth > 0) {
      const bodyPaddingRight = Number.parseFloat(
        window.getComputedStyle(document.body).paddingRight,
      );
      document.body.style.paddingRight = `${
        bodyPaddingRight + viewportScrollbarWidth
      }px`;
    }
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    const scrollableAncestors: Array<{
      element: HTMLElement;
      overflowY: string;
      paddingRight: string;
    }> = [];
    let ancestor = returnFocusRef.current?.parentElement ?? null;
    while (ancestor && ancestor !== document.body) {
      const overflowY = window.getComputedStyle(ancestor).overflowY;
      if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
        const scrollbarWidth = ancestor.offsetWidth - ancestor.clientWidth;
        const paddingRight = ancestor.style.paddingRight;
        scrollableAncestors.push({
          element: ancestor,
          overflowY: ancestor.style.overflowY,
          paddingRight,
        });
        if (scrollbarWidth > 0) {
          const currentPadding = Number.parseFloat(
            window.getComputedStyle(ancestor).paddingRight,
          );
          ancestor.style.paddingRight = `${currentPadding + scrollbarWidth}px`;
        }
        ancestor.style.overflowY = "hidden";
      }
      ancestor = ancestor.parentElement;
    }

    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeSummary();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;

      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
      document.documentElement.style.overflow = previousHtmlOverflow;
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.paddingRight = previousBodyPaddingRight;
      for (const item of scrollableAncestors) {
        item.element.style.overflowY = item.overflowY;
        item.element.style.paddingRight = item.paddingRight;
      }
      if (expandedId !== null) {
        window.requestAnimationFrame(() => {
          if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
        });
      }
    };
  }, [closeSummary, expandedId]);

  return (
    <>
      {parserMode === "trackman-result" ? (
        <ReviewFittingDashboard
          summaries={summaries}
          colorsBySummaryId={colorsBySummaryId}
          onOpenSummary={openSummary}
          onToggleInclude={onToggleInclude}
          onToggleSale={onToggleSale}
          toggling={toggling}
          visualizationData={visualizationData}
          visualizationLoading={visualizationLoading}
          visualizationError={visualizationError}
          onRetryVisualizationData={() => loadVisualizationData(true)}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {summaries.map((summary) => (
            <ClubCard
              key={summary.id}
              summary={summary}
              isExpanded={expandedId === summary.id}
              summaries={summaries}
              onOpen={openSummary}
            />
          ))}
        </div>
      )}

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {expandedSummary && (
              <motion.div
                key={`backdrop-${expandedSummary.id}`}
                className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden bg-black/40 p-3 backdrop-blur-[2px] sm:p-6"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) closeSummary();
                }}
                onTouchStart={(event) => {
                  if (event.target === event.currentTarget) closeSummary();
                }}
              >
                <motion.div
                  ref={panelRef}
                  layoutId={`club-review-card-${expandedSummary.id}`}
                  transition={sharedTransition}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby={`club-review-title-${expandedSummary.id}`}
                  tabIndex={-1}
                  className="relative z-10 flex max-h-[calc(100dvh-1.5rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl outline-none sm:max-h-[calc(100dvh-3rem)]"
                >
                  <button
                    ref={closeButtonRef}
                    type="button"
                    onClick={closeSummary}
                    aria-label="Close club details"
                    className="absolute right-3 top-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:right-5 sm:top-5"
                  >
                    <IconX className="h-5 w-5" />
                  </button>

                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                    <ExpandedClubDetail
                      batchId={batchId}
                      parserMode={parserMode}
                      summary={expandedSummary}
                      shotData={shotData[expandedSummary.id]}
                      visualizationData={visualizationData}
                      visualizationLoading={visualizationLoading}
                      visualizationError={visualizationError}
                      onRetryVisualizationData={() =>
                        loadVisualizationData(true)
                      }
                      savingShotIds={savingShotIds}
                      shotActionErrors={shotActionErrors}
                      loading={loadingIds.has(expandedSummary.id)}
                      error={shotErrors[expandedSummary.id] ?? null}
                      onRetry={() => loadShots(expandedSummary.id, true)}
                      isToggling={toggling.has(expandedSummary.id)}
                      onIdentitySaved={(identity) =>
                        onIdentitySaved(expandedSummary.id, identity)
                      }
                      onToggleInclude={() =>
                        onToggleInclude(
                          expandedSummary.id,
                          expandedSummary.includeInReport !== false,
                        )
                      }
                      summaries={summaries}
                      colorsBySummaryId={colorsBySummaryId}
                      onSaveTests={onSaveTests}
                      onOpenSummary={openSummary}
                      onPriceSaved={(price) =>
                        onPriceSaved(expandedSummary.id, price)
                      }
                      onShotInclusionChange={(shot, included) =>
                        handleShotInclusionChange(
                          expandedSummary.id,
                          shot,
                          included,
                        )
                      }
                    />
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

interface ClubCardProps {
  summary: SerializedClubSummary;
  isExpanded: boolean;
  summaries: SerializedClubSummary[];
  onOpen: (summaryId: number, trigger: HTMLElement) => void;
}

function ClubCard({
  summary,
  isExpanded,
  summaries,
  onOpen,
}: ClubCardProps) {
  const isIncluded = summary.includeInReport !== false;
  const current = getCurrentForTest(summaries, summary);
  const hasStatusBadges = !isIncluded || summary.clubName === "Unassigned";

  return (
    <motion.button
        layoutId={`club-review-card-${summary.id}`}
        transition={sharedTransition}
        type="button"
        onClick={(event) => onOpen(summary.id, event.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={isExpanded}
        aria-label={`View ${summary.clubName} details, ${shotCountLabel(summary.shotCount)}`}
        className={`group flex h-full w-full cursor-pointer flex-col rounded-2xl border bg-card p-5 text-left text-foreground shadow-xs transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
          !isIncluded
            ? "border-border opacity-65"
            : "border-border hover:border-primary/30"
        }`}
      >
        {hasStatusBadges && (
        <div className="flex flex-wrap items-center gap-2">
          {!isIncluded && (
            <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Excluded
            </span>
          )}
          {summary.clubName === "Unassigned" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">
              <IconAlertTriangle className="h-3 w-3" />
              Unassigned
            </span>
          )}
        </div>
        )}

        <h3 className={`${hasStatusBadges ? "mt-2 " : ""}line-clamp-1 pr-1 font-heading text-lg font-bold tracking-tight`}>
          {summary.clubName}
        </h3>
        {summary.tags.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {summary.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs text-muted-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">No tags</p>
        )}

        <div className="mt-5 border-t border-border pt-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Avg carry
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-heading text-4xl font-bold tracking-tight text-foreground">
              {metric(summary.avgCarry)}
            </span>
            <span className="text-sm font-medium text-muted-foreground">yd</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Avg total{" "}
            <span className="font-semibold text-foreground">
              {metric(summary.avgTotal)} yd
            </span>
          </p>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border pt-4">
          <CompactMetric
            label="Ball speed"
            value={metric(summary.avgBallSpeed)}
            unit="mph"
          />
          <CompactMetric
            label="Club speed"
            value={metric(summary.avgClubSpeed)}
            unit="mph"
          />
          <CompactMetric
            label="Spin"
            value={
              summary.avgSpinRate === null
                ? "—"
                : Math.round(summary.avgSpinRate).toLocaleString()
            }
            unit="rpm"
          />
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-5 text-xs">
          <span className="text-muted-foreground">{shotCountLabel(summary.shotCount)}</span>
          {current ? (
            <span className="max-w-[60%] truncate text-right text-muted-foreground">
              Compared with {current.clubName}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-semibold text-primary">
              View details <IconArrowUpRight className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
      </motion.button>
  );
}

function CompactMetric({
  label,
  value,
  unit,
}: {
  label: string;
  value: string;
  unit: string;
}) {
  return (
    <div className="min-w-0">
      <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 truncate text-sm font-semibold tabular-nums text-foreground">
        {value}
        {value !== "—" && (
          <span className="ml-1 text-[10px] font-normal text-muted-foreground">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

export type ClubIdentity = Pick<
  SerializedClubSummary,
  "clubName" | "tags" | "isManuallyEdited"
>;

interface ClubSummarySavedResponse {
  success: true;
  summary: { clubName: string; tags: string[]; isManuallyEdited: boolean };
}

function isClubSummarySavedResponse(
  value: unknown,
): value is ClubSummarySavedResponse {
  if (value === null || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  if (result.success !== true) return false;
  const summary = result.summary as Record<string, unknown> | null | undefined;
  return (
    summary !== null &&
    typeof summary === "object" &&
    typeof summary.clubName === "string" &&
    Array.isArray(summary.tags) &&
    summary.tags.every((tag) => typeof tag === "string") &&
    typeof summary.isManuallyEdited === "boolean"
  );
}

function parseTags(value: string): string[] {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

interface ClubIdentityEditorProps {
  batchId: number;
  summary: SerializedClubSummary;
  onSaved: (identity: ClubIdentity) => void;
}

function ClubIdentityEditor({
  batchId,
  summary,
  onSaved,
}: ClubIdentityEditorProps) {
  const [editing, setEditing] = useState(false);
  const [clubName, setClubName] = useState(summary.clubName);
  const [tags, setTags] = useState(summary.tags.join(", "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function startEditing() {
    setClubName(summary.clubName);
    setTags(summary.tags.join(", "));
    setError(null);
    setEditing(true);
  }

  function cancel() {
    if (saving) return;
    setError(null);
    setEditing(false);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const trimmedName = clubName.trim();
    if (trimmedName === "") {
      setError("Club name cannot be blank.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/staff/imports/${batchId}/club-summaries/${summary.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clubName: trimmedName,
            tags: parseTags(tags),
          }),
        },
      );
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(apiErrorMessage(result) ?? "Could not save club details.");
      }
      if (!isClubSummarySavedResponse(result)) {
        throw new Error("The save response was invalid. Please try again.");
      }
      onSaved({
        clubName: result.summary.clubName,
        tags: result.summary.tags,
        isManuallyEdited: result.summary.isManuallyEdited,
      });
      setEditing(false);
    } catch (saveError: unknown) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Network error — please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <form
        onSubmit={save}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }}
        className="mt-2 max-w-md space-y-3"
        noValidate
      >
        <div>
          <label
            htmlFor={`club-name-${summary.id}`}
            className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
          >
            Club name
          </label>
          <input
            id={`club-name-${summary.id}`}
            type="text"
            value={clubName}
            onChange={(event) => setClubName(event.target.value)}
            disabled={saving}
            autoFocus
            className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
          />
        </div>
        <div>
          <label
            htmlFor={`club-tags-${summary.id}`}
            className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
          >
            Tags
          </label>
          <input
            id={`club-tags-${summary.id}`}
            type="text"
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            disabled={saving}
            placeholder="Comma-separated"
            className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
          />
        </div>
        {error && (
          <p className="text-xs text-red-700 dark:text-red-400" role="alert">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={cancel}
            disabled={saving}
            className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <>
      <div className="mt-2 flex items-start gap-3">
        <h2
          id={`club-review-title-${summary.id}`}
          className="font-heading text-2xl font-bold tracking-tight sm:text-3xl"
        >
          {summary.clubName}
        </h2>
        <button
          type="button"
          onClick={startEditing}
          aria-label={`Edit ${summary.clubName} name and tags`}
          className="mt-1.5 shrink-0 rounded-md px-1.5 py-0.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:mt-2.5"
        >
          Edit
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {summary.tags.length > 0 ? (
          summary.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-md border border-border bg-muted/60 px-2 py-1 text-xs"
            >
              {tag}
            </span>
          ))
        ) : (
          <span>No tags</span>
        )}
        <span aria-hidden="true">·</span>
        <span>{shotCountLabel(summary.shotCount)}</span>
      </div>
    </>
  );
}

interface ExpandedClubDetailProps {
  batchId: number;
  parserMode?: string;
  summary: SerializedClubSummary;
  shotData?: ShotReviewResponse;
  visualizationData: FittingVisualizationData | null;
  visualizationLoading: boolean;
  visualizationError: string | null;
  onRetryVisualizationData: () => void;
  savingShotIds: Set<number>;
  shotActionErrors: Record<number, string>;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  isToggling: boolean;
  onIdentitySaved: (identity: ClubIdentity) => void;
  onPriceSaved: (price: number | null) => void;
  onShotInclusionChange: (
    shot: ShotReviewShot,
    included: boolean,
  ) => void;
  onToggleInclude: () => void;
  summaries: SerializedClubSummary[];
  colorsBySummaryId: ReadonlyMap<number, string>;
  onOpenSummary: (summaryId: number, trigger: HTMLElement) => void;
  onSaveTests: (
    currentSummaryId: number,
    testSummaryIds: number[],
  ) => Promise<SetCurrentTestsResponse>;
}

function ExpandedClubDetail({
  batchId,
  parserMode,
  summary,
  shotData,
  visualizationData,
  visualizationLoading,
  visualizationError,
  onRetryVisualizationData,
  savingShotIds,
  shotActionErrors,
  loading,
  error,
  onRetry,
  isToggling,
  onIdentitySaved,
  onPriceSaved,
  onShotInclusionChange,
  onToggleInclude,
  summaries,
  colorsBySummaryId,
  onOpenSummary,
  onSaveTests,
}: ExpandedClubDetailProps) {
  const isIncluded = summary.includeInReport !== false;
  const comparisonSummaries = useMemo(
    () => getComparisonGroupForSummary(summaries, summary.id),
    [summaries, summary.id],
  );
  const comparisonSummaryIds = useMemo(
    () => new Set(comparisonSummaries.map(({ id }) => id)),
    [comparisonSummaries],
  );
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const singleClubFlightInputs = useMemo(
    () =>
      shotData?.shots.map((shot) =>
        toModeledShotInput({ ...shot, clubSummaryId: summary.id }),
      ) ?? [],
    [shotData?.shots, summary.id],
  );
  const singleClubFlightModel = useMemo(
    () =>
      buildClubFlightModel(singleClubFlightInputs, { includedOnly: true }),
    [singleClubFlightInputs],
  );
  const comparisonFlightData = useMemo(
    () =>
      visualizationData
        ? buildFittingFlightModel(
            visualizationData.shots,
            comparisonSummaryIds,
          )
        : null,
    [comparisonSummaryIds, visualizationData],
  );
  const flights =
    comparisonFlightData?.flights ?? singleClubFlightModel.flights;
  const includedShotCount =
    comparisonFlightData?.shots.length ??
    shotData?.shots.filter((shot) => shot.included).length ??
    0;
  const clubLegend = useMemo(() => {
    if (comparisonSummaries.length < 2) return [];

    const namesBySummaryId = new Map(
      comparisonSummaries.map((club) => [
        club.id,
        club.tags.length > 0
          ? `${club.clubName} · ${club.tags.join(", ")}`
          : club.clubName,
      ]),
    );
    return buildFittingClubLegend(
      flights,
      comparisonSummaries,
      colorsBySummaryId,
      namesBySummaryId,
    );
  }, [
    colorsBySummaryId,
    comparisonSummaries,
    flights,
  ]);
  const comparisonMetricRows = useMemo(
    () =>
      buildClubComparisonMetricRows(
        summaries,
        comparisonSummaries.map(({ id }) => id),
        colorsBySummaryId,
      ),
    [colorsBySummaryId, comparisonSummaries, summaries],
  );
  const chartCanRender =
    comparisonFlightData !== null ||
    (comparisonSummaries.length === 1 && shotData !== undefined);
  const chartLoading =
    !chartCanRender &&
    (visualizationLoading || (comparisonSummaries.length === 1 && loading));
  const chartError =
    !chartCanRender && !chartLoading && visualizationError
      ? visualizationError
      : null;
  const averageMaxHeightFt = useMemo(() => {
    const heightsYd =
      shotData?.shots.flatMap((shot) => {
        const height = shot.measurementData.measurements.apexHeightYd;
        return shot.included && height !== null ? [height] : [];
      }) ?? [];
    if (heightsYd.length === 0) return null;
    return yardsToFeet(
      heightsYd.reduce((total, height) => total + height, 0) / heightsYd.length,
    );
  }, [shotData?.shots]);
  const visibleSelectedShotId =
    shotData?.shots.some(
      (shot) => String(shot.id) === selectedShotId && shot.included,
    )
      ? selectedShotId
      : null;
  const clubOptions = useMemo(
    () => ({ colorsBySummaryId }),
    [colorsBySummaryId],
  );

  return (
    <div className="p-5 sm:p-8">
      <div className="flex flex-col gap-4 border-b border-border pb-6 pr-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {summary.clubName === "Unassigned" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">
                <IconAlertTriangle className="h-3.5 w-3.5" />
                Unassigned
              </span>
            )}
            {!isIncluded && (
              <span className="rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                Excluded from report
              </span>
            )}
          </div>
          <ClubIdentityEditor
            batchId={batchId}
            summary={summary}
            onSaved={onIdentitySaved}
          />
        </div>
        <EstimatedPriceEditor
          batchId={batchId}
          summary={summary}
          onSaved={onPriceSaved}
        />
      </div>

      <CompareWithSelector
        summary={summary}
        summaries={summaries}
        colorsBySummaryId={colorsBySummaryId}
        onSaveTests={onSaveTests}
      />

      <section aria-label="Club summary metrics" className="py-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <DetailMetric
            key={`${summary.id}-carry`}
            label="Carry"
            value={summary.avgCarry}
            unit="yd"
            emphasis
          />
          <DetailMetric
            key={`${summary.id}-total`}
            label="Total"
            value={summary.avgTotal}
            unit="yd"
          />
          <DetailMetric
            key={`${summary.id}-ball`}
            label="Ball speed"
            value={summary.avgBallSpeed}
            unit="mph"
          />
          <DetailMetric
            key={`${summary.id}-club`}
            label="Club speed"
            value={summary.avgClubSpeed}
            unit="mph"
          />
          <DetailMetric
            key={`${summary.id}-spin`}
            label="Spin"
            value={summary.avgSpinRate}
            unit="rpm"
            decimals={0}
          />
          <DetailMetric
            key={`${summary.id}-height`}
            label="Max height"
            value={averageMaxHeightFt}
            unit="ft"
          />
        </div>
      </section>

      {parserMode === "trackman-result" && chartCanRender && (
        <ClubFlightVisualization
          flights={flights}
          includedShotCount={includedShotCount}
          selectedShotId={selectedShotId}
          onSelectedShotChange={setSelectedShotId}
          clubOptions={clubOptions}
          clubLegend={clubLegend}
          showBottomBorder={comparisonMetricRows.length < 2}
        />
      )}
      {parserMode === "trackman-result" && chartLoading && (
        <p className="py-5 text-sm text-muted-foreground" role="status">
          Loading comparison shots…
        </p>
      )}
      {parserMode === "trackman-result" && chartError && (
        <div className="flex flex-wrap items-center gap-3 py-5">
          <p className="text-sm text-muted-foreground" role="alert">
            {chartError}
          </p>
          <button
            type="button"
            onClick={onRetryVisualizationData}
            className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            Retry
          </button>
        </div>
      )}
      {comparisonMetricRows.length > 1 && (
        <section
          aria-label="Compared club metrics"
          className="mb-5 rounded-xl border border-border bg-muted/20 p-3 sm:p-4"
        >
          <h3 className="mb-3 font-subheading text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Compared clubs
          </h3>
          <div className="space-y-2 sm:hidden">
            {comparisonMetricRows.map((row) => (
              <article
                key={row.summaryId}
                className="rounded-lg border border-border bg-card p-3"
              >
                <h4 className="mb-2 text-sm">
                  <ComparisonClubButton
                    summaryId={row.summaryId}
                    clubName={row.clubName}
                    color={row.color}
                    onOpenSummary={onOpenSummary}
                  />
                </h4>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                  <ComparisonMetric label="Avg Carry" value={row.avgCarry} unit="yd" />
                  <ComparisonMetric label="Avg Total" value={row.avgTotal} unit="yd" />
                  <ComparisonMetric label="Avg Ball Speed" value={row.avgBallSpeed} unit="mph" />
                  <ComparisonMetric label="Avg Club Speed" value={row.avgClubSpeed} unit="mph" />
                  <ComparisonMetric
                    label="Spin"
                    value={row.avgSpinRate}
                    unit="rpm"
                    decimals={0}
                  />
                </dl>
              </article>
            ))}
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-2 py-2">Club</th>
                  <th scope="col" className="px-2 py-2 text-right">Avg Carry</th>
                  <th scope="col" className="px-2 py-2 text-right">Avg Total</th>
                  <th scope="col" className="px-2 py-2 text-right">Avg Ball Speed</th>
                  <th scope="col" className="px-2 py-2 text-right">Avg Club Speed</th>
                  <th scope="col" className="px-2 py-2 text-right">Spin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {comparisonMetricRows.map((row) => (
                  <tr key={row.summaryId}>
                    <th
                      scope="row"
                      className="whitespace-nowrap px-2 py-2 text-left font-semibold text-foreground"
                    >
                      <ComparisonClubButton
                        summaryId={row.summaryId}
                        clubName={row.clubName}
                        color={row.color}
                        onOpenSummary={onOpenSummary}
                      />
                    </th>
                    <ComparisonTableValue value={row.avgCarry} unit="yd" />
                    <ComparisonTableValue value={row.avgTotal} unit="yd" />
                    <ComparisonTableValue value={row.avgBallSpeed} unit="mph" />
                    <ComparisonTableValue value={row.avgClubSpeed} unit="mph" />
                    <ComparisonTableValue
                      value={row.avgSpinRate}
                      unit="rpm"
                      decimals={0}
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby={`shot-review-heading-${summary.id}`}>
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3
              id={`shot-review-heading-${summary.id}`}
              className="font-subheading text-xs font-semibold uppercase tracking-wide text-muted-foreground"
            >
              SHOTS
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Shot numbers follow the order of rows in the imported file.
            </p>
          </div>
          {shotData && shotData.shots.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {shotData.shots.filter((shot) => shot.included).length} of{" "}
              {shotData.shots.length} included
            </span>
          )}
        </div>

        {parserMode !== "trackman-result" ? (
          <p className="py-6 text-sm text-muted-foreground">
            Individual shot details are available for TrackMan imports.
          </p>
        ) : loading ? (
          <div
            className="flex items-center gap-3 py-8 text-sm text-muted-foreground"
            role="status"
          >
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-primary" />
            Loading individual shots…
          </div>
        ) : error ? (
          <div className="flex flex-col items-start gap-3 py-6">
            <p className="text-sm text-muted-foreground" role="alert">
              {error}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              Try again
            </button>
          </div>
        ) : shotData?.shots.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            Individual shot review isn&apos;t available for this earlier import.
          </p>
        ) : shotData ? (
          <div className="mt-4 overflow-x-auto rounded-xl border border-border bg-card">
            {shotData.shots.some((shot) => shot.normalizationIssues.length > 0) && (
              <div
                className="flex items-start gap-2 border-b border-border bg-accent/10 px-4 py-3 text-xs text-foreground"
                role="alert"
              >
                <IconAlertTriangle
                  aria-hidden="true"
                  className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                />
                <p>
                  <span className="font-semibold">Unit conversion warning.</span>{" "}
                  Some measurements could not be normalized from the source
                  units. Affected values are omitted from averages; confirm the
                  export units before finalizing.
                </p>
              </div>
            )}
            <table className="w-full min-w-[820px] border-collapse text-left">
              <caption className="sr-only">
                Individual shots for {summary.clubName}
              </caption>
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="sticky left-0 z-10 bg-muted px-4 py-2.5">
                    Shot
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">Carry</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Total</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Ball speed</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Club speed</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Spin</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Max height</th>
                  <th scope="col" className="px-3 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shotData.shots.map((shot) => {
                  const saving = savingShotIds.has(shot.id);
                  return (
                    <tr
                      key={shot.id}
                      className={
                        visibleSelectedShotId === String(shot.id)
                          ? "bg-primary/5"
                          : "bg-card"
                      }
                    >
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 px-4 py-3 text-sm font-semibold tabular-nums text-foreground ${
                          visibleSelectedShotId === String(shot.id)
                            ? "bg-primary/5"
                            : "bg-card"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={!shot.included}
                          aria-pressed={visibleSelectedShotId === String(shot.id)}
                          aria-label={`Highlight Shot ${shot.rowIndex + 1} flight`}
                          onClick={() =>
                            setSelectedShotId(
                              visibleSelectedShotId === String(shot.id)
                                ? null
                                : String(shot.id),
                            )
                          }
                          className={`rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-default disabled:opacity-60 ${
                            selectedShotId === String(shot.id)
                              ? "bg-primary/10 text-primary"
                              : "hover:bg-muted"
                          }`}
                        >
                          {shot.rowIndex + 1}
                        </button>
                      </th>
                      <ShotCell value={shotMetric(shot.carry)} unit="yd" muted={!shot.included} />
                      <ShotCell value={shotMetric(shot.total)} unit="yd" muted={!shot.included} />
                      <ShotCell value={shotMetric(shot.ballSpeed)} unit="mph" muted={!shot.included} />
                      <ShotCell value={shotMetric(shot.clubSpeed)} unit="mph" muted={!shot.included} />
                      <ShotCell value={shotMetric(shot.spinRate, 0)} unit="rpm" muted={!shot.included} />
                      <ShotCell
                        value={shotMetric(
                          yardsToFeet(
                            shot.measurementData.measurements.apexHeightYd,
                          )?.toString() ?? null,
                        )}
                        unit="ft"
                        muted={!shot.included}
                      />
                      <td className="px-3 py-3">
                        <span
                          className={`inline-block rounded-full border px-2 py-1 text-[10px] font-semibold ${
                            shot.included
                              ? "border-primary/25 bg-primary/10 text-primary"
                              : "border-border bg-muted text-muted-foreground opacity-60"
                          }`}
                        >
                          {shot.included ? "Included" : "Excluded"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={saving}
                          aria-label={`${shot.included ? "Exclude" : "Include"} Shot ${shot.rowIndex + 1}`}
                          aria-busy={saving}
                          onClick={() =>
                            onShotInclusionChange(shot, !shot.included)
                          }
                          className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-wait disabled:opacity-60 ${
                            shot.included
                              ? "border-border bg-card text-foreground hover:bg-muted"
                              : "border-primary bg-primary text-primary-foreground hover:bg-primary-hover"
                          }`}
                        >
                          {saving
                            ? shot.included
                              ? "Excluding…"
                              : "Including…"
                            : shot.included
                              ? "Exclude"
                              : "Include"}
                        </button>
                        {shotActionErrors[shot.id] && (
                          <p
                            className="mt-1.5 max-w-[14rem] whitespace-normal text-left text-xs text-red-700 dark:text-red-400"
                            role="alert"
                          >
                            {shotActionErrors[shot.id]}
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-6 text-sm text-muted-foreground" role="status">
            Preparing shot details…
          </div>
        )}
      </section>

      <div className="mt-7 border-t border-border pt-5">
        <h3 className="font-subheading text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Club actions
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-3">
          <div className="rounded-xl border border-border bg-muted/30 p-4">
            <p className="text-sm font-medium text-foreground">Report inclusion</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {isIncluded
                ? "This club will be included when the fitting is finalized."
                : "This club is currently excluded from the report."}
            </p>
            <button
              type="button"
              role="switch"
              aria-checked={isIncluded}
              aria-label={`Include ${summary.clubName} in report`}
              disabled={isToggling}
              onClick={onToggleInclude}
              className={`relative mt-3 inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-55 ${
                isIncluded ? "bg-primary" : "bg-muted-foreground/35"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                  isIncluded ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
            {isToggling && (
              <span className="ml-2 text-xs text-muted-foreground" role="status">
                Saving…
              </span>
            )}
          </div>

        </div>

        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <span className="self-center px-2 text-xs text-muted-foreground">
            {summary.isManuallyEdited ? "Manually edited" : "TrackMan summary"}
          </span>
        </div>
      </div>
    </div>
  );
}

interface CompareWithSelectorProps {
  summary: SerializedClubSummary;
  summaries: SerializedClubSummary[];
  colorsBySummaryId: ReadonlyMap<number, string>;
  onSaveTests: (
    currentSummaryId: number,
    testSummaryIds: number[],
  ) => Promise<SetCurrentTestsResponse>;
}

function CompareWithSelector({
  summary,
  summaries,
  colorsBySummaryId,
  onSaveTests,
}: CompareWithSelectorProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selection = getComparisonSelectionForSummary(summaries, summary.id);
  const anchorSummaryId = selection?.anchorSummaryId ?? summary.id;
  const requiredSummaryId = selection?.requiredSummaryId ?? null;
  const confirmedIds = selection?.selectedSummaryIds.sort((a, b) => a - b) ?? [];
  const confirmedKey = confirmedIds.join(",");
  const [selectionDraft, setSelectionDraft] = useState<{
    confirmedKey: string;
    ids: number[];
  }>(() => ({ confirmedKey, ids: confirmedIds }));
  const selectedIds =
    selectionDraft.confirmedKey === confirmedKey
      ? selectionDraft.ids
      : confirmedIds;

  const candidates = summaries.filter((candidate) =>
    candidate.id !== summary.id &&
    (candidate.id === requiredSummaryId ||
      canSelectTest(summaries, anchorSummaryId, candidate.id)),
  );
  const selectedKey = [...selectedIds].sort((a, b) => a - b).join(",");
  const hasChanges = selectedKey !== confirmedKey;

  async function save(testSummaryIds: number[]) {
    setSaving(true);
    setError(null);
    try {
      await onSaveTests(anchorSummaryId, testSummaryIds);
    } catch (saveError) {
      const message =
        saveError instanceof Error ? saveError.message : null;
      setError(
        message && /current|test|chain/i.test(message)
          ? "That selection is not supported. Choose a different set of clubs and try again."
          : message ?? "Could not update comparisons. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby={`compare-with-heading-${summary.id}`}
      className="border-b border-border py-4"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3
            id={`compare-with-heading-${summary.id}`}
            className="font-subheading text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          >
            Compare with
          </h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {candidates.length > 0 ? (
              candidates.map((candidate) => {
                const checked = selectedIds.includes(candidate.id);
                const required = candidate.id === requiredSummaryId;
                const label =
                  candidate.tags.length > 0
                    ? `${candidate.clubName} · ${candidate.tags.join(", ")}`
                    : candidate.clubName;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    aria-pressed={checked}
                    aria-label={
                      required
                        ? `${label}, selected and required to keep this comparison group connected`
                        : label
                    }
                    title={
                      required
                        ? "Keep this club selected to maintain the comparison."
                        : undefined
                    }
                    disabled={saving || required}
                    onClick={() => {
                      setSelectionDraft({
                        confirmedKey,
                        ids: checked
                          ? selectedIds.filter((id) => id !== candidate.id)
                          : [...selectedIds, candidate.id],
                      });
                      setError(null);
                    }}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed ${
                      checked
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                    } disabled:opacity-80`}
                  >
                    {colorsBySummaryId.get(candidate.id) && (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: colorsBySummaryId.get(candidate.id),
                        }}
                      />
                    )}
                    <span className="truncate">{label}</span>
                    {checked && (
                      <span aria-hidden="true" className="font-bold">
                        ✓
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <p className="text-xs text-muted-foreground">
                No other clubs are available to compare.
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={saving || !hasChanges}
            onClick={() =>
              save(
                toCurrentTestsSelection(
                  summary.id,
                  anchorSummaryId,
                  selectedIds,
                ),
              )
            }
            className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save comparisons"}
          </button>
          {confirmedIds.length > 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={() => save([])}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Clear comparisons
            </button>
          )}
        </div>
      </div>
      {error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function ClubColorDot({ color }: { color: string | undefined }) {
  if (!color) return null;

  return (
    <span
      aria-hidden="true"
      className="h-2 w-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
    />
  );
}

function ComparisonClubButton({
  summaryId,
  clubName,
  color,
  onOpenSummary,
}: {
  summaryId: number;
  clubName: string;
  color: string | undefined;
  onOpenSummary: (summaryId: number, trigger: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={(event) =>
        onOpenSummary(summaryId, event.currentTarget)
      }
      className="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-sm text-left font-semibold text-foreground transition-colors hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <ClubColorDot color={color} />
      <span className="truncate">{clubName}</span>
    </button>
  );
}

function ComparisonMetric({
  label,
  value,
  unit,
  decimals = 1,
}: {
  label: string;
  value: number | null;
  unit: string;
  decimals?: number;
}) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[10px] font-medium text-muted-foreground">
        {label}
      </dt>
      <dd className="truncate text-sm font-semibold tabular-nums text-foreground">
        {formatClubResultMetric(value, decimals)}
        {value !== null && Number.isFinite(value) && (
          <span className="ml-1 text-[10px] font-normal text-muted-foreground">
            {unit}
          </span>
        )}
      </dd>
    </div>
  );
}

function ComparisonTableValue({
  value,
  unit,
  decimals = 1,
}: {
  value: number | null;
  unit: string;
  decimals?: number;
}) {
  return (
    <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-foreground">
      {formatClubResultMetric(value, decimals)}
      {value !== null && Number.isFinite(value) && (
        <span className="ml-1 text-[10px] font-normal text-muted-foreground">
          {unit}
        </span>
      )}
    </td>
  );
}

function EstimatedPriceEditor({
  batchId,
  summary,
  onSaved,
}: {
  batchId: number;
  summary: SerializedClubSummary;
  onSaved: (price: number | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(
    summary.estimatedPrice === null ? "" : String(summary.estimatedPrice),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function cancelEdit() {
    setValue(
      summary.estimatedPrice === null ? "" : String(summary.estimatedPrice),
    );
    setError(null);
    setEditing(false);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = value.trim();
    const price = trimmed === "" ? null : Number(trimmed);
    if (price !== null && (!Number.isFinite(price) || price < 0)) {
      setError("Enter a valid non-negative price or leave it blank.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/staff/imports/${batchId}/club-summaries/${summary.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ estimatedPrice: price }),
        },
      );
      const result = (await response.json()) as {
        success?: boolean;
        summary?: { estimatedPrice?: unknown };
        error?: string;
      };
      if (!response.ok || !result.success || !result.summary) {
        throw new Error(result.error ?? "Could not save the estimated price.");
      }
      const savedPrice =
        result.summary.estimatedPrice === null ||
        result.summary.estimatedPrice === undefined
          ? null
          : Number(result.summary.estimatedPrice);
      if (savedPrice !== null && !Number.isFinite(savedPrice)) {
        throw new Error("The saved price response was invalid. Please reload.");
      }
      setValue(savedPrice === null ? "" : String(savedPrice));
      setEditing(false);
      onSaved(savedPrice);
    } catch (saveError: unknown) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Network error — please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="shrink-0 rounded-xl border border-border bg-muted/40 px-4 py-3 sm:min-w-48">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Estimated price
      </p>
      {editing ? (
        <form
          className="mt-2"
          onSubmit={save}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !saving) {
              event.preventDefault();
              event.stopPropagation();
              cancelEdit();
            }
          }}
        >
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="text-sm text-muted-foreground">
              $
            </span>
            <input
              ref={inputRef}
              autoFocus
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              aria-label={`Estimated price for ${summary.clubName}`}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              disabled={saving}
              className="min-w-0 flex-1 rounded-md border border-border bg-card px-2.5 py-1.5 text-sm tabular-nums text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
            />
          </div>
          {error && (
            <p className="mt-2 max-w-56 text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="mt-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={cancelEdit}
              disabled={saving}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-1 flex items-center gap-2">
          <p className="font-heading text-lg font-semibold tabular-nums text-foreground">
            {summary.estimatedPrice === null
              ? "—"
              : `$${summary.estimatedPrice.toFixed(2)}`}
          </p>
          <button
            type="button"
            onClick={() => {
              setValue(
                summary.estimatedPrice === null
                  ? ""
                  : String(summary.estimatedPrice),
              );
              setError(null);
              setEditing(true);
            }}
            className="rounded-md px-2 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            Edit price
          </button>
        </div>
      )}
    </div>
  );
}

function DetailMetric({
  label,
  value,
  unit,
  decimals = 1,
  emphasis = false,
}: {
  label: string;
  value: number | null;
  unit: string;
  decimals?: number;
  emphasis?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  // Non-null only while a number tween is running; otherwise the server value renders.
  const [tweened, setTweened] = useState<number | null>(null);
  const previousRef = useRef(value);
  const shownRef = useRef(value);
  const pulseRef = useRef<HTMLSpanElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const previous = previousRef.current;
    if (previous === value) return;
    previousRef.current = value;
    const from = shownRef.current;

    if (reduceMotion) {
      shownRef.current = value;
      return;
    }

    const controls: Array<{ stop: () => void }> = [];
    if (pulseRef.current) {
      controls.push(
        animate(pulseRef.current, { opacity: [0, 1, 0] }, {
          duration: 0.9,
          ease: "easeInOut",
        }),
      );
    }

    if (from !== null && value !== null) {
      controls.push(
        animate(from, value, {
          duration: 0.7,
          ease: "easeOut",
          onUpdate: (latest) => {
            shownRef.current = latest;
            setTweened(latest);
          },
          onComplete: () => {
            shownRef.current = value;
            setTweened(null);
          },
        }),
      );
    } else {
      shownRef.current = value;
      if (valueRef.current) {
        controls.push(
          animate(valueRef.current, { opacity: [0.2, 1] }, { duration: 0.5 }),
        );
      }
    }

    return () => controls.forEach((control) => control.stop());
  }, [value, reduceMotion]);

  const displayed = reduceMotion ? value : (tweened ?? value);
  const text =
    displayed === null
      ? "—"
      : decimals === 0
        ? Math.round(displayed).toLocaleString()
        : displayed.toFixed(decimals);

  return (
    <div
      className={`relative min-w-0 rounded-xl border p-3 ${
        emphasis
          ? "border-primary/25 bg-primary/[0.04]"
          : "border-border bg-muted/30"
      }`}
    >
      <span
        ref={pulseRef}
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px rounded-xl border-2 border-accent opacity-0"
      />
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p
        className={`mt-1 truncate font-heading font-bold tabular-nums text-foreground ${
          emphasis ? "text-2xl" : "text-lg"
        }`}
      >
        <span ref={valueRef}>{text}</span>
        {text !== "—" && (
          <span className="ml-1 text-xs font-medium text-muted-foreground">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

function ShotCell({
  value,
  unit,
  muted = false,
}: {
  value: string;
  unit: string;
  muted?: boolean;
}) {
  return (
    <td className="whitespace-nowrap px-3 py-3 text-right text-sm font-semibold tabular-nums text-foreground">
      <span className={muted ? "opacity-60" : undefined}>
        {value}
        {value !== "—" && (
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            {unit}
          </span>
        )}
      </span>
    </td>
  );
}
