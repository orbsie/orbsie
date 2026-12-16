#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3164").origin;
const output = process.argv[2];
if (!output)
  throw Error(
    "Usage: node scripts/verify-art-direction.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(output);

const box = (id, label, position, size, materialRole) => ({
  id,
  label,
  position,
  scale: [1, 1, 1],
  color: "#b5a490",
  materialRole,
  stage: "ready",
  geometry: {
    kind: "custom",
    detail: "refined",
    parts: [
      { shape: "box", position: [0, 0, 0], scale: size, color: "#b5a490" },
    ],
  },
});
const geometry = [
  box("terrace", "Terrace", [0, 0.12, -1], [10, 0.24, 7], "neutral"),
  box("tower-west", "West pylon", [-2.4, 1.5, -2], [1.5, 3, 1.3], "primary"),
  box("tower-east", "East pylon", [2.4, 1.5, -2], [1.5, 3, 1.3], "primary"),
  box("lintel", "Lintel", [0, 3.25, -2], [6.3, 0.55, 1.35], "secondary"),
  box("plinth", "Beacon plinth", [0, 0.55, -2.1], [2, 0.8, 2], "secondary"),
  {
    ...box("beacon", "Beacon", [0, 1.52, -2.1], [1, 1, 1], "accent"),
    geometry: { kind: "crystal", detail: "refined", tint: "#f1a876" },
    scale: [1.4, 1.4, 1.4],
  },
  box(
    "rail-left",
    "Terrace left edge",
    [-4.7, 0.62, -1.2],
    [0.45, 1, 5.6],
    "secondary",
  ),
  box(
    "rail-right",
    "Terrace right edge",
    [4.7, 0.62, -1.2],
    [0.45, 1, 5.6],
    "secondary",
  ),
  box(
    "shelter",
    "Rear shelter",
    [-3.7, 0.74, -5.3],
    [2.2, 1.5, 1.7],
    "neutral",
  ),
];
const game = {
  spawn: [0, 0.7, 2],
  variables: [],
  rules: [
    {
      id: "right-scores",
      trigger: { type: "input", action: "right" },
      conditions: [],
      actions: [{ type: "add_score", amount: 7 }],
    },
  ],
};
const base = {
  version: 1,
  title: "Beacon Court",
  seed: 140,
  revision: 1,
  entities: geometry,
  messages: [],
  game,
};
const projects = {
  terracotta: {
    ...base,
    id: "art-direction-terracotta",
    environment: {
      sky: "#f7ccb1",
      ground: "#ae836f",
      water: "#c9946d",
      artDirection: {
        palette: {
          primary: "#c56242",
          secondary: "#f5bf75",
          neutral: "#8d594b",
          accent: "#fff09e",
        },
        lighting: {
          keyColor: "#ffd6ac",
          keyIntensity: 2.48,
          ambient: 1.28,
          horizon: "#f5b88d",
        },
        camera: "low-angle",
      },
    },
  },
  tide: {
    ...base,
    id: "art-direction-tide",
    environment: {
      sky: "#17455a",
      ground: "#263d51",
      water: "#488aa6",
      artDirection: {
        palette: {
          primary: "#1aafb4",
          secondary: "#444ca0",
          neutral: "#394167",
          accent: "#fac7ff",
        },
        lighting: {
          keyColor: "#90f9ff",
          keyIntensity: 1.38,
          ambient: 0.83,
          horizon: "#3c6c87",
        },
        camera: "overview",
      },
    },
  },
};
const colorEdit = {
  type: "set_environment",
  artDirection: { palette: { primary: "#f52a85" } },
};
const editMessage = "The two pylons now use rose.";
const edits = [colorEdit, { type: "commit_revision", message: editMessage }];
const ownerPrompt =
  "Change the primary palette color to rose. Keep the other colors, camera and rules.";

async function setSave(page, project) {
  await page.evaluate(async (project) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("keyval-store", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("keyval");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = database.transaction("keyval", "readwrite");
      const store = tx.objectStore("keyval");
      const record = { project, history: [], future: [], savedAt: Date.now() };
      store.put(record, "orbsie-draft");
      store.put({ [project.id]: project }, "orbsie-library");
      store.put({ [project.id]: record }, "orbsie-history");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    database.close();
  }, project);
}

async function getSave(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const database = indexedDB.open("keyval-store");
        database.onerror = () => reject(database.error);
        database.onsuccess = () => {
          const db = database.result;
          const request = db
            .transaction("keyval")
            .objectStore("keyval")
            .get("orbsie-draft");
          request.onsuccess = () => {
            resolve(request.result?.project);
            db.close();
          };
          request.onerror = () => reject(request.error);
        };
      }),
  );
}

