import { formatCurrency } from "@/lib/format-currency";
import {
  getCustomerNextAction,
  type CustomerNextActionId,
} from "@/lib/pipeline/next-action";
import type { PipelineCustomer } from "@/lib/pipeline/types";
import { toCanonicalPurchaseRequestStatus } from "@/lib/purchase-request-status";
import type { PurchaseRequestAttentionSummary } from "@/lib/queries/purchase-requests";
import type { LockerReminderEngagementItem } from "@/lib/locker-reminders";

const DAY_MS = 24 * 60 * 60 * 1000;

export type DashboardAttentionActionId = CustomerNextActionId | "locker-follow-up";

export interface DashboardAttentionItem {
  id: string | number;
  customerName: string;
  context: string;
  reason: string;
  actionId: DashboardAttentionActionId;
  actionLabel?: string;
  href?: string;
}

function getAttentionCopy(actionId: CustomerNextActionId, label: string) {
  if (actionId === "send-swing-locker") {
    return {
      reason: "Swing Locker ready for review",
      actionLabel: "Review & Send",
    };
  }

  if (actionId === "review-demo") {
    return { reason: label, actionLabel: "Review Demo" };
  }

  if (actionId === "review-purchase-interest") {
    return { reason: label, actionLabel: "Review Request" };
  }

  return { reason: label, actionLabel: label };
}

function getPurchaseRequestSubtotalDescription(
  request: PurchaseRequestAttentionSummary
): string {
  const missingPrices = request.missingPriceCount;
  if (missingPrices > 0) {
    const priceText = missingPrices === 1 ? "club price is" : "club prices are";
    const subtotalText =
      request.estimatedSubtotal == null
        ? "unavailable"
        : formatCurrency(request.estimatedSubtotal);
    return `Estimated subtotal ${subtotalText} (incomplete; ${missingPrices} ${priceText} unavailable)`;
  }

  return request.estimatedSubtotal == null
    ? "Estimated subtotal unavailable"
    : `Estimated subtotal ${formatCurrency(request.estimatedSubtotal)}`;
}

function buildPurchaseRequestAttentionItem(
  request: PurchaseRequestAttentionSummary
): DashboardAttentionItem {
  const owner = request.assignedStaffUser;
  const ownerName = owner
    ? `${owner.name?.trim() || `Staff member #${owner.id}`}${
        owner.isActive ? "" : " (Inactive)"
      }`
    : "Unassigned";

  return {
    id: `purchase-request:${request.id}`,
    customerName: request.clientName,
    context: `${request.requestedClubCount} requested club${
      request.requestedClubCount === 1 ? "" : "s"
    }`,
    reason: `New request · Assigned to ${ownerName} · ${getPurchaseRequestSubtotalDescription(
      request
    )}`,
    actionId: "review-purchase-interest",
    actionLabel: "Review Request",
    href: `/staff/purchase-requests/${request.id}`,
  };
}

function formatElapsedAccessTime(firstSentAt: Date, now: Date): string {
  const elapsedDays = Math.floor(
    Math.max(0, now.getTime() - firstSentAt.getTime()) / DAY_MS
  );
  return `${elapsedDays} day${elapsedDays === 1 ? "" : "s"} since access was sent`;
}

function formatReminderDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function buildLockerReminderAttentionItem(
  item: LockerReminderEngagementItem,
  now: Date
): DashboardAttentionItem {
  const reasonParts = [
    "Unopened Swing Locker",
    formatElapsedAccessTime(item.firstSentAt, now),
    item.latestSuccessfulReminderAt
      ? `Last reminder: ${formatReminderDate(item.latestSuccessfulReminderAt)}`
      : null,
  ].filter((part): part is string => part !== null);

  return {
    id: `locker-reminder:${item.sessionId}`,
    customerName: item.customerName,
    context: `Fitting #${item.sessionId}`,
    reason: reasonParts.join(" · "),
    actionId: "locker-follow-up",
    actionLabel: "Locker Follow-Up",
    href: "/staff/imports?engagement=unopened",
  };
}

export function buildDashboardAttentionItems(
  pipelineCustomers: PipelineCustomer[],
  purchaseRequests: PurchaseRequestAttentionSummary[],
  lockerReminderItems: readonly LockerReminderEngagementItem[] = [],
  now = new Date()
): DashboardAttentionItem[] {
  const newRequests = purchaseRequests.filter(
    (request) => toCanonicalPurchaseRequestStatus(request.status) === "new_request"
  );
  const newRequestOpportunityIds = new Set(
    newRequests
      .map((request) => request.ghlOpportunityId)
      .filter((opportunityId): opportunityId is string => opportunityId != null)
  );

  const pipelineItems = pipelineCustomers.flatMap((customer) => {
    const nextAction = getCustomerNextAction({
      ...customer,
      purchaseRequest: undefined,
    });
    if (
      !nextAction.requiresAttention ||
      (nextAction.id === "purchase-follow-up" &&
        newRequestOpportunityIds.has(customer.id))
    ) {
      return [];
    }

    const context = customer.product
      ? `${customer.fittingType} • ${customer.product}`
      : customer.fittingType;
    const attentionCopy = getAttentionCopy(nextAction.id, nextAction.label);

    return [
      {
        id: customer.id,
        customerName: customer.name,
        context,
        reason: attentionCopy.reason,
        actionId: nextAction.id,
        actionLabel: nextAction.href ? attentionCopy.actionLabel : undefined,
        href: nextAction.href,
      },
    ];
  });

  return [
    ...newRequests.map(buildPurchaseRequestAttentionItem),
    ...pipelineItems,
    ...lockerReminderItems
      .filter((item) => item.reminderEligible)
      .map((item) => buildLockerReminderAttentionItem(item, now)),
  ];
}
