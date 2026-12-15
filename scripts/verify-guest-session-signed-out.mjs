#!/usr/bin/env node
// A browser that still holds a guest (anonymous) session cookie must build as
// a signed-out user: the server refuses cloud features for guests, so the
// editor must not start a cloud journal. A registered session still loads the
// cloud library. get-session and every cloud route are answered locally (the
// cloud routes with the server's guest 403), /api/generate uses the fixture
// transport, and every non-loopback request is aborted. Nothing is written.
//   TEST_URL=http://127.0.0.1:3511 node scripts/verify-guest-session-signed-out.mjs
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const prompt =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const blocked = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/publish/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/waitlist/,
  /^\/api\/auth\/sign-/,
  /^\/api\/trial\/reset-recent/,
  /^\/api\/orb-session/,
];

async function run(browser, isAnonymous) {
  const report = { isAnonymous, cloudRequests: [], external: [] };
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1280, height: 800 },
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (!url.protocol.startsWith("http")) return route.fallback();
      report.external.push(request.url());
      return route.abort();
    }
    if (url.pathname === "/api/auth/get-session")
      return route.fulfill({
        json: {
          session: {
            id: "session",
            userId: "account",
            expiresAt: "2099-01-01T00:00:00.000Z",
          },
          user: { id: "account", name: "Guest", isAnonymous },
        },
      });
    if (url.pathname === "/api/config") {
      const response = await route.fetch();
      return route.fulfill({
        response,
        json: { ...(await response.json()), accounts: true },
      });
    }
    if (
      /^\/api\/(projects|generation-runs|generated-models)/.test(url.pathname)
    ) {
      report.cloudRequests.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({
        status: 403,
        json: {
          error:
            "Create an account to save or publish worlds. Your local world is safe.",
        },
      });
    }
    if (blocked.some((pattern) => pattern.test(url.pathname)))
      return route.abort();
    return route.fallback();
  });
  await installFixtureGeneration(context);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 120_000 });
  await page.waitForTimeout(1500);
  if (isAnonymous) {
    await page.locator("#prompt").fill(prompt);
    const started = Date.now();
    await page.getByRole("button", { name: "Create", exact: true }).click();
    report.outcome = await Promise.race([
      page
        .getByText("Your island is alive!")
        .first()
        .waitFor({ timeout: 120_000 })
        .then(() => "built"),
      page
        .getByText("could not be recorded")
        .first()
        .waitFor({ timeout: 120_000 })
        .then(() => "completion-record-failure"),
    ]);
    report.buildMs = Date.now() - started;
  }
  report.pageErrors = pageErrors;
  await context.close();
  return report;
}

const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  const guest = await run(browser, true);
  const registered = await run(browser, false);
  console.log(JSON.stringify({ guest, registered }, null, 2));
  assert.equal(guest.outcome, "built", "A guest session must still build.");
  assert.deepEqual(
    guest.cloudRequests,
    [],
    "A guest must not reach cloud routes.",
  );
  assert.deepEqual(guest.pageErrors, []);
  assert.ok(
    registered.cloudRequests.includes("GET /api/projects"),
    "A registered session must still load its cloud library.",
  );
  assert.deepEqual([...guest.external, ...registered.external], []);
} finally {
  await browser.close();
}
