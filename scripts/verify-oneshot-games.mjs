#!/usr/bin/env node
// Deterministic fixtures. Pass --fixture-only to skip localhost/browser checks.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { strFromU8, unzipSync } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const segment = (frames, ...held) => ({ frames, held });
const outcome = (status) => ({ type: "outcome", outcome: status });
const score = (value) => ({ type: "score", comparison: "eq", value });
const condition = (operand, value, comparison = "eq") => ({
  operand,
  comparison,
  value,
});
const variable = (name, value) => condition({ type: "variable", name }, value);
const inventory = (value, comparison) =>
  condition(
    { type: "inventory", moduleId: "stock", itemId: "crate" },
    value,
    comparison,
  );
const health = (value, comparison) =>
  condition({ type: "health", moduleId: "shield" }, value, comparison);
const moduleState = (state) => ({ type: "module-state", condition: state });
const event = (type, entityId) => ({ type, entityId });
const timer = (seconds) => ({ type: "timer", seconds, repeat: true });
const rule = (id, trigger, actions, conditions = []) => ({
  id,
  trigger,
  actions,
  conditions,
});
const set = (name, value) => ({ type: "set_variable", name, value });
const tint = (entityId, color) => ({ type: "set_color", entityId, color });
const add = (amount) => ({ type: "add_score", amount });
const win = { type: "win" };
const lose = { type: "lose" };
const controls = { type: "input-response" };
const replay = { type: "restart-replay" };
const inputWin = (neutralFrames) => ({
  type: "input-dependent-win",
  neutralFrames,
});
const pickup = (entityId) => ({ type: "collect-after-input", entityId });
const grid = (cellSize, repeat = "press") => ({
  type: "grid",
  cellSize,
  stepSeconds: 0.18,
  repeat,
});
const object = (id, label, position, scale, shape, color, behavior) => [
  {
    type: "reserve_entity",
    entity: {
      id,
      label,
      position,
      scale,
      color,
      stage: "seed",
      ...(behavior &&
        behavior !== "platform" && { behavior: { type: behavior } }),
    },
  },
  {
    type: "set_geometry",
    id,
    geometry:
      behavior === "platform"
        ? { kind: "platform", detail: "refined" }
        : {
            kind: "custom",
            detail: "refined",
            parts: [{ shape, color, position: [0, 0, 0], scale: [1, 1, 1] }],
          },
  },
];
const scenario = (id, segments, ...checks) => ({ id, segments, checks });
const platformWin = [
  segment(30, "right", "jump"),
  segment(17),
  segment(24, "right"),
];
const platformLoss = [segment(40, "left")];
const platformWalk = [segment(62, "right")];
const platformer = {
  id: "platformer",
  prompt:
    "Build a rooftop platformer. Jump across to the balcony, then collect its beacon to win. The red vent ends the run.",
  game: {
    instructions:
      "Hold Right and Space to clear the gap. Land on the blue balcony, then head right to the yellow beacon. Avoid the red vent.",
    spawn: [0, 0.42, 0],
    rules: [
      rule("beacon", event("collect", "beacon"), [add(5), win]),
      rule("vent", event("collision", "vent"), [lose]),
    ],
  },
  build: [
    ...object(
      "balcony",
      "Blue balcony",
      [2.13, 0.55, -1.17],
      [2.35, 0.22, 1.64],
      "box",
      "#2d80a3",
      "platform",
    ),
    ...object(
      "beacon",
      "Sun beacon",
      [2.99, 1.38, -1.63],
      [0.3, 0.36, 0.3],
      "sphere",
      "#ffbc32",
      "collect",
    ),
    ...object(
      "vent",
      "Overheated vent",
      [-1.26, 0.25, 0.69],
      [0.6, 0.5, 0.6],
      "cylinder",
      "#d34b3f",
    ),
    ...object(
      "stack",
      "Balcony support",
      [2.63, 0.26, -1.44],
      [0.29, 0.52, 0.3],
      "box",
      "#264b61",
    ),
  ],
  cases: [
    scenario(
      "beacon-route",
      platformWin,
      controls,
      { type: "jump" },
      { type: "traverse", waypoints: [{ type: "land", entityId: "balcony" }] },
      pickup("beacon"),
      score(5),
      inputWin(90),
      replay,
    ),
    scenario("vent-hit", platformLoss, outcome("lost"), score(0)),
    scenario("walk-below", platformWalk, outcome("playing"), score(0)),
  ],
  browser: {
    win: {
      trace: platformWin,
      score: 5,
      collected: ["beacon"],
      platform: "balcony",
    },
    loss: { trace: platformLoss, score: 0 },
    premature: { trace: platformWalk, score: 0 },
  },
};

