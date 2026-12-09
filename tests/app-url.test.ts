import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { NextFetchEvent } from "next/dist/server/web/spec-extension/fetch-event";
import { getAppBaseUrl, getAppUrl } from "../lib/url/getAppBaseUrl";
import { signSwingLockerSessionToken } from "../lib/auth/swing-locker-session";
import { createSwingLockerReminderEmailDeliverer } from "../lib/ghl/deliverSwingLockerReminderEmail";
import { proxy } from "../proxy";

test("app URLs use a validated base in production and local development", (t) => {
  const original = { NODE_ENV: process.env.NODE_ENV, APP_BASE_URL: process.env.APP_BASE_URL };
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  Object.assign(process.env, { NODE_ENV: "production", APP_BASE_URL: " https://app.example.test/// " });
  assert.equal(getAppBaseUrl(), "https://app.example.test");
  assert.equal(getAppUrl("/swing-locker/login"), "https://app.example.test/swing-locker/login");

  for (const value of [
    "", "example.test", "https://", "ftp://example.test", "https://user:pass@example.test",
    "https://example.test?", "https://example.test/#fragment", "http://example.test",
    "https://localhost:3000", "https://sub.localhost.", "https://127.1",
    "https://0.0.0.0", "https://[::1]", "https://[::ffff:127.0.0.1]",
  ]) {
    process.env.APP_BASE_URL = value;
    assert.throws(() => getAppUrl("/test"), /APP_BASE_URL/, value);
  }
  delete process.env.APP_BASE_URL;
  assert.throws(() => getAppUrl("/test"), /APP_BASE_URL/);

  Object.assign(process.env, { NODE_ENV: "development", APP_BASE_URL: "http://localhost:3000/" });
  assert.equal(getAppUrl("swing-locker/login"), "http://localhost:3000/swing-locker/login");
});

test("Swing Locker redirects use the configured origin and preserve authentication and next", async (t) => {
  const original = {
    NODE_ENV: process.env.NODE_ENV,
    APP_BASE_URL: process.env.APP_BASE_URL,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, {
    NODE_ENV: "production",
    APP_BASE_URL: "https://app.example.test/",
    SESSION_SECRET: "test-only-session-secret-at-least-32-characters",
  });
  async function run(url: string, cookie?: string) {
    const request = new NextRequest(url, cookie ? { headers: { cookie } } : undefined);
    return await proxy(request, new NextFetchEvent({
      request, page: "/swing-locker/dashboard", context: undefined,
    }));
  }

  const redirected = await run("http://localhost:3000/swing-locker/dashboard/sessions/26?ignore=1");
  assert.equal(redirected?.status, 307);
  assert.equal(redirected?.headers.get("location"),
    "https://app.example.test/swing-locker/login?next=%2Fswing-locker%2Fdashboard%2Fsessions%2F26");

  const token = signSwingLockerSessionToken({ golfClientId: 7, expiresAt: Date.now() + 60_000 });
  const cookie = `swing_locker_session=${token}`;
  const login = await run("http://localhost:3000/swing-locker/login", cookie);
  assert.equal(login?.headers.get("location"), "https://app.example.test/swing-locker/dashboard");
  const dashboard = await run("http://localhost:3000/swing-locker/dashboard", cookie);
  assert.equal(dashboard?.headers.get("x-middleware-next"), "1");
  const tokenLink = await run("http://localhost:3000/swing-locker/fitting-token");
  assert.equal(tokenLink?.headers.get("x-middleware-next"), "1");

  process.env.APP_BASE_URL = "http://localhost:3000";
  await assert.rejects(() => run("http://localhost:3000/swing-locker/dashboard"), /APP_BASE_URL/);
  Object.assign(process.env, { NODE_ENV: "development" });
  const local = await run("http://localhost:3000/swing-locker/dashboard");
  assert.equal(local?.headers.get("location"),
    "http://localhost:3000/swing-locker/login?next=%2Fswing-locker%2Fdashboard");
});

test("reminders do not send when production URL configuration is invalid", async (t) => {
  const original = { NODE_ENV: process.env.NODE_ENV, APP_BASE_URL: process.env.APP_BASE_URL };
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, { NODE_ENV: "production", APP_BASE_URL: "http://localhost:3000" });
  let html: string | null = null;
  const deliver = createSwingLockerReminderEmailDeliverer({
    getAppUrl,
    getLocationId: () => "location",
    sendEmail: async (message) => { html = message.html; },
  });
  const input = { sessionId: 26, firstName: "Alex", customerEmail: "alex@example.test", contactId: "contact" };
  await assert.rejects(() => deliver(input), /APP_BASE_URL/);
  assert.equal(html, null);
  process.env.APP_BASE_URL = "https://app.example.test/";
  await deliver(input);
  assert.match(html!, /https:\/\/app\.example\.test\/swing-locker\/dashboard\/sessions\/26/);
});
