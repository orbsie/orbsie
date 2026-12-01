#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

const url = process.env.TEST_URL ?? "http://127.0.0.1:3147";
const origin = new URL(url).origin;
const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-landing-orb-themes.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(output);

const report = {
  scope: "Fresh Chromium documents with deterministic test randomness",
  webgl: [],
  software: [],
  reload: null,
  modelRequests: 0,
};
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

async function setupRenders(random, software, viewport) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: "reduce",
  });
  await context.addInitScript(
    ({ random, software }) => {
      Math.random = () => random;
      if (software) {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          if (["webgl", "webgl2", "experimental-webgl"].includes(type))
            return null;
          return original.call(this, type, ...options);
        };
      }
    },
    { random, software },
  );
  await context.route("**/*", (route) => {
    const request = new URL(route.request().url());
    if (request.origin !== origin) return route.abort();
    if (request.pathname === "/api/config")
      return route.fulfill({ json: { accounts: false } });
    if (request.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: true, remaining: 10, limit: 10 },
      });
    if (request.pathname.startsWith("/api/generate")) {
      report.modelRequests++;
      return route.abort();
    }
    return route.continue();
  });
  return context;
}

async function visibleTheme(page, software) {
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 15000,
  });
  if (software)
    await expect(page.locator(".software-world canvas")).toBeVisible();
  await expect(
    page.getByPlaceholder("What experience to build?"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create", exact: true }),
  ).toBeVisible();
  const marker = page.locator("[data-landing-orb-theme]").first();
  await expect(marker).toHaveAttribute("data-landing-orb-theme", /^[a-z-]+$/);
  return marker.getAttribute("data-landing-orb-theme");
}

async function record(index, software) {
  const context = await setupRenders(
    (index + 0.5) / 10,
    software,
    software ? { width: 390, height: 844 } : { width: 1080, height: 760 },
  );
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => {
      if (!software || !/Error creating WebGL context/i.test(error.message))
        errors.push(error.message);
    });
    await page.goto(url);
    const id = await visibleTheme(page, software);
    const capture = await page.screenshot({
      path: `${output}/${software ? "software" : "webgl"}-${id}.png`,
      timeout: 25000,
    });
    assert.deepEqual(errors, []);
    const sha256 = createHash("sha256").update(capture).digest("hex");
    (software ? report.software : report.webgl).push({ index, id, sha256 });
  } finally {
    await context.close();
  }
}

try {
  for (let index = 0; index < 10; index++) await record(index, false);
  assert.equal(new Set(report.webgl.map(({ id }) => id)).size, 10);
  assert.equal(new Set(report.webgl.map(({ sha256 }) => sha256)).size, 10);
  for (const index of [
    0,
    report.webgl.find(({ id }) => id.includes("gas"))?.index ?? 8,
  ]) {
    await record(index, true);
    assert.equal(report.software.at(-1).id, report.webgl[index].id);
  }
  const context = await setupRenders(0, false, { width: 1000, height: 720 });
  try {
    const page = await context.newPage();
    await page.goto(url);
    const first = await visibleTheme(page, false);
    await page.reload();
    const second = await visibleTheme(page, false);
    assert.notEqual(first, second);
    report.reload = { first, second };
  } finally {
    await context.close();
  }
  assert.equal(report.modelRequests, 0);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await writeFile(
    `${output}/report.json`,
    `${JSON.stringify(report, null, 2)}\n`,
  );
  await browser.close();
}
