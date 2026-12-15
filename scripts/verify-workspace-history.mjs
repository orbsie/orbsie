/**
 * Browser Back/Forward in the editor, on fixture generation only.
 *
 * Usage: TEST_URL=http://127.0.0.1:3000 node scripts/verify-workspace-history.mjs
 * Requests to model, publication, account, cloud-write and non-loopback
 * endpoints are aborted, so the check makes no inference or cloud writes.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3000";
const blocked = [
  /^\/api\/generate\/(review|campaign)/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/publish/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/auth\/sign-/,
];
const blockedWrites = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];
const report = { external: [], blocked: [], pageErrors: [], steps: {} };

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
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (["http:", "https:"].includes(url.protocol)) {
        report.external.push(url.origin);
        return route.abort();
      }
      return route.fallback();
    }
    const write = !["GET", "HEAD"].includes(request.method());
    if (
      url.pathname.startsWith("/api/") &&
      (blocked.some((pattern) => pattern.test(url.pathname)) ||
        (write && blockedWrites.some((pattern) => pattern.test(url.pathname))))
    ) {
      report.blocked.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.fallback();
  });
  await installFixtureGeneration(context);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  const state = () =>
    page.evaluate(() => ({
      url: location.pathname + location.search,
      entry: history.state?.orbsie
        ? { orbsie: history.state.orbsie, projectId: history.state.projectId }
        : null,
      length: history.length,
      workspace: document.querySelector(".workspace-heading h2")?.textContent,
      resume: Boolean(document.querySelector(".resume-pill")),
      leaveChoice: Boolean(document.querySelector(".leave-build-choice")),
    }));
  const prompt = page.getByPlaceholder("What experience to build?");
  const create = async (text) => {
    await prompt.fill(text);
    await page.getByRole("button", { name: "Create", exact: true }).click();
  };

  await page.goto(base);
  await prompt.waitFor();
  const start = await state();
  await create(
    "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal.",
  );
  await page
    .getByText(/Your island is alive!|Your little garden is ready\./)
    .first()
    .waitFor({ timeout: 90_000 });
  await page.waitForFunction(
    () => !document.querySelector(".authoring-activity-message .pulse-orb"),
    null,
    { timeout: 60_000 },
  );
  const built = await state();
  assert.equal(built.entry?.orbsie, "workspace");
  assert.equal(built.length, start.length + 1, "Opening a world adds one entry.");
  assert.match(built.url, /session=/);
  report.steps.built = built;

  await page.evaluate(() => history.back());
  await page.locator(".resume-pill").waitFor();
  const back = await state();
  assert.equal(back.workspace, undefined, "Back returns to the planet.");
  assert.doesNotMatch(back.url, /session=/);
  report.steps.back = back;

  await page.evaluate(() => history.forward());
  await page.locator(".workspace-heading h2").waitFor();
  const forward = await state();
  assert.equal(forward.workspace, built.workspace, "Forward reopens the world.");
  assert.equal(forward.entry?.projectId, built.entry.projectId);
  report.steps.forward = forward;

  // Reopening clears the Resume pill until the next save, so wait for the
  // planet itself here.
  const onPlanet = () =>
    page.locator(".workspace-heading").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Back to planet" }).click();
  await onPlanet();
  const planet = await state();
  assert.equal(planet.entry, null, "Back to planet pops the pushed entry.");
  report.steps.backToPlanet = planet;

  await create(
    "Make a tiny meadow where I collect three glowing berries and reach a portal.",
  );
  await page.locator(".workspace-heading h2").waitFor();
  await page.evaluate(() => history.back());
  const choice = page.getByRole("alertdialog", {
    name: "Your world is still building",
  });
  await choice.waitFor();
  const asked = await state();
  assert.equal(asked.entry?.orbsie, "workspace", "Back during a build stays.");
  assert.match(asked.url, /session=/);
  report.steps.askedWhileBuilding = asked;
  await choice.getByRole("button", { name: "Keep building" }).click();
  await choice.waitFor({ state: "detached" });
  await page.evaluate(() => history.back());
  await choice.waitFor();
  await page.evaluate(() => history.back());
  await onPlanet();
  const stopped = await state();
  assert.equal(stopped.workspace, undefined, "A second Back stops the build.");
  assert.doesNotMatch(stopped.url, /session=/);
  report.steps.secondBack = stopped;

  assert.deepEqual(report.external, []);
  assert.deepEqual(report.pageErrors, []);
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(JSON.stringify(report, null, 2));
}
