#!/usr/bin/env node

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

const base = new URL(process.env.ORBSIE_TEST_URL ?? "http://127.0.0.1:3108/");
const local =
  base.protocol === "http:" &&
  ["127.0.0.1", "localhost"].includes(base.hostname);
assert(
  (local || base.href === "https://orbsie.com/") &&
    !base.username &&
    !base.password,
  "Run this intercepted check against an isolated local app or exact Orbsie production origin.",
);
const output = resolve(
  process.env.ORBSIE_EVIDENCE_DIR ??
    "docs/evidence/free-unavailable-browser-20260924",
);
const viewports = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, mobile: false },
  { name: "mobile", viewport: { width: 390, height: 844 }, mobile: true },
];
// A single build and a multi-level campaign, which free access also starts.
const requests = [
  {
    name: "build",
    prompt: "A small blue tree with strawberries",
    endpoint: "/api/generate",
  },
  {
    name: "campaign",
    prompt: "A three-level lantern quest",
    endpoint: "/api/generate/campaign",
  },
];
const cases = viewports.flatMap((viewport) =>
  requests.map((request) => ({
    ...viewport,
    name: `${viewport.name}-${request.name}`,
    request,
  })),
);
const report = {
  startedAt: new Date().toISOString(),
  base: base.origin,
  source: `intercepted ${local ? "local production build" : "Orbsie production"}; no provider call`,
  cases: [],
  status: "running",
};
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  for (const entry of cases) {
    const result = {
      name: entry.name,
      viewport: entry.viewport,
      interceptedGenerate: 0,
      diagnostics: 0,
      unexpectedApi: [],
      external: [],
      pageErrors: [],
      failedRequests: [],
      status: "running",
    };
    report.cases.push(result);
    const context = await browser.newContext({
      viewport: entry.viewport,
      deviceScaleFactor: entry.mobile ? 3 : 1,
      isMobile: entry.mobile,
      hasTouch: entry.mobile,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (["data:", "blob:", "about:"].includes(url.protocol)) {
        await route.continue();
        return;
      }
      if (url.origin !== base.origin) {
        result.external.push(
          `${request.method()} ${url.origin}${url.pathname}`,
        );
        await route.abort("blockedbyclient");
        return;
      }
      // The failure's content-free diagnostics record.
      if (
        url.pathname === "/api/generation-diagnostics" &&
        request.method() === "POST"
      ) {
        result.diagnostics += 1;
        await route.fulfill({ status: 202, body: "" });
        return;
      }
      if (
        url.pathname === entry.request.endpoint &&
        request.method() === "POST"
      ) {
        result.interceptedGenerate += 1;
        await route.fulfill({
          status: 402,
          contentType: "application/json",
          headers: { "X-Orbsie-Trial-Remaining": "2" },
          body: JSON.stringify({
            error:
              "Free generation is temporarily unavailable. Connect your provider to continue.",
            code: "FREE_PROVIDER_UNAVAILABLE",
          }),
        });
        return;
      }
      const fixture =
        url.pathname === "/api/config"
          ? {
              generationMaxTokens: 10000,
              accounts: true,
              publishing: true,
              google: false,
              authoringReview: false,
              isAdmin: false,
              chatgptHosted: true,
              chatgptGeneration: true,
              freeGenerationProvider: "openai",
              freeGenerationModel: "gpt-5-mini",
            }
          : url.pathname === "/api/trial"
            ? { enabled: true, remaining: 2, limit: 3 }
            : url.pathname === "/api/auth/get-session"
              ? null
              : url.pathname === "/api/projects"
                ? { projects: [] }
                : url.pathname === "/api/models"
                  ? { models: [] }
                  : url.pathname === "/api/chatgpt/status"
                    ? { lifecycle: "idle", authStatus: "disconnected" }
                    : undefined;
      if (url.pathname.startsWith("/api/")) {
        if (fixture === undefined || request.method() !== "GET") {
          result.unexpectedApi.push(`${request.method()} ${url.pathname}`);
          await route.abort("blockedbyclient");
        } else {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(fixture),
          });
        }
        return;
      }
      if (!["GET", "HEAD"].includes(request.method())) {
        result.unexpectedApi.push(`${request.method()} ${url.pathname}`);
        await route.abort("blockedbyclient");
        return;
      }
      await route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => result.pageErrors.push(error.message));
    page.on("requestfailed", (request) => {
      const { pathname } = new URL(request.url());
      // The diagnostics record is a best-effort keepalive upload, which
      // Chromium can report as aborted after it was answered.
      if (pathname === "/api/generation-diagnostics") return;
      result.failedRequests.push(
        `${request.method()} ${pathname}: ${request.failure()?.errorText}`,
      );
    });
    await page.goto(base.href, { waitUntil: "domcontentloaded" });
    const { prompt } = entry.request;
    const composer = page.getByPlaceholder("What experience to build?");
    await expect(composer).toBeVisible({ timeout: 30_000 });
    // A value typed before the page hydrates can be lost; type until the
    // composer can send it.
    const create = page.getByRole("button", { name: "Create", exact: true });
    await expect(async () => {
      await composer.fill(prompt);
      await expect(create).toBeEnabled({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await create.click();
    // The refusal is an alert toast; the prompt waits in the composer and
    // the toast offers a provider connection.
    const toast = page.locator(".toast.error");
    await expect(toast).toBeVisible({ timeout: 30_000 });
    await expect(toast).toContainText(
      "Free generation is temporarily unavailable",
    );
    assert.equal(await page.locator("#prompt").inputValue(), prompt);
    await toast.getByRole("button", { name: "Connect provider" }).click();
    const dialog = page.locator("dialog.modal");
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(
      dialog.getByRole("group", { name: "AI provider" }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: "OpenRouter", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Connect with OpenRouter" }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /Use 2 free prompts/ }),
    ).toHaveCount(0);
    assert.equal(await page.locator("#prompt").inputValue(), prompt);
    const metrics = await page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      dialogWidth: document
        .querySelector("dialog.modal")
        ?.getBoundingClientRect().width,
    }));
    assert(
      metrics.scrollWidth <= metrics.width + 1,
      `${entry.name} overflows horizontally: ${JSON.stringify(metrics)}`,
    );
    assert.equal(result.interceptedGenerate, 1);
    assert.deepEqual(result.unexpectedApi, []);
    assert.deepEqual(result.external, []);
    assert.deepEqual(result.pageErrors, []);
    assert.deepEqual(result.failedRequests, []);
    result.layout = metrics;
    result.promptPreserved = true;
    result.providerSettingsVisible = true;
    result.status = "passed";
    await page.screenshot({ path: `${output}/${entry.name}.png` });
    await context.close();
  }
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error =
    error instanceof Error ? error.message.slice(0, 1200) : String(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  report.finishedAt = new Date().toISOString();
  await writeFile(
    `${output}/report.json`,
    `${JSON.stringify(report, null, 2)}\n`,
  );
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
