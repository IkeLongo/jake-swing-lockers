import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import {
  STAFF_SESSION_COOKIE,
  verifyStaffSessionToken,
} from "@/lib/auth/session";
import { parsePurchaseRequestStatusFilter } from "@/lib/purchase-request-status";
import { listAllPurchaseRequests } from "@/lib/queries/purchase-requests";
import { PurchaseRequestsTable } from "./_components/PurchaseRequestsTable";

export const metadata: Metadata = {
  title: "Purchase Requests — Jake Swing Lockers Staff",
  robots: { index: false, follow: false },
};

export default async function PurchaseRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const { status } = await searchParams;
  const sessionCookie = (await cookies()).get(STAFF_SESSION_COOKIE)?.value;
  const sessionResult = sessionCookie
    ? verifyStaffSessionToken(sessionCookie)
    : null;
  if (!sessionResult?.valid) redirect("/staff/login");

  const currentStaffUser = await db.staffUser.findUnique({
    where: { id: sessionResult.payload.staffUserId },
    select: { id: true, isActive: true },
  });
  if (!currentStaffUser?.isActive) redirect("/staff/login");

  const debugDatesEnabled = process.env.NEXT_PUBLIC_DEBUG_DATES === "true";
  const requests = await listAllPurchaseRequests();
  const requestsForClient = requests.map((request) => {
    const serializedDemoDateForClient = new Date(request.demoDate).toISOString();

    if (debugDatesEnabled && process.env.NODE_ENV !== "production") {
      console.debug("[date-debug][server->client] purchase request row", {
        requestId: request.id,
        rawDemoDateFromDb: request.dateDebug?.rawDemoDateFromDb ?? null,
        serializedDemoDateForClient,
      });
    }

    return {
      ...request,
      ...(debugDatesEnabled
        ? {
            dateDebug: {
              ...(request.dateDebug ?? { rawDemoDateFromDb: serializedDemoDateForClient }),
              serializedDemoDateForClient,
            },
          }
        : {}),
    };
  });

  return (
    <>
      {/* ── Page header ─────────────────────────────────────────────────────── */}
      <div className="mb-8">
        <Link
          href="/staff/dashboard"
          className="mb-6 underline inline-flex items-center gap-1 text-sm font-medium text-primary hover:text-primary-hover font-body"
        >
          ← Back to Dashboard
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-foreground font-heading">
          Purchase Requests
        </h1>
        <p className="mt-1 text-sm text-muted-foreground font-body">
          Customer purchase interest submissions from Swing Locker sessions.
        </p>
      </div>

      {/* ── Table ───────────────────────────────────────────────────────────── */}
      <PurchaseRequestsTable
        key={parsePurchaseRequestStatusFilter(status)}
        initialRequests={requestsForClient}
        currentStaffUserId={currentStaffUser.id}
        initialStatusFilter={parsePurchaseRequestStatusFilter(status)}
      />
    </>
  );
}
