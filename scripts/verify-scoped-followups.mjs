#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const app = process.env.TEST_URL && new URL(process.env.TEST_URL);
assert(
  app?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname) &&
    app.href === app.origin + "/" &&
    process.argv.length === 3,
  "Set TEST_URL to a running loopback Orbsie build and pass a fresh evidence directory.",
);
const output = resolve(process.argv[2]);
await mkdir(output);

const opening =
  "Build an editable lantern on a stand with two trail markers. Make jumping win a short game at three points.";
const named = "Paint the Lantern stand cobalt blue.";
const ambiguous = "Paint the Trail marker red.";
const missing = "Paint the Observatory sundial red.";
const outside = "Paint this lantern pink and leave the stand unchanged.";
const movement = "Make this float up and down.";
const unrequestedMovement = "Paint this lantern gold.";
const floating = { type: "move", speed: 1, amplitude: 0.4, axis: "y" };
const target = "lantern";
const stand = "stand";
const commit = (message) => ({ type: "commit_revision", message });
const paint = (id, color) => ({ type: "set_material", id, color });
const size = (scale) => ({ type: "set_transform", id: target, scale });
const shape = (id, type, color, scale = [0.85, 0.85, 0.85]) => ({
  type: "set_geometry",
  id,
  geometry: {
    kind: "custom",
    detail: "refined",
    parts: [{ shape: type, position: [0, 0, 0], scale, color }],
  },
});
const object = (id, label, position, color, type = "box", scale) => [
  {
    type: "reserve_entity",
    entity: { id, label, position, color, stage: "seed" },
  },
  shape(id, type, color, scale),
];
const replies = new Map([
  [
    opening,
    [
      ...object(target, "Lantern body", [0, 1.2, 0], "#cfa266"),
      ...object(
        stand,
        "Lantern stand",
        [0, 0.25, 0],
        "#6d7779",
        "box",
        [1.3, 0.4, 1.3],
      ),
      ...object("marker-west", "Trail marker", [-2, 0.5, 0], "#63896e"),
      ...object("marker-east", "Trail marker", [2, 0.5, 0], "#935a48"),
      { type: "set_environment", sky: "#d5e7d8", ground: "#8f9e72" },
      {
        type: "set_game",
        game: {
          spawn: [0, 0.7, 3],
          rules: [
            {
              id: "jump-to-win",
              trigger: { type: "input", action: "jump" },
              actions: [{ type: "add_score", amount: 3 }, { type: "win" }],
            },
          ],
        },
      },
      commit("The editable lantern scene is ready."),
    ],
  ],
  [named, [paint(stand, "#375cae"), commit("The stand is cobalt blue.")]],
  [
    ambiguous,
    [paint("marker-west", "#f23b5f"), commit("Picked one trail marker.")],
  ],
  [
    missing,
    [paint(target, "#de4b4b"), commit("Repainted a different object.")],
  ],
  [
    outside,
    [
      paint(target, "#ed72ae"),
      paint(stand, "#ff0033"),
      commit("Both colors were applied."),
    ],
  ],
  [
    movement,
    [
      { type: "set_behavior", id: target, behavior: floating },
      commit("The lantern floats up and down."),
    ],
  ],
  [
    unrequestedMovement,
    [
      paint(target, "#d4a537"),
      {
        type: "set_behavior",
        id: target,
        behavior: { type: "move", speed: 2, amplitude: 0.6, axis: "x" },
      },
      commit("Gold, and it slides now."),
    ],
  ],
]);
const steps = [
  ["Paint this copper and keep its shape unchanged.", paint(target, "#b97c62")],
  ["Make this 20 percent wider.", size([1.2, 1, 1])],
  ["Reshape this as a cylinder.", shape(target, "cylinder", "#b97c62")],
  ["Paint this blue and keep the mesh unchanged.", paint(target, "#4d7dac")],
  ["Make this 30 percent taller.", size([1.2, 1.3, 1])],
  ["Reshape this as a sphere.", shape(target, "sphere", "#4d7dac")],
  ["Paint this purple and keep the shape unchanged.", paint(target, "#8456a2")],
  ["Resize this to make the depth 15 percent larger.", size([1.2, 1.3, 1.15])],
  ["Reshape this as a box.", shape(target, "box", "#8456a2")],
  [
    "Paint this teal and leave everything else unchanged.",
    paint(target, "#31b0a3"),
  ],
];
for (const [index, [prompt, command]] of steps.entries()) {
  replies.set(prompt, [command, commit(`Lantern edit ${index + 1} is saved.`)]);
}

