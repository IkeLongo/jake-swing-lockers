import {
  FITTING_STAGE_LABELS,
  type FittingStageOperationalCondition,
  type FittingStageResolution,
} from "@/lib/fitting-stage";

const STAGE_STYLES: Record<
  NonNullable<FittingStageResolution["stage"]>,
  string
> = {
  needs_review: "border-accent/40 bg-accent/15 text-foreground",
  ready_to_send: "border-border bg-muted text-foreground",
  locker_sent: "border-primary/30 bg-primary/10 text-foreground",
  locker_opened: "border-primary/40 bg-primary/15 text-foreground",
  considering_purchase: "border-accent/40 bg-accent/15 text-foreground",
  purchased: "border-primary/40 bg-primary/15 text-foreground",
  closed_no_purchase: "border-border bg-muted text-muted-foreground",
};

const CONDITION_LABELS: Record<FittingStageOperationalCondition, string> = {
  needs_refinalization: "Needs Re-finalization",
  invitation_pending: "Sending Access",
  invitation_failed: "Access Failed",
  unknown_invitation_status: "Access Status Unknown",
  fitting_failed: "Fitting Failed",
  unexpected_fitting_status: "Fitting Status Unknown",
  not_finalized: "Not Finalized",
  review_required: "Review Required",
  unknown_purchase_request_status: "Purchase Status Unknown",
};

function conditionStyle(condition: FittingStageOperationalCondition): string {
  if (condition === "invitation_failed" || condition === "fitting_failed") {
    return "border-destructive/30 bg-destructive/10 text-foreground";
  }
  if (condition === "needs_refinalization" || condition === "invitation_pending" ||
      condition === "review_required") {
    return "border-accent/40 bg-accent/15 text-foreground";
  }
  return "border-border bg-muted text-muted-foreground";
}

export default function FittingStageBadge({
  resolution,
}: {
  resolution: FittingStageResolution;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${resolution.stage ? STAGE_STYLES[resolution.stage] : "border-border bg-muted text-muted-foreground"}`}
      >
        {resolution.stage
          ? FITTING_STAGE_LABELS[resolution.stage]
          : "Stage unavailable"}
      </span>
      {resolution.operationalConditions.map((condition) => (
        <span
          key={condition}
          className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${conditionStyle(condition)}`}
        >
          {CONDITION_LABELS[condition]}
        </span>
      ))}
    </div>
  );
}
