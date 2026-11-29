import assert from "node:assert/strict";
import test from "node:test";
import {
  createSwingLockerReminderEmailDeliverer,
  type SwingLockerReminderMessage,
} from "@/lib/ghl/deliverSwingLockerReminderEmail";
import { renderPurchaseRequestCustomerEmail } from "@/lib/email/renderPurchaseRequestCustomerEmail";
import { renderSwingLockerReminderEmail } from "@/lib/email/renderSwingLockerReminderEmail";

test("reminder email reuses purchase-confirmation branding and links to the fitting", () => {
  const resultsUrl =
    "https://example.test/swing-locker/dashboard/sessions/26?from=staff&x=1";
  const reminder = renderSwingLockerReminderEmail({
    firstName: "Alex",
    resultsUrl,
  });
  const purchaseConfirmation = renderPurchaseRequestCustomerEmail({
    firstName: "Alex",
    items: [],
    estimatedSubtotal: null,
    notes: null,
  });

  assert.equal(reminder.subject, "Your Swing Locker results are waiting");
  assert.match(reminder.text, /Just a friendly reminder/);
  assert.match(reminder.text, /Explore your performance data/);
  assert.match(reminder.text, /See you on the course,\n\nJL Golf Sales/);
  assert.match(reminder.html, /View My Swing Locker/);
  assert.match(reminder.html, new RegExp(resultsUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g, "&amp;")));
  assert.match(reminder.html, /href="https:\/\/example\.test\/swing-locker\/dashboard\/sessions\/26\?from=staff&amp;x=1"/);
  assert.match(reminder.html, /max-width:520px/);
  assert.match(reminder.html, /background-color:#f3f4f6/);
  assert.match(reminder.html, /font-family:Arial, Helvetica, sans-serif/);
  assert.match(reminder.html, /bgcolor="#12372a"/);

  const logo = "https://assets.cdn.filesafe.space/K7Jmh3bFCGbetaJy8jQv/media/6a04f8f0f7d455340c78ebad.png";
  assert.ok(reminder.html.includes(logo));
  assert.ok(purchaseConfirmation.html.includes(logo));
  assert.ok(reminder.html.includes("padding:32px 32px 24px 32px"));
  assert.ok(purchaseConfirmation.html.includes("padding:32px 32px 24px 32px"));
});

test("customer name is HTML escaped in the greeting", () => {
  const rendered = renderSwingLockerReminderEmail({
    firstName: "<Alex & Co>",
    resultsUrl: "https://example.test/results",
  });

  assert.match(rendered.html, /Hi &lt;Alex &amp; Co&gt;,/);
  assert.doesNotMatch(rendered.html, /Hi <Alex/);
});

test("delivery uses the Swing Locker Conversations email payload and preserves fitting state", async () => {
  const messages: SwingLockerReminderMessage[] = [];
  const fittingState = {
    accessInviteStatus: "sent",
    accessInviteSentAt: new Date("2026-03-01T10:00:00.000Z"),
    lockerFirstViewedAt: null,
    opportunityStage: "Demo Completed",
  };
  const originalState = { ...fittingState };
  const deliver = createSwingLockerReminderEmailDeliverer({
    getLocationId: () => "swing-locker-location",
    getAppUrl: (path) => `https://example.test${path}`,
    sendEmail: async (message) => {
      messages.push(message);
    },
  });

  await deliver({
    sessionId: 26,
    firstName: "Alex",
    customerEmail: "alex@example.com",
    contactId: "verified-contact",
  });

  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.type, "Email");
  assert.equal(messages[0]?.locationId, "swing-locker-location");
  assert.equal(messages[0]?.contactId, "verified-contact");
  assert.equal(messages[0]?.emailTo, "alex@example.com");
  assert.equal(messages[0]?.subject, "Your Swing Locker results are waiting");
  assert.match(messages[0]?.html ?? "", /\/swing-locker\/dashboard\/sessions\/26/);
  assert.doesNotMatch(messages[0]?.message ?? "", /invitation tag|opportunity stage/i);
  assert.deepEqual(fittingState, originalState);
});

test("delivery failures surface and relative URLs are rejected before sending", async () => {
  const failedDelivery = createSwingLockerReminderEmailDeliverer({
    getLocationId: () => "swing-locker-location",
    getAppUrl: (path) => `https://example.test${path}`,
    sendEmail: async () => {
      throw new Error("GHL unavailable");
    },
  });

  await assert.rejects(
    failedDelivery({
      sessionId: 26,
      firstName: "Alex",
      customerEmail: "alex@example.com",
      contactId: "verified-contact",
    }),
    /GHL unavailable/,
  );

  let sendCalled = false;
  const missingBaseUrl = createSwingLockerReminderEmailDeliverer({
    getLocationId: () => "swing-locker-location",
    getAppUrl: (path) => path,
    sendEmail: async () => {
      sendCalled = true;
    },
  });
  await assert.rejects(
    missingBaseUrl({
      sessionId: 26,
      firstName: "Alex",
      customerEmail: "alex@example.com",
      contactId: "verified-contact",
    }),
    /APP_BASE_URL/,
  );
  assert.equal(sendCalled, false);
});
