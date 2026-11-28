"use client";

import { useState } from "react";
import EditDemoSessionModal, {
  type SessionEditData,
} from "./EditDemoSessionModal";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Props {
  sessionId: number;
  sessionStatus: string;
  assignedStaffUser: {
    id: number;
    name: string | null;
    isActive: boolean;
  } | null;
  activeStaffMembers: { id: number; name: string | null }[];
  initial: SessionEditData;
  /** ISO date string — the batch upload timestamp */
  uploadedAt?: string;
  /** If true, removes the bottom margin for use in grid layouts */
  noMargin?: boolean;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function SessionDetailsCard({
  sessionId,
  sessionStatus,
  assignedStaffUser: initialAssignedStaffUser,
  activeStaffMembers,
  initial,
  uploadedAt,
  noMargin = false,
}: Props) {
  const [details, setDetails] = useState<SessionEditData>(initial);
  const [editOpen, setEditOpen] = useState(false);
  const [assignedStaffUser, setAssignedStaffUser] = useState(
    initialAssignedStaffUser,
  );
  const [selectedStaffUserId, setSelectedStaffUserId] = useState(
    initialAssignedStaffUser?.id.toString() ?? "",
  );
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentMessage, setAssignmentMessage] = useState<string | null>(null);

  const isFinalized = sessionStatus === "finalized";

  const clientName =
    [details.firstName, details.lastName].filter(Boolean).join(" ") ||
    details.email ||
    "Unknown Client";

  const formattedDate = (() => {
    try {
      return new Date(details.demoDate).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
    } catch {
      return "—";
    }
  })();

  const saveAssignment = async () => {
    const id = Number(selectedStaffUserId);
    if (!Number.isSafeInteger(id) || id < 1) return;
    setAssignmentBusy(true);
    setAssignmentMessage(null);
    try {
      const response = await fetch(
        `/api/staff/demo-sessions/${sessionId}/assignment`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assignedStaffUserId: id }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        assignedStaffUser?: {
          id: number;
          name: string | null;
          isActive: boolean;
        };
      };
      if (!response.ok || !body.assignedStaffUser) {
        setAssignmentMessage(
          body.error ?? "Could not update the assigned staff member.",
        );
        return;
      }
      setAssignedStaffUser(body.assignedStaffUser);
      setSelectedStaffUserId(body.assignedStaffUser.id.toString());
      setAssignmentMessage("Assigned staff updated.");
    } catch {
      setAssignmentMessage("Network error. Please try again.");
    } finally {
      setAssignmentBusy(false);
    }
  };

  const assignmentChanged =
    selectedStaffUserId !== "" &&
    Number(selectedStaffUserId) !== (assignedStaffUser?.id ?? null);

  return (
    <>
      <div className={`flex items-start justify-between gap-4 rounded-xl border border-border bg-card px-5 py-3.5 shadow-xs ${noMargin ? "" : "mb-4"}`}>
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold text-foreground font-heading">
            {clientName}
          </p>
          <p className="text-xs text-muted-foreground font-body">
            Demo Session — {formattedDate}
          </p>
          {uploadedAt && (
            <p className="text-xs text-muted-foreground font-body">
              Uploaded{" "}
              {new Date(uploadedAt).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          )}
          {details.notes && (
            <p className="mt-1 text-xs text-muted-foreground font-body">
              Notes: {details.notes}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-52">
              <label
                htmlFor={`assigned-staff-${sessionId}`}
                className="mb-1 block text-xs font-semibold text-muted-foreground font-body"
              >
                Assigned Staff Member
              </label>
              <select
                id={`assigned-staff-${sessionId}`}
                value={selectedStaffUserId}
                onChange={(event) => {
                  setSelectedStaffUserId(event.target.value);
                  setAssignmentMessage(null);
                }}
                disabled={assignmentBusy}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:bg-muted font-body"
              >
                {assignedStaffUser ? (
                  <option
                    value={assignedStaffUser.id}
                    disabled={!assignedStaffUser.isActive}
                  >
                    {(assignedStaffUser.name?.trim() ||
                      `Staff member #${assignedStaffUser.id}`) +
                      (assignedStaffUser.isActive ? "" : " (Inactive)")}
                  </option>
                ) : (
                  <option value="" disabled>
                    Unassigned
                  </option>
                )}
                {activeStaffMembers
                  .filter((staff) => staff.id !== assignedStaffUser?.id)
                  .map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.name?.trim() || `Staff member #${staff.id}`}
                    </option>
                  ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void saveAssignment()}
              disabled={assignmentBusy || !assignmentChanged}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground shadow-xs hover:bg-muted transition-colors disabled:cursor-not-allowed disabled:opacity-50 font-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {assignmentBusy ? "Saving…" : "Save"}
            </button>
            {assignmentMessage && (
              <p
                role={assignmentMessage === "Assigned staff updated." ? "status" : "alert"}
                className={`basis-full text-xs font-body ${
                  assignmentMessage === "Assigned staff updated."
                    ? "text-muted-foreground"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {assignmentMessage}
              </p>
            )}
          </div>
        </div>

        {!isFinalized && (
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="shrink-0 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground shadow-xs hover:bg-muted transition-colors font-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            Edit
          </button>
        )}
      </div>

      {editOpen && (
        <EditDemoSessionModal
          sessionId={sessionId}
          initial={details}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setDetails(updated);
            setEditOpen(false);
          }}
        />
      )}
    </>
  );
}
