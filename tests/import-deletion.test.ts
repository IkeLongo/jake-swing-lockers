import assert from "node:assert/strict";
import { after, test } from "node:test";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { signStaffSessionToken } from "../lib/auth/session";

type Batch = { id: number; status: string; demoSessionId: number | null };
type State = { batch: Batch | null; rows: number[]; summaries: number[] };

const originalSecret = process.env.SESSION_SECRET;
const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
const originalFetch = globalThis.fetch;
process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";
globalThis.fetch = async () => { throw new Error("Unexpected network request"); };
const fakePrisma: Record<string, unknown> = {};
Object.defineProperty(globalThis, "prisma", {
  configurable: true,
  writable: true,
  value: fakePrisma,
});
after(() => {
  if (originalSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = originalSecret;
  globalThis.fetch = originalFetch;
  if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
  else Reflect.deleteProperty(globalThis, "prisma");
});

function installDatabase(batch: Batch | null, failAtBatchDelete = false, active = true) {
  let state: State = { batch, rows: [1, 2], summaries: [3] };
  const operations: string[] = [];
  fakePrisma.staffUser = {
    async findUnique() { return { id: 1, role: "sales_rep", isActive: active }; },
  };
  fakePrisma.demoSession = { async count() { return 0; } };
  fakePrisma.importBatch = {
    async count({ where }: { where: { demoSessionId: null; status: { in: string[] } } }) {
      assert.equal(where.demoSessionId, null);
      return state.batch && state.batch.demoSessionId === null &&
        where.status.in.includes(state.batch.status) ? 1 : 0;
    },
  };
  fakePrisma.$transaction = async (fn: (tx: object) => Promise<unknown>) => {
    const draft = structuredClone(state);
    const tx = {
      async $queryRaw(parts: TemplateStringsArray, id: number) {
        assert.match(parts.join("?"), /FROM ImportBatch[\s\S]*FOR UPDATE/);
        assert.equal(id, 21);
        return draft.batch ? [draft.batch] : [];
      },
      importClubSummary: {
        async deleteMany({ where }: { where: { importBatchId: number } }) {
          assert.equal(where.importBatchId, 21);
          operations.push("summaries");
          draft.summaries = [];
        },
      },
      importRow: {
        async deleteMany({ where }: { where: { importBatchId: number } }) {
          assert.equal(where.importBatchId, 21);
          operations.push("rows");
          draft.rows = [];
        },
      },
      importBatch: {
        async delete({ where }: { where: { id: number } }) {
          assert.equal(where.id, 21);
          operations.push("batch");
          if (failAtBatchDelete) throw new Error("Simulated database failure");
          draft.batch = null;
        },
      },
    };
    const result = await fn(tx);
    state = draft;
    return result;
  };
  return { getState: () => state, operations };
}

function request(authenticated = true) {
  const token = signStaffSessionToken({ staffUserId: 1, expiresAt: Date.now() + 60_000 });
  return new NextRequest("http://localhost/api/staff/imports/21", {
    method: "DELETE",
    headers: authenticated ? { cookie: `staff_session=${token}` } : {},
  });
}

const params = { params: Promise.resolve({ id: "21" }) };

test("deleting an unlinked unfinished import removes staged data and the needs-review count", async () => {
  const { DELETE } = await import("../app/api/staff/imports/[id]/route");
  const { getNeedsReviewCount } = await import("../lib/queries/fitting-review");
  for (const status of ["uploaded", "parsed", "reviewing"]) {
    const db = installDatabase({ id: 21, status, demoSessionId: null });
    assert.equal(await getNeedsReviewCount(), 1);
    const response = await DELETE(request(), params);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
    assert.deepEqual(db.operations, ["summaries", "rows", "batch"]);
    assert.deepEqual(db.getState(), { batch: null, rows: [], summaries: [] });
    assert.equal(await getNeedsReviewCount(), 0);
  }
});

test("legacy unlinked uploads remain deletable", async () => {
  const { DELETE } = await import("../app/api/staff/imports/[id]/route");
  for (const status of ["approved", "failed"]) {
    const db = installDatabase({ id: 21, status, demoSessionId: null });
    assert.equal((await DELETE(request(), params)).status, 200);
    assert.equal(db.getState().batch, null);
  }
});

test("linked imports are protected even when unfinished or finalized", async () => {
  const { DELETE } = await import("../app/api/staff/imports/[id]/route");
  for (const status of ["reviewing", "approved"]) {
    const db = installDatabase({ id: 21, status, demoSessionId: 14 });
    const before = structuredClone(db.getState());
    const response = await DELETE(request(), params);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /linked to a fitting.*Delete the fitting/);
    assert.deepEqual(db.operations, []);
    assert.deepEqual(db.getState(), before);
  }
});

test("a failed batch deletion rolls back staged data", async () => {
  const { DELETE } = await import("../app/api/staff/imports/[id]/route");
  const db = installDatabase({ id: 21, status: "reviewing", demoSessionId: null }, true);
  const before = structuredClone(db.getState());
  assert.equal((await DELETE(request(), params)).status, 500);
  assert.deepEqual(db.operations, ["summaries", "rows", "batch"]);
  assert.deepEqual(db.getState(), before);
});

test("authorization and missing batch checks precede deletion", async () => {
  const { DELETE } = await import("../app/api/staff/imports/[id]/route");
  let db = installDatabase({ id: 21, status: "reviewing", demoSessionId: null });
  assert.equal((await DELETE(request(false), params)).status, 401);
  assert.deepEqual(db.operations, []);
  db = installDatabase({ id: 21, status: "reviewing", demoSessionId: null }, false, false);
  assert.equal((await DELETE(request(), params)).status, 401);
  assert.deepEqual(db.operations, []);
  db = installDatabase(null);
  assert.equal((await DELETE(request(), params)).status, 404);
  assert.deepEqual(db.operations, []);
});

test("review table offers import deletion only for unlinked imports", async () => {
  const { default: FittingReviewItemsTable } = await import(
    "../app/staff/(protected)/imports/_components/FittingReviewItemsTable"
  );
  const markup = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } },
      createElement(FittingReviewItemsTable, {
        sessions: [{
          id: 14,
          clientId: 5,
          status: "reviewing",
          demoDate: new Date("2026-11-01T12:00:00Z"),
          needsRefinalization: false,
          client: { firstName: "Alex", lastName: "Golfer", email: null },
          importBatches: [{ id: 12, status: "reviewing", parserMode: "trackman-result", rowCount: 1 }],
        }],
        unlinkedImports: [{
          id: 21,
          status: "reviewing",
          parserMode: "trackman-result",
          rowCount: 2,
          originalFileName: "shots.xlsx",
          createdAt: new Date("2026-11-02T12:00:00Z"),
          selectedGolfClient: null,
        }],
      }),
    ),
  );
  assert.match(markup, /href="\/staff\/imports\/21\/map"/);
  assert.match(markup, /Continue Import/);
  assert.match(markup, /Review Fitting/);
  assert.equal((markup.match(/aria-label="Delete upload"/g) ?? []).length, 1);
});
