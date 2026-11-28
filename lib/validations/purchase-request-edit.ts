import { z } from "zod";
import {
  type PurchaseRequestStatus,
  PURCHASE_REQUEST_STATUSES,
  toCanonicalPurchaseRequestStatus,
} from "@/lib/purchase-request-status";

export interface ParsedStatusOnlyPurchaseRequestEdit {
  mode: "status_only";
  status: PurchaseRequestStatus;
}

export interface ParsedStaffNotesOnlyPurchaseRequestEdit {
  mode: "staff_notes_only";
  staffNotes: string | null;
}

export interface ParsedFullPurchaseRequestEdit {
  mode: "full_edit";
  clubIds: number[];
  staffNotes?: string | null;
  status?: PurchaseRequestStatus;
}

export type ParsedPurchaseRequestEditPayload =
  | ParsedStatusOnlyPurchaseRequestEdit
  | ParsedStaffNotesOnlyPurchaseRequestEdit
  | ParsedFullPurchaseRequestEdit;

const statusSchema = z
  .string()
  .transform((raw) => toCanonicalPurchaseRequestStatus(raw))
  .refine((status): status is PurchaseRequestStatus => status != null, {
    message: `status must be one of: ${PURCHASE_REQUEST_STATUSES.join(", ")}`,
  });

const clubIdsSchema = z
  .array(z.number().int().positive())
  .min(1, "clubIds must contain at least one ID")
  .transform((ids) => Array.from(new Set(ids)));

const staffNotesSchema = z.string()
  .max(5000, "Staff notes must be 5000 characters or fewer")
  .nullable()
  .optional();

const fullEditSchema = z.object({
  clubIds: clubIdsSchema,
  staffNotes: staffNotesSchema,
  status: statusSchema.optional(),
});

const staffNotesOnlySchema = z.object({
  staffNotes: z.string()
    .max(5000, "Staff notes must be 5000 characters or fewer")
    .nullable(),
});

const statusOnlySchema = z.object({
  status: statusSchema,
});

function normalizeStaffNotes(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parsePurchaseRequestEditPayload(
  body: unknown
):
  | { ok: true; data: ParsedPurchaseRequestEditPayload }
  | { ok: false; error: string } {
  if (typeof body !== "object" || body == null) {
    return { ok: false, error: "Invalid JSON body" };
  }

  const candidate = body as Record<string, unknown>;
  const hasClubIds = Object.prototype.hasOwnProperty.call(candidate, "clubIds");
  const hasStaffNotes = Object.prototype.hasOwnProperty.call(candidate, "staffNotes");
  const hasStatus = Object.prototype.hasOwnProperty.call(candidate, "status");
  if (Object.prototype.hasOwnProperty.call(candidate, "notes")) {
    return { ok: false, error: "Customer notes cannot be changed through staff updates." };
  }

  if (hasClubIds) {
    const parsed = fullEditSchema.safeParse(candidate);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid purchase request edit payload",
      };
    }

    return {
      ok: true,
      data: {
        mode: "full_edit",
        clubIds: parsed.data.clubIds,
        ...(parsed.data.staffNotes !== undefined
          ? { staffNotes: normalizeStaffNotes(parsed.data.staffNotes) }
          : {}),
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
      },
    };
  }

  if (hasStaffNotes && hasStatus) {
    return { ok: false, error: "Update staff notes and status separately." };
  }

  if (hasStaffNotes) {
    const parsed = staffNotesOnlySchema.safeParse(candidate);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid staff notes payload",
      };
    }

    return {
      ok: true,
      data: {
        mode: "staff_notes_only",
        staffNotes: normalizeStaffNotes(parsed.data.staffNotes),
      },
    };
  }

  const statusOnly = statusOnlySchema.safeParse(candidate);
  if (!statusOnly.success) {
    return {
      ok: false,
      error: statusOnly.error.issues[0]?.message ?? "Invalid purchase request status payload",
    };
  }

  return {
    ok: true,
    data: {
      mode: "status_only",
      status: statusOnly.data.status,
    },
  };
}
