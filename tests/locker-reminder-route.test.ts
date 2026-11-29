import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@/app/generated/prisma/client";

test("the reminder endpoint rejects requests without a staff session", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "prisma");
  Object.defineProperty(globalThis, "prisma", {
    configurable: true,
    writable: true,
    value: {} as PrismaClient,
  });

  try {
    const { POST } = await import(
      "@/app/api/staff/demo-sessions/[id]/send-reminder/route"
    );
    const response = await POST(
      new NextRequest("http://localhost/api/staff/demo-sessions/26/send-reminder", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "26" }) },
    );

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, "prisma", descriptor);
    } else {
      Reflect.deleteProperty(globalThis, "prisma");
    }
  }
});
