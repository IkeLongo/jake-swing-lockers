import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
Object.defineProperty(globalThis, "prisma", {
  configurable: true,
  writable: true,
  value: {},
});
after(() => {
  if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
  else Reflect.deleteProperty(globalThis, "prisma");
});

let factsModule: typeof import("@/lib/ghl/purchaseRequestOpportunityFacts");
before(async () => {
  factsModule = await import("@/lib/ghl/purchaseRequestOpportunityFacts");
});

interface Row {
  demoSessionId: number;
  demoClientId: number;
  demoOpportunityId: string | null;
  purchaseRequestId: number | null;
  purchaseRequestClientId: number | null;
  purchaseRequestOpportunityId: string | null;
  purchaseRequestStatus: string | null;
}

function row(
  demoSessionId: number,
  demoClientId: number,
  demoOpportunityId: string,
  purchaseRequestId: number | null,
  purchaseRequestClientId: number | null,
  purchaseRequestOpportunityId: string | null,
  purchaseRequestStatus: string | null
): Row {
  return {
    demoSessionId,
    demoClientId,
    demoOpportunityId,
    purchaseRequestId,
    purchaseRequestClientId,
    purchaseRequestOpportunityId,
    purchaseRequestStatus,
  };
}

function fakeClient(rows: Row[]) {
  return {
    async $queryRaw(
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<Row[]> {
      const sql = strings.join("?");
      assert.match(sql, /BINARY s\.ghlOpportunityId = BINARY/);
      assert.match(sql, /LEFT JOIN PurchaseRequest r ON r\.demoSessionId = s\.id/);
      assert.equal(values[0], "opp-A");
      return rows.filter((item) => item.demoOpportunityId === values[0]);
    },
  };
}

const queryInput = {
  opportunityId: "opp-A",
  demoSessionId: 31,
  purchaseRequestId: 201,
  expectedGolfClientId: 10,
};

test("loads statuses across linked fittings but excludes another opportunity for the same customer", async () => {
  const client = fakeClient([
    row(31, 10, "opp-A", 201, 10, "opp-A", "new_request"),
    row(31, 10, "opp-A", 202, 10, null, "fulfilled"),
    row(32, 10, "opp-A", 203, 10, "opp-A", "closed_lost"),
    row(33, 10, "opp-B", 204, 10, "opp-B", "reviewing"),
    row(34, 10, "opp-A", null, null, null, null),
  ]);

  assert.deepEqual(
    await factsModule.getOpportunityPurchaseRequestStatuses(
      queryInput,
      client as never
    ),
    ["new_request", "purchased", "closed_lost"]
  );
});

test("unknown statuses remain visible to the transition policy as unsafe facts", async () => {
  const client = fakeClient([
    row(31, 10, "opp-A", 201, 10, "opp-A", "new_request"),
    row(32, 10, "opp-A", 203, 10, "opp-A", "unknown_legacy_state"),
  ]);

  assert.deepEqual(
    await factsModule.getOpportunityPurchaseRequestStatuses(
      queryInput,
      client as never
    ),
    ["new_request", "unknown_legacy_state"]
  );
});

test("refuses inconsistent fitting and customer associations", async () => {
  for (const inconsistentRows of [
    [row(31, 99, "opp-A", 201, 99, "opp-A", "new_request")],
    [row(31, 10, "opp-A", 201, 99, "opp-A", "new_request")],
    [row(31, 10, "opp-A", 201, 10, "opp-B", "new_request")],
    [row(31, 10, "opp-A", 202, 10, "opp-A", "new_request")],
  ]) {
    await assert.rejects(
      factsModule.getOpportunityPurchaseRequestStatuses(
        queryInput,
        fakeClient(inconsistentRows) as never
      )
    );
  }
});

test("refuses when the triggering fitting is not associated with the opportunity", async () => {
  await assert.rejects(
    factsModule.getOpportunityPurchaseRequestStatuses(
      { ...queryInput, demoSessionId: 99 },
      fakeClient([
        row(31, 10, "opp-A", 201, 10, "opp-A", "new_request"),
      ]) as never
    ),
    /triggering fitting/
  );
});
