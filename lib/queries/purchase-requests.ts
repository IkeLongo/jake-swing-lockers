import { db } from "@/lib/db";
import {
  LEGACY_PURCHASE_REQUEST_STATUS_MAP,
  isPurchaseRequestLockedStatus,
  toCanonicalPurchaseRequestStatus,
  type PurchaseRequestStatus,
} from "@/lib/purchase-request-status";
import {
  buildPurchaseRequestClubSnapshots,
  purchaseClubName,
  getUniqueClubIdsPreservingOrder,
} from "@/lib/purchase-request-workflow";
import { enqueuePurchaseRequestOpportunityValue } from "@/lib/ghl/purchaseRequestOpportunityValue";

// ── Return shapes ─────────────────────────────────────────────────────────────

export interface PurchaseRequestSummary {
  id: number;
  status: string;
  notes: string | null;
  createdAt: Date;
  golfClientId: number;
  demoSessionId: number;
  clientName: string;
  demoDate: Date;
  assignedStaffUser: {
    id: number;
    name: string | null;
    isActive: boolean;
  } | null;
  itemCount: number;
  dateDebug?: {
    rawDemoDateFromDb: string;
    serializedDemoDateForClient?: string;
  };
}

export interface PurchaseRequestDashboardStats {
  newRequestCount: number;
  inProgressCount: number;
  openRequestCount: number;
}

export interface PurchaseRequestAttentionSummary {
  id: number;
  status: string;
  clientName: string;
  requestedClubCount: number;
  ghlOpportunityId: string | null;
  assignedStaffUser: {
    id: number;
    name: string | null;
    isActive: boolean;
  } | null;
  estimatedSubtotal: number | null;
  missingPriceCount: number;
}

const NEW_REQUEST_STORED_STATUSES = [
  "new_request",
  ...Object.keys(LEGACY_PURCHASE_REQUEST_STATUS_MAP).filter(
    (status) => toCanonicalPurchaseRequestStatus(status) === "new_request"
  ),
];

export interface ExistingPurchaseRequest {
  id: number;
  status: string;
  createdAt: Date;
}

export interface PurchaseRequestDetailItem {
  id: number;
  demoClubTestId: number;
  /** Denormalized snapshot stored at submission time */
  clubType: string | null;
  estimatedPrice: number | null;
  /** Live club data from DemoClubTest (may differ if staff edited after submission) */
  brand: string | null;
  model: string | null;
  /** Metrics from ClubTestMetrics — null if not recorded */
  ballSpeed: number | null;
  carryDistance: number | null;
  totalDistance: number | null;
  avgMaxHeight: number | null;
}

export interface PurchaseRequestEditableClub {
  id: number;
  clubType: string | null;
  brand: string | null;
  model: string | null;
  estimatedPrice: number | null;
}

export interface PurchaseRequestDetail {
  id: number;
  status: string;
  notes: string | null;
  staffNotes: string | null;
  createdAt: Date;
  updatedAt: Date;
  golfClientId: number;
  demoSessionId: number;
  client: {
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    phone: string | null;
  };
  demoSession: {
    demoDate: Date;
    status: string;
    assignedStaffUser: {
      id: number;
      name: string | null;
      isActive: boolean;
    } | null;
  };
  items: PurchaseRequestDetailItem[];
  availableClubs: PurchaseRequestEditableClub[];
  estimatedSubtotal: number | null;
}

export interface ReplacePurchaseRequestItemsInput {
  demoClubTestIds: number[];
  staffNotes?: string | null;
  status?: PurchaseRequestStatus;
}

export type ReplacePurchaseRequestItemsResult =
  | {
      ok: true;
      id: number;
      status: string;
      opportunityId: string | null;
    }
  | {
      ok: false;
      reason: "not_found" | "locked" | "invalid_clubs";
      message: string;
    };

// ── Queries ───────────────────────────────────────────────────────────────────

