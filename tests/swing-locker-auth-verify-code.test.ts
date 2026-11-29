import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { hashOtp } from "@/lib/auth/otp";

test("OTP verification does not advance an opportunity stage or select a fitting", async (t) => {
  const originalPrisma = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  const originalSecret = process.env.SESSION_SECRET;
  const originalFetch = globalThis.fetch;
  process.env.SESSION_SECRET = "test-only-session-secret-at-least-32-characters";
  let opportunityLookupCalls = 0;
  let stageWriteCalls = 0;
  let otpUsed = false;
  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: {
      golfClient: {
        async findFirst() {
          return { id: 7 };
        },
      },
      swingLockerOtp: {
        async findFirst() {
          return {
            id: 4,
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() + 60_000),
            failedAttempts: 0,
          };
        },
        async update() {
          otpUsed = true;
        },
      },
      demoSession: {
        async findFirst() {
          opportunityLookupCalls += 1;
          return { id: 99, ghlOpportunityId: "must-not-be-used" };
        },
      },
    },
  });
  globalThis.fetch = async () => {
    stageWriteCalls += 1;
    throw new Error("OTP verification must not call GHL.");
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalPrisma) Object.defineProperty(globalThis, "prisma", originalPrisma);
    else Reflect.deleteProperty(globalThis, "prisma");
    if (originalSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSecret;
  });

  const { POST } = await import(
    "../app/api/swing-locker-auth/verify-code/route"
  );
  const response = await POST(
    new NextRequest("http://localhost/api/swing-locker-auth/verify-code", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: "customer@example.com", code: "123456" }),
    })
  );

  assert.equal(response.status, 200);
  assert.equal(otpUsed, true);
  assert.equal(opportunityLookupCalls, 0);
  assert.equal(stageWriteCalls, 0);
});
