"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getLockerReminderIneligibilityMessage,
  type LockerReminderEngagementItem,
} from "@/lib/locker-reminders";

const ACCEPTED_MESSAGE =
  "GHL accepted the reminder email. Inbox delivery is not confirmed.";

interface ReminderRequestSuccess {
  success: true;
  sentAt: Date | null;
}

interface ReminderRequestFailure {
  success: false;
  message: string;
  eligibilityChanged: boolean;
}

export type ReminderRequestResult =
  | ReminderRequestSuccess
  | ReminderRequestFailure;

interface ReminderRequestResponse {
  success?: boolean;
  sentAt?: string;
  error?: string;
}

export async function requestLockerReminder(
  sessionId: number,
  fetcher: typeof fetch = fetch,
): Promise<ReminderRequestResult> {
  try {
    const response = await fetcher(
      `/api/staff/demo-sessions/${sessionId}/send-reminder`,
      { method: "POST" },
    );
    let data: ReminderRequestResponse | null = null;
    try {
      data = (await response.json()) as ReminderRequestResponse;
    } catch {
      data = null;
    }

    if (response.ok && data?.success === true) {
      const sentAt = data.sentAt ? new Date(data.sentAt) : null;
      return {
        success: true,
        sentAt:
          sentAt && Number.isFinite(sentAt.getTime()) ? sentAt : null,
      };
    }

    return {
      success: false,
      message:
        data?.error ??
        "The reminder could not be sent. Please review the fitting and try again.",
      eligibilityChanged: response.status === 409 || response.status === 422,
    };
  } catch {
    return {
      success: false,
      message: "Network error. Please check your connection and try again.",
      eligibilityChanged: false,
    };
  }
}

export function LockerReminderFeedback({
  kind,
  message,
}: {
  kind: "success" | "error";
  message: string;
}) {
  return (
    <p
      role={kind === "success" ? "status" : "alert"}
      className={
        kind === "success"
          ? "rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-right text-xs font-medium text-foreground"
          : "rounded-md border border-destructive/20 bg-destructive/10 px-3 py-2 text-right text-xs font-medium text-foreground"
      }
    >
      {message}
    </p>
  );
}

export function LockerReminderConfirmationDialog({
  item,
  sending,
  error,
  onCancel,
  onConfirm,
}: {
  item: LockerReminderEngagementItem;
  sending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => cancelButtonRef.current?.focus(), 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !sending) onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [onCancel, sending]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      aria-modal="true"
      role="dialog"
      aria-labelledby="locker-reminder-title"
      aria-describedby="locker-reminder-description"
    >
      <button
        type="button"
        aria-label="Close reminder confirmation"
        onClick={onCancel}
        disabled={sending}
        className="absolute inset-0 bg-foreground/50 backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:cursor-not-allowed"
      />
      <div className="relative z-10 max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl bg-card text-card-foreground shadow-xl ring-1 ring-border">
        <div className="border-b border-border px-6 py-5">
          <h2
            id="locker-reminder-title"
            className="font-heading text-base font-semibold text-foreground"
          >
            Send Swing Locker Reminder?
          </h2>
          <p
            id="locker-reminder-description"
            className="mt-1 font-body text-sm text-muted-foreground"
          >
            Send one reminder email with a link to this fitting&apos;s results?
          </p>
        </div>

        <div className="space-y-4 px-6 py-5">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm font-body">
            <dt className="font-semibold text-muted-foreground">Customer</dt>
            <dd className="text-foreground">{item.customerName}</dd>
            <dt className="font-semibold text-muted-foreground">Email</dt>
            <dd className="break-all text-foreground">
              {item.customerEmail ?? "No email address"}
            </dd>
            <dt className="font-semibold text-muted-foreground">Fitting</dt>
            <dd className="text-foreground">Fitting #{item.sessionId}</dd>
          </dl>

          {error && <LockerReminderFeedback kind="error" message={error} />}
        </div>

        <div className="flex justify-end gap-3 border-t border-border px-6 py-4">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={sending}
            aria-busy={sending}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
          >
            {sending ? "Sending..." : "Send Reminder"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function LockerReminderAction({
  item,
  onSent,
}: {
  item: LockerReminderEngagementItem;
  onSent: (sessionId: number, sentAt: Date | null) => void;
}) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [blockedReasonOverride, setBlockedReasonOverride] = useState<{
    eligibilityKey: string;
    message: string;
  } | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const eligibilityKey = [
    item.reminderEligible,
    item.reminderIneligibilityReason ?? "",
    item.latestSuccessfulReminderAt?.getTime() ?? "",
  ].join(":");
  const blockedReason =
    blockedReasonOverride?.eligibilityKey === eligibilityKey
      ? blockedReasonOverride.message
      : null;

  const closeDialog = useCallback(() => {
    if (sending) return;
    setDialogOpen(false);
    setDialogError(null);
  }, [sending]);

  const handleSend = async () => {
    if (sending || !item.reminderEligible || blockedReason) return;
    setSending(true);
    setDialogError(null);

    try {
      const result = await requestLockerReminder(item.sessionId);
      if (result.success) {
        onSent(item.sessionId, result.sentAt);
        setSuccessMessage(ACCEPTED_MESSAGE);
        setBlockedReasonOverride({
          eligibilityKey,
          message: getLockerReminderIneligibilityMessage("reminder-cooldown"),
        });
        setDialogOpen(false);
        router.refresh();
      } else if (result.eligibilityChanged) {
        setBlockedReasonOverride({
          eligibilityKey,
          message: result.message,
        });
        setDialogOpen(false);
        router.refresh();
      } else {
        setDialogError(result.message);
      }
    } finally {
      setSending(false);
    }
  };

  if (item.state !== "unopened") return null;

  const ineligibilityMessage =
    blockedReason ??
    (item.reminderIneligibilityReason
      ? getLockerReminderIneligibilityMessage(
          item.reminderIneligibilityReason,
        )
      : null);
  const canSend = item.reminderEligible && !blockedReason;

  return (
    <>
      {successMessage && (
        <LockerReminderFeedback kind="success" message={successMessage} />
      )}
      <button
        type="button"
        aria-label={`Send reminder for fitting #${item.sessionId}`}
        aria-describedby={
          !canSend && ineligibilityMessage
            ? `locker-reminder-hint-${item.sessionId}`
            : undefined
        }
        onClick={() => {
          setDialogError(null);
          setDialogOpen(true);
        }}
        disabled={!canSend || sending}
        className="whitespace-nowrap rounded-sm text-xs font-semibold text-primary underline decoration-border underline-offset-2 hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
      >
        Send Reminder
      </button>
      {!canSend && ineligibilityMessage && (
        <p
          id={`locker-reminder-hint-${item.sessionId}`}
          className="max-w-52 text-right text-xs text-muted-foreground"
        >
          {ineligibilityMessage}
        </p>
      )}
      {dialogOpen && (
        <LockerReminderConfirmationDialog
          item={item}
          sending={sending}
          error={dialogError}
          onCancel={closeDialog}
          onConfirm={handleSend}
        />
      )}
    </>
  );
}
