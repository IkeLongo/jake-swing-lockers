"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Props {
  sessionId: number;
  clientName: string;
  /** Pre-formatted date string, e.g. "May 11, 2026" */
  demoDate: string;
  status: string;
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  uploaded: "Uploaded",
  reviewing: "Reviewing",
  finalized: "Finalized",
  failed: "Failed",
};

// ── Component ─────────────────────────────────────────────────────────────────

export default function DeleteSessionButton({
  sessionId,
  clientName,
  demoDate,
  status,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmInput, setConfirmInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletedWarning, setDeletedWarning] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const isFinalized = status === "finalized";
  const canConfirm = confirmInput === "DELETE" && !loading;

  // ── Open / close ────────────────────────────────────────────────────────────

  const openModal = () => {
    setConfirmInput("");
    setError(null);
    setDeletedWarning(null);
    setOpen(true);
  };

  const closeModal = useCallback(() => {
    if (loading) return;
    setOpen(false);
    setConfirmInput("");
    setError(null);
    if (deletedWarning) router.refresh();
    setDeletedWarning(null);
  }, [deletedWarning, loading, router]);

  // Auto-focus input when modal opens
  useEffect(() => {
    if (open) {
      // Defer to allow the modal to render first
      const t = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(t);
    }
  }, [open]);

  // ESC key closes modal
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, closeModal]);

  // Prevent body scroll while open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // ── Delete handler ───────────────────────────────────────────────────────────

  const handleDelete = async () => {
    if (!canConfirm) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/staff/demo-sessions/${sessionId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: confirmInput }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Something went wrong. Please try again.");
        setLoading(false);
        return;
      }

      const data: unknown = await res.json().catch(() => null);
      if (
        !data || typeof data !== "object" || !("warnings" in data) ||
        !Array.isArray(data.warnings) ||
        !data.warnings.every((warning: unknown) => typeof warning === "string")
      ) {
        setDeletedWarning("The fitting was deleted, but the result could not be read. Review the fitting and opportunity.");
        setLoading(false);
        return;
      }
      if (data.warnings.length > 0) {
        setDeletedWarning(data.warnings.join(" "));
        setLoading(false);
        return;
      }

      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please check your connection and try again.");
      setLoading(false);
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <>
      {/* Trigger button */}
      <button
        type="button"
        onClick={openModal}
        aria-label="Delete fitting"
        className="flex items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="h-4 w-4"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.52.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4zM8.58 7.72a.75.75 0 00-1.5.06l.3 7.5a.75.75 0 101.5-.06l-.3-7.5zm4.34.06a.75.75 0 10-1.5-.06l-.3 7.5a.75.75 0 101.5.06l.3-7.5z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {/* Modal */}
      {open && (
        <div
          ref={overlayRef}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          aria-modal="true"
          role="dialog"
          aria-labelledby="delete-modal-title"
          // Click outside to close
          onClick={(e) => {
            if (e.target === overlayRef.current) closeModal();
          }}
        >
          {/* Backdrop */}
          <div className="absolute inset-0 bg-foreground/50 backdrop-blur-sm" />

          {/* Panel */}
          <div className="relative z-10 w-full max-w-md rounded-2xl bg-card text-card-foreground shadow-xl ring-1 ring-border">
            {/* Header */}
            <div className="flex items-start gap-3 border-b border-border px-6 py-5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive/10">
                <svg
                  className="h-5 w-5 text-destructive"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
                    clipRule="evenodd"
                  />
                </svg>
              </div>
              <div>
                <h2
                  id="delete-modal-title"
                  className="font-heading text-base font-semibold text-foreground"
                >
                  {deletedWarning ? "Fitting Deleted" : "Delete Fitting?"}
                </h2>
                <p className="mt-1 font-body text-sm text-muted-foreground">
                  {deletedWarning
                    ? "The fitting was deleted."
                    : "Deleting this fitting removes its associated staged import data."}
                </p>
              </div>
            </div>

            {/* Session details */}
            <div className="px-6 py-5 space-y-3">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm font-body">
                <dt className="font-semibold text-muted-foreground">Fitting</dt>
                <dd className="text-foreground">{clientName}</dd>
                <dt className="font-semibold text-muted-foreground">Fitting Date</dt>
                <dd className="text-foreground">{demoDate}</dd>
                <dt className="font-semibold text-muted-foreground">Status</dt>
                <dd>
                  <span
                    className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${
                      status === "finalized"
                        ? "border-primary/20 bg-primary/10 text-primary"
                        : status === "reviewing"
                          ? "border-accent/30 bg-accent/10 text-foreground"
                          : status === "failed"
                            ? "border-destructive/20 bg-destructive/10 text-destructive"
                            : "border-border bg-muted text-muted-foreground"
                    }`}
                  >
                    {STATUS_LABEL[status] ?? status}
                  </span>
                </dd>
              </dl>

              {!deletedWarning && isFinalized && (
                <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3">
                  <p className="font-body text-sm font-semibold text-destructive">
                    The finalized club results shown in the Swing Locker will also be
                    deleted.
                  </p>
                </div>
              )}

              {!deletedWarning && (
                <>
                  <p className="font-body text-sm font-semibold text-destructive">
                    Any associated purchase requests and their items will also be permanently deleted.
                    Fittings with Purchased requests cannot be deleted.
                  </p>
                  <p className="pt-1 font-body text-xs text-muted-foreground">
                    This action cannot be undone. The customer profile will be preserved.
                  </p>
                </>
              )}

              {!deletedWarning && <div className="pt-1">
                <label
                  htmlFor="delete-confirm-input"
                  className="mb-1.5 block font-body text-sm font-semibold text-foreground"
                >
                  To confirm, type{" "}
                  <span className="font-mono text-destructive">DELETE</span>
                </label>
                <input
                  ref={inputRef}
                  id="delete-confirm-input"
                  type="text"
                  value={confirmInput}
                  onChange={(e) => {
                    setConfirmInput(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canConfirm) void handleDelete();
                  }}
                  disabled={loading}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="DELETE"
                  className="w-full rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm text-foreground shadow-xs outline-none transition placeholder:text-muted-foreground/50 focus:border-destructive focus:ring-2 focus:ring-destructive/20 disabled:bg-muted disabled:text-muted-foreground"
                />
              </div>}

              {deletedWarning && (
                <p className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 font-body text-sm text-destructive" role="alert">
                  {deletedWarning}
                </p>
              )}

              {/* Error */}
              {error && (
                <p
                  className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 font-body text-sm text-destructive"
                  role="alert"
                >
                  {error}
                </p>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 border-t border-border px-6 py-4">
              <button
                type="button"
                onClick={closeModal}
                disabled={loading}
                className="rounded-lg border border-border bg-card px-4 py-2 font-body text-sm font-semibold text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletedWarning ? "Close" : "Cancel"}
              </button>
              {!deletedWarning && <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={!canConfirm}
                aria-busy={loading}
                className="rounded-lg bg-destructive px-4 py-2 font-body text-sm font-semibold text-destructive-foreground shadow-xs transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:bg-muted disabled:text-foreground disabled:shadow-none disabled:opacity-100 disabled:hover:bg-muted"
              >
                {loading ? "Deleting…" : "Delete Fitting"}
              </button>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