const keyId = "archive-r1-c2";
const lockId = "archive-r2-c3";
const exitId = "archive-r2-c4";
const puzzleWin = [
  segment(14, "up"),
  segment(5),
  segment(14, "down"),
  segment(5),
  segment(34, "right"),
];
const puzzleLoss = [segment(15, "left")];
const puzzleEarly = [segment(42, "right")];
const puzzle = {
  id: "key-door",
  prompt:
    "Build a small archive puzzle game. Win only after the player finds the brass key, unlocks the gate and reaches the vault. A red alarm pad ends the round.",
  game: {
    instructions:
      "Use the arrow keys. Find the key to the north, return to the hall and head east through the gate. Avoid the red alarm pad.",
    spawn: [0, 0.42, 0],
    controller: grid(1.5, "hold"),
    rules: [
      rule("take-key", event("collect", keyId), [
        add(1),
        { type: "set_visibility", entityId: lockId, visible: false },
      ]),
      rule(
        "extract",
        event("collision", exitId),
        [win],
        [condition({ type: "score" }, 1)],
      ),
      rule("alarm", event("collision", "archive-r2-c1"), [lose]),
    ],
  },
  build: [
    {
      type: "build_grid_layout",
      id: "archive",
      label: "Basalt archive",
      origin: [-3, 0, -3],
      cellSize: 1.5,
      rows: ["######", "##K###", "#A.GE#", "######"],
      tiles: [
        {
          key: "#",
          label: "Basalt wall",
          color: "#536478",
          shape: "box",
          behavior: "solid",
          height: 1.2,
          merge: true,
        },
        {
          key: "K",
          label: "Brass key",
          color: "#dfbe58",
          shape: "sphere",
          behavior: "collect",
          height: 0.3,
          elevation: 0.3,
          footprint: 0.3,
        },
        {
          key: "G",
          label: "Locked gate",
          color: "#bd7458",
          shape: "box",
          behavior: "solid",
          height: 1.2,
        },
        {
          key: "E",
          label: "Vault",
          color: "#74dbb2",
          shape: "cylinder",
          behavior: "static",
          height: 0.45,
          footprint: 0.5,
        },
        {
          key: "A",
          label: "Alarm pad",
          color: "#e95642",
          shape: "box",
          behavior: "static",
          height: 0.17,
          footprint: 0.52,
        },
      ],
    },
  ],
  cases: [
    {
      id: "open-the-gate",
      gridRoute: { targets: [keyId, exitId] },
      checks: [
        controls,
        pickup(keyId),
        score(1),
        inputWin(80),
        replay,
        { type: "grid-blocker", entityId: lockId, targetId: exitId },
      ],
    },
    scenario("gate-before-key", puzzleEarly, outcome("playing"), score(0)),
    scenario("alarm", puzzleLoss, outcome("lost"), score(0)),
  ],
  browser: {
    win: { trace: puzzleWin, score: 1, collected: [keyId] },
    loss: { trace: puzzleLoss, score: 0 },
    premature: { trace: puzzleEarly, score: 0, closed: lockId },
  },
};

