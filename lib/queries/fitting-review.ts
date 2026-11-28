import { db } from "@/lib/db";

const REVIEWABLE_IMPORT_STATUSES = ["uploaded", "parsed", "reviewing"] as const;
const REVIEWABLE_SESSION_STATUSES = ["uploaded", "reviewing"] as const;

export const FITTING_HISTORY_REVIEW_FILTER = "needs-review";

export interface NeedsReviewImport {
  id: number;
  status: string;
  parserMode: string;
  rowCount: number;
}

export interface NeedsReviewSession {
  id: number;
  clientId: number;
  status: string;
  demoDate: Date;
  needsRefinalization: boolean;
  client: {
    firstName: string | null;
    lastName: string | null;
    email: string | null;
  };
  importBatches: NeedsReviewImport[];
}

export interface UnlinkedNeedsReviewImport extends NeedsReviewImport {
  originalFileName: string | null;
  createdAt: Date;
  selectedGolfClient: {
    firstName: string | null;
    lastName: string | null;
    email: string | null;
  } | null;
}

export function isNeedsReviewFilter(
  value: string | string[] | undefined
): boolean {
  return value === FITTING_HISTORY_REVIEW_FILTER;
}

export function getNeedsReviewImportUrl(
  batch: Pick<NeedsReviewImport, "id" | "parserMode">
): string {
  return batch.parserMode === "trackman-result"
    ? `/staff/imports/${batch.id}/map`
    : `/staff/imports/${batch.id}`;
}

export function getNeedsReviewSessionUrl(
  session: Pick<NeedsReviewSession, "id" | "importBatches">
): string {
  const activeImport = session.importBatches[0];
  return activeImport
    ? getNeedsReviewImportUrl(activeImport)
    : `/staff/demo-sessions/${session.id}/upload`;
}

function getReviewableSessionWhere() {
  return {
    OR: [
      { status: { in: [...REVIEWABLE_SESSION_STATUSES] } },
      { needsRefinalization: true },
      {
        importBatches: {
          some: { status: { in: [...REVIEWABLE_IMPORT_STATUSES] } },
        },
      },
    ],
  };
}

function getUnlinkedReviewableImportWhere() {
  return {
    demoSessionId: null,
    status: { in: [...REVIEWABLE_IMPORT_STATUSES] },
  };
}

export async function getNeedsReviewCount(): Promise<number> {
  const [sessionCount, unlinkedImportCount] = await Promise.all([
    db.demoSession.count({ where: getReviewableSessionWhere() }),
    db.importBatch.count({ where: getUnlinkedReviewableImportWhere() }),
  ]);

  return sessionCount + unlinkedImportCount;
}

export async function getNeedsReviewItems(): Promise<{
  sessions: NeedsReviewSession[];
  unlinkedImports: UnlinkedNeedsReviewImport[];
}> {
  const [sessions, unlinkedImports] = await Promise.all([
    db.demoSession.findMany({
      where: getReviewableSessionWhere(),
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        clientId: true,
        status: true,
        demoDate: true,
        needsRefinalization: true,
        client: {
          select: { firstName: true, lastName: true, email: true },
        },
        importBatches: {
          where: { status: { in: [...REVIEWABLE_IMPORT_STATUSES] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, status: true, parserMode: true, rowCount: true },
        },
      },
    }),
    db.importBatch.findMany({
      where: getUnlinkedReviewableImportWhere(),
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        demoSessionId: true,
        originalFileName: true,
        status: true,
        rowCount: true,
        createdAt: true,
        parserMode: true,
        selectedGolfClient: {
          select: { firstName: true, lastName: true, email: true },
        },
      },
    }),
  ]);

  return { sessions, unlinkedImports };
}