const report = {
  origin: app.origin,
  evidence: "local browser fixtures",
  liveModelCalls: 0,
  cases: [],
};
const requests = [];
const unexpected = [];
let diagnosticsReports = 0;
const errors = [];
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 820 },
  reducedMotion: "reduce",
  serviceWorkers: "block",
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(error.message));

const digest = (value) => createHash("sha256").update(value).digest("hex");
const entity = (project, id) => project.entities.find((item) => item.id === id);
const scene = (project, except) => ({
  entities: project.entities.filter(({ id }) => id !== except),
  groups: project.groups,
  game: project.game,
  environment: project.environment,
  campaign: project.campaign,
  levelLayouts: project.levelLayouts,
});
const sceneDigest = (project, except) =>
  digest(JSON.stringify(scene(project, except)));
const snapshot = async () => (await storageSnapshot(page)).project;
const screenshot = (name) =>
  page.screenshot({ path: join(output, `${name}.png`) });
const textbox = page.locator("#prompt");
const send = async (prompt, name = /^(?:Change this|Send)$/) => {
  await textbox.fill(prompt);
  await page.getByRole("button", { name, exact: true }).click();
};
const selectLantern = async () => {
  const objectButton = page.getByRole("button", {
    name: /Lantern body.*ready/,
  });
  if (!(await objectButton.isVisible()))
    await page
      .getByRole("button", { name: "Show objects", exact: true })
      .click();
  await objectButton.click();
  await expect(page.locator(".selection-chip")).toContainText("Lantern body");
};
const saved = async (message) => {
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect
    .poll(async () =>
      (await snapshot())?.messages.some(
        ({ role, text }) => role === "assistant" && text === message,
      ),
    )
    .toBe(true);
  return snapshot();
};
const savedScene = async (expected) => {
  await expect
    .poll(async () => {
      const project = await snapshot();
      return project && sceneDigest(project);
    })
    .toBe(sceneDigest(expected));
  return snapshot();
};
const reopen = async () => {
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Show objects", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator("[data-renderer-availability=ready]"),
  ).toBeVisible();
};
const check = async (name, action) => {
  const start = performance.now();
  try {
    const proof = await action();
    report.cases.push({
      name,
      passed: true,
      elapsedMs: Math.round(performance.now() - start),
      ...proof,
    });
  } catch (error) {
    report.cases.push({
      name,
      passed: false,
      elapsedMs: Math.round(performance.now() - start),
      error: error.message,
    });
  }
};

async function downloadWorld() {
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download your world/ }).click();
  const download = await pending;
  const bytes = await readFile(await download.path());
  await page.keyboard.press("Escape");
  const files = unzipSync(bytes);
  const project = JSON.parse(strFromU8(files["project.json"]));
  return { project, files, sha256: digest(bytes) };
}

async function checkUnresolvedTarget(prompt, imageName, message) {
  const base = await snapshot();
  const start = requests.length;
  await send(prompt);
  const failure = page.locator(".toast.error");
  const success = page.getByText(replies.get(prompt).at(-1).message, {
    exact: true,
  });
  await expect(failure.or(success)).toBeVisible({ timeout: 15000 });
  await screenshot(imageName);
  assert.equal(
    requests.length,
    start,
    `Unresolved target reached generation for "${prompt}".`,
  );
  await expect(failure).toContainText(message);
  const next = await snapshot();
  assert.equal(next.revision, base.revision);
  assert.deepEqual(scene(next), scene(base));
  return { revision: next.revision, sceneSha256: sceneDigest(next) };
}

async function proveOffline(files) {
  const types = {
    css: "text/css",
    html: "text/html",
    js: "text/javascript",
    json: "application/json",
  };
  const server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const bytes = files[path];
    if (!bytes) return response.writeHead(404).end();
    response.setHeader(
      "Content-Type",
      types[path.split(".").at(-1)] ?? "application/octet-stream",
    );
    response.end(bytes);
  });
  await new Promise((listen) => server.listen(0, "127.0.0.1", listen));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const offline = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  try {
    await offline.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === "data:")
        return route.continue();
      unexpected.push(url.origin + url.pathname);
      return route.abort();
    });
    const player = await offline.newPage();
    player.on("pageerror", (error) => errors.push(error.message));
    await player.goto(origin);
    await expect(player.locator("main[data-ready=true]")).toBeVisible({
      timeout: 25000,
    });
    // A shared game opens on its title card; Play starts it.
    await player
      .locator("[data-play-card=start]")
      .getByRole("button", { name: "Play", exact: true })
      .click();
    await expect(player.locator(".score")).toHaveText("Score: 0");
    await player.keyboard.press("Space", { delay: 80 });
    await expect(
      player.getByText("Final score: 3", { exact: true }),
    ).toBeVisible();
    await player.screenshot({ path: join(output, "offline-zip-win.png") });
    await player
      .getByRole("button", { name: "Play again", exact: true })
      .click();
    await expect(player.locator(".score")).toHaveText("Score: 0");
  } finally {
    await offline.close();
    server.closeAllConnections();
    await new Promise((close) => server.close(close));
  }
}

