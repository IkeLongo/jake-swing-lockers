import Link from "next/link";
import DeleteBatchButton from "./DeleteBatchButton";
import {
  getNeedsReviewImportUrl,
  getNeedsReviewSessionUrl,
  type NeedsReviewSession,
  type UnlinkedNeedsReviewImport,
} from "@/lib/queries/fitting-review";

interface Props {
  sessions: NeedsReviewSession[];
  unlinkedImports: UnlinkedNeedsReviewImport[];
}

function getCustomerName(customer: {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
}): string | null {
  return (
    [customer.firstName, customer.lastName].filter(Boolean).join(" ") ||
    customer.email ||
    null
  );
}

function formatDate(date: Date): string {
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default function FittingReviewItemsTable({
  sessions,
  unlinkedImports,
}: Props) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full text-sm font-body">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Customer / Fitting
              </th>
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Status
              </th>
              <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Rows
              </th>
              <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Date
              </th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sessions.map((session) => {
              const activeImport = session.importBatches[0] ?? null;
              const customerName =
                getCustomerName(session.client) ?? `Client #${session.clientId}`;
              const status = session.needsRefinalization
                ? "Needs re-finalization"
                : activeImport?.status ?? session.status;

              return (
                <tr key={`session:${session.id}`}>
                  <td className="px-4 py-3">
                    <span className="font-medium text-foreground">
                      {customerName}
                    </span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      Fitting #{session.id}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-foreground">{status}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                    {activeImport?.rowCount || "—"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                    {formatDate(session.demoDate)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={getNeedsReviewSessionUrl(session)}
                      className="whitespace-nowrap rounded-sm font-body text-xs font-semibold text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      Review Fitting →
                    </Link>
                  </td>
                </tr>
              );
            })}
            {unlinkedImports.map((batch) => {
              const customerName = batch.selectedGolfClient
                ? getCustomerName(batch.selectedGolfClient)
                : null;

              return (
                <tr key={`import:${batch.id}`}>
                  <td className="px-4 py-3 font-medium text-foreground">
                    {customerName ?? batch.originalFileName ?? "Unnamed Upload"}
                  </td>
                  <td className="px-4 py-3 text-foreground">{batch.status}</td>
                  <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                    {batch.rowCount || "—"}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                    {formatDate(batch.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-5">
                      <Link
                        href={getNeedsReviewImportUrl(batch)}
                        className="whitespace-nowrap rounded-sm font-body text-xs font-semibold text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        Continue Import →
                      </Link>
                      <DeleteBatchButton
                        batchId={batch.id}
                        fileName={batch.originalFileName ?? "Unnamed Upload"}
                        uploadedDate={formatDate(batch.createdAt)}
                        inProgress
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
