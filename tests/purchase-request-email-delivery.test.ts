import test from "node:test";
import assert from "node:assert/strict";
import {
  createPurchaseRequestEmailDeliverer,
  type PurchaseRequestEmailDeliveryDependencies,
} from "@/lib/ghl/deliverPurchaseRequestEmails";
import type { PurchaseRequestDetail } from "@/lib/queries/purchase-requests";

process.env.APP_BASE_URL = "https://app.example.test/";

const requestDetail: PurchaseRequestDetail = {
  id: 42,
  status: "new_request",
  notes: "Customer-provided note",
  staffNotes: "PRIVATE staff follow-up",
  createdAt: new Date("2026-01-02T10:00:00Z"),
  updatedAt: new Date("2026-01-02T10:00:00Z"),
  golfClientId: 7,
  demoSessionId: 9,
  client: {
    firstName: "Alex",
    lastName: "Golfer",
    email: "customer@example.com",
    phone: null,
  },
  demoSession: {
    demoDate: new Date("2026-01-01T10:00:00Z"),
    status: "finalized",
    assignedStaffUser: null,
  },
  items: [],
  availableClubs: [],
  estimatedSubtotal: null,
};

function makeDelivery(options: {
  businessEmail?: string;
  assignedStaff?: { name: string | null; email: string | null; isActive: boolean } | null;
  failedEmails?: string[];
} = {}) {
  const messages: Array<{
    contactId: string;
    locationId: string;
    subject: string;
    html: string;
    message: string;
    emailTo: string;
  }> = [];
  const dependencies: PurchaseRequestEmailDeliveryDependencies = {
    getDetail: async () => requestDetail,
    getAssignedStaff: async () => options.assignedStaff ?? null,
    getLocationId: () => "test-location",
    getInternalNotifyEmail: () => options.businessEmail ?? "owner@example.com",
    syncCustomerContact: async () => {},
    getCustomerContactId: async () => "customer-contact",
    upsertContact: async (email) => ({ id: `contact:${email}` }),
    sendEmail: async (message) => {
      messages.push(message);
      if (options.failedEmails?.includes(message.emailTo)) {
        throw new Error(`Simulated delivery failure for ${message.emailTo}`);
      }
    },
  };

  return {
    deliver: createPurchaseRequestEmailDeliverer(dependencies),
    messages,
  };
}

test("sends customer and internal notifications with owner name and staff link", async () => {
  const { deliver, messages } = makeDelivery({
    assignedStaff: {
      name: "Jamie Smith",
      email: "  jamie@example.com ",
      isActive: true,
    },
  });

  const result = await deliver(42);

  assert.equal(result.customerDelivered, true);
  assert.equal(result.internalDelivered, true);
  assert.deepEqual(messages.map((message) => message.emailTo), [
    "customer@example.com",
    "owner@example.com",
    "jamie@example.com",
  ]);
  const internalMessages = messages.slice(1);
  for (const message of internalMessages) {
    assert.match(message.message, /Assigned staff: Jamie Smith/);
    assert.match(message.message, /https:\/\/app\.example\.test\/staff\/purchase-requests\/42/);
    assert.doesNotMatch(message.message, /PRIVATE staff follow-up/);
  }
  assert.match(messages[0]!.message, /Customer-provided note/);
  assert.doesNotMatch(messages[0]!.message, /PRIVATE staff follow-up/);
});

test("deduplicates business and assigned staff recipients case-insensitively", async () => {
  const { deliver, messages } = makeDelivery({
    businessEmail: " Owner@Example.com ",
    assignedStaff: {
      name: "Business Owner",
      email: "owner@example.COM",
      isActive: true,
    },
  });

  const result = await deliver(42);

  assert.equal(result.internalDelivered, true);
  assert.deepEqual(
    messages.filter((message) => message.emailTo !== "customer@example.com")
      .map((message) => message.emailTo),
    ["owner@example.com"]
  );
});

test("unassigned, inactive, and invalid-email owners do not block the business notice", async (t) => {
  t.mock.method(console, "warn", () => {});

  const cases = [
    { assignedStaff: null, expectedName: "Unassigned" },
    {
      assignedStaff: { name: "Inactive Staff", email: "inactive@example.com", isActive: false },
      expectedName: "Inactive Staff",
    },
    {
      assignedStaff: { name: "Invalid Email Staff", email: "not-an-email", isActive: true },
      expectedName: "Invalid Email Staff",
    },
    {
      assignedStaff: { name: "Missing Email Staff", email: null, isActive: true },
      expectedName: "Missing Email Staff",
    },
  ];

  for (const { assignedStaff, expectedName } of cases) {
    const { deliver, messages } = makeDelivery({ assignedStaff });
    const result = await deliver(42);
    const internalMessages = messages.filter(
      (message) => message.emailTo !== "customer@example.com"
    );

    assert.equal(result.internalDelivered, true);
    assert.deepEqual(internalMessages.map((message) => message.emailTo), [
      "owner@example.com",
    ]);
    assert.match(internalMessages[0]!.message, new RegExp(`Assigned staff: ${expectedName}`));
  }
});

test("a failed internal delivery does not block the other recipient or customer email", async (t) => {
  t.mock.method(console, "error", () => {});
  const { deliver, messages } = makeDelivery({
    assignedStaff: {
      name: "Jamie Smith",
      email: "jamie@example.com",
      isActive: true,
    },
    failedEmails: ["owner@example.com"],
  });

  const result = await deliver(42);

  assert.equal(result.customerDelivered, true);
  assert.equal(result.internalDelivered, false);
  assert.match(result.internalError ?? "", /business email failed/);
  assert.deepEqual(messages.map((message) => message.emailTo), [
    "customer@example.com",
    "owner@example.com",
    "jamie@example.com",
  ]);
});

test("a customer email failure does not block internal recipients", async (t) => {
  t.mock.method(console, "error", () => {});
  const { deliver, messages } = makeDelivery({
    assignedStaff: {
      name: "Jamie Smith",
      email: "jamie@example.com",
      isActive: true,
    },
    failedEmails: ["customer@example.com"],
  });

  const result = await deliver(42);

  assert.equal(result.customerDelivered, false);
  assert.equal(result.internalDelivered, true);
  assert.deepEqual(messages.map((message) => message.emailTo), [
    "customer@example.com",
    "owner@example.com",
    "jamie@example.com",
  ]);
});

test("updated notifications preserve customer email and notify both internal recipients", async () => {
  const { deliver, messages } = makeDelivery({
    assignedStaff: {
      name: "Jamie Smith",
      email: "jamie@example.com",
      isActive: true,
    },
  });

  const result = await deliver(42, "updated");

  assert.equal(result.customerDelivered, true);
  assert.equal(result.internalDelivered, true);
  assert.match(messages[0]!.subject, /has been updated/);
  assert.equal(messages[0]!.emailTo, "customer@example.com");
  assert.ok(messages.slice(1).every((message) => message.subject.startsWith("Updated purchase request")));
});

test("invalid URL configuration prevents the internal email, not the customer confirmation", async (t) => {
  const original = process.env.APP_BASE_URL;
  t.after(() => {
    if (original === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = original;
  });
  t.mock.method(console, "error", () => {});
  process.env.APP_BASE_URL = "not-a-url";
  const { deliver, messages } = makeDelivery();
  const result = await deliver(42);
  assert.equal(result.customerDelivered, true);
  assert.equal(result.internalDelivered, false);
  assert.match(result.internalError ?? "", /APP_BASE_URL/);
  assert.deepEqual(messages.map((message) => message.emailTo), ["customer@example.com"]);
});