const survivalWin = [
  segment(24, "jump"),
  segment(72),
  segment(24, "jump"),
  segment(66),
];
const survivalLoss = [segment(180)];
const survival = {
  id: "wave-survival",
  prompt:
    "Build a lighthouse survival game where you must brace the shield to win. Withstand two crests before the shield fails.",
  game: {
    instructions:
      "Space braces the shield for one crest. Press it now, then brace again when the first crest scores. Survive both crests.",
    spawn: [0, 0.42, 2],
    controller: grid(1),
    variables: [{ name: "guarded", initial: 0 }],
    modules: [{ id: "shield", type: "health", version: 1, initial: 2, max: 2 }],
    rules: [
      rule("brace", { type: "input", action: "jump" }, [
        set("guarded", 1),
        tint("lantern", "#6fe1dc"),
      ]),
      rule(
        "unbraced-wave",
        timer(1.45),
        [{ type: "damage", moduleId: "shield", amount: 1 }],
        [variable("guarded", 0)],
      ),
      rule("crest", timer(1.45), [
        set("guarded", 0),
        add(1),
        tint("lantern", "#ffc15d"),
      ]),
      rule("shield-broken", timer(1.45), [lose], [health(0)]),
      rule(
        "all-clear",
        timer(1.45),
        [win, tint("lantern", "#88e779")],
        [condition({ type: "score" }, 2), health(0, "gt")],
      ),
    ],
  },
  build: [
    ...object(
      "tower",
      "Saltstone lighthouse",
      [0, 0.65, 0],
      [0.65, 1.3, 0.65],
      "cylinder",
      "#b9bab5",
    ),
    ...object(
      "lantern",
      "Shield lantern",
      [0, 1.57, 0],
      [0.5, 0.5, 0.5],
      "sphere",
      "#ffc15d",
    ),
    ...object(
      "crest",
      "Breaking wave",
      [0, 0.42, -2],
      [5.3, 0.7, 0.7],
      "box",
      "#3182a6",
    ),
  ],
  cases: [
    scenario(
      "both-crests",
      survivalWin,
      controls,
      moduleState(health(2)),
      score(2),
      inputWin(180),
      replay,
    ),
    scenario(
      "unbraced",
      survivalLoss,
      outcome("lost"),
      score(2),
      moduleState(health(0)),
    ),
  ],
  browser: {
    win: { trace: survivalWin, score: 2, module: ["shield", { value: 2 }] },
    loss: { trace: survivalLoss, score: 2, module: ["shield", { value: 0 }] },
  },
};

const managementWin = [
  segment(13, "left"),
  segment(3),
  segment(13, "right"),
  segment(3),
  segment(13, "right"),
  segment(3),
  segment(13, "left"),
  segment(3),
  segment(18, "up"),
];
const managementLoss = [segment(180), segment(70)];
const managementEarly = [segment(20, "up")];
const management = {
  id: "inventory-management",
  prompt:
    "Build a market logistics game. You must pick up two cargo crates and deliver them to the market to win. Close the shipment after four seconds.",
  game: {
    instructions:
      "Arrow keys move one tile. Pick up the east and west crates, then deliver north to the market before it closes.",
    spawn: [0, 0.42, 0],
    controller: grid(1.2),
    modules: [
      {
        id: "stock",
        type: "inventory",
        version: 1,
        items: [{ id: "crate", initial: 0, capacity: 2 }],
      },
    ],
    rules: [
      rule("open-market", { type: "start" }, [
        { type: "start_countdown", name: "market", seconds: 4 },
      ]),
      ...["east", "west"].map((id) =>
        rule(id, event("collect", id), [
          {
            type: "inventory_change",
            moduleId: "stock",
            itemId: "crate",
            amount: 1,
          },
        ]),
      ),
      rule(
        "ship",
        event("collision", "market"),
        [
          {
            type: "inventory_change",
            moduleId: "stock",
            itemId: "crate",
            amount: -2,
          },
          add(8),
          win,
        ],
        [inventory(2, "gte")],
      ),
      rule("closed", { type: "countdown", name: "market" }, [lose]),
    ],
  },
  build: [
    ...object(
      "east",
      "East cargo crate",
      [1.2, 0.33, 0],
      [0.4, 0.43, 0.4],
      "box",
      "#d58b43",
      "collect",
    ),
    ...object(
      "west",
      "West cargo crate",
      [-1.2, 0.33, 0],
      [0.4, 0.43, 0.4],
      "box",
      "#d58b43",
      "collect",
    ),
    ...object(
      "market",
      "Green market",
      [0, 0.25, -1.2],
      [0.85, 0.46, 0.7],
      "box",
      "#459777",
    ),
  ],
  cases: [
    scenario(
      "ship-two-crates",
      managementWin,
      controls,
      pickup("east"),
      pickup("west"),
      moduleState(inventory(0)),
      score(8),
      inputWin(250),
      replay,
    ),
    scenario(
      "early-delivery",
      managementEarly,
      outcome("playing"),
      score(0),
      moduleState(inventory(0)),
    ),
    scenario("market-closed", managementLoss, outcome("lost"), score(0)),
  ],
  browser: {
    win: {
      trace: managementWin,
      score: 8,
      collected: ["west", "east"],
      module: ["stock", { items: { crate: 0 } }],
    },
    loss: { trace: managementLoss, score: 0 },
    premature: { trace: managementEarly, score: 0 },
  },
};

