import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const require = createRequire(join(root, "package.json"));
const { chromium, expect } = require("@playwright/test");
const { unzipSync, strFromU8 } = require("fflate");
const { storageSnapshot } = await import(
  pathToFileURL(join(root, "scripts/lib/browser-storage-snapshot.mjs"))
);
const origin = "https://orbsie.com";
const original = join(
  root,
  "docs/evidence/oneshot-integration-20261213/live-astra",
);
const out = process.argv[2];
assert(out && process.argv.length === 3, "Pass a new output directory.");
await mkdir(out, { mode: 0o700 });
const records = JSON.parse(
  await readFile(join(original, "create-commands.json"), "utf8"),
);
const reference = JSON.parse(
  await readFile(join(original, "report.json"), "utf8"),
);
const prompt = reference.prompts[0];
const body = records.map((record) => JSON.stringify(record)).join("\n") + "\n";
const materials = JSON.parse(
  await readFile(join(root, "src/lib/surface-material-library.json"), "utf8"),
).materials;
const selected = new Set(
  records.flatMap(({ surface }) => (surface?.id ? [surface.id] : [])),
);
const report = {
  fixture: "exact retained Astra commands",
  sourceRequest: reference.requests[0].requestId,
  localOrigin: origin,
  providerRequests: 0,
  packageProbes: [],
  browserMaterialRequests: [],
  renderer: "Canvas2D",
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
await Promise.all(
  materials
    .filter(({ id }) => selected.has(id))
    .map(async (material) => {
      const path = `/materials/${material.sha256}.pbr`;
      const response = await fetch(origin + path, {
        redirect: "manual",
        credentials: "omit",
        signal: AbortSignal.timeout(8000),
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      report.packageProbes.push({
        material: material.id,
        path,
        status: response.status,
        bytes: bytes.length,
        expectedBytes: material.bytes,
        sha256Matched: sha(bytes) === material.sha256,
      });
    }),
);
console.log("Material probes", JSON.stringify(report.packageProbes));
await writeFile(
  join(out, "report.json"),
  JSON.stringify(report, null, 2) + "\n",
  { mode: 0o600 },
);
let browser;
let server;

async function browserTab() {
  browser = await chromium.launch({ args: ["--disable-gpu"] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (["webgl", "webgl2", "experimental-webgl"].includes(kind)) return null;
      return getContext.call(this, kind, ...args);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page };
}

function observeMaterials(page, surface) {
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/materials/"))
      report.browserMaterialRequests.push({
        surface,
        path: url.pathname,
        status: response.status(),
      });
  });
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/materials/"))
      report.browserMaterialRequests.push({
        surface,
        path: url.pathname,
        error: request.failure()?.errorText,
      });
  });
}

async function winAndRestart(page, restart) {
  const observation = () =>
    page.evaluate(() => {
      const frame = window.__ORBSIE_GAMEPLAY_READ__?.();
      return (
        frame && [
          Math.round(100 * frame.player.position[0]),
          Math.round(100 * frame.player.position[2]),
          frame.gameScore,
          frame.status,
        ]
      );
    });
  const start = [0, 0, 0, "playing"];
  await expect.poll(observation, { timeout: 20000 }).toEqual(start);
  await page.keyboard.press("ArrowRight", { delay: 80 });
  await page.waitForTimeout(300);
  assert.deepEqual(await observation(), start);
  for (const [key, expected] of [
    ["ArrowUp", [0, -160, 5, "playing"]],
    ["ArrowRight", [160, -160, 5, "playing"]],
    ["ArrowRight", [320, -160, 5, "playing"]],
    ["ArrowDown", [320, 0, 5, "won"]],
  ]) {
    await page.keyboard.press(key, { delay: 80 });
    await expect.poll(observation, { timeout: 10000 }).toEqual(expected);
  }
  await page.getByRole("button", { name: restart }).click();
  await expect.poll(observation, { timeout: 10000 }).toEqual(start);
  return {
    blockedEast: true,
    route: ["Up", "Right", "Right", "Down"],
    winScore: 5,
    resetScore: 0,
  };
}
function scene(project) {
  const { messages, authoring, surfaceMaterialIndex, ...rest } = project;
  return JSON.parse(JSON.stringify(rest));
}

