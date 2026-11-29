import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import type { StaffRole } from "@/app/generated/prisma/client";
import {
  STAFF_SESSION_COOKIE,
  verifyStaffSessionToken,
  type StaffSessionPayload,
} from "@/lib/auth/session";

export type ActiveStaffSessionResult =
  | {
      valid: true;
      payload: StaffSessionPayload;
      staffUserId: number;
      role: StaffRole;
    }
  | { valid: false; reason: "no_session" | "inactive" };

export async function getActiveStaffSessionFromToken(
  token: string,
): Promise<ActiveStaffSessionResult> {
  const result = verifyStaffSessionToken(token);
  if (!result.valid) return { valid: false, reason: "no_session" };

  const staff = await db.staffUser.findUnique({
    where: { id: result.payload.staffUserId },
    select: { id: true, role: true, isActive: true },
  });
  if (!staff?.isActive) return { valid: false, reason: "inactive" };

  return {
    valid: true,
    payload: result.payload,
    staffUserId: staff.id,
    role: staff.role,
  };
}

export async function getActiveStaffSessionFromRequest(
  req: NextRequest,
): Promise<ActiveStaffSessionResult> {
  const token = req.cookies.get(STAFF_SESSION_COOKIE)?.value;
  if (!token) return { valid: false, reason: "no_session" };
  return getActiveStaffSessionFromToken(token);
}

/**
 * Read and verify the staff session cookie and confirm the account is active.
 *
 * Returns the verified StaffSessionPayload on success, or null if the
 * cookie is absent, malformed, has an invalid signature, is expired, or its
 * staff account is inactive.
 *
 * Use this in API route handlers that need to protect staff-only endpoints.
 * The proxy only covers /staff/* page routes; API routes under /api/staff/*
 * must verify the session themselves.
 */
export async function getStaffSessionFromRequest(
  req: NextRequest,
): Promise<StaffSessionPayload | null> {
  const result = await getActiveStaffSessionFromRequest(req);
  return result.valid ? result.payload : null;
}