const fixtures = [platformer, puzzle, survival, management].map((fixture) => {
  const verification = { version: 1, cases: fixture.cases };
  return {
    ...fixture,
    verification,
    commands: [
      ...fixture.build,
      { type: "set_game", game: fixture.game },
      {
        type: "commit_revision",
        message: "Game rules and scene saved.",
        verification,
      },
    ],
  };
});

const code = await build({
  stdin: {
    contents: [
      'export { applyOperation, blankProject, projectSchema } from "./src/lib/protocol";',
      'export { runGameVerification } from "./src/lib/authoring-playtest";',
      'export { missingGameVerificationCoverage } from "./src/lib/game-verification-plan";',
      'export { evaluateGameProgress, gameProgressGoal, progressResultDetail } from "./src/lib/game-progress";',
    ].join("\n"),
    resolveDir: root,
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  logLevel: "warning",
});
const bundleDir = await mkdtemp(join(tmpdir(), "orbsie-game-fixtures-"));
const bundlePath = join(bundleDir, "runtime.mjs");
const app = await (async () => {
  try {
    await writeFile(bundlePath, code.outputFiles[0].contents);
    return await import(pathToFileURL(bundlePath));
  } finally {
    await rm(bundleDir, { recursive: true, force: true });
  }
})();

/**
 * The result card's goal line for a round's expected outcome, as the product
 * words it from the fixture's own goal ("You collected all 1 beacon.",
 * "Final score: 2"): a pattern only where the count comes from a variable the
 * gameplay read does not expose.
 */
function expectedResultDetail(fixture, expected, status) {
  const goal = app.gameProgressGoal(fixture.project);
  if (!goal) return `Final score: ${expected.score}`;
  const won = status === "won";
  const detail = (variables) =>
    app.progressResultDetail(
      app.evaluateGameProgress(goal, {
        score: expected.score,
        collected: expected.collected ?? [],
        ...(variables && { variables }),
      }),
      won,
    );
  if (goal.operand.type !== "variable") return detail();
  const { name, initial } = goal.operand;
  // A won round met the goal: "You collected all 2 crates.", "Crests: 2 / 2".
  if (won && (goal.collects || goal.comparison === "eq"))
    return detail({ [name]: goal.target });
  // Any count, with the goal's own noun and target.
  const escaped = detail({ [name]: initial }).replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
  return new RegExp(
    `^${escaped.replace(
      goal.collects ? /^(You collected )\S+/ : /(: )\S+(?= \/ )/,
      "$1[\\d.]+",
    )}$`,
  );
}

async function verifyRuntime(project, fixture) {
  assert.deepEqual(
    app.missingGameVerificationCoverage(
      project.game,
      fixture.verification,
      fixture.prompt,
    ),
    [],
  );
  const witness = await app.runGameVerification(
    project,
    fixture.verification,
    AbortSignal.timeout(5000),
  );
  assert.equal(
    witness.status,
    "passed",
    JSON.stringify({ id: fixture.id, witness }),
  );
  return witness;
}

const report = {
  evidence: "deterministic fixtures",
  providerCalls: 0,
  games: [],
};
for (const [index, fixture] of fixtures.entries()) {
  let project = {
    ...app.blankProject(),
    id: `00000000-0000-4000-8000-00000000000${index}`,
    seed: 403 + index,
    title: fixture.id,
  };
  let cursor = { runId: fixture.id, sequence: 0, seen: new Set() };
  for (const command of fixture.commands) {
    const sequence = cursor.sequence + 1;
    ({ project, cursor } = app.applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        baseRevision: project.revision,
        runId: cursor.runId,
        operationId: `op-${sequence}`,
        sequence,
        command,
      },
      cursor,
    ));
  }
  project = app.projectSchema.parse(project);
  fixture.project = project;
  const witness = await verifyRuntime(project, fixture);
  const reloaded = app.projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(await verifyRuntime(reloaded, fixture), witness);
  report.games.push({
    id: fixture.id,
    prompt: fixture.prompt,
    projectId: project.id,
    revision: project.revision,
    seed: project.seed,
    digest: witness.digest,
    verification: witness.cases,
    serializedReplayMatched: true,
    resultDetail: Object.fromEntries(
      [
        ["won", fixture.browser.win],
        ["lost", fixture.browser.loss],
      ].map(([status, expected]) => [
        status,
        String(expectedResultDetail(fixture, expected, status)),
      ]),
    ),
  });
  if (fixture.id === survival.id) {
    const harder = app.projectSchema.parse({
      ...project,
      revision: project.revision + 1,
      game: {
        ...project.game,
        modules: [{ ...project.game.modules[0], initial: 1 }],
      },
    });
    const harderPlan = {
      version: 1,
      cases: [
        scenario(
          "single-shield",
          [segment(24, "jump"), segment(157)],
          outcome("lost"),
          moduleState(health(0)),
          score(2),
          replay,
        ),
        scenario(
          "both-crests",
          survivalWin,
          inputWin(180),
          moduleState(health(1)),
          score(2),
          replay,
        ),
      ],
    };
    const tuned = await app.runGameVerification(
      harder,
      harderPlan,
      AbortSignal.timeout(5000),
    );
    assert.equal(tuned.status, "passed", JSON.stringify(tuned));
    report.games.at(-1).difficulty = {
      shield: [2, 1],
      verification: tuned.cases,
    };
  }
}