async function diffFraction(before, after) {
  const pixels = (buffer) => sharp(buffer).removeAlpha().raw().toBuffer();
  const [left, right] = await Promise.all([pixels(before), pixels(after)]);
  assert.equal(left.length, right.length);
  let changed = 0;
  for (let i = 0; i < left.length; i += 3)
    if (
      Math.max(
        Math.abs(left[i] - right[i]),
        Math.abs(left[i + 1] - right[i + 1]),
        Math.abs(left[i + 2] - right[i + 2]),
      ) > 16
    )
      changed++;
  return changed / (left.length / 3);
}

const report = {
  editor: [],
  offline: [],
  fixtures: Object.keys(projects),
  mockedEdits: 0,
  externalRequests: 0,
};
const archives = new Map();
const screenshots = new Map();
const types = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  json: "application/json",
};
const offlineServer = createServer((request, response) => {
  const [variant, ...segments] = request.url.slice(1).split("/");
  const path = segments.join("/") || "index.html";
  const content = archives.get(variant)?.[path];
  if (!content) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": types[path.split(".").at(-1)] });
  response.end(content);
});
await new Promise((resolve) => offlineServer.listen(0, "127.0.0.1", resolve));
const offlineOrigin = `http://127.0.0.1:${offlineServer.address().port}`;
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

async function makeContext(renderer, offline) {
  const context = await browser.newContext({
    viewport:
      offline && renderer === "software"
        ? { width: 390, height: 844 }
        : { width: 1100, height: 720 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  if (renderer === "software")
    await context.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return /webgl/.test(type) ? null : original.call(this, type, ...args);
      };
    });
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== (offline ? offlineOrigin : origin)) {
      report.externalRequests++;
      return route.abort();
    }
    if (offline) {
      assert.ok(!url.pathname.includes("/api/"));
      return route.continue();
    }
    switch (url.pathname) {
      case "/api/config":
        return route.fulfill({ json: { accounts: false } });
      case "/api/trial":
        return route.fulfill({
          json: { enabled: true, remaining: 3, limit: 3 },
        });
      case "/api/auth/get-session":
        return route.fulfill({ json: null });
      case "/api/generate": {
        const { project } = request.postDataJSON();
        assert.equal(project.environment.artDirection.camera, "low-angle");
        report.mockedEdits++;
        return route.fulfill({
          contentType: "application/x-ndjson",
          body: edits.map((edit) => JSON.stringify(edit)).join("\n") + "\n",
        });
      }
      default:
        return route.continue();
    }
  });
  return context;
}

async function openEditor(page, project) {
  if (project) {
    await page.goto(origin);
    await setSave(page, project);
  }
  await page.reload();
  const continuation = page.getByRole("button", {
    name: "Continue your saved world",
  });
  const share = page.getByRole("button", { name: "Share Orb" });
  await expect(continuation.or(share).first()).toBeVisible({ timeout: 40_000 });
  if (await continuation.isVisible()) await continuation.click();
  await expect(share).toBeVisible();
  await expect(
    page.locator("[data-renderer-availability=ready]"),
  ).toBeVisible();
}

async function hitScore(page, hud = ".player-hud") {
  await page.getByRole("region", { name: "Gameplay area" }).focus();
  await page.keyboard.down("ArrowRight");
  try {
    await expect(
      page
        .locator(hud)
        .getByText(hud === ".player-hud" ? "Score: 7" : "7", { exact: true }),
    ).toBeVisible({ timeout: 15_000 });
  } finally {
    await page.keyboard.up("ArrowRight");
  }
}

async function screenshot(page, name) {
  const dismiss = page.getByRole("button", { name: "Dismiss graphics advice" });
  if (await dismiss.isVisible()) await dismiss.click();
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
  });
  const bytes = await page.screenshot({ path: join(output, `${name}.png`) });
  screenshots.set(name, bytes);
  return bytes;
}

