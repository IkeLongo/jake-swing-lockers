import React from "react";
import StatCard from "@/app/_components/cards/StatCard";
import {
  IconUsers,
  IconClock,
  IconShoppingCart,
  IconLockOpen,
} from "@tabler/icons-react";

export interface DashboardStatsProps {
  activeOpportunities: number | null;
  activeOpportunitiesDescription: string;
  needsReview: number;
  openPurchaseRequests: number;
  newPurchaseRequests: number;
  inProgressPurchaseRequests: number;
}

export default function DashboardStats({
  activeOpportunities,
  activeOpportunitiesDescription,
  needsReview,
  openPurchaseRequests,
  newPurchaseRequests,
  inProgressPurchaseRequests,
}: DashboardStatsProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        label="Active Opportunities"
        value={activeOpportunities ?? "—"}
        description={activeOpportunitiesDescription}
        icon={<IconUsers className="h-5 w-5" />}
        href="/staff/dashboard#customer-pipeline"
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
        value="—"
        description="Locker views are not tracked yet"
        icon={<IconLockOpen className="h-5 w-5" />}
      />
    </div>
  );
}