const output = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const printReport = async () => {
  const json = JSON.stringify(report, null, 2) + "\n";
  if (output) await writeFile(output, json);
  console.log(json);
};

if (process.argv.includes("--fixture-only")) {
  await printReport();
  process.exit(0);
}

const editor = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3197");
assert(
  ["127.0.0.1", "localhost", "[::1]"].includes(editor.hostname),
  "TEST_URL must use localhost.",
);
const keys = {
  jump: "Space",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
};
const read = (page) => page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.());
async function browserContext() {
  const browser = await chromium.launch({
    args: ["--disable-gpu"],
  });
  const errors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 820 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.addInitScript(() => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        if (["webgl", "webgl2", "experimental-webgl"].includes(kind))
          return null;
        return getContext.call(this, kind, ...args);
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.setDefaultNavigationTimeout(30_000);
    page.on("pageerror", (error) => {
      if (
        error.message !== "THREE.WebGLRenderer: Error creating WebGL context."
      )
        errors.push(error.message);
    });
    await page.clock.install();
    return { browser, context, page, errors };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function playTrace(page, trace) {
  let held = [];
  for (const next of trace) {
    for (const key of held)
      if (!next.held.includes(key)) await page.keyboard.up(keys[key]);
    for (const key of next.held)
      if (!held.includes(key)) await page.keyboard.down(keys[key]);
    held = next.held;
    await page.clock.runFor(Math.round((next.frames * 1000) / 60));
  }
  for (const key of held) await page.keyboard.up(keys[key]);
  await page.clock.runFor(35);
}

async function resetRound(page, editorMode, expectedSpawn) {
  const previous = await read(page);
  const name =
    previous.status === "playing"
      ? editorMode
        ? "Restart game"
        : /Restart$/
      : "Play again";
  await page.getByRole("button", { name, exact: true }).click({ force: true });
  await page.clock.runFor(80);
  const state = await read(page);
  assert(
    state.sessionGeneration > previous.sessionGeneration ||
      state.reset > previous.reset,
  );
  assert.equal(state.status, "playing");
  assert.equal(state.gameScore, 0);
  assert.deepEqual(state.collected, []);
  assert(
    Math.hypot(
      ...state.player.position.map(
        (value, axis) => value - expectedSpawn[axis],
      ),
    ) < 0.05,
  );
  return {
    score: state.gameScore,
    collected: state.collected,
    modules: state.modules,
  };
}

async function verifyBrowserRounds(page, fixture, editorMode) {
  const view = fixture.browser;
  const test = async (expected, status) => {
    await playTrace(page, expected.trace);
    const state = await read(page);
    assert.equal(
      state.status,
      status,
      `${fixture.id} ${editorMode ? "editor" : "archive"}: ${JSON.stringify({
        status: state.status,
        position: state.player.position,
        collected: state.collected,
        score: state.gameScore,
        modules: state.modules,
        renderer: state.renderer,
      })}`,
    );
    assert.equal(state.gameScore, expected.score);
    assert.deepEqual(state.collected, expected.collected ?? []);
    if (expected.module) {
      const [name, values] = expected.module;
      for (const [key, value] of Object.entries(values))
        assert.deepEqual(state.modules?.[name]?.[key], value);
    }
    if (expected.platform)
      assert(state.platformContacts.includes(expected.platform));
    if (expected.closed) {
      assert(state.entities.some(({ id }) => id === expected.closed));
      assert.equal(state.player.position[0], fixture.game.spawn[0]);
    }
    if (status !== "playing") {
      // The card reports the goal's progress when the game has one
      // ("You collected all 3 keys."), else the score.
      await expect(
        page.locator(
          editorMode ? "#play-result-detail" : "#player-result-detail",
        ),
      ).toHaveText(expectedResultDetail(fixture, expected, status));
    }
    return {
      status,
      score: state.gameScore,
      collected: state.collected,
      modules: state.modules,
    };
  };

  await expect
    .poll(async () => (await read(page))?.status, { timeout: 20_000 })
    .toBe("playing");
  assert.equal((await read(page)).renderer, "software");
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 500);
  const start = await resetRound(page, editorMode, fixture.game.spawn);
  let premature;
  if (view.premature) {
    premature = await test(view.premature, "playing");
    assert.deepEqual(
      await resetRound(page, editorMode, fixture.game.spawn),
      start,
    );
  }
  const win = await test(view.win, "won");
  assert.deepEqual(
    await resetRound(page, editorMode, fixture.game.spawn),
    start,
  );
  const repeat = await test(view.win, "won");
  assert.deepEqual(win, repeat);
  assert.deepEqual(
    await resetRound(page, editorMode, fixture.game.spawn),
    start,
  );
  const loss = await test(view.loss, "lost");
  assert.deepEqual(
    await resetRound(page, editorMode, fixture.game.spawn),
    start,
  );
  await page.clock.resume();
  return {
    ...(premature && { premature }),
    win,
    replay: repeat,
    loss,
    restart: start,
  };
}

async function verifyEditor(fixture) {
  const { browser, context, page, errors } = await browserContext();
  let requests = 0;
  try {
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== editor.origin) return route.abort();
      if (url.pathname === "/api/config")
        return route.fulfill({
          json: { accounts: false, groundedAuthoringProgress: true },
        });
      if (url.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, limit: 10, remaining: 10 },
        });
      if (url.pathname === "/api/generate") {
        requests++;
        assert.equal(route.request().postDataJSON().prompt, fixture.prompt);
        return route.fulfill({
          contentType: "application/x-ndjson",
          body:
            fixture.commands
              .map((command) => JSON.stringify(command))
              .join("\n") + "\n",
        });
      }
      if (url.pathname.startsWith("/api/generate/")) return route.abort();
      return route.continue();
    });
    await page.goto(editor.origin);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible({ timeout: 25_000 });
    await page.locator("#prompt").fill(fixture.prompt);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(
      page.getByRole("status", { name: "Latest creation update" }),
    ).toContainText("Game saved. Verified", { timeout: 25_000 });
    const saved = app.projectSchema.parse(
      (await storageSnapshot(page)).project,
    );
    const savedWitness = await verifyRuntime(saved, fixture);
    const play = page.getByRole("button", { name: "Play", exact: true });
    await page.reload();
    await expect(play).toBeVisible({ timeout: 20_000 });
    assert.deepEqual(
      app.projectSchema.parse((await storageSnapshot(page)).project),
      saved,
    );
    await play.click();
    // Play opens the objectives briefly. A player's own toggle keeps them
    // open, so close them first if they are open, then open them.
    const objectives = page.getByText("Objectives", { exact: true });
    const panel = page.locator("details").filter({ has: objectives });
    if (await panel.evaluate((element) => element.open))
      await objectives.click();
    await objectives.click();
    await expect(panel).toHaveJSProperty("open", true);
    await expect(
      page.getByText(fixture.game.instructions, { exact: true }),
    ).toBeVisible();
    const rounds = await verifyBrowserRounds(page, fixture, true);

    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const files = unzipSync(await readFile(await (await pending).path()));
    const archived = app.projectSchema.parse(
      JSON.parse(strFromU8(files["project.json"])),
    );
    assert.equal(archived.id, saved.id);
    assert.equal(archived.revision, saved.revision);
    assert.equal(archived.seed, saved.seed);
    assert.deepEqual(await verifyRuntime(archived, fixture), savedWitness);
    assert.equal(requests, 1);
    assert.deepEqual(errors, []);
    return {
      files,
      rounds,
      requests,
      projectId: saved.id,
      revision: saved.revision,
      seed: saved.seed,
      exportDigest: savedWitness.digest,
    };
  } finally {
    await browser.close();
  }
}