try {
  for (const renderer of ["webgl", "software"]) {
    for (const [variant, project] of Object.entries(projects)) {
      const context = await makeContext(renderer, false);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        if (
          renderer !== "software" ||
          !/Error creating WebGL context/.test(error.message)
        )
          errors.push(error.message);
      });
      await openEditor(page, project);
      assert.equal(
        await page.locator(".software-world canvas").count(),
        renderer === "software" ? 1 : 0,
      );
      await expect(page.locator(".workspace-heading h2")).toHaveCSS(
        "background-color",
        "rgb(251, 252, 245)",
      );
      if (renderer === "software")
        await expect(page.locator(".software-world-status")).toHaveCSS(
          "background-color",
          "rgb(251, 252, 245)",
        );
      const before = await screenshot(page, `editor-${renderer}-${variant}`);
      let differenceAfterEdit;
      const expectedEnvironment = structuredClone(project.environment);
      if (variant === "terracotta") {
        await page.locator("#prompt").fill(ownerPrompt);
        await page
          .getByRole("button", { name: /^(?:Change this|Send)$/ })
          .click();
        await expect(page.getByText(editMessage, { exact: true })).toBeVisible({
          timeout: 20_000,
        });
        expectedEnvironment.artDirection.palette.primary =
          colorEdit.artDirection.palette.primary;
        await expect
          .poll(async () => (await getSave(page))?.environment)
          .toEqual(expectedEnvironment);
        await openEditor(page);
        const after = await screenshot(
          page,
          `editor-${renderer}-${variant}-edited`,
        );
        differenceAfterEdit = await diffFraction(before, after);
        assert.ok(differenceAfterEdit > 0.007);
      }
      const saved = await getSave(page);
      assert.deepEqual(saved.environment, expectedEnvironment);
      assert.deepEqual(saved.entities, project.entities);
      assert.deepEqual(saved.game, project.game);
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await hitScore(page, ".game-hud");
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      if (renderer === "webgl") {
        await page.getByRole("button", { name: "Share Orb" }).click();
        const download = page.waitForEvent("download");
        await page.getByRole("button", { name: /Download your world/ }).click();
        const path = await (await download).path();
        const archive = unzipSync(await readFile(path));
        const snapshot = JSON.parse(
          new TextDecoder().decode(archive["project.json"]),
        );
        assert.deepEqual(snapshot.environment, expectedEnvironment);
        assert.deepEqual(snapshot.entities, project.entities);
        assert.deepEqual(snapshot.game, project.game);
        archives.set(variant, archive);
      }
      assert.deepEqual(errors, []);
      report.editor.push({
        renderer,
        variant,
        score: 7,
        differenceAfterEdit,
        revision: saved.revision,
        editSurvivedReload: variant === "terracotta",
      });
      await context.close();
    }
    const difference = await diffFraction(
      screenshots.get(`editor-${renderer}-terracotta`),
      screenshots.get(`editor-${renderer}-tide`),
    );
    assert.ok(difference > 0.15);
    report.editor.at(-1).stylesDifferInFractionOfPixels = difference;
  }
  for (const renderer of ["webgl", "software"]) {
    const context = await makeContext(renderer, true);
    for (const variant of archives.keys()) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => {
        if (
          renderer !== "software" ||
          !/Error creating WebGL context/.test(error.message)
        )
          errors.push(error.message);
      });
      await page.goto(`${offlineOrigin}/${variant}/`);
      await expect(page.locator("main[data-ready=true]")).toBeVisible({
        timeout: 30_000,
      });
      // The export opens on its start card; Play starts the game.
      await startStandalonePlay(page);
      assert.equal(
        await page.locator(".software-world canvas").count(),
        renderer === "software" ? 1 : 0,
      );
      await screenshot(page, `offline-${renderer}-${variant}`);
      await hitScore(page);
      assert.deepEqual(errors, []);
      report.offline.push({ renderer, variant, score: 7 });
      await page.close();
    }
    const difference = await diffFraction(
      screenshots.get(`offline-${renderer}-terracotta`),
      screenshots.get(`offline-${renderer}-tide`),
    );
    assert.ok(difference > 0.15);
    report.offline.at(-1).stylesDifferInFractionOfPixels = difference;
    await context.close();
  }
  assert.equal(report.mockedEdits, 2);
  assert.equal(report.externalRequests, 0);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = error.message;
  throw error;
} finally {
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
  offlineServer.close();
}
