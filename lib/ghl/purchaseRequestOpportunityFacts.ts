import type { PrismaClient } from "@/app/generated/prisma/client";
import { db } from "@/lib/db";
import { toCanonicalPurchaseRequestStatus } from "@/lib/purchase-request-status";

export interface OpportunityPurchaseRequestFactsInput {
  opportunityId: string;
  demoSessionId: number;
  purchaseRequestId: number;
  expectedGolfClientId: number;
}

interface OpportunityPurchaseRequestRow {
  demoSessionId: number;
  demoClientId: number;
  demoOpportunityId: string | null;
  purchaseRequestId: number | null;
  purchaseRequestClientId: number | null;
  purchaseRequestOpportunityId: string | null;
  purchaseRequestStatus: string | null;
}

export async function getOpportunityPurchaseRequestStatuses(
  input: OpportunityPurchaseRequestFactsInput,
  client: PrismaClient = db
): Promise<string[]> {
  if (
    !input.opportunityId ||
    !Number.isSafeInteger(input.demoSessionId) ||
    input.demoSessionId <= 0 ||
    !Number.isSafeInteger(input.purchaseRequestId) ||
    input.purchaseRequestId <= 0 ||
    !Number.isSafeInteger(input.expectedGolfClientId) ||
    input.expectedGolfClientId <= 0
  ) {
    throw new Error("Opportunity purchase request associations are invalid.");
  }

  const rows = await client.$queryRaw<OpportunityPurchaseRequestRow[]>`
    SELECT
      s.id AS demoSessionId,
      s.clientId AS demoClientId,
      s.ghlOpportunityId AS demoOpportunityId,
      r.id AS purchaseRequestId,
      r.golfClientId AS purchaseRequestClientId,
      r.ghlOpportunityId AS purchaseRequestOpportunityId,
      r.status AS purchaseRequestStatus
    FROM DemoSession s
    LEFT JOIN PurchaseRequest r ON r.demoSessionId = s.id
    WHERE BINARY s.ghlOpportunityId = BINARY ${input.opportunityId}
    ORDER BY s.id, r.id
  `;

  if (rows.length === 0) {
    throw new Error("No fitting is linked to the GHL opportunity.");
  }

  const statuses: string[] = [];
  let triggerFittingFound = false;
  let triggerRequestFound = false;

  for (const row of rows) {
    if (
      row.demoOpportunityId !== input.opportunityId ||
      row.demoClientId !== input.expectedGolfClientId
    ) {
      throw new Error(
        "The GHL opportunity is linked to inconsistent fitting or customer records."
      );
    }

    if (row.demoSessionId === input.demoSessionId) {
      triggerFittingFound = true;
    }

    if (row.purchaseRequestId === null) {
      if (
        row.purchaseRequestClientId !== null ||
        row.purchaseRequestOpportunityId !== null ||
        row.purchaseRequestStatus !== null
      ) {
        throw new Error("The opportunity contains an inconsistent purchase request.");
      }
      continue;
    }

    if (
      row.purchaseRequestClientId !== row.demoClientId ||
      row.purchaseRequestStatus === null ||
      (row.purchaseRequestOpportunityId !== null &&
        row.purchaseRequestOpportunityId !== input.opportunityId)
    ) {
      throw new Error(
        "The opportunity contains a purchase request with inconsistent customer or opportunity associations."
      );
    }

    if (row.purchaseRequestId === input.purchaseRequestId) {
      triggerRequestFound = row.demoSessionId === input.demoSessionId;
    }

    const canonicalStatus = toCanonicalPurchaseRequestStatus(
      row.purchaseRequestStatus
    );
    statuses.push(canonicalStatus ?? row.purchaseRequestStatus);
  }

  if (!triggerFittingFound) {
    throw new Error("The triggering fitting is not linked to the GHL opportunity.");
  }
  if (!triggerRequestFound) {
    throw new Error(
      "The triggering purchase request is not associated with the expected fitting."
    );
  }

  return statuses;
}
