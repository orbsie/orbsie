import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const baseURL = process.env.ORBSIE_TEST_URL ?? "http://127.0.0.1:3017";
const baseOrigin = new URL(baseURL).origin;
const evidenceDir = resolve(
  process.env.ORBSIE_EVIDENCE_DIR ?? "docs/evidence/parcel-transition",
);

async function makeFixture() {
  const bundled = await build({
    stdin: {
      contents: `
        import { blankProject } from './src/lib/protocol';
        import { fixtureEntities } from './src/lib/fixtures';
        const project = blankProject();
        export const fixture = {
          ...project,
          id: 'parcel-transition-fixture',
          title: 'Parcel transition fixture',
          revision: 1,
          entities: fixtureEntities(true),
        };
      `,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  const module = await import(
    `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
  );
  return module.fixture;
}

function generationFixture(project) {
  const entity = project.entities[0];
  return [
    {
      type: "reserve_entity",
      entity: { ...entity, geometry: undefined, stage: "seed" },
    },
    {
      type: "set_geometry",
      id: entity.id,
      geometry: { ...entity.geometry, detail: "coarse" },
    },
    {
      type: "set_geometry",
      id: entity.id,
      geometry: entity.geometry,
    },
    {
      type: "commit_revision",
      message: "Fixture descent is ready.",
    },
  ];
}

async function installGuard(context, report) {
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin === baseOrigin ||
      url.protocol === "data:" ||
      url.protocol === "blob:"
    ) {
      await route.continue();
      return;
    }
    report.externalRequests.push({
      origin: url.origin || url.protocol,
      path: url.pathname,
    });
    await route.abort("blockedbyclient");
  });
}

async function seedLocalProject(page, project) {
  await page.evaluate(async (value) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("keyval-store", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("keyval"))
          request.result.createObjectStore("keyval");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const transaction = request.result.transaction("keyval", "readwrite");
        const store = transaction.objectStore("keyval");
        store.put({ [value.id]: value }, "orbsie-library");
        store.put(
          { project: value, history: [], future: [], savedAt: Date.now() },
          "orbsie-draft",
        );
        store.put(
          { [value.id]: { project: value, history: [], future: [] } },
          "orbsie-history",
        );
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      };
    });
  }, project);
}

async function observe(page, name, screenshot, report) {
  await page.screenshot({
    path: join(evidenceDir, screenshot),
    fullPage: true,
  });
  const state = await page.evaluate(() => ({
    appClass: document.querySelector(".app")?.className ?? null,
    canvasCount: document.querySelectorAll("canvas").length,
    scrollWidth: document.documentElement.scrollWidth,
    viewportWidth: innerWidth,
    bodyText: document.body.innerText.slice(0, 1000),
  }));
  const item = { name, screenshot, ...state };
  report.scenarios.push(item);
  return item;
}

async function openLocalWorkspace(
  browser,
  fixture,
  report,
  reducedMotion = false,
) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await installGuard(context, report);
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  const page = await context.newPage();
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/generate")
      report.generationRequests.push({
        method: request.method(),
        url: request.url(),
      });
  });
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await seedLocalProject(page, fixture);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: "Continue your saved world" }),
  ).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Continue your saved world" }).click();
  await expect(page.locator(".app.is-workspace")).toBeVisible({
    timeout: 30000,
  });
  const awaitScene = () =>
    expect(page.getByRole("button", { name: /^Zoom in\b/ })).toBeVisible({
      timeout: 30000,
    });
  await awaitScene();
  await expect
    .poll(() =>
      page
        .locator(".composer-shell")
        .evaluate((element) => element.style.translate),
    )
    .toBe("");
  const suffix = reducedMotion ? "-reduced" : "";
  await observe(
    page,
    "direct-local-open" + suffix,
    "direct-local-open" + suffix + ".png",
    report,
  );

  const back = await captureComposerMotion(page, "is-landing", () =>
    page.getByRole("button", { name: "Back to planet" }).click(),
  );
  const returnGeometry = { reducedMotion, back };
  report.returnGeometry.push(returnGeometry);
  checkComposerMotion(
    "local world Back" + suffix,
    back,
    page.viewportSize(),
    reducedMotion,
  );
  await observe(
    page,
    "back-to-planet" + suffix,
    "back-to-planet" + suffix + ".png",
    report,
  );

  await page.getByRole("button", { name: "Your worlds" }).click();
  const reopen = await captureComposerMotion(page, "is-workspace", () =>
    page.getByRole("button", { name: new RegExp(fixture.title) }).click(),
  );
  returnGeometry.reopen = reopen;
  checkComposerMotion(
    "local world reopen" + suffix,
    reopen,
    page.viewportSize(),
    reducedMotion,
  );
  await awaitScene();
  await observe(
    page,
    "local-world-reopened" + suffix,
    "local-world-reopened" + suffix + ".png",
    report,
  );
  await context.close();
}

async function captureComposerMotion(page, destination, action) {
  await page.evaluate((destination) => {
    const app = document.querySelector(".app");
    const composer = document.querySelector(".composer-shell");
    const prompt = composer.querySelector("textarea");
    const canvas = app.querySelector(".scene canvas");
    const box = (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const sample = (elapsed) => ({
      elapsed,
      ...box(composer),
      moving: composer.hasAttribute("data-parcel-moving"),
      inlineBox: [
        composer.style.translate,
        composer.style.width,
        composer.style.height,
      ],
      transform: getComputedStyle(composer).transform,
      sameComposer: composer === app.querySelector(".composer-shell"),
      samePrompt: prompt === composer.querySelector("textarea"),
      sameCanvas: canvas === app.querySelector(".scene canvas"),
      controls: [
        ...composer.querySelectorAll("textarea, .composer-bottom button"),
      ]
        .filter((control) => control.getClientRects().length > 0)
        .map((control) => ({
          label:
            control.getAttribute("aria-label") ||
            control.textContent.trim() ||
            control.id,
          ...box(control),
        })),
    });
    const origin = sample(0);
    window.__orbsieComposerMotion = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (!app.classList.contains(destination)) return;
        observer.disconnect();
        const samples = [sample(0)];
        const start = performance.now();
        const frame = () => {
          const elapsed = performance.now() - start;
          samples.push(sample(Math.round(elapsed)));
          if (elapsed < 1050) requestAnimationFrame(frame);
          else resolve({ origin, samples });
        };
        requestAnimationFrame(frame);
      });
      observer.observe(app, { attributes: true, attributeFilter: ["class"] });
    });
  }, destination);
  await action();
  await expect(page.locator(`.app.${destination}`)).toBeVisible({
    timeout: 30000,
  });
  return page.evaluate(() => window.__orbsieComposerMotion);
}

function checkComposerMotion(label, motion, viewport, reducedMotion) {
  const { origin, samples } = motion;
  const end = samples.at(-1);
  const movingAxis = Math.abs(end.x - origin.x) > 20 ? "x" : "y";
  const distance = (frame) => Math.abs(frame[movingAxis] - end[movingAxis]);
  for (const frame of samples) {
    if (!frame.sameComposer || !frame.samePrompt || !frame.sameCanvas)
      throw Error(`${label}: composer, prompt, or canvas was replaced.`);
    for (const rect of [frame, ...frame.controls]) {
      if (
        rect.x < -1 ||
        rect.y < -1 ||
        rect.x + rect.width > viewport.width + 1 ||
        rect.y + rect.height > viewport.height + 1
      )
        throw Error(
          `${label}: ${rect.label ?? "composer"} is clipped at ${frame.elapsed}ms (${rect.x}, ${rect.y}, ${rect.width}, ${rect.height}).`,
        );
    }
    if (
      reducedMotion &&
      ["x", "y", "width", "height"].some(
        (key) => Math.abs(frame[key] - end[key]) > 2,
      )
    )
      throw Error(`${label}: moved despite reduced motion.`);
  }
  if (!reducedMotion) {
    const total = distance(origin);
    const start = samples[0];
    if (
      Math.abs(start.x - origin.x) > 2 ||
      Math.abs(start.width - origin.width) > 2
    )
      throw Error(`${label}: lost the starting composer position.`);
    if (
      !samples.some(
        (frame) => distance(frame) > 2 && distance(frame) < total - 2,
      )
    )
      throw Error(
        `${label}: skipped the intermediate composer position (${movingAxis}: ${origin[movingAxis]} → ${end[movingAxis]}).`,
      );
  }
  if (end.moving || end.inlineBox.some(Boolean))
    throw Error(`${label}: left inline movement at rest.`);
}

async function runInitialDescent(browser, fixture, report, scenario) {
  const { name, viewport, mobile = false, reducedMotion = false } = scenario;
  const context = await browser.newContext({
    viewport,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  await installGuard(context, report);
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  await context.route("**/api/generate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body:
        generationFixture(fixture)
          .map((command) => JSON.stringify(command))
          .join("\n") + "\n",
    }),
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/generate")
      report.generationRequests.push({
        method: request.method(),
        url: request.url(),
      });
  });
  await page.goto(baseURL, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const prompt = page.getByPlaceholder("What experience to build?");
  await expect(prompt).toBeVisible({ timeout: 30000 });
  await prompt.click();
  await prompt.pressSequentially("A fixture garden");
  await expect(prompt).toHaveValue("A fixture garden");
  const createButton = page.getByRole("button", {
    name: "Create",
    exact: true,
  });
  await expect(createButton).toBeEnabled({ timeout: 30000 });
  const create = await captureComposerMotion(page, "is-workspace", () =>
    createButton.click(),
  );
  const motion = { name, create };
  report.composerMotion.push(motion);
  await expect(page.getByRole("button", { name: /^Zoom in\b/ })).toBeVisible({
    timeout: 30000,
  });
  // The editor's status region also announces the build reply and keeps it,
  // so look for the reply in the conversation log.
  await expect(
    page
      .getByRole("log", { name: "Conversation" })
      .getByText("Fixture descent is ready."),
  ).toBeVisible();
  await observe(page, name, `${name}.png`, report);
  if (mobile) {
    const sheet = page.locator(".sheet-handle");
    const composer = page.locator(".composer-shell");
    await sheet.click();
    await expect(sheet).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(async () => (await composer.boundingBox()).y)
      .toBeGreaterThan(viewport.height - 65);
    await sheet.click();
    await expect(sheet).toHaveAttribute("aria-expanded", "true");
    await expect
      .poll(async () => (await composer.boundingBox()).y)
      .toBeCloseTo(create.samples.at(-1).y, 0);
    if (!reducedMotion)
      await expect(composer).toHaveCSS("transition-duration", "0.3s");
    if (name === "phone-landscape") {
      await sheet.click();
      await expect
        .poll(async () => (await composer.boundingBox()).y)
        .toBeGreaterThan(viewport.height - 65);
    }
  }
  motion.back = await captureComposerMotion(page, "is-landing", () =>
    page.getByRole("button", { name: "Back to planet" }).click(),
  );
  motion.resume = await captureComposerMotion(page, "is-workspace", () =>
    page.getByRole("button", { name: "Continue your saved world" }).click(),
  );
  if (mobile)
    await expect(page.locator(".sheet-handle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  await context.close();
}

async function standaloneSourceCheck(report) {
  const source = JSON.parse(
    await readFile("public/player/source.json", "utf8"),
  );
  report.standalone = {
    sourceIncludesParcelTransition: Object.hasOwn(
      source,
      "src/lib/parcel-transition.ts",
    ),
    sourceEntryCount: Object.keys(source).length,
  };
  if (!report.standalone.sourceIncludesParcelTransition)
    throw Error("Standalone player source is missing parcel-transition.ts.");
}

const report = {
  url: baseURL,
  fixture: null,
  scenarios: [],
  generationRequests: [],
  externalRequests: [],
  pageErrors: [],
  returnGeometry: [],
  composerMotion: [],
  standalone: null,
};

await mkdir(evidenceDir, { recursive: true });
const fixture = await makeFixture();
report.fixture = {
  id: fixture.id,
  entityCount: fixture.entities.length,
  title: fixture.title,
};
await standaloneSourceCheck(report);

const browser = await chromium.launch({
  headless: process.env.ORBSIE_HEADLESS !== "0",
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const descentScenarios = [
  { name: "desktop", viewport: { width: 1440, height: 1000 } },
  {
    name: "phone-portrait",
    viewport: { width: 390, height: 844 },
    mobile: true,
  },
  {
    name: "phone-landscape",
    viewport: { width: 568, height: 320 },
    mobile: true,
  },
  {
    name: "phone-reduced-motion",
    viewport: { width: 390, height: 844 },
    mobile: true,
    reducedMotion: true,
  },
].filter(
  ({ name }) =>
    !process.env.ORBSIE_PARCEL_SCENARIO ||
    name === process.env.ORBSIE_PARCEL_SCENARIO,
);
try {
  for (const scenario of descentScenarios)
    await runInitialDescent(browser, fixture, report, scenario);
  if (!process.env.ORBSIE_PARCEL_SCENARIO) {
    await openLocalWorkspace(browser, fixture, report);
    await openLocalWorkspace(browser, fixture, report, true);
  }

  for (const { name, viewport, reducedMotion } of descentScenarios) {
    const { create, back, resume } = report.composerMotion.find(
      (motion) => motion.name === name,
    );
    for (const [action, motion] of Object.entries({ create, back, resume }))
      checkComposerMotion(`${name} ${action}`, motion, viewport, reducedMotion);
  }

  if (report.pageErrors.length)
    throw Error(`Browser errors: ${report.pageErrors.join(" | ")}`);
  const unexpectedExternalRequests = report.externalRequests.filter(
    ({ origin }) =>
      !["https://fonts.googleapis.com", "https://fonts.gstatic.com"].includes(
        origin,
      ),
  );
  if (unexpectedExternalRequests.length)
    throw Error(
      `Unexpected external requests blocked: ${JSON.stringify(unexpectedExternalRequests)}`,
    );
  if (report.generationRequests.length !== descentScenarios.length)
    throw Error(
      `Expected ${descentScenarios.length} fixture generation requests, got ${report.generationRequests.length}.`,
    );
  for (const scenario of report.scenarios) {
    if (scenario.canvasCount !== 1)
      throw Error(`${scenario.name}: expected one canvas.`);
    if (scenario.scrollWidth > scenario.viewportWidth)
      throw Error(`${scenario.name}: horizontal overflow detected.`);
  }

  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error.message;
  throw error;
} finally {
  await browser.close();
  await writeFile(
    join(evidenceDir, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}

console.log(
  `Verified composer motion. Evidence: ${join(evidenceDir, "report.json")}`,
);
