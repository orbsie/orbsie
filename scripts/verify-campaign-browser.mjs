#!/usr/bin/env node
// Run against a local Orbsie build with TEST_URL. --fixture-only needs no server.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { strFromU8, unzipSync } from "fflate";
import Manifold from "manifold-3d";
import {
  finishes,
  fixtureId,
  plan,
  prompt,
  recipe,
  spawns,
  stage,
  surfaceIds,
  trimColor,
} from "./fixtures/cinderline-relay.mjs";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const model = "deepseek/deepseek-v4.1-flash-1017";
const key = "fixture-openrouter-cinderline";
const keyDigest = createHash("sha256").update(key).digest("hex");
const labels = Object.fromEntries(
  plan.levels.map(({ id, label }) => [id, label]),
);
const timeout = 15_000;
const progressOnly = process.argv.includes("--progress-only");
const output = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const results = [];
const errors = [];

const bundle = await build({
  stdin: {
    contents: [
      'export { compileCampaignPlan, toCampaignManifest } from "./src/lib/campaign-authoring-plan";',
      'export { verifyCampaignRoute } from "./src/lib/campaign-verification";',
      'export { createGameCampaignRun } from "./src/lib/game-campaign";',
      'export { projectSchema } from "./src/lib/protocol";',
      'export { gameVerificationPlanSchema } from "./src/lib/game-verification-plan";',
      'export { browserModelRecipeSchema, BROWSER_MANIFOLD_KERNEL_VERSION } from "./src/lib/browser-modeling";',
      'export { evaluateManifoldBrowserModelRecipe } from "./src/lib/browser-modeling-manifold";',
      'export { bakeBrowserModelGLB } from "./src/lib/browser-modeling-glb";',
      'export { describeGeneratedModel } from "./src/lib/generated-models";',
      'export { createSceneBinding } from "./src/lib/scene-binding";',
      'export { campaignLevelProject } from "./src/lib/campaign-world";',
      'export { findSurfaceMaterial, surfaceMaterialPath } from "./src/lib/surface-materials";',
    ].join("\n"),
    resolveDir: root,
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "warning",
});
const app = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`
);
const manifold = await Manifold({
  locateFile: () => join(root, "public/modeling/manifold.wasm"),
});
manifold.setup();
const normalizedRecipe = app.browserModelRecipeSchema.parse(
  JSON.parse(JSON.stringify(recipe)),
);
const mesh = app.evaluateManifoldBrowserModelRecipe(normalizedRecipe, manifold);
const glb = app.bakeBrowserModelGLB(mesh, { color: "#ffffff" });
const metadata = await app.describeGeneratedModel(glb, {
  source: "browser-manifold",
  kernelVersion: app.BROWSER_MANIFOLD_KERNEL_VERSION,
  bounds: mesh.bounds,
});
const manifest = app.toCampaignManifest(app.compileCampaignPlan(plan));

async function proveFixture() {
  const stages = Object.keys(labels).map((levelId) => {
    const candidate = stage(
      { id: fixtureId, revision: 0, seed: 13 },
      levelId,
      metadata,
    );
    return {
      levelId,
      project: app.projectSchema.parse(candidate.project),
      verification: app.gameVerificationPlanSchema.parse(
        candidate.verification,
      ),
    };
  });
  const proof = await app.verifyCampaignRoute(
    manifest,
    stages,
    new AbortController().signal,
  );
  assert(proof.passed, JSON.stringify(proof));
  assert.equal(proof.run.score, 10);
  assert.equal(proof.run.modules.pack.items.impeller, 0);
  return {
    finalScore: proof.run.score,
    sha256: metadata.sha256,
    vertices: mesh.vertices.length / 3,
  };
}

const proof = await proveFixture();
if (process.argv.includes("--fixture-only")) {
  console.log(JSON.stringify({ fixtureId, proof }));
  process.exit(0);
}

const editor = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3252");
assert(
  ["127.0.0.1", "localhost", "[::1]"].includes(editor.hostname),
  "TEST_URL must be a local Orbsie build.",
);
if (output) await mkdir(output, { recursive: true });
const surfaces = new Map();
for (const id of Object.values(surfaceIds)) {
  const material = app.findSurfaceMaterial(id);
  const path = app.surfaceMaterialPath(material);
  surfaces.set(
    "/" + path,
    await readFile(
      join(root, "assets/surface-materials", path.split("/").at(-1)),
    ),
  );
}

const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE [::1]",
    "--proxy-server=http://127.0.0.1:9",
  ],
});

function fixtureRoutes(stats, failedStage) {
  const held = Promise.withResolvers();
  let pending = false;
  let handle;
  return {
    releaseCavern: held.resolve,
    isCavernPending: () => pending,
    async reply(route) {
      const data = route.request().postDataJSON();
      const { action } = data;
      stats.campaign.push({ action, ...data.coordinate });
      if (action === "start") {
        assert.equal(handle, undefined);
        assert.equal(data.key, key);
        assert.equal(data.model, model);
        assert.equal(data.prompt, prompt);
        const binding = await app.createSceneBinding(
          app.projectSchema.parse(data.project),
        );
        handle = {
          projectId: data.project.id,
          model,
          runId: randomUUID(),
          baseRevision: binding.revision,
          baseDigest: binding.digest,
          requestFingerprint: createHash("sha256")
            .update(JSON.stringify([data.prompt, data.scope ?? null]))
            .digest("hex"),
        };
        stats.runId = handle.runId;
        return route.fulfill({
          json: {
            handle,
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
            remainingCalls: 10,
          },
        });
      }
      assert.deepEqual(data.handle, handle);
      if (action === "generate") {
        assert.equal(data.key, key);
        const { levelIndex, stage: pass } = data.coordinate;
        const levelId = plan.levels[levelIndex]?.id;
        assert(levelId, "Expected one of the two declared stages.");
        const entry = levelId === "kiln";
        if (entry) {
          assert.equal(data.capturePlan, true);
          assert.equal(pass, "generate");
        } else {
          assert.deepEqual(
            app.toCampaignManifest(app.compileCampaignPlan(data.plan)),
            manifest,
          );
          const seed = data.project.entities.find(
            ({ id }) => id === "impeller",
          );
          assert.equal(seed?.geometry?.model?.sha256, metadata.sha256);
          if (pass === "generate") {
            pending = true;
            await held.promise;
            pending = false;
          }
          if (failedStage) {
            return route.fulfill({
              json: { failure: "The tidal pump stage did not build." },
            });
          }
        }
        return route.fulfill({ json: stage(data.project, levelId, metadata) });
      }
      if (action === "finish") {
        const draft = app.projectSchema.parse(data.project);
        verifySharedModel(draft);
        const verification = await app.verifyCampaignRoute(
          manifest,
          Object.keys(labels).map((levelId) => ({
            levelId,
            project: app.campaignLevelProject(draft, levelId),
            verification:
              levelId === "kiln"
                ? draft.campaign.entryVerification
                : draft.campaign.levels.find(({ id }) => id === levelId)
                    .verification,
          })),
          new AbortController().signal,
        );
        assert(verification.passed, JSON.stringify(verification));
        return route.fulfill({ json: { status: "verified" } });
      }
      assert.equal(action, "cancel");
      return route.fulfill({ json: { status: "cancelled" } });
    },
  };
}

async function contextFor(origin, renderer, layer, stats, fixture, phone) {
  const context = await browser.newContext({
    viewport: phone
      ? { width: 360, height: 740 }
      : { width: 1200, height: 820 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript((software) => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    if (!software) return;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return /webgl/i.test(type) ? null : getContext.call(this, type, ...args);
    };
  }, renderer === "software");
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!/^https?:$/.test(url.protocol)) return route.continue();
    if (url.origin !== origin) {
      stats.externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    if (url.pathname.startsWith("/api/")) {
      stats.apiRequests.push(url.pathname);
      if (layer === "editor") {
        try {
          switch (url.pathname) {
            case "/api/config":
              return await route.fulfill({
                json: {
                  accounts: false,
                  publishing: false,
                  groundedAuthoringProgress: true,
                },
              });
            case "/api/trial":
              return await route.fulfill({
                json: { enabled: false, remaining: 0 },
              });
            case "/api/auth/get-session":
              return await route.fulfill({ json: null });
            case "/api/models":
              return await route.fulfill({
                json: {
                  models: [
                    {
                      id: model,
                      name: "DeepSeek Flash",
                      inputPrice: 0,
                      cachedInputPrice: null,
                      outputPrice: 0,
                      qualityRank: 1,
                    },
                  ],
                },
              });
            case "/api/generate/campaign":
              return await fixture.reply(route);
          }
        } catch (error) {
          stats.routeErrors.push(String(error));
          console.error("Campaign fixture route: " + error);
          return route.abort();
        }
      }
      stats.unexpectedApiRequests.push(url.pathname);
      return route.abort();
    }
    if (layer === "editor" && surfaces.has(url.pathname)) {
      return route.fulfill({
        contentType: "application/octet-stream",
        body: surfaces.get(url.pathname),
      });
    }
    return route.continue();
  });
  return context;
}

async function connectAndCreate(page, fixture) {
  await page.goto(editor.href);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout,
  });
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  // Connections opens on the OpenAI API; the catalog is OpenRouter's.
  await page
    .getByRole("group", { name: "AI provider" })
    .getByRole("button", { name: "OpenRouter", exact: true })
    .click();
  await page.locator("details.advanced-models summary").click();
  await page.locator(`.model-catalog-row[data-model-id="${model}"]`).click();
  await page.getByLabel("API key", { exact: true }).fill(key);
  await page
    .getByRole("button", { name: "Continue with this connection" })
    .click();
  await page.locator("#prompt").fill(prompt);
  const started = performance.now();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect.poll(fixture.isCavernPending, { timeout }).toBe(true);
  return started;
}

const activeLevel = (page) => page.locator("[data-campaign-level]");
const exactText = (page, text) => page.getByText(text, { exact: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const game = (page) => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());

async function campaignBuildProgress(page, partial = false) {
  const progress = page.locator("[data-campaign-build-progress]");
  const status = progress.getByRole("status", {
    name: "Campaign build progress",
  });
  await expect(progress).toHaveCount(1);
  await expect(progress).toBeVisible({ timeout });
  await expect(status.locator("span").nth(0)).toHaveText(
    (partial ? "Partial campaign · " : "") + "1 of 2 levels playable",
  );
  await expect(status.locator("span").nth(1)).toHaveText(
    partial ? `${labels.cavern} is unavailable.` : `Building ${labels.cavern}`,
  );
  await expect(status.locator(".authoring-wait-time")).toHaveCount(0);
  const bounds = await progress.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return {
      left,
      right,
      top,
      bottom,
      width: innerWidth,
      height: innerHeight,
      overflowing: element.scrollWidth > element.clientWidth,
    };
  });
  assert(
    bounds.left >= 0 &&
      bounds.right <= bounds.width &&
      bounds.top >= 0 &&
      bounds.bottom <= bounds.height &&
      !bounds.overflowing,
    `Campaign progress fits in its viewport: ${JSON.stringify(bounds)}`,
  );
  return progress;
}

async function checkConnectedComposer(page, stats, phone, state) {
  const sheet = page.locator(".sheet-handle");
  if (phone && (await sheet.getAttribute("aria-expanded")) === "false") {
    await sheet.tap();
  }
  const toggle = button(page, "Show objects");
  const quality = page.locator(".quality-selector-trigger");
  await expect(quality).toContainText("OpenRouter");
  const hit = await toggle.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const target = document.elementFromPoint(
      (left + right) / 2,
      (top + bottom) / 2,
    );
    const quality = document.querySelector(".quality-selector-trigger");
    return {
      reachesShowObjects: element.contains(target),
      hitTarget:
        target?.closest("button")?.getAttribute("aria-label") ??
        target?.closest("button")?.textContent,
      qualityRight: Math.round(quality.getBoundingClientRect().right),
      toggleLeft: Math.round(left),
      viewport: [innerWidth, innerHeight],
    };
  });
  stats.composer ??= {};
  stats.composer[state] = hit;
  assert(
    hit.reachesShowObjects && hit.qualityRight <= hit.toggleLeft,
    `The connected composer keeps Show objects clickable: ${JSON.stringify(hit)}`,
  );
  await (phone ? toggle.tap() : toggle.click());
  await expect(
    page.getByRole("searchbox", { name: "Search objects" }),
  ).toBeVisible();
  await (phone ? toggle.tap() : toggle.click());
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
}

function packCount(state) {
  return state?.modules?.pack?.items.impeller;
}
function positionNear(state, spawn) {
  return (
    state &&
    Math.hypot(
      state.player.position[0] - spawn[0],
      state.player.position[2] - spawn[2],
    ) < 0.05
  );
}
async function observe(page, check, message) {
  await expect
    .poll(async () => Boolean(check(await game(page))), { timeout, message })
    .toBe(true);
  return game(page);
}
function entry(page, renderer, levelId, score, count, spawn = spawns[levelId]) {
  return observe(
    page,
    (state) =>
      state?.playing &&
      state.renderer === renderer &&
      state.projectId.endsWith(":level:" + levelId) &&
      state.gameScore === score &&
      state.status === "playing" &&
      packCount(state) === count &&
      positionNear(state, spawn),
    `Expected ${renderer} to paint ${levelId} at ${spawn} with score ${score} and ${count} impellers`,
  );
}
function record(stats, name, state) {
  stats.states[name] = {
    activeLevel: state.projectId.split(":level:").at(-1),
    position: state.player.position,
    checkpoint: state.modules?.service?.active ?? null,
    score: state.gameScore,
    itemCount: packCount(state),
    outcome: state.status,
  };
}
async function press(page, key, landed, message) {
  await page.keyboard.press(key, { delay: 40 });
  return landed ? observe(page, landed, message) : undefined;
}
async function focusGame(page) {
  await page.getByRole("region", { name: "Gameplay area" }).focus();
}
const liftPosition = [1.6, 0, 0];
const pickupPosition = [0, 0, 1.6];

async function kiln(page, stats) {
  await expect(activeLevel(page)).toHaveText(labels.kiln, { timeout });
  await focusGame(page);
  const locked = await press(
    page,
    "ArrowRight",
    (state) =>
      positionNear(state, liftPosition) &&
      state.contacts.includes(finishes.kiln) &&
      state.status === "playing",
    "The lift must stay locked when the player enters with no impeller",
  );
  assert.equal(locked.gameScore, 0);
  assert.equal(packCount(locked), 0);
  await expect(activeLevel(page)).toHaveText(labels.kiln);
  record(stats, "lockedLift", locked);
  await press(
    page,
    "ArrowLeft",
    (state) => positionNear(state, spawns.kiln),
    "Return from the lift",
  );
  const picked = await press(
    page,
    "ArrowDown",
    (state) =>
      positionNear(state, pickupPosition) &&
      state.gameScore === 4 &&
      packCount(state) === 1,
    "Collect the ceramic impeller",
  );
  assert(picked.collected.includes("impeller"));
  record(stats, "pickup", picked);
  await press(
    page,
    "ArrowUp",
    (state) => positionNear(state, spawns.kiln),
    "Walk back towards the lift",
  );
  const exit = performance.now();
  await press(page, "ArrowRight");
  await expect(exactText(page, labels.kiln + " complete")).toBeVisible({
    timeout,
  });
  await expect(exactText(page, "Final score: 4")).toBeVisible({ timeout });
  return exit;
}

async function openPlayer(page, layer, origin, reload = false) {
  if (reload) await page.reload();
  else await page.goto(origin);
  if (layer === "editor") {
    const resume = button(page, "Continue your saved world");
    const play = button(page, "Play");
    await expect(resume.or(play).first()).toBeVisible({ timeout });
    if (await resume.isVisible()) await resume.click();
    await play.click({ timeout });
  } else {
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout,
    });
    // A shared campaign opens on its title card, after a reload too.
    const startCard = page.locator("[data-play-card=start]");
    await button(startCard, "Play").click({ timeout });
    await expect(startCard).toHaveCount(0);
  }
}

async function cavern(page, stats, exit) {
  const { renderer, layer, origin } = stats;
  const continuing = performance.now();
  await button(page, "Continue to " + labels.cavern).click({ timeout });
  await expect(activeLevel(page)).toHaveText(labels.cavern, { timeout });
  const entered = await entry(page, renderer, "cavern", 4, 1);
  stats.timings.liftToCavernPaintMs = Math.round(performance.now() - exit);
  stats.timings.continueToCavernPaintMs = Math.round(
    performance.now() - continuing,
  );
  assert(
    entered.entities.some(
      ({ id, scale }) =>
        id === "impeller" && scale.every((axis) => axis === 1.5),
    ),
  );
  assert(
    !entered.entities.some(
      ({ id }) => id === "kiln-wall" || id === finishes.kiln,
    ),
  );
  record(stats, "cavernEntry", entered);
  if (output)
    await page.screenshot({
      path: join(output, `${layer}-${renderer}-cavern.png`),
    });
  await focusGame(page);
  const atCheckpoint = await press(
    page,
    "ArrowRight",
    (state) =>
      positionNear(state, spawns.checkpoint) &&
      state.modules?.service?.active === "service-checkpoint",
    "Reach the service checkpoint one move from cavern entry",
  );
  record(stats, "checkpoint", atCheckpoint);
  const reloadStarted = performance.now();
  await openPlayer(page, layer, origin, true);
  await expect(activeLevel(page)).toHaveText(labels.cavern, { timeout });
  const resumed = await entry(
    page,
    renderer,
    "cavern",
    4,
    1,
    spawns.checkpoint,
  );
  assert.equal(resumed.modules.service.active, "service-checkpoint");
  stats.timings.checkpointResumeMs = Math.round(
    performance.now() - reloadStarted,
  );
  record(stats, "resumed", resumed);
  await focusGame(page);
  await press(page, "ArrowRight");
  await expect(exactText(page, "Campaign complete")).toBeVisible({ timeout });
  await expect(exactText(page, "Final score: 10")).toBeVisible({ timeout });
  const finished = await observe(
    page,
    (state) =>
      state?.gameScore === 10 &&
      packCount(state) === 0 &&
      state.status === "won",
    "Installing the inherited part consumes it once and finishes with ten points",
  );
  record(stats, "finished", finished);
  if (output)
    await page.screenshot({
      path: join(output, `${layer}-${renderer}-finish.png`),
    });
  await button(page, "Play campaign again").click();
  await expect(activeLevel(page)).toHaveText(labels.kiln, { timeout });
  record(stats, "restart", await entry(page, renderer, "kiln", 0, 0));
  await focusGame(page);
  const locked = await press(
    page,
    "ArrowRight",
    (state) =>
      positionNear(state, liftPosition) &&
      state.contacts.includes(finishes.kiln) &&
      state.status === "playing",
    "Restart must lock the lift again",
  );
  assert.equal(packCount(locked), 0);
  record(stats, "lockedAfterRestart", locked);
}

function verifySharedModel(project) {
  const { campaign } = project;
  assert.deepEqual(campaign.manifest, manifest);
  assert.equal(campaign.levels.length, 1);
  assert.deepEqual(campaign.sharedModels, [
    {
      id: "impeller",
      source: { levelId: "kiln", entityId: "impeller" },
      instances: [{ levelId: "cavern", entityId: "impeller" }],
    },
  ]);
  const source = project.entities.find(({ id }) => id === "impeller");
  const storedInstance = campaign.levels[0].scene.entities.find(
    ({ id }) => id === "impeller",
  );
  const renderedInstance = app
    .campaignLevelProject(project, "cavern")
    .entities.find(({ id }) => id === "impeller");
  assert.deepEqual(source.geometry.job.recipe, normalizedRecipe);
  assert.equal(source.geometry.model.sha256, metadata.sha256);
  assert.equal(
    storedInstance.geometry,
    undefined,
    "Save the editable recipe once, and resolve the other level by reference.",
  );
  assert.equal(renderedInstance.geometry.model.sha256, metadata.sha256);
  assert.deepEqual(source.scale, [1, 1, 1]);
  assert.deepEqual(storedInstance.scale, [1.5, 1.5, 1.5]);
  assert.equal(source.surface.id, surfaceIds.kiln);
  assert.equal(storedInstance.surface.id, surfaceIds.cavern);
  assert.equal(source.color, trimColor.kiln);
  assert.equal(storedInstance.color, trimColor.cavern);
  assert.equal(project.environment.sky, "#d79e5d");
  assert.equal(campaign.levels[0].scene.environment.sky, "#5a98c8");
  return [source, renderedInstance].map(
    ({ id, scale, color, surface, geometry }) => ({
      id,
      scale,
      color,
      surface: surface.id,
      mesh: geometry.model.sha256,
    }),
  );
}

async function download(page, stats) {
  await button(page, "Edit").click();
  await button(page, "Share Orb").click();
  const downloaded = page.waitForEvent("download", { timeout });
  await page.getByRole("button", { name: /^Download your world/ }).click();
  const artifact = await downloaded;
  const bytes = await readFile(await artifact.path());
  const archive = unzipSync(bytes);
  const project = JSON.parse(strFromU8(archive["project.json"]));
  assert.equal(project.id, stats.projectId);
  assert.equal(project.campaign.status, "verified");
  stats.archive = {
    filename: artifact.suggestedFilename(),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    instances: verifySharedModel(app.projectSchema.parse(project)),
  };
  const meshPath = `models/generated/${metadata.sha256}.glb`;
  assert.deepEqual(archive[meshPath], glb);
  assert.deepEqual(
    Object.keys(archive).filter((name) =>
      /^models\/generated\/.*\.glb$/.test(name),
    ),
    [meshPath],
  );
  for (const path of surfaces.keys())
    assert(archive[path.slice(1)], "Surface missing from archive: " + path);
  if (output)
    await writeFile(
      join(output, "cinderline-" + stats.renderer + ".zip"),
      bytes,
    );
  return archive;
}

function makeStats(layer, renderer, origin) {
  const stats = {
    layer,
    renderer,
    origin,
    states: {},
    timings: {},
    campaign: [],
    externalRequests: [],
    apiRequests: [],
    unexpectedApiRequests: [],
    routeErrors: [],
    pageErrors: [],
    expectedFallbackErrors: [],
  };
  results.push(stats);
  return stats;
}

async function editorJourney(renderer, failedStage = false, phone = false) {
  const stats = makeStats("editor", renderer, editor.origin);
  stats.partialCase = failedStage;
  const fixture = fixtureRoutes(stats, failedStage);
  const context = await contextFor(
    editor.origin,
    renderer,
    "editor",
    stats,
    fixture,
    phone,
  );
  const page = await context.newPage();
  page.on("pageerror", ({ message }) => {
    const rejectedWebGl =
      message === "THREE.WebGLRenderer: Error creating WebGL context.";
    (renderer === "software" && rejectedWebGl
      ? stats.expectedFallbackErrors
      : stats.pageErrors
    ).push(message);
  });
  try {
    const started = await connectAndCreate(page, fixture);
    const heldStarted = performance.now();
    await campaignBuildProgress(page);
    const scope = page.getByLabel("Edit scope");
    await expect(scope).toBeDisabled();
    await expect(scope.locator('option[value^="level:"]')).toHaveText([
      labels.kiln,
    ]);
    await expect(exactText(page, `Building ${labels.cavern}`)).toHaveCount(1);
    await button(page, "Play").click({ timeout });
    const first = await entry(page, renderer, "kiln", 0, 0);
    stats.timings.firstPlayablePaintMs = Math.round(
      performance.now() - started,
    );
    record(stats, "start", first);
    await campaignBuildProgress(page);
    const exit = await kiln(page, stats);
    assert(
      fixture.isCavernPending(),
      "The first stage completed while stage two was held.",
    );
    const progress = await campaignBuildProgress(page);
    await expect(button(page, "Replay " + labels.kiln)).toBeVisible({
      timeout,
    });
    await expect(button(page, "Restart game")).toHaveCount(0);
    if (progressOnly) {
      const status = progress.getByRole("status");
      const statusMarkup = await status.innerHTML();
      const elapsed = progress.locator(".authoring-wait-time");
      const elapsedSamples = [];
      for (const seconds of [4, 8]) {
        await expect(elapsed).toHaveText(`${seconds}s elapsed`, { timeout });
        await expect(elapsed).toHaveAttribute("aria-hidden", "true");
        elapsedSamples.push(await elapsed.textContent());
        assert.equal(await status.innerHTML(), statusMarkup);
      }
      await expect
        .poll(() => performance.now() - heldStarted, { timeout: 4_000 })
        .toBeGreaterThan(8_000);
      assert(fixture.isCavernPending());
      stats.buildProgress = {
        heldMs: Math.round(performance.now() - heldStarted),
        elapsedSamples,
        statusUnchangedDuringTimer: true,
        ready: await status.locator("span").nth(0).textContent(),
        currentBuild: await status.locator("span").nth(1).textContent(),
      };
    }
    if (output)
      await page.screenshot({
        path: join(
          output,
          `editor-${renderer}-${failedStage ? "partial-" : ""}pending.png`,
        ),
      });
    fixture.releaseCavern();
    if (failedStage) {
      await expect
        .poll(
          async () =>
            (await storageSnapshot(page, keyDigest)).project?.campaign?.status,
          { timeout },
        )
        .toBe("partial");
      await expect(exactText(page, "Campaign complete")).toHaveCount(0);
      const saved = (await storageSnapshot(page, keyDigest)).project;
      assert.deepEqual(saved.campaign.manifest.finishLevelIds, ["cavern"]);
      assert.equal(saved.campaign.levels.length, 0);
      assert.deepEqual(
        stats.campaign.filter(({ stage }) => stage === "repair"),
        [
          {
            action: "generate",
            stage: "repair",
            levelIndex: 1,
            repairAttempt: 1,
          },
        ],
      );
      assert(!stats.campaign.some(({ action }) => action === "finish"));
      await campaignBuildProgress(page, true);
      await expect(progress.locator(".authoring-wait-time")).toHaveCount(0);
      if (progressOnly) {
        await button(page, "Edit").click();
        await checkConnectedComposer(page, stats, phone, "partial");
        await expect(scope).toBeEnabled();
        await expect(scope.locator('option[value^="level:"]')).toHaveText([
          labels.kiln,
        ]);
      }
      await openPlayer(page, "editor", editor.origin, true);
      await expect(exactText(page, labels.kiln + " complete")).toBeVisible({
        timeout,
      });
      await button(page, "Replay " + labels.kiln).click();
      record(stats, "partialReplay", await entry(page, renderer, "kiln", 0, 0));
      await campaignBuildProgress(page, true);
      await kiln(page, stats);
      await campaignBuildProgress(page, true);
      return;
    }
    await expect
      .poll(
        async () =>
          (await storageSnapshot(page, keyDigest)).project?.campaign?.status,
        { timeout },
      )
      .toBe("verified");
    const saved = await storageSnapshot(page, keyDigest);
    stats.projectId = saved.project.id;
    stats.instances = verifySharedModel(saved.project);
    assert.equal(saved.sensitive, false);
    await expect(progress).toHaveCount(0);
    if (progressOnly) {
      await button(page, "Edit").click();
      await checkConnectedComposer(page, stats, phone, "verified");
      await expect(scope.locator('option[value^="level:"]')).toHaveText([
        labels.kiln,
        labels.cavern,
      ]);
      await button(page, "Play").click();
      await expect(button(page, "Restart game")).toBeVisible();
    }
    await cavern(page, stats, exit);
    assert.deepEqual(
      stats.campaign.map(({ action }) => action),
      ["start", "generate", "generate", "finish"],
    );
    if (!progressOnly) return await download(page, stats);
  } catch (error) {
    const last = await game(page).catch(() => undefined);
    if (last) record(stats, "lastFrame", last);
    if (output)
      await page
        .screenshot({
          path: join(
            output,
            `editor-${renderer}-${failedStage ? "partial-" : ""}failure.png`,
          ),
        })
        .catch(() => {});
    throw error;
  } finally {
    fixture.releaseCavern();
    await context.close();
  }
}

async function archiveJourney(archive, renderer) {
  const server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const bytes = archive[path];
    if (!bytes) return response.writeHead(404).end();
    const mime = {
      html: "text/html",
      js: "text/javascript",
      json: "application/json",
      css: "text/css",
    };
    response.setHeader(
      "Content-Type",
      mime[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(bytes);
  });
  await new Promise((resolve, reject) =>
    server.listen(0, "127.0.0.1", resolve).once("error", reject),
  );
  const origin = `http://127.0.0.1:${server.address().port}`;
  const stats = makeStats("archive", renderer, origin);
  const project = app.projectSchema.parse(
    JSON.parse(strFromU8(archive["project.json"])),
  );
  stats.projectId = project.id;
  stats.instances = verifySharedModel(project);
  const context = await contextFor(origin, renderer, "archive", stats);
  const page = await context.newPage();
  page.on("pageerror", ({ message }) => {
    const rejectedWebGl =
      message === "THREE.WebGLRenderer: Error creating WebGL context.";
    (renderer === "software" && rejectedWebGl
      ? stats.expectedFallbackErrors
      : stats.pageErrors
    ).push(message);
  });
  try {
    const started = performance.now();
    await openPlayer(page, "archive", origin);
    record(stats, "start", await entry(page, renderer, "kiln", 0, 0));
    stats.timings.firstPlayablePaintMs = Math.round(
      performance.now() - started,
    );
    const exit = await kiln(page, stats);
    await cavern(page, stats, exit);
    assert.deepEqual(stats.apiRequests, []);
  } catch (error) {
    const last = await game(page).catch(() => undefined);
    if (last) record(stats, "lastFrame", last);
    if (output)
      await page
        .screenshot({ path: join(output, `archive-${renderer}-failure.png`) })
        .catch(() => {});
    throw error;
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function attempt(label, run) {
  try {
    return await run();
  } catch (error) {
    errors.push({ label, message: error.message });
    console.error(label + "\n" + error.stack);
  }
}

const started = performance.now();
try {
  if (progressOnly) {
    await attempt("editor desktop", () => editorJourney("webgl"));
    await attempt("editor phone partial", () =>
      editorJourney("webgl", true, true),
    );
  } else {
    for (const renderer of ["webgl", "software"]) {
      const archive = await attempt("editor " + renderer, () =>
        editorJourney(renderer),
      );
      if (archive)
        await attempt("archive " + renderer, () =>
          archiveJourney(archive, renderer),
        );
    }
    await attempt("partial editor", () => editorJourney("webgl", true));
  }
  for (const stats of results) {
    const { externalRequests, unexpectedApiRequests, routeErrors, pageErrors } =
      stats;
    if (
      [externalRequests, unexpectedApiRequests, routeErrors, pageErrors].some(
        (list) => list.length,
      )
    )
      errors.push({
        label: stats.layer + " " + stats.renderer,
        message: "Unexpected requests or page errors.",
      });
  }
  const report = {
    passed: errors.length === 0,
    fixtureId,
    prompt,
    proof,
    liveModelCalls: 0,
    wallMs: Math.round(performance.now() - started),
    results,
    errors,
  };
  const json = JSON.stringify(report, null, 2);
  if (output) await writeFile(join(output, "browser.json"), json + "\n");
  console.log(json);
  if (errors.length) process.exitCode = 1;
} finally {
  await browser.close();
}
