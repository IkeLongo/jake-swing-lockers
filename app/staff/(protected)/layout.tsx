import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import StaffSidebar from "@/app/staff/_components/navigation/StaffSidebar";
import { getActiveStaffSessionFromToken } from "@/lib/auth/requireStaffSession";
import { STAFF_SESSION_COOKIE } from "@/lib/auth/session";

export default async function StaffProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const sessionCookie = (await cookies()).get(STAFF_SESSION_COOKIE)?.value;
  if (!sessionCookie) redirect("/staff/login");

  const session = await getActiveStaffSessionFromToken(sessionCookie);
  if (!session.valid) {
    redirect(
      session.reason === "inactive"
        ? "/staff/login?inactive=1"
        : "/staff/login",
    );
  }

  return (
    <StaffSidebar isAdmin={session.role === "admin"}>{children}</StaffSidebar>
  );
}