try {
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== app.origin) {
      unexpected.push(url.origin + url.pathname);
      return route.abort();
    }
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: { accounts: false, groundedAuthoringProgress: true },
      });
    if (url.pathname === "/api/trial")
      return route.fulfill({
        json: { enabled: true, remaining: 100, limit: 100 },
      });
    if (url.pathname === "/api/generate") {
      const { prompt, selected, project, provider } = route
        .request()
        .postDataJSON();
      requests.push({
        prompt,
        selected,
        projectId: project?.id,
        revision: project?.revision,
        provider,
      });
      const commands = replies.get(prompt);
      if (!commands || provider !== "free") {
        unexpected.push(`Unexpected fixture request for ${prompt}`);
        return route.abort();
      }
      return route.fulfill({
        contentType: "application/x-ndjson",
        body: commands
          .map((command) => JSON.stringify(command) + "\n")
          .join(""),
      });
    }
    // The editor's generation incident outbox reports the refused and
    // rolled-back cases this script provokes on purpose; accept and count.
    if (url.pathname === "/api/generation-diagnostics") {
      diagnosticsReports += 1;
      return route.fulfill({ status: 202, body: "" });
    }
    if (url.pathname.startsWith("/api/")) {
      unexpected.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(app.origin);
  await expect(page.locator("[data-renderer-availability=ready]")).toBeVisible({
    timeout: 25000,
  });
  await send(opening, "Create");
  const initial = await saved(replies.get(opening).at(-1).message);
  assert.equal(initial.entities.length, 4);
  assert.equal(initial.game.rules[0].id, "jump-to-win");
  assert.equal(initial.environment.sky, "#d5e7d8");
  await page.waitForURL((url) => url.searchParams.has("session"));
  report.projectId = initial.id;
  report.sessionId = new URL(page.url()).searchParams.get("session");
  report.initialRevision = initial.revision;
  await selectLantern();

  let prior = initial;
  let beforeLast = initial;
  for (const [prompt, command] of steps) {
    beforeLast = prior;
    const start = performance.now();
    await send(prompt);
    prior = await saved(replies.get(prompt).at(-1).message);
    assert.equal(requests.at(-1).selected, target);
    assert.equal(requests.at(-1).revision, beforeLast.revision);
    assert(prior.revision > beforeLast.revision);
    assert.equal(prior.id, initial.id);
    assert.deepEqual(scene(prior, target), scene(initial, target));
    const edited = entity(prior, target);
    const previous = entity(beforeLast, target);
    switch (command.type) {
      case "set_material": {
        assert.equal(edited.color, command.color);
        assert.deepEqual(edited.geometry, {
          ...previous.geometry,
          tint: command.color,
        });
        break;
      }
      case "set_geometry":
        assert.deepEqual(edited.geometry, command.geometry);
        assert.deepEqual(edited.scale, previous.scale);
        break;
      case "set_transform":
        assert.deepEqual(edited.scale, command.scale);
        assert.deepEqual(edited.geometry, previous.geometry);
        break;
    }
    assert.deepEqual(edited.position, previous.position);
    report.cases.push({
      name: prompt,
      passed: true,
      revision: prior.revision,
      untouchedSha256: sceneDigest(prior, target),
      elapsedMs: Math.round(performance.now() - start),
    });
  }
  await screenshot("ten-edits");
  await check("Undo and redo preserve exact scene content", async () => {
    await page
      .getByRole("button", { name: "Undo last change", exact: true })
      .click();
    await savedScene(beforeLast);
    await page
      .getByRole("button", { name: "Redo last change", exact: true })
      .click();
    await savedScene(prior);
    return { sceneSha256: sceneDigest(prior) };
  });
  await check(
    "Reload and independent ZIP preserve and play the finished scene",
    async () => {
      await reopen();
      assert.equal(
        new URL(page.url()).searchParams.get("session"),
        report.sessionId,
      );
      await savedScene(prior);
      await screenshot("reloaded");
      const { project, files, sha256 } = await downloadWorld();
      assert.equal(sceneDigest(project), sceneDigest(prior));
      await proveOffline(files);
      return { zipSha256: sha256, finalScore: 3, restartScore: 0 };
    },
  );
  await reopen();
  await selectLantern();
  await check(
    "A uniquely named object takes precedence over the current selection",
    async () => {
      const base = await snapshot();
      await send(named);
      const next = await saved(replies.get(named).at(-1).message);
      assert.equal(entity(next, stand).color, "#375cae");
      assert.deepEqual(scene(next, stand), scene(base, stand));
      await screenshot("named-target");
      assert.equal(
        requests.at(-1).selected,
        stand,
        "The request must name the resolved stand.",
      );
      return {
        revision: next.revision,
        requestTarget: requests.at(-1).selected,
      };
    },
  );
  await selectLantern();
  await check("A mixed-scope response rolls back both edits", async () => {
    const base = await snapshot();
    const start = requests.length;
    await send(outside);
    const failure = page.locator(".toast.error");
    const success = page.getByText(replies.get(outside).at(-1).message, {
      exact: true,
    });
    await expect(failure.or(success)).toBeVisible({ timeout: 15000 });
    const rejected = await failure.isVisible();
    await screenshot("scope-rollback");
    const liveScene = rejected
      ? sceneDigest((await downloadWorld()).project)
      : undefined;
    await reopen();
    const next = await snapshot();
    report.mixedResponse = {
      rejected,
      before: { revision: base.revision, sceneSha256: sceneDigest(base) },
      after: { revision: next.revision, sceneSha256: sceneDigest(next) },
    };
    assert.equal(requests.length, start + 1);
    assert.equal(requests.at(-1).selected, target);
    assert.equal(
      next.revision,
      base.revision,
      "The mixed-scope response changed the committed revision.",
    );
    assert.deepEqual(scene(next), scene(base));
    assert(rejected, "The mixed-scope response must report an error.");
    assert(
      !next.messages.some(
        ({ text }) => text === replies.get(outside).at(-1).message,
      ),
    );
    assert.equal(liveScene, sceneDigest(base));
    return {
      revision: next.revision,
      sceneSha256: sceneDigest(next),
      liveExportSceneSha256: liveScene,
    };
  });
  await selectLantern();
  await check("A selected movement request changes how it moves", async () => {
    const base = await snapshot();
    await send(movement);
    const next = await saved(replies.get(movement).at(-1).message);
    assert.deepEqual(entity(next, target).behavior, floating);
    assert.deepEqual(scene(next, target), scene(base, target));
    assert.equal(await page.locator(".toast.error").count(), 0);
    await screenshot("movement");
    return { revision: next.revision, behavior: entity(next, target).behavior };
  });
  await selectLantern();
  await check(
    "An unrequested movement change asks to edit the request",
    async () => {
      const base = await snapshot();
      await send(unrequestedMovement);
      const failure = page.locator(".toast.error");
      await expect(failure).toContainText(
        "This edit was limited to the object’s look, so I didn’t change how it moves. Nothing was changed.",
      );
      await expect(
        failure.getByRole("button", { name: "Edit request", exact: true }),
      ).toBeVisible();
      // The model added the movement itself, so another try stays offered.
      await expect(
        failure.getByRole("button", { name: "Try again", exact: true }),
      ).toBeEnabled();
      await expect(
        failure.getByRole("button", { name: "Use last working", exact: true }),
      ).toHaveCount(0);
      await screenshot("unrequested-movement");
      await failure
        .getByRole("button", { name: "Edit request", exact: true })
        .click();
      await expect(failure).toHaveCount(0);
      await expect(textbox).toHaveValue(unrequestedMovement);
      await expect(textbox).toBeFocused();
      await expect(page.locator(".selection-chip")).toContainText(
        "Lantern body",
      );
      const next = await snapshot();
      assert.equal(next.revision, base.revision);
      assert.deepEqual(scene(next), scene(base));
      await textbox.fill("");
      return { revision: next.revision, sceneSha256: sceneDigest(next) };
    },
  );
  await selectLantern();
  await check(
    "An ambiguous name preserves the scene and submits no provider request",
    () =>
      checkUnresolvedTarget(
        ambiguous,
        "ambiguous-target",
        "More than one object matches",
      ),
  );
  await reopen();
  await selectLantern();
  await check(
    "An explicitly named missing object preserves the current selection",
    () => checkUnresolvedTarget(missing, "missing-target", /object|selection/i),
  );
} catch (error) {
  report.error = error.message;
  await screenshot("failure").catch(() => {});
} finally {
  report.requests = requests;
  report.unexpected = unexpected;
  report.diagnosticsReports = diagnosticsReports;
  report.pageErrors = errors;
  report.passed =
    !report.error &&
    !unexpected.length &&
    !errors.length &&
    report.cases.length === steps.length + 8 &&
    report.cases.every(({ passed }) => passed);
  const json = JSON.stringify(report, null, 2);
  await writeFile(join(output, "report.json"), json + "\n");
  console.log(json);
  await browser.close();
  process.exitCode = report.passed ? 0 : 1;
}
