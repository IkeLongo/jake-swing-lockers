import React from "react";
import StatCard from "@/app/_components/cards/StatCard";
import {
  IconUsers,
  IconClock,
  IconShoppingCart,
  IconLockOpen,
} from "@tabler/icons-react";
import type { LockerEngagementStats } from "@/lib/locker-engagement";

export interface DashboardStatsProps {
  activeOpportunities: number | null;
  activeOpportunitiesDescription: string;
  missingOpportunityCount: number;
  needsReview: number;
  openPurchaseRequests: number;
  newPurchaseRequests: number;
  inProgressPurchaseRequests: number;
  lockerEngagement: LockerEngagementStats;
}

export default function DashboardStats({
  activeOpportunities,
  activeOpportunitiesDescription,
  missingOpportunityCount,
  needsReview,
  openPurchaseRequests,
  newPurchaseRequests,
  inProgressPurchaseRequests,
  lockerEngagement,
}: DashboardStatsProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        label="Active Opportunities"
        value={activeOpportunities ?? "—"}
        description={
          missingOpportunityCount > 0
            ? `${activeOpportunitiesDescription}. ${missingOpportunityCount} missing GHL ${missingOpportunityCount === 1 ? "opportunity" : "opportunities"} excluded.`
            : activeOpportunitiesDescription
        }
        icon={<IconUsers className="h-5 w-5" />}
        href="/staff/imports?opportunity=active"
      />

      <StatCard
        label="Needs Review"
        value={needsReview}
        description="Imports and fittings requiring review"
        icon={<IconClock className="h-5 w-5" />}
        href="/staff/imports?filter=needs-review"
      />

      <StatCard
        label="Open Purchase Requests"
        value={openPurchaseRequests}
        description={`${newPurchaseRequests} new · ${inProgressPurchaseRequests} in progress`}
        icon={<IconShoppingCart className="h-5 w-5" />}
        href="/staff/purchase-requests?status=open"
      />

      <StatCard
        label="Locker Open Rate"
        value={
          lockerEngagement.openRatePercent === null
            ? "—"
            : `${lockerEngagement.openRatePercent}%`
        }
        description="Last 30 Days"
        icon={<IconLockOpen className="h-5 w-5" />}
        href="/staff/imports?engagement=unopened"
      />
    </div>
  );
}