export async function getPurchaseRequestDashboardStats(): Promise<PurchaseRequestDashboardStats> {
  const requests = await db.purchaseRequest.findMany({
    select: { status: true },
  });

  let newRequestCount = 0;
  let inProgressCount = 0;
  for (const request of requests) {
    const status = toCanonicalPurchaseRequestStatus(request.status);
    if (status === "new_request") newRequestCount += 1;
    else if (status === "reviewing") inProgressCount += 1;
  }

  return {
    newRequestCount,
    inProgressCount,
    openRequestCount: newRequestCount + inProgressCount,
  };
}

export async function listNewPurchaseRequestAttentionSummaries(): Promise<
  PurchaseRequestAttentionSummary[]
> {
  const rows = await db.purchaseRequest.findMany({
    where: { status: { in: NEW_REQUEST_STORED_STATUSES } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      golfClientId: true,
      golfClient: {
        select: { firstName: true, lastName: true },
      },
      demoSession: {
        select: {
          ghlOpportunityId: true,
          assignedStaffUser: {
            select: { id: true, name: true, isActive: true },
          },
        },
      },
      items: {
        select: { estimatedPrice: true },
      },
    },
  });

  return rows
    .filter((row) => toCanonicalPurchaseRequestStatus(row.status) === "new_request")
    .map((row) => {
      const prices = row.items
        .map((item) =>
          item.estimatedPrice == null ? null : Number(item.estimatedPrice)
        )
        .filter((price): price is number => price != null);
      const clientName =
        [row.golfClient.firstName, row.golfClient.lastName]
          .filter(Boolean)
          .join(" ") || `Client #${row.golfClientId}`;

      return {
        id: row.id,
        status: row.status,
        clientName,
        requestedClubCount: row.items.length,
        ghlOpportunityId: row.demoSession.ghlOpportunityId,
        assignedStaffUser: row.demoSession.assignedStaffUser,
        estimatedSubtotal:
          prices.length > 0
            ? prices.reduce((sum, price) => sum + price, 0)
            : null,
        missingPriceCount: row.items.length - prices.length,
      };
    });
}

/**
 * Returns the full detail for a single purchase request (staff view).
 * Includes client, session, items with live club data and metrics.
 * Returns null if not found.
 */