async function verifyArchive(fixture, files) {
  const types = {
    html: "text/html",
    js: "text/javascript",
    css: "text/css",
    json: "application/json",
  };
  const server = createServer((request, response) => {
    const file =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    if (!Object.hasOwn(files, file)) return response.writeHead(404).end();
    response.setHeader(
      "Content-Type",
      types[file.split(".").pop()] ?? "application/octet-stream",
    );
    response.end(files[file]);
  });
  const external = [];
  const { browser, context, page, errors } = await browserContext();
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin || url.protocol === "data:")
        return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    await page.goto(origin);
    await expect(page.locator("main[data-ready=true]")).toBeVisible({
      timeout: 20_000,
    });
    // The export opens on its start card; Play starts the game.
    await startStandalonePlay(page);
    await expect(
      page.getByText(fixture.game.instructions, { exact: true }),
    ).toBeVisible();
    const rounds = await verifyBrowserRounds(page, fixture, false);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    return rounds;
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

try {
  for (const [index, fixture] of fixtures.entries()) {
    const { files, rounds, ...identity } = await verifyEditor(fixture);
    const archivedRounds = await verifyArchive(fixture, files);
    assert.deepEqual(archivedRounds, rounds);
    report.games[index].browser = {
      ...identity,
      renderer: "Canvas2D",
      editor: rounds,
      offlinePlayer: archivedRounds,
    };
  }
  report.browserPassed = true;
} catch (error) {
  report.browserPassed = false;
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await printReport();
}
