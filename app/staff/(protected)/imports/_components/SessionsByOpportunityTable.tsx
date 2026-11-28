"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { formatCurrency } from "@/lib/format-currency";
import type { FittingStageResolution } from "@/lib/fitting-stage";
import type { OpportunityMetadata } from "@/lib/pipeline/opportunity-metadata";
import DeleteSessionButton from "./DeleteSessionButton";
import FittingStageBadge from "@/app/staff/_components/FittingStageBadge";
import { IconEye } from "@tabler/icons-react";

export interface SessionRow {
  id: number;
  status: string;
  needsRefinalization: boolean;
  demoDate: Date;
  accessInviteStatus: string | null;
  ghlOpportunityId: string | null;
  client: {
    firstName: string | null;
    lastName: string | null;
    email: string | null;
  };
  clubCount: number;
  fittingValue: {
    total: number;
    hasAnyPrice: boolean;
    hasPartialPrice: boolean;
  };
  fittingStageResolution: FittingStageResolution;
  importBatches: Array<{
    id: number;
    status: string;
    rowCount: number;
  }>;
}

interface SessionGroup {
  opportunityId: string | null;
  clientName: string;
  sessions: SessionRow[];
  opportunityMetadata: OpportunityMetadata | null;
}

interface Props {
  sessions: SessionRow[];
  opportunityMetadata: Record<string, OpportunityMetadata>;
  onSelectOpportunity?: (opportunityId: string) => void;
}

function getClientName(client: SessionRow["client"]): string {
  return (
    [client.firstName, client.lastName].filter(Boolean).join(" ") ||
    client.email ||
    "Unknown Client"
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

function formatOpportunityLabel(opportunityId: string): string {
  if (!opportunityId) return "Unknown";
  return opportunityId.length > 8 ? opportunityId.substring(0, 8) : opportunityId;
}

function formatFittingSessionLabel(sessionId: number): string {
  return `Fitting #${sessionId}`;
}

function groupSessions(
  sessions: SessionRow[],
  opportunityMetadata: Record<string, OpportunityMetadata>
): SessionGroup[] {
  const grouped = new Map<string | null, SessionRow[]>();

  for (const session of sessions) {
    const key = session.ghlOpportunityId || null;
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key)!.push(session);
  }

  const groups: SessionGroup[] = [];

  // Add assigned opportunities first
  for (const [oppId, sessionsForOpp] of Array.from(grouped.entries())) {
    if (oppId === null) continue;

    const clientName = getClientName(sessionsForOpp[0]!.client);
    groups.push({
      opportunityId: oppId,
      clientName,
      sessions: sessionsForOpp,
      opportunityMetadata: opportunityMetadata[oppId] ?? null,
    });
  }

  // Add unassigned at the end
  if (grouped.has(null)) {
    groups.push({
      opportunityId: null,
      clientName: "Unassigned",
      sessions: grouped.get(null)!,
      opportunityMetadata: null,
    });
  }

  return groups;
}

function OpportunityGroupHeader({
  group,
  isExpanded,
  onToggle,
  onSelectOpportunity,
}: {
  group: SessionGroup;
  isExpanded: boolean;
  onToggle: () => void;
  onSelectOpportunity?: (opportunityId: string) => void;
}) {
  const isUnassigned = group.opportunityId === null;
  const displayId = isUnassigned
    ? undefined
    : formatOpportunityLabel(group.opportunityId!);

  return (
    <tr className="select-none bg-muted hover:bg-muted/80 transition-colors">
      <td
        colSpan={5}
        className="px-4 py-3 cursor-pointer"
        onClick={onToggle}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-block w-4 text-center font-semibold text-foreground">
            {isExpanded ? "▼" : "▶"}
          </span>
          <span className="font-semibold text-foreground">
            {isUnassigned ? "Unassigned Sessions" : group.clientName}
          </span>
          {displayId && (
            <span
              className="text-xs text-muted-foreground font-mono cursor-text"
              onClick={(e) => {
                e.stopPropagation();
                navigator.clipboard.writeText(group.opportunityId || "");
              }}
              title={`Full ID: ${group.opportunityId}\n(Click to copy)`}
            >
              #{displayId}
            </span>
          )}
        </div>
      </td>
      <td className="px-4 py-3 text-right">
        {!isUnassigned && onSelectOpportunity && group.opportunityId && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSelectOpportunity(group.opportunityId!);
            }}
            className="inline-flex items-center gap-1.5 rounded-sm text-sm font-semibold text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary whitespace-nowrap"
            title="View opportunity details"
          >
            <IconEye className="h-4 w-4" />
            View
          </button>
        )}
      </td>
    </tr>
  );
}