export async function getPurchaseRequestDetail(
  id: number
): Promise<PurchaseRequestDetail | null> {
  const row = await db.purchaseRequest.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      notes: true,
      staffNotes: true,
      createdAt: true,
      updatedAt: true,
      golfClientId: true,
      demoSessionId: true,
      golfClient: {
        select: { firstName: true, lastName: true, email: true, phone: true },
      },
      demoSession: {
        select: {
          demoDate: true,
          status: true,
          assignedStaffUser: {
            select: { id: true, name: true, isActive: true },
          },
          clubTests: {
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              clubType: true,
              brand: true,
              model: true,
              estimatedPrice: true,
              availableForPurchase: true,
              clubRole: true,
              tags: true,
            },
          },
        },
      },
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          demoClubTestId: true,
          clubType: true,
          estimatedPrice: true,
          demoClubTest: {
            select: {
              brand: true,
              model: true,
              metrics: {
                select: {
                  ballSpeed: true,
                  carryDistance: true,
                  totalDistance: true,
                  avgMaxHeight: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!row) return null;

  const items: PurchaseRequestDetailItem[] = row.items.map((item) => ({
    id: item.id,
    demoClubTestId: item.demoClubTestId,
    clubType: item.clubType,
    estimatedPrice: item.estimatedPrice != null ? Number(item.estimatedPrice) : null,
    brand: item.demoClubTest.brand,
    model: item.demoClubTest.model,
    ballSpeed: item.demoClubTest.metrics?.ballSpeed != null
      ? Number(item.demoClubTest.metrics.ballSpeed) : null,
    carryDistance: item.demoClubTest.metrics?.carryDistance != null
      ? Number(item.demoClubTest.metrics.carryDistance) : null,
    totalDistance: item.demoClubTest.metrics?.totalDistance != null
      ? Number(item.demoClubTest.metrics.totalDistance) : null,
    avgMaxHeight: item.demoClubTest.metrics?.avgMaxHeight != null
      ? Number(item.demoClubTest.metrics.avgMaxHeight) : null,
  }));

  const prices = items.map((i) => i.estimatedPrice).filter((p): p is number => p != null);
  const estimatedSubtotal = prices.length > 0
    ? prices.reduce((sum, p) => sum + p, 0)
    : null;

  const existingClubIds = new Set(row.items.map((item) => item.demoClubTestId));
  const availableClubs: PurchaseRequestEditableClub[] = row.demoSession.clubTests
    .filter((club) => club.availableForPurchase || existingClubIds.has(club.id))
    .map((club) => ({
    id: club.id,
    clubType: purchaseClubName(club),
    brand: club.brand,
    model: club.model,
    estimatedPrice: club.estimatedPrice != null ? Number(club.estimatedPrice) : null,
  }));

  return {
    id: row.id,
    status: row.status,
    notes: row.notes,
    staffNotes: row.staffNotes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    golfClientId: row.golfClientId,
    demoSessionId: row.demoSessionId,
    client: row.golfClient,
    demoSession: row.demoSession,
    items,
    availableClubs,
    estimatedSubtotal,
  };
}

/**
 * Replaces all purchase request items and optionally updates staff notes and
 * status in a single transaction. Item IDs are validated against the request's
 * existing demoSessionId.
 */
export async function replacePurchaseRequestItems(
  id: number,
  input: ReplacePurchaseRequestItemsInput
): Promise<ReplacePurchaseRequestItemsResult> {
  const uniqueIds = getUniqueClubIdsPreservingOrder(input.demoClubTestIds);

  return db.$transaction(async (tx) => {
    const existing = await tx.purchaseRequest.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        demoSessionId: true,
        items: { select: { demoClubTestId: true } },
      },
    });

    if (!existing) {
      return {
        ok: false,
        reason: "not_found",
        message: "Purchase request not found",
      };
    }

    if (isPurchaseRequestLockedStatus(existing.status)) {
      return {
        ok: false,
        reason: "locked",
        message: "This purchase request is locked and can no longer be edited.",
      };
    }

    const clubs = await tx.demoClubTest.findMany({
      where: {
        id: { in: uniqueIds },
        demoSessionId: existing.demoSessionId,
      },
      select: {
        id: true,
        clubType: true,
        estimatedPrice: true,
        availableForPurchase: true,
        clubRole: true,
        tags: true,
      },
    });

    if (clubs.length !== uniqueIds.length) {
      return {
        ok: false,
        reason: "invalid_clubs",
        message: "One or more selected clubs are invalid for this request's session.",
      };
    }

    const existingIds = new Set(existing.items.map((item) => item.demoClubTestId));
    const newIds = uniqueIds.filter((clubId) => !existingIds.has(clubId));
    if (clubs.some((club) => newIds.includes(club.id) && !club.availableForPurchase)) {
      return {
        ok: false,
        reason: "invalid_clubs",
        message: "One or more selected clubs are not available for purchase.",
      };
    }
    const snapshots = buildPurchaseRequestClubSnapshots(
      newIds,
      clubs.map((club) => ({ ...club, clubType: purchaseClubName(club) })),
    );

    const updated = await tx.purchaseRequest.update({
      where: { id },
      data: {
        ...(input.staffNotes !== undefined ? { staffNotes: input.staffNotes } : {}),
        ...(input.status ? { status: input.status } : {}),
        items: {
          deleteMany: { demoClubTestId: { notIn: uniqueIds } },
          create: snapshots,
        },
      },
      select: { id: true, status: true },
    });
    const opportunityId = await enqueuePurchaseRequestOpportunityValue(tx, existing.demoSessionId);

    return {
      ok: true,
      id: updated.id,
      status: updated.status,
      opportunityId,
    };
  });
}

export async function updatePurchaseRequestStaffNotes(
  id: number,
  staffNotes: string | null
): Promise<{ id: number; status: string }> {
  return db.purchaseRequest.update({
    where: { id },
    data: { staffNotes },
    select: { id: true, status: true },
  });
}

