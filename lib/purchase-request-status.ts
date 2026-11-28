export const PURCHASE_REQUEST_STATUSES = [
  "new_request",
  "reviewing",
  "purchased",
  "closed_lost",
] as const;

export const PURCHASE_REQUEST_VALUE_STATUSES = [
  "new_request",
  "reviewing",
  "quote_sent",
  "purchased",
  "fulfilled",
] as const;

export type PurchaseRequestStatus = (typeof PURCHASE_REQUEST_STATUSES)[number];
export type PurchaseRequestStatusFilter =
  | PurchaseRequestStatus
  | "all"
  | "open";

export const PURCHASE_REQUEST_EDITABLE_STATUSES = [
  "new_request",
  "reviewing",
] as const;

export const PURCHASE_REQUEST_LOCKED_STATUSES = [
  "purchased",
  "closed_lost",
] as const;

export const LEGACY_PURCHASE_REQUEST_STATUS_MAP = {
  pending: "new_request",
  contacted: "reviewing",
  completed: "fulfilled",
  cancelled: "closed_lost",
  declined: "closed_lost",
} as const;

export type LegacyPurchaseRequestStatus = keyof typeof LEGACY_PURCHASE_REQUEST_STATUS_MAP;

export const PURCHASE_REQUEST_STATUS_LABELS: Record<PurchaseRequestStatus, string> = {
  new_request: "New Request",
  reviewing: "In Progress",
  purchased: "Purchased",
  closed_lost: "Closed Lost",
};

export const PURCHASE_REQUEST_STATUS_STYLES: Record<PurchaseRequestStatus, string> = {
  new_request: "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/30",
  reviewing: "bg-blue-100 text-blue-900 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800/30",
  purchased: "bg-green-100 text-green-900 dark:bg-green-950/50 dark:text-green-200 dark:border-green-800/30",
  closed_lost: "bg-muted text-muted-foreground dark:bg-muted/50 dark:text-muted-foreground dark:border-muted/30",
};

export function toCanonicalPurchaseRequestStatus(
  status: string
): PurchaseRequestStatus | null {
  const legacyStatus = Object.hasOwn(LEGACY_PURCHASE_REQUEST_STATUS_MAP, status)
    ? LEGACY_PURCHASE_REQUEST_STATUS_MAP[status as LegacyPurchaseRequestStatus]
    : status;
  const displayStatus =
    legacyStatus === "quote_sent"
      ? "reviewing"
      : legacyStatus === "fulfilled"
        ? "purchased"
        : legacyStatus;

  return (PURCHASE_REQUEST_STATUSES as readonly string[]).includes(displayStatus)
    ? (displayStatus as PurchaseRequestStatus)
    : null;
}

export function parsePurchaseRequestStatusFilter(
  value: string | string[] | undefined
): PurchaseRequestStatusFilter {
  if (value === "all" || value === "open") return value;
  if (typeof value !== "string") return "all";
  return PURCHASE_REQUEST_STATUSES.find((status) => status === value) ?? "all";
}

export function matchesPurchaseRequestStatusFilter(
  status: string,
  filter: PurchaseRequestStatusFilter
): boolean {
  const canonicalStatus = toCanonicalPurchaseRequestStatus(status);
  if (filter === "all") return true;
  if (filter === "open") {
    return canonicalStatus === "new_request" || canonicalStatus === "reviewing";
  }
  return canonicalStatus === filter;
}

export function getPurchaseRequestStatusLabel(status: string): string {
  const canonical = toCanonicalPurchaseRequestStatus(status);
  if (!canonical) return status;
  return PURCHASE_REQUEST_STATUS_LABELS[canonical];
}

export function getPurchaseRequestStatusStyle(status: string): string | null {
  const canonical = toCanonicalPurchaseRequestStatus(status);
  return canonical ? PURCHASE_REQUEST_STATUS_STYLES[canonical] : null;
}

export function isPurchaseRequestEditableStatus(status: string): boolean {
  const canonical = toCanonicalPurchaseRequestStatus(status);
  return (
    canonical != null &&
    (PURCHASE_REQUEST_EDITABLE_STATUSES as readonly string[]).includes(canonical)
  );
}

export function isPurchaseRequestLockedStatus(status: string): boolean {
  const canonical = toCanonicalPurchaseRequestStatus(status);
  return (
    canonical != null &&
    (PURCHASE_REQUEST_LOCKED_STATUSES as readonly string[]).includes(canonical)
  );
}
