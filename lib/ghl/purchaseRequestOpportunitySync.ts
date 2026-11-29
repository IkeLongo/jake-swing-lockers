import {
  synchronizeOpportunityTransition,
  type OpportunityTransitionSyncDependencies,
  type OpportunityTransitionSyncInput,
  type OpportunityTransitionSyncResult,
} from "./opportunityTransitionSync";

type PurchaseRequestTransitionInput = Omit<
  OpportunityTransitionSyncInput,
  "event" | "staffOverride"
>;

export function syncSubmittedPurchaseRequestOpportunity(
  input: PurchaseRequestTransitionInput,
  dependencies?: OpportunityTransitionSyncDependencies
): Promise<OpportunityTransitionSyncResult> {
  return synchronizeOpportunityTransition(
    { ...input, event: { type: "purchase-request-submitted" } },
    dependencies
  );
}

export function syncUpdatedPurchaseRequestOpportunity(
  input: PurchaseRequestTransitionInput,
  dependencies?: OpportunityTransitionSyncDependencies
): Promise<OpportunityTransitionSyncResult> {
  return synchronizeOpportunityTransition(
    {
      ...input,
      event: { type: "purchase-request-status-updated" },
      // Automatic outcomes stay disabled until 6D.2 provides a persisted override.
      staffOverride: true,
    },
    dependencies
  );
}