try {
  report.stage = "editor";
  const { context, page } = await browserTab();
  observeMaterials(page, "editor");
  let replayed = 0;
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/generate") {
      assert.equal(route.request().postDataJSON().prompt, prompt);
      replayed++;
      assert.equal(replayed, 1);
      return route.fulfill({ contentType: "application/x-ndjson", body });
    }
    if (url.pathname.startsWith("/api/generate/")) return route.abort();
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: {
          accounts: false,
          authoringReview: false,
          groundedAuthoringProgress: true,
        },
      });
    if (url.pathname === "/api/trial")
      return route.fulfill({ json: { enabled: true, limit: 3, remaining: 3 } });
    return route.continue();
  });
  await page.goto(origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 30000,
  });
  await page.locator("#prompt").fill(prompt);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const status = page.getByRole("status", { name: "Latest creation update" });
  await expect(status).toContainText(/Game (?:scene )?saved\./, {
    timeout: 30000,
  });
  const saved = (await storageSnapshot(page)).project;
  assert.equal(saved.revision, reference.requests[0].revision);
  assert.equal(saved.entities.length, 22);
  report.editor = {
    revision: saved.revision,
    entities: saved.entities.length,
    completionStatus: await status.innerText(),
  };
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible({ timeout: 20000 });
  assert.deepEqual((await storageSnapshot(page)).project, saved);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  report.editor.playback = await winAndRestart(page, /^Restart game$/);
  console.log("Exact editor fixture won and restarted");
  report.stage = "export";
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20000 }),
    page.getByRole("button", { name: /^Download your world/ }).click(),
  ]);
  const bytes = await readFile(await download.path());
  const files = unzipSync(bytes);
  const archived = JSON.parse(strFromU8(files["project.json"]));
  assert.deepEqual(scene(archived), scene(saved));
  const materialFiles = Object.keys(files).filter((path) =>
    path.startsWith("materials/"),
  );
  for (const probe of report.packageProbes)
    assert.equal(sha(files[probe.path.slice(1)]), probe.path.slice(11, -4));
  await writeFile(join(out, "world.zip"), bytes, { mode: 0o600 });
  report.export = {
    revision: archived.revision,
    projectId: archived.id,
    size: bytes.length,
    sha256: sha(bytes),
    materials: materialFiles,
  };
  console.log(
    "Exact retained Astra fixture downloaded ZIP",
    JSON.stringify(report.export),
  );
  await browser.close();
  browser = undefined;
  report.stage = "offline-player";
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    if (!Object.hasOwn(files, path)) return response.writeHead(404).end();
    response.setHeader(
      "content-type",
      {
        js: "text/javascript",
        css: "text/css",
        html: "text/html",
        json: "application/json",
      }[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(files[path]);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const playerOrigin = `http://127.0.0.1:${server.address().port}`;
  const offline = await browserTab();
  observeMaterials(offline.page, "archive");
  let externalRequests = 0;
  await offline.context.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === playerOrigin)
      return route.continue();
    externalRequests++;
    return route.abort();
  });
  await offline.page.goto(playerOrigin);
  await expect(offline.page.locator("main[data-ready=true]")).toBeVisible({
    timeout: 25000,
  });
  report.offline = await winAndRestart(offline.page, /Restart$/);
  assert.equal(externalRequests, 0);
  report.offline.externalRequests = externalRequests;
  report.status = "passed";
  console.log(
    "Exact offline archive won and restarted with zero external requests",
  );
} catch (error) {
  report.status = "failed";
  report.failure = String(error);
  throw error;
} finally {
  await writeFile(
    join(out, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600 },
  );
  if (browser) await browser.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
