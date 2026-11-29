import { NextRequest, NextResponse } from "next/server";
import { getStaffSessionFromRequest } from "@/lib/auth/requireStaffSession";
import {
  getContactResolutionHttpStatus,
  sendSwingLockerReminder,
} from "@/lib/ghl/sendSwingLockerReminder";
import { ContactResolutionError } from "@/lib/ghl/contacts";
import { LockerReminderRequestError } from "@/lib/locker-reminders";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!await getStaffSessionFromRequest(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: rawId } = await params;
  if (!/^\d+$/.test(rawId)) {
    return NextResponse.json(
      { error: "Invalid fitting session id." },
      { status: 400 },
    );
  }
  const sessionId = Number(rawId);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1) {
    return NextResponse.json(
      { error: "Invalid fitting session id." },
      { status: 400 },
    );
  }

  try {
    const result = await sendSwingLockerReminder(sessionId);
    return NextResponse.json({
      success: true,
      sentAt: result.sentAt.toISOString(),
      message: "GHL accepted the reminder email. Inbox delivery is not confirmed.",
    });
  } catch (error) {
    if (error instanceof LockerReminderRequestError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (error instanceof ContactResolutionError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: getContactResolutionHttpStatus(error) },
      );
    }

    console.error(
      `[staff/send-reminder] Failed for fitting #${sessionId}:`,
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "Unable to send the Swing Locker reminder. Please try again." },
      { status: 500 },
    );
  }
}
