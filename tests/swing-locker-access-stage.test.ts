import assert from "node:assert/strict";
import { test } from "node:test";

test("Swing Locker access remains successful when opportunity stage sync fails", async (t) => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  const environment = [
    "GHL_SWINGLOCKER_PRIVATE_TOKEN",
    "GHL_SWINGLOCKER_LOCATION_ID",
    "GHL_CUSTOMER_CONTACT_SYNC_ENABLED",
    "GHL_SMS_PROVIDER_MODE",
  ] as const;
  const originalEnvironment = new Map(
    environment.map((key) => [key, process.env[key]] as const)
  );
  const originalFetch = globalThis.fetch;
  const client = {
    id: 8,
    firstName: "Fictional",
    lastName: "Customer",
    email: "customer@example.com",
    phone: null,
    ghlContactId: "contact-8",
  };
  const contact = {
    id: "contact-8",
    firstName: "Fictional",
    lastName: "Customer",
    email: "customer@example.com",
    phone: null,
    locationId: "test-location",
  };
  const updates: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN = "test-token";
  process.env.GHL_SWINGLOCKER_LOCATION_ID = "test-location";
  delete process.env.GHL_CUSTOMER_CONTACT_SYNC_ENABLED;
  delete process.env.GHL_SMS_PROVIDER_MODE;
  globalThis.fetch = (async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/contacts/lookup") {
      return Response.json({ contacts: [contact] });
    }
    if (url.pathname === "/contacts/contact-8" && (init?.method ?? "GET") === "GET") {
      return Response.json({ contact });
    }
    if (url.pathname === "/contacts/contact-8" && init?.method === "PUT") {
      return Response.json({ contact });
    }
    if (url.pathname === "/contacts/contact-8/tags" && init?.method === "POST") {
      return Response.json({});
    }
    throw new Error(`Unexpected mocked GHL request: ${init?.method} ${url.pathname}`);
  }) as typeof fetch;
  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: {
      demoSession: {
        async findUnique() {
          return {
            id: 9,
            ghlOpportunityId: "opp-9",
            client,
          };
        },
        async update({ data }: { data: Record<string, unknown> }) {
          updates.push(data);
          return {};
        },
      },
      golfClient: {
        async findMany() {
          return [];
        },
      },
      ghlSyncEvent: {
        async create({ data }: { data: Record<string, unknown> }) {
          events.push(data);
          return {};
        },
      },
    },
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const { sendSwingLockerAccess } = await import(
    "@/lib/ghl/sendSwingLockerAccess"
  );
  t.mock.method(console, "warn", () => {});
  const result = await sendSwingLockerAccess(9, async () => ({
    status: "failed",
    error: "GHL stage write failed",
    requiresReconciliation: false,
  }));

  assert.deepEqual(result, { success: true });
  assert.ok(
    updates.some((update) => update.accessInviteStatus === "sent")
  );
  assert.ok(
    events.some(
      (event) => event.eventType === "access_invite_email_tag_success"
    )
  );
});
