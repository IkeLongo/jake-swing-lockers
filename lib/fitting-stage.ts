import { toCanonicalPurchaseRequestStatus } from "@/lib/purchase-request-status";

export const FITTING_STAGES = [
  "needs_review",
  "ready_to_send",
  "locker_sent",
  "locker_opened",
  "considering_purchase",
  "purchased",
  "closed_no_purchase",
] as const;

export type FittingStage = (typeof FITTING_STAGES)[number];

export const FITTING_STAGE_LABELS: Record<FittingStage, string> = {
  needs_review: "Needs Review",
  ready_to_send: "Ready to Send",
  locker_sent: "Locker Sent",
  locker_opened: "Locker Opened",
  considering_purchase: "Considering Purchase",
  purchased: "Purchased",
  closed_no_purchase: "Closed – No Purchase",
};

export type FittingStageOperationalCondition =
  | "needs_refinalization"
  | "invitation_pending"
  | "invitation_failed"
  | "unknown_invitation_status"
  | "fitting_failed"
  | "unexpected_fitting_status"
  | "not_finalized"
  | "review_required"
  | "unknown_purchase_request_status";

export interface FittingStageInput {
  status: string;
  needsRefinalization: boolean;
  accessInviteStatus: string | null;
  lockerFirstViewedAt: Date | null;
  importBatchStatuses?: readonly string[];
  purchaseRequests: readonly { status: string }[];
}

export interface FittingStageResolution {
  stage: FittingStage | null;
  operationalConditions: readonly FittingStageOperationalCondition[];
}

const REVIEWABLE_SESSION_STATUSES = new Set(["uploaded", "reviewing"]);
const REVIEWABLE_IMPORT_STATUSES = new Set(["uploaded", "parsed", "reviewing"]);
const KNOWN_FITTING_STATUSES = new Set([
  "draft",
  "uploaded",
  "reviewing",
  "finalized",
  "failed",
]);
const KNOWN_INVITATION_STATUSES = new Set(["pending", "sent", "failed"]);

export function resolveFittingStage(
  fitting: FittingStageInput,
): FittingStageResolution {
  const operationalConditions = new Set<FittingStageOperationalCondition>();
  const isFinalized = fitting.status === "finalized";
  const hasReviewableImport = fitting.importBatchStatuses?.some((status) =>
    REVIEWABLE_IMPORT_STATUSES.has(status),
  ) ?? false;
  const isReviewable =
    REVIEWABLE_SESSION_STATUSES.has(fitting.status) || hasReviewableImport;
  const requestStatuses = fitting.purchaseRequests.map(({ status }) =>
    toCanonicalPurchaseRequestStatus(status),
  );
  const hasUnknownRequestStatus = requestStatuses.some((status) => status === null);

  if (fitting.needsRefinalization) {
    operationalConditions.add("needs_refinalization");
  }
  if (fitting.accessInviteStatus === "pending") {
    operationalConditions.add("invitation_pending");
  } else if (fitting.accessInviteStatus === "failed") {
    operationalConditions.add("invitation_failed");
  } else if (
    fitting.accessInviteStatus !== null &&
    !KNOWN_INVITATION_STATUSES.has(fitting.accessInviteStatus)
  ) {
    operationalConditions.add("unknown_invitation_status");
  }
  if (fitting.status === "failed") {
    operationalConditions.add("fitting_failed");
  } else if (!KNOWN_FITTING_STATUSES.has(fitting.status)) {
    operationalConditions.add("unexpected_fitting_status");
  }
  if (isFinalized && hasReviewableImport) {
    operationalConditions.add("review_required");
  }
  if (!isFinalized && !isReviewable) {
    operationalConditions.add("not_finalized");
  }
  if (hasUnknownRequestStatus) {
    operationalConditions.add("unknown_purchase_request_status");
  }

  let stage: FittingStage | null = null;
  if (!isFinalized && isReviewable) {
    stage = "needs_review";
  } else if (
    requestStatuses.includes("new_request") ||
    requestStatuses.includes("reviewing")
  ) {
    stage = "considering_purchase";
  } else if (requestStatuses.includes("purchased")) {
    stage = "purchased";
  } else if (
    requestStatuses.length > 0 &&
    requestStatuses.every((status) => status === "closed_lost")
  ) {
    stage = "closed_no_purchase";
  } else if (
    isFinalized &&
    fitting.lockerFirstViewedAt !== null &&
    fitting.lockerFirstViewedAt !== undefined
  ) {
    stage = "locker_opened";
  } else if (isFinalized && fitting.accessInviteStatus === "sent") {
    stage = "locker_sent";
  } else if (isFinalized) {
    stage = "ready_to_send";
  }

  return {
    stage,
    operationalConditions: [...operationalConditions],
  };
}