/**
 * Returns an existing purchase request for the given client + session pair,
 * or null if none exists.
 *
 * Used to render the "Purchase Requested" badge on the session detail page
 * instead of the "Request Purchase" button.
 */
export async function getExistingPurchaseRequest(
  golfClientId: number,
  demoSessionId: number
): Promise<ExistingPurchaseRequest | null> {
  const row = await db.purchaseRequest.findFirst({
    where: { golfClientId, demoSessionId },
    select: { id: true, status: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  return row ?? null;
}

/**
 * Creates a PurchaseRequest with its items in a single transaction.
 *
 * `items` should carry DemoClubTest.id plus the denormalized snapshot fields
 * (clubType, estimatedPrice) captured at submission time.
 */
export async function createPurchaseRequest(
  golfClientId: number,
  demoSessionId: number,
  items: { demoClubTestId: number; clubType: string | null; estimatedPrice: number | null }[],
  notes?: string
): Promise<{ id: number; opportunityId: string | null }> {
  return db.$transaction(async (tx) => {
    const request = await tx.purchaseRequest.create({
      data: {
        golfClientId,
        demoSessionId,
        status: "new_request",
        notes: notes ?? null,
        items: {
          create: items.map((item) => ({
            demoClubTestId: item.demoClubTestId,
            clubType: item.clubType,
            estimatedPrice: item.estimatedPrice,
          })),
        },
      },
      select: { id: true },
    });
    const opportunityId = await enqueuePurchaseRequestOpportunityValue(tx, demoSessionId);
    return { id: request.id, opportunityId };
  });
}

/**
 * Returns all purchase requests ordered by most recent first.
 * Includes denormalized client name and session date for the staff table.
 */
export async function listAllPurchaseRequests(): Promise<PurchaseRequestSummary[]> {
  const debugDatesEnabled = process.env.NEXT_PUBLIC_DEBUG_DATES === "true";
  const rows = await db.purchaseRequest.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      notes: true,
      createdAt: true,
      golfClientId: true,
      demoSessionId: true,
      golfClient: {
        select: { firstName: true, lastName: true, email: true },
      },
      demoSession: {
        select: {
          demoDate: true,
          assignedStaffUser: {
            select: { id: true, name: true, isActive: true },
          },
        },
      },
      _count: { select: { items: true } },
    },
  });

  return rows.map((row) => {
    const parts = [row.golfClient.firstName, row.golfClient.lastName].filter(Boolean);
    const clientName =
      parts.length > 0 ? parts.join(" ") : (row.golfClient.email ?? `Client #${row.golfClientId}`);

    const rawDemoDateFromDb = row.demoSession.demoDate.toISOString();

    if (debugDatesEnabled && process.env.NODE_ENV !== "production") {
      console.debug("[date-debug][query] purchase request row", {
        requestId: row.id,
        rawDemoDateFromDb,
      });
    }

    return {
      id: row.id,
      status: row.status,
      notes: row.notes,
      createdAt: row.createdAt,
      golfClientId: row.golfClientId,
      demoSessionId: row.demoSessionId,
      clientName,
      demoDate: row.demoSession.demoDate,
      assignedStaffUser: row.demoSession.assignedStaffUser,
      itemCount: row._count.items,
      ...(debugDatesEnabled ? { dateDebug: { rawDemoDateFromDb } } : {}),
    };
  });
}

/**
 * Updates the status of a purchase request.
 * Returns the updated row, or null if not found.
 */
export async function updatePurchaseRequestStatus(
  id: number,
  status: PurchaseRequestStatus
): Promise<{ id: number; status: string; opportunityId: string | null } | null> {
  return db.$transaction(async (tx) => {
    const existing = await tx.purchaseRequest.findUnique({
      where: { id },
      select: { demoSessionId: true },
    });
    if (!existing) return null;
    const row = await tx.purchaseRequest.update({
      where: { id },
      data: { status },
      select: { id: true, status: true },
    });
    const opportunityId = await enqueuePurchaseRequestOpportunityValue(tx, existing.demoSessionId);
    return { ...row, opportunityId };
  });
}
