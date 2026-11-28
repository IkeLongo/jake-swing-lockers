import assert from "node:assert/strict";
import { test } from "node:test";
import {
  matchesPurchaseRequestStatusFilter,
  parsePurchaseRequestStatusFilter,
} from "@/lib/purchase-request-status";

test("needs-review URL filter and dashboard population stay aligned", async () => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  const reviewableImportStatuses = ["uploaded", "parsed", "reviewing"];
  const reviewableSessionStatuses = ["uploaded", "reviewing"];
  const sessions = [
    {
      id: 11,
      status: "reviewing",
      needsRefinalization: false,
      importBatches: [{ status: "reviewing" }],
    },
    {
      id: 12,
      status: "finalized",
      needsRefinalization: true,
      importBatches: [{ status: "parsed" }],
    },
    {
      id: 13,
      status: "finalized",
      needsRefinalization: false,
      accessInviteStatus: "sent",
      importBatches: [],
    },
    {
      id: 14,
      status: "draft",
      needsRefinalization: false,
      importBatches: [],
    },
    {
      id: 15,
      status: "finalized",
      needsRefinalization: true,
      importBatches: [],
    },
  ];
  const unlinkedImports = [
    { id: 21, status: "uploaded", demoSessionId: null },
    { id: 22, status: "reviewing", demoSessionId: null },
    { id: 23, status: "uploaded", demoSessionId: 11 },
    { id: 24, status: "approved", demoSessionId: null },
  ];
  const isReviewableSession = (session: (typeof sessions)[number]) =>
    reviewableSessionStatuses.includes(session.status) ||
    session.needsRefinalization ||
    session.importBatches.some((batch) =>
      reviewableImportStatuses.includes(batch.status)
    );
  const isUnlinkedReviewableImport = (
    batch: (typeof unlinkedImports)[number]
  ) =>
    batch.demoSessionId === null &&
    reviewableImportStatuses.includes(batch.status);
  const expectedSessions = sessions.filter(isReviewableSession);
  const expectedImports = unlinkedImports.filter(isUnlinkedReviewableImport);

  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: {
      demoSession: {
        async count({ where }: { where: { OR: unknown[] } }) {
          assert.deepEqual(where.OR, [
            { status: { in: reviewableSessionStatuses } },
            { needsRefinalization: true },
            {
              importBatches: {
                some: { status: { in: reviewableImportStatuses } },
              },
            },
          ]);
          return expectedSessions.length;
        },
        async findMany(args: {
          where: { OR: unknown[] };
          select: {
            importBatches: {
              where: { status: { in: string[] } };
              orderBy: { createdAt: string };
              take: number;
            };
          };
        }) {
          assert.deepEqual(args.where.OR, [
            { status: { in: reviewableSessionStatuses } },
            { needsRefinalization: true },
            {
              importBatches: {
                some: { status: { in: reviewableImportStatuses } },
              },
            },
          ]);
          assert.deepEqual(args.select.importBatches, {
            where: { status: { in: reviewableImportStatuses } },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: {
              id: true,
              status: true,
              parserMode: true,
              rowCount: true,
            },
          });
          return expectedSessions;
        },
      },
      importBatch: {
        async count({ where }: { where: { demoSessionId: null } }) {
          assert.equal(where.demoSessionId, null);
          return expectedImports.length;
        },
        async findMany({ where }: { where: { demoSessionId: null } }) {
          assert.equal(where.demoSessionId, null);
          return expectedImports;
        },
      },
    },
  });

  try {
    const {
      getNeedsReviewCount,
      getNeedsReviewItems,
      getNeedsReviewImportUrl,
      getNeedsReviewSessionUrl,
      isNeedsReviewFilter,
    } = await import("@/lib/queries/fitting-review");

    assert.equal(isNeedsReviewFilter("needs-review"), true);
    assert.equal(isNeedsReviewFilter(undefined), false);
    assert.equal(isNeedsReviewFilter(["needs-review"]), false);

    const items = await getNeedsReviewItems();
    assert.deepEqual(
      items.sessions.map((session) => session.id),
      [11, 12, 15]
    );
    assert.deepEqual(
      items.unlinkedImports.map((batch) => batch.id),
      [21, 22]
    );
    assert.equal(
      getNeedsReviewSessionUrl({
        id: 13,
        importBatches: [
          { id: 14, parserMode: "trackman-result", status: "reviewing", rowCount: 6 },
        ],
      }),
      "/staff/imports/14/map"
    );
    assert.equal(
      getNeedsReviewImportUrl({ id: 22, parserMode: "other" }),
      "/staff/imports/22"
    );
    assert.equal(await getNeedsReviewCount(), 5);
  } finally {
    if (originalPrisma) {
      Object.defineProperty(globalThis, "prisma", originalPrisma);
    } else {
      Reflect.deleteProperty(globalThis, "prisma");
    }
  }
});

test("open purchase-request URL filter includes canonical and legacy open statuses", () => {
  const filter = parsePurchaseRequestStatusFilter("open");
  assert.equal(filter, "open");
  assert.equal(parsePurchaseRequestStatusFilter(["open"]), "all");

  for (const status of [
    "new_request",
    "pending",
    "reviewing",
    "contacted",
    "quote_sent",
  ]) {
    assert.equal(matchesPurchaseRequestStatusFilter(status, filter), true);
  }
  for (const status of [
    "purchased",
    "fulfilled",
    "closed_lost",
    "cancelled",
    "declined",
  ]) {
    assert.equal(matchesPurchaseRequestStatusFilter(status, filter), false);
  }
});