function SessionRow({ session }: { session: SessionRow }) {
  const fittingLabel = formatFittingSessionLabel(session.id);
  const demoDateStr = formatDate(session.demoDate);
  const latestBatch = session.importBatches[0] ?? null;
  const clubCount = session.clubCount;
  const fittingValue = session.fittingValue;

  const actionHref = latestBatch
    ? `/staff/imports/${latestBatch.id}/map`
    : `/staff/demo-sessions/${session.id}/upload`;
  const actionLabel = latestBatch ? "Review →" : "Upload file →";

  return (
    <tr key={session.id} className="border-t border-border hover:bg-card/50 transition-colors">
      <td className="px-4 py-3">
        <span className="font-medium text-foreground">{fittingLabel}</span>
      </td>
      <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
        {demoDateStr}
      </td>
      <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
        {clubCount > 0 ? clubCount : <span className="text-muted-foreground/50">—</span>}
      </td>
      <td className="px-4 py-3 text-right tabular-nums">
        {fittingValue.hasAnyPrice ? (
          <span className="text-foreground">
            {formatCurrency(fittingValue.total)}
            {fittingValue.hasPartialPrice && (
              <span 
                className="ml-1 text-muted-foreground" 
                title="Estimate is incomplete; some included clubs do not have assigned prices."
              >
                *
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground/50">—</span>
        )}
      </td>
      <td className="px-4 py-3">
        <FittingStageBadge resolution={session.fittingStageResolution} />
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center justify-end gap-5">
          {session.needsRefinalization ? (
            <span
              className="text-xs font-medium text-muted-foreground"
              title="Use the Fittings in Progress review link to re-finalize this fitting."
            >
              In review queue
            </span>
          ) : (
            <Link
              href={actionHref}
              className="rounded-sm text-sm font-medium text-foreground underline decoration-border underline-offset-2 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary whitespace-nowrap"
            >
              {actionLabel}
            </Link>
          )}
          <DeleteSessionButton
            sessionId={session.id}
            clientName={fittingLabel}
            demoDate={demoDateStr}
            status={session.status}
          />
        </div>
      </td>
    </tr>
  );
}

export default function SessionsByOpportunityTable({
  sessions,
  opportunityMetadata,
  onSelectOpportunity,
}: Props) {
  const groups = useMemo(
    () => groupSessions(sessions, opportunityMetadata),
    [sessions, opportunityMetadata]
  );
  const [expandedGroups, setExpandedGroups] = useState<Set<string | null>>(
    new Set(groups.map((g) => g.opportunityId))
  );

  const toggleGroup = (opportunityId: string | null) => {
    const newExpanded = new Set(expandedGroups);
    if (newExpanded.has(opportunityId)) {
      newExpanded.delete(opportunityId);
    } else {
      newExpanded.add(opportunityId);
    }
    setExpandedGroups(newExpanded);
  };

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
      <table className="min-w-full text-sm font-body">
        <thead className="border-b border-border bg-muted">
          <tr>
            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
              Fitting Session
            </th>
            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
              Demo Date
            </th>
            <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
              Clubs
            </th>
            <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
              Value
            </th>
            <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap">
              Fitting Stage
            </th>
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {groups.map((group) => (
            <React.Fragment key={group.opportunityId ?? "unassigned"}>
              <OpportunityGroupHeader
                group={group}
                isExpanded={expandedGroups.has(group.opportunityId)}
                onToggle={() => toggleGroup(group.opportunityId)}
                onSelectOpportunity={onSelectOpportunity}
              />
              {expandedGroups.has(group.opportunityId) &&
                group.sessions.map((session) => <SessionRow key={session.id} session={session} />)}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
