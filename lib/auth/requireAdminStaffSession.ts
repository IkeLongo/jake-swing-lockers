import type { NextRequest } from "next/server";
import { StaffRole } from "@/app/generated/prisma/client";
import { getActiveStaffSessionFromRequest } from "./requireStaffSession";

/**
 * Typed result for admin staff session verification.
 * Caller decides how to handle errors (API returns 401/403, etc).
 */
export type RequireAdminStaffSessionResult =
  | { valid: true; staffUserId: number }
  | { valid: false; reason: "no_session" | "not_admin" | "inactive" };

/**
 * Verify that the request has a valid staff session and the user has admin role.
 * Confirms the staff account is active and checks its role.
 *
 * Returns a typed result; caller is responsible for appropriate HTTP response.
 *
 * Usage in API route:
 *   const auth = await requireAdminStaffSession(req);
 *   if (!auth.valid) {
 *     const statusCode = auth.reason === "no_session" ? 401 : 403;
 *     return NextResponse.json({ error: auth.reason }, { status: statusCode });
 *   }
 *   // auth.staffUserId is now guaranteed to be an admin's ID
 */
export async function requireAdminStaffSession(
  req: NextRequest,
): Promise<RequireAdminStaffSessionResult> {
  const session = await getActiveStaffSessionFromRequest(req);
  if (!session.valid) return session;

  // ── Check role is admin ────────────────────────────────────────────────────
  if (session.role !== StaffRole.admin) {
    return { valid: false, reason: "not_admin" };
  }

  return { valid: true, staffUserId: session.staffUserId };
}
