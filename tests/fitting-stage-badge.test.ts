import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import FittingStageBadge from "@/app/staff/_components/FittingStageBadge";
import SessionsByOpportunityTable, {
  type SessionRow,
} from "@/app/staff/(protected)/imports/_components/SessionsByOpportunityTable";
import {
  resolveFittingStage,
  type FittingStageResolution,
} from "@/lib/fitting-stage";
import type { OpportunityMetadata } from "@/lib/pipeline/opportunity-metadata";

function render(resolution: FittingStageResolution): string {
  return renderToStaticMarkup(
    createElement(FittingStageBadge, { resolution }),
  );
}

test("fitting stage badge renders the shared stage label", () => {
  const markup = render({
    stage: "considering_purchase",
    operationalConditions: [],
  });
  assert.match(markup, /Considering Purchase/);
});

test("fitting stage badge renders operational conditions separately", () => {
  const markup = render({
    stage: "locker_sent",
    operationalConditions: [
      "needs_refinalization",
      "invitation_pending",
      "invitation_failed",
      "fitting_failed",
    ],
  });

  assert.match(markup, /Locker Sent/);
  assert.match(markup, /Needs Re-finalization/);
  assert.match(markup, /Sending Access/);
  assert.match(markup, /Access Failed/);
  assert.match(markup, /Fitting Failed/);
});

test("a null stage renders an unavailable state rather than a lifecycle guess", () => {
  const markup = render({
    stage: null,
    operationalConditions: ["fitting_failed"],
  });

  assert.match(markup, /Stage unavailable/);
  assert.match(markup, /Fitting Failed/);
  assert.doesNotMatch(markup, /Ready to Send|Locker Sent|Considering Purchase/);
});

test("history rows show independent fitting stages within one opportunity group", () => {
  const opportunityMetadata: Record<string, OpportunityMetadata> = {
    "shared-opportunity": {
      opportunityId: "shared-opportunity",
      opportunityName: "Alex Golfer opportunity",
      activity: "active",
      boardStage: "demo",
      stageKey: "demo-submitted",
      pipelineName: "Golf Demo Sales Pipeline",
      stageLabel: "Demo Submitted",
      configuredStageLabel: "Demo Submitted",
      status: "open",
    },
  };
  const rows: SessionRow[] = [
    {
      id: 21,
      status: "finalized",
      needsRefinalization: false,
      demoDate: new Date("2026-11-28T00:00:00.000Z"),
      accessInviteStatus: "sent",
      ghlOpportunityId: "shared-opportunity",
      client: { firstName: "Alex", lastName: "Golfer", email: null },
      clubCount: 1,
      fittingValue: { total: 0, hasAnyPrice: false, hasPartialPrice: false },
      fittingStageResolution: resolveFittingStage({
        status: "finalized",
        needsRefinalization: false,
        accessInviteStatus: "sent",
        lockerFirstViewedAt: new Date("2026-11-29T12:00:00.000Z"),
        purchaseRequests: [],
      }),
      importBatches: [],
    },
    {
      id: 22,
      status: "finalized",
      needsRefinalization: false,
      demoDate: new Date("2026-11-28T00:00:00.000Z"),
      accessInviteStatus: "sent",
      ghlOpportunityId: "shared-opportunity",
      client: { firstName: "Alex", lastName: "Golfer", email: null },
      clubCount: 1,
      fittingValue: { total: 0, hasAnyPrice: false, hasPartialPrice: false },
      fittingStageResolution: resolveFittingStage({
        status: "finalized",
        needsRefinalization: false,
        accessInviteStatus: "sent",
        lockerFirstViewedAt: null,
        purchaseRequests: [{ status: "new_request" }],
      }),
      importBatches: [],
    },
    {
      id: 23,
      status: "finalized",
      needsRefinalization: false,
      demoDate: new Date("2026-11-28T00:00:00.000Z"),
      accessInviteStatus: null,
      ghlOpportunityId: null,
      client: { firstName: "Unassigned", lastName: "Golfer", email: null },
      clubCount: 0,
      fittingValue: { total: 0, hasAnyPrice: false, hasPartialPrice: false },
      fittingStageResolution: resolveFittingStage({
        status: "finalized",
        needsRefinalization: false,
        accessInviteStatus: null,
        lockerFirstViewedAt: null,
        purchaseRequests: [],
      }),
      importBatches: [],
    },
  ];
  const markup = renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      {
        value: {
          back() {},
          forward() {},
          refresh() {},
          push() {},
          replace() {},
          prefetch() {},
        },
      },
      createElement(SessionsByOpportunityTable, {
        sessions: rows,
        opportunityMetadata,
        onSelectOpportunity() {},
      }),
    ),
  );

  assert.match(markup, /Fitting #21/);
  assert.match(markup, /Fitting #22/);
  assert.match(markup, /Alex Golfer/);
  assert.match(markup, /#shared-/);
  assert.match(markup, /Unassigned Sessions/);
  assert.match(markup, />View<\/button>/);
  assert.match(markup, /Locker Opened/);
  assert.match(markup, /Considering Purchase/);
  assert.doesNotMatch(markup, /\(\d+ sessions?\)/);
  assert.doesNotMatch(markup, /Demo Submitted|Active|Inactive|Golf Demo Sales Pipeline/);
  assert.ok(markup.indexOf("Clubs") < markup.indexOf("Value"));
  assert.ok(markup.indexOf("Value") < markup.indexOf("Fitting Stage"));
  assert.doesNotMatch(markup, />Status<\/th>|>Access<\/th>/);
});
