#!/usr/bin/env node
/**
 * Default-world look metrics on a running Orbsie build (prefer `next start`).
 *
 * Scripted fixture generation only: /api/generate is answered by a local
 * NDJSON transport and every other generation, publishing, provider and
 * non-loopback request is aborted, so no model inference can happen.
 *
 * Usage: TEST_URL=http://127.0.0.1:3621 node scripts/verify-look-metrics.mjs NEW_EVIDENCE_DIRECTORY
 *   LOOK_ONLY=default,garden,themes,selection,reduced,shadows,continuity,bridge,wide,marks  (sections)
 *   LOOK_ONLY=outskirts  (opt-in: record night, dark-ground and single-object captures)
 *   LOOK_DEFAULT_THEME=fern-archipelago  (pin the landing theme for default and garden)
 *   LOOK_THEMES=ice-fractures,candy-strata  (themes for continuity and themes)
 *   LOOK_VIEWPORTS=desktop,mobile
 *   LOOK_RENDERER=gpu|swiftshader       (gpu uses the host GPU through ANGLE/Vulkan)
 *   LOOK_RECORD_ONLY=1                  (record a baseline without asserting)
 *
 * The page opts in to a renderer probe by defining window.__orbsieLookProbe
 * before the app boots; normal sessions never expose it.
 *
 * The marks section loads catalog models: start the server with
 * BETTER_AUTH_URL set to TEST_URL's origin so catalog playback accepts the
 * page.
 */
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3621").origin;
const out = process.argv[2];
if (!out)
  throw Error(
    "Usage: node scripts/verify-look-metrics.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(out, { recursive: true });
const sections = new Set(
  (
    process.env.LOOK_ONLY ??
    "default,garden,themes,selection,reduced,shadows,continuity,bridge,wide,marks"
  ).split(","),
);
const viewportNames = (process.env.LOOK_VIEWPORTS ?? "desktop,mobile").split(
  ",",
);
const recordOnly = process.env.LOOK_RECORD_ONLY === "1";
const gpu = (process.env.LOOK_RENDERER ?? "gpu") === "gpu";

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const GARDEN = "A garden whose flowers open when clicked";
const THEMES = [
  "fern-archipelago",
  "deep-sea-currents",
  "ice-fractures",
  "desert-canyons",
  "molten-cracks",
  "lunar-impact",
  "neon-circuitry",
  "candy-strata",
  "ringed-gas-giant",
  "crystal-geode",
];
const THRESHOLDS = {
  luminanceStd: 0.1,
  seedContrast: 0.25,
  /** Every landing theme, pale ones included (the themes section). */
  themeSeedContrast: 0.3,
  selectionCoverage: 0.02,
  bridgeCoverage: 0.6,
  shadowParity: 0.1,
  continuityDeltaE: 10,
  environmentFrameDeltaE: 5,
  /** Share of the horizon colour in the ground beside any object. */
  groundHazeUnderContent: 0.2,
};

// ---------------------------------------------------------------- fixtures --
const bundled = await build({
  stdin: {
    contents: `
      export { fixtureCommands, fixtureEntities } from "./src/lib/fixtures";
      export { LANDING_ORB_THEMES } from "./src/lib/landing-orb-themes";
      export { landingOrbArt } from "./src/lib/landing-orb-art";
    `,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  alias: { "@": "./src" },
});
const fixtures = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
);
const procedural = (id, label, kind, position, color, scale = [1, 1, 1]) => ({
  id,
  label,
  position,
  color,
  scale,
  geometry: { kind, detail: "refined" },
  behavior: { type: "static" },
  stage: "ready",
});
const reserve = (entity) => ({
  type: "reserve_entity",
  entity: { ...entity, geometry: undefined, stage: "seed" },
});
const commit = (message) => ({ type: "commit_revision", message });
const ENVIRONMENT_CHANGE = {
  type: "set_environment",
  sky: "#f3e3c7",
  ground: "#d39b5c",
};

/** Scenario scripts; `{ gate }` entries wait for the test to release them. */
function scenario(prompt) {
  if (prompt.startsWith("look:shadows")) {
    const near = procedural("near", "Near tree", "tree", [0, 0, 0], "#c98f5c");
    const far = procedural("far", "Far tree", "tree", [40, 0, 0], "#c98f5c");
    return [
      reserve(near),
      { type: "set_geometry", id: near.id, geometry: near.geometry },
      reserve(far),
      { type: "set_geometry", id: far.id, geometry: far.geometry },
      commit("Two trees for the shadow check."),
    ];
  }
  if (prompt.startsWith("look:wide")) {
    // A 90 m row of trees receding from the default camera heading (the
    // camera sits on the +Z side looking toward -Z), staggered in x so
    // they do not hide one another.
    const trees = [
      [0, 4],
      [-7, -14],
      [7, -32],
      [-9, -50],
      [9, -68],
      [-11, -86],
    ].map(([x, z], i) =>
      procedural(
        `wide-${i}`,
        `Row tree ${i + 1}`,
        "tree",
        [x, 0, z],
        "#5f8f4e",
        [1.6, 1.8, 1.6],
      ),
    );
    return [
      ...trees.flatMap((tree) => [
        reserve(tree),
        { type: "set_geometry", id: tree.id, geometry: tree.geometry },
      ]),
      commit("A long row of trees."),
    ];
  }
  if (prompt.startsWith("look:bridge")) {
    const tree = procedural(
      "bridge",
      "Bridge tree",
      "tree",
      [0, 0, 0],
      "#6d9d58",
      [1.6, 1.6, 1.6],
    );
    return [
      { gate: "reserve" },
      reserve(tree),
      { gate: "coarse" },
      {
        type: "set_geometry",
        id: tree.id,
        geometry: { kind: "tree", detail: "coarse" },
      },
      { gate: "refined" },
      { type: "set_geometry", id: tree.id, geometry: tree.geometry },
      { gate: "mushroom" },
      {
        type: "set_geometry",
        id: tree.id,
        geometry: { kind: "mushroom", detail: "refined" },
      },
      { gate: "commit" },
      commit("A tree that became a mushroom."),
    ];
  }
  if (prompt.startsWith("look:environment")) {
    const rock = procedural("rock", "Pebbles", "rock", [3, 0, 2], "#bed0bc");
    return [
      { gate: "start" },
      reserve(rock),
      { type: "set_geometry", id: rock.id, geometry: rock.geometry },
      { gate: "environment" },
      ENVIRONMENT_CHANGE,
      { gate: "commit" },
      commit("The ground turned to warm sand."),
    ];
  }
  if (prompt.startsWith("look:marks")) return marksScenario();
  if (prompt.startsWith("look:outskirts")) return outskirtsScenario(prompt);
  return [...fixtures.fixtureCommands(prompt.toLowerCase().includes("garden"))];
}

/**
 * Ground marks on a 113-entity world: a 40 m island base, a cloud and a lamp
 * high above the ground (held as seeds at the "seeds" gate), three crystals
 * and a multi-part flower to collect, six copies of one catalog tree (an
 * instanced batch) and a 10 x 10 grid of trees. The collectibles and catalog
 * copies form before the grid, so residency keeps them as full formations.
 */
function marksScenario() {
  const collect = { type: "collect" };
  const slab = procedural(
    "slab",
    "Island base",
    "platform",
    [0, 0, 30],
    "#c8b27a",
    [40, 1, 40],
  );
  const cloud = procedural(
    "cloud",
    "Cloud",
    "rock",
    [0, 10, -12],
    "#ffffff",
    [4, 1.5, 3],
  );
  const lamp = procedural(
    "lamp",
    "High lamp",
    "crystal",
    [8, 6, -12],
    "#ffd27a",
    [0.5, 0.8, 0.5],
  );
  const grid = Array.from({ length: 100 }, (_, i) =>
    procedural(
      `grid-${i}`,
      `Grid tree ${i + 1}`,
      "tree",
      [((i % 10) - 4.5) * 4, 0, (Math.floor(i / 10) - 4.5) * 4 - 40],
      "#5f8f4e",
      [0.7, 0.8, 0.7],
    ),
  );
  const batch = Array.from({ length: 6 }, (_, i) => ({
    ...procedural(`batch-${i}`, `Batch tree ${i + 1}`, "tree", [
      -15 + i * 6,
      0,
      -8,
    ]),
    color: "#ffffff",
    // CatalogStaticBatch only draws copies without a behaviour.
    behavior: undefined,
    geometry: {
      kind: "asset",
      assetId: "kenney.nature.tree-default",
      detail: "refined",
    },
  }));
  const gems = [0, 1, 2].map((i) => ({
    ...procedural(
      `gem-${i}`,
      `Gem ${i + 1}`,
      "crystal",
      [-6 + i * 6, 0.8, -2],
      "#a1f0d7",
      [0.6, 0.6, 0.6],
    ),
    behavior: collect,
  }));
  const bloom = {
    ...procedural("bloom", "Pink flower", "flower", [6, 0, 2], "#f4c2c2"),
    behavior: collect,
  };
  const build = (entity) => [
    reserve(entity),
    { type: "set_geometry", id: entity.id, geometry: entity.geometry },
  ];
  return [
    reserve(slab),
    reserve(cloud),
    reserve(lamp),
    { gate: "seeds" },
    ...[slab, cloud, lamp].map((entity) => ({
      type: "set_geometry",
      id: entity.id,
      geometry: entity.geometry,
    })),
    ...[...gems, bloom, ...batch, ...grid].flatMap(build),
    commit("A field of marks."),
  ];
}

/** Worlds where the sunlit pool around the content must stay gentle. */
function outskirtsScenario(prompt) {
  const environment = prompt.includes("night")
    ? { sky: "#121a2c", ground: "#3d5a3a" }
    : prompt.includes("basalt")
      ? { sky: "#dceee9", ground: "#3a2f2c" }
      : undefined;
  const entities = prompt.includes("single")
    ? [procedural("solo", "Lone tree", "tree", [0, 0, 0], "#6d9d58")]
    : [
        procedural("tree", "Tree", "tree", [-3, 0, 1], "#6d9d58"),
        procedural("rock", "Rock", "rock", [2, 0, 2], "#9aa39a"),
        procedural(
          "pond",
          "Pond",
          "pond",
          [0, 0.04, -3],
          "#5aa7c0",
          [1.6, 1, 1.2],
        ),
        {
          ...procedural("gem", "Gem", "crystal", [3, 0.8, -1], "#a1f0d7"),
          behavior: { type: "collect" },
        },
      ];
  return [
    ...(environment ? [{ type: "set_environment", ...environment }] : []),
    ...entities.flatMap((entity) => [
      reserve(entity),
      { type: "set_geometry", id: entity.id, geometry: entity.geometry },
    ]),
    commit("The outskirts are ready."),
  ];
}

const gates = new Map();
function gate(name) {
  let entry = gates.get(name);
  if (!entry) {
    let release;
    const promise = new Promise((resolve) => (release = resolve));
    entry = { promise, release };
    gates.set(name, entry);
  }
  return entry;
}
const release = (name) => gate(name).release();
const resetGates = () => gates.clear();

const transport = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const { prompt } = JSON.parse(body);
  // The 117-entity marks world streams faster than a model would.
  const pace = String(prompt).startsWith("look:marks") ? 0.1 : 1;
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Cache-Control": "no-store",
  });
  for (const command of scenario(String(prompt))) {
    if (response.destroyed) break;
    if (command.gate) {
      await gate(command.gate).promise;
      continue;
    }
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        (command.type === "reserve_entity" ? 170 : 240) * pace,
      ),
    );
    response.write(JSON.stringify(command) + "\n");
  }
  response.end();
});
await new Promise((resolve) => transport.listen(0, "127.0.0.1", resolve));
const transportUrl = `http://127.0.0.1:${transport.address().port}/api/generate`;

// ------------------------------------------------------------------ colour --
const linear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
function toLab([r, g, b]) {
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) =>
    t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
/** CIEDE2000 colour difference between two sRGB byte triples. */
function deltaE(a, b) {
  const [L1, a1, b1] = toLab(a);
  const [L2, a2, b2] = toLab(b);
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const ap1 = a1 * (1 + G);
  const ap2 = a2 * (1 + G);
  const Cp1 = Math.hypot(ap1, b1);
  const Cp2 = Math.hypot(ap2, b2);
  const hp = (x, y) => {
    const h = Math.atan2(y, x) / rad;
    return h < 0 ? h + 360 : h;
  };
  const hp1 = hp(ap1, b1);
  const hp2 = hp(ap2, b2);
  const dL = L2 - L1;
  const dC = Cp2 - Cp1;
  let dh = hp2 - hp1;
  if (Cp1 * Cp2 === 0) dh = 0;
  else if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin((dh * rad) / 2);
  const Lm = (L1 + L2) / 2;
  const Cpm = (Cp1 + Cp2) / 2;
  let hm = hp1 + hp2;
  if (Cp1 * Cp2 !== 0)
    hm =
      Math.abs(hp1 - hp2) > 180
        ? (hp1 + hp2 + (hp1 + hp2 < 360 ? 360 : -360)) / 2
        : (hp1 + hp2) / 2;
  const T =
    1 -
    0.17 * Math.cos((hm - 30) * rad) +
    0.24 * Math.cos(2 * hm * rad) +
    0.32 * Math.cos((3 * hm + 6) * rad) -
    0.2 * Math.cos((4 * hm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const Sc = 1 + 0.045 * Cpm;
  const Sh = 1 + 0.015 * Cpm * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt(
    (dL / Sl) ** 2 +
      (dC / Sc) ** 2 +
      (dH / Sh) ** 2 +
      Rt * (dC / Sc) * (dH / Sh),
  );
}
const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

// ------------------------------------------------------------------ images --
async function decode(png) {
  const { data, info } = await sharp(png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
function rectPixels(image, rect, scale, visit) {
  const x0 = Math.max(0, Math.floor(rect.left * scale));
  const x1 = Math.min(image.width, Math.ceil(rect.right * scale));
  const y0 = Math.max(0, Math.floor(rect.top * scale));
  const y1 = Math.min(image.height, Math.ceil(rect.bottom * scale));
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const o = (y * image.width + x) * 4;
      visit(image.data[o], image.data[o + 1], image.data[o + 2], x, y, o);
    }
}
function lumaStats(image, rect, scale) {
  const values = [];
  rectPixels(image, rect, scale, (r, g, b) => values.push(luma(r, g, b)));
  values.sort((a, b) => a - b);
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const std = Math.sqrt(
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length,
  );
  const q = (p) => values[Math.floor(p * (values.length - 1))];
  return {
    pixels: values.length,
    mean: +mean.toFixed(4),
    std: +std.toFixed(4),
    p5: +q(0.05).toFixed(3),
    p50: +q(0.5).toFixed(3),
    p95: +q(0.95).toFixed(3),
  };
}
function medianColor(image, rect, scale) {
  const channels = [[], [], []];
  rectPixels(image, rect, scale, (r, g, b) => {
    channels[0].push(r);
    channels[1].push(g);
    channels[2].push(b);
  });
  return channels.map((values) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)] ?? 0;
  });
}

// ------------------------------------------------------------------ browser --
const browser = await chromium.launch({
  headless: true,
  args: gpu
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
      ]
    : [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});
const report = {
  origin,
  renderer: gpu ? "gpu" : "swiftshader",
  recordOnly,
  checkedAt: new Date().toISOString(),
  thresholds: THRESHOLDS,
  externalRequests: [],
  blockedRequests: [],
  generationRequests: 0,
  checks: {},
  failures: [],
};
const BLOCK = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/publish/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/waitlist/,
  /^\/api\/auth\/sign-/,
];
const BLOCK_WRITES = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];

function check(name, passed, details) {
  report.checks[name] = { passed, ...details };
  if (!passed) report.failures.push(name);
  console.log(`${passed ? "PASS" : "FAIL"} ${name} ${JSON.stringify(details)}`);
}

async function open(viewportName, { reducedMotion = false, theme } = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
    ...VIEWPORTS[viewportName],
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (url.protocol === "http:" || url.protocol === "https:") {
        report.externalRequests.push(url.origin);
        return route.abort();
      }
      return route.fallback();
    }
    if (url.pathname === "/api/generate") {
      report.generationRequests++;
      return route.continue({ url: transportUrl });
    }
    if (url.pathname === "/api/trial")
      return route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } });
    if (
      BLOCK.some((pattern) => pattern.test(url.pathname)) ||
      (!["GET", "HEAD"].includes(request.method()) &&
        BLOCK_WRITES.some((pattern) => pattern.test(url.pathname)))
    ) {
      report.blockedRequests.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    }
    return route.fallback();
  });
  await context.addInitScript(
    (forced) => {
      window.__orbsieLookProbe = {};
      if (forced) {
        // The app avoids repeating the previous session theme and draws the
        // rest uniformly: store a neighbour as previous, and answer the one
        // draw that follows reading it with the slot of the wanted theme.
        const key = "orbsie.landing-orb-theme";
        try {
          sessionStorage.setItem(key, forced.previous);
        } catch {}
        let armed = false;
        const getItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function (name) {
          if (name === key) armed = true;
          return getItem.call(this, name);
        };
        const random = Math.random;
        Math.random = () => {
          if (!armed) return random();
          armed = false;
          return forced.draw;
        };
      }
      const frames = (window.__lookFrames = {
        times: new Float64Array(1 << 16),
        count: 0,
      });
      const loop = (time) => {
        if (frames.count < frames.times.length)
          frames.times[frames.count++] = time;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    },
    theme ? forcedTheme(theme) : null,
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 300)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text().slice(0, 300));
  });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90000 });
  await page.waitForFunction(() => window.__orbsieLookProbe?.webgl, null, {
    timeout: 30000,
  });
  return { context, page, errors };
}

function forcedTheme(id) {
  const wanted = THEMES.indexOf(id);
  const previous = (wanted + 1) % THEMES.length;
  const slot = wanted < previous ? wanted : wanted - 1;
  return {
    previous: THEMES[previous],
    draw: (slot + 0.5) / (THEMES.length - 1),
  };
}

/** rAF interval statistics between two performance.now() marks. */
async function frameStats(page, from, to) {
  const times = await page.evaluate(
    ([a, b]) => {
      const f = window.__lookFrames;
      const out = [];
      for (let i = 0; i < f.count; i++)
        if (f.times[i] >= a && f.times[i] <= b) out.push(f.times[i]);
      return out;
    },
    [from, to],
  );
  const intervals = times
    .slice(1)
    .map((t, i) => t - times[i])
    .sort((a, b) => a - b);
  if (!intervals.length) return null;
  const q = (p) => intervals[Math.floor(p * (intervals.length - 1))];
  return {
    frames: intervals.length,
    fps: +(
      1000 /
      (intervals.reduce((s, v) => s + v, 0) / intervals.length)
    ).toFixed(1),
    p50: +q(0.5).toFixed(2),
    p95: +q(0.95).toFixed(2),
    over20ms: intervals.filter((v) => v > 20).length,
  };
}
const now = (page) => page.evaluate(() => performance.now());

/** Stop scene time; frames keep rendering with zero delta. */
const freeze = (page) =>
  page.evaluate(async () => {
    const { clock } = window.__orbsieLookProbe.webgl.three();
    clock.getDelta = () => 0;
    for (let i = 0; i < 3; i++)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  });
const thaw = (page) =>
  page.evaluate(() => {
    const { clock } = window.__orbsieLookProbe.webgl.three();
    delete clock.getDelta;
    clock.oldTime = performance.now();
  });
/** Advance scene time by exactly one 60 fps frame and wait for its draw. */
const step = (page, seconds = 1 / 60) =>
  page.evaluate(async (dt) => {
    const { clock } = window.__orbsieLookProbe.webgl.three();
    let pending = true;
    clock.getDelta = () => {
      if (!pending) return 0;
      pending = false;
      return dt;
    };
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    clock.getDelta = () => 0;
  }, seconds);

/** Largest canvas rectangle free of editor overlays, in CSS pixels. */
const sceneRegion = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector(
      ".gameplay-region canvas, main.app canvas",
    );
    const c = canvas.getBoundingClientRect();
    const usable = {
      left: Math.max(0, c.left),
      top: Math.max(0, c.top),
      right: Math.min(innerWidth, c.right),
      bottom: Math.min(innerHeight, c.bottom),
    };
    const overlays = [
      ...document.querySelectorAll(
        ".chat-panel, .world-navigation-controls, .editor-camera-controls, .workspace-heading, .play-toolbar, .topbar > *, .toast, .sheet-handle, .touch-controls, .keyboard-hint, .game-hud, .scene-caption",
      ),
    ]
      .map((element) => element.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({
        left: Math.max(usable.left, r.left - 8),
        right: Math.min(usable.right, r.right + 8),
        top: Math.max(usable.top, r.top - 8),
        bottom: Math.min(usable.bottom, r.bottom + 8),
      }))
      .filter((r) => r.left < r.right && r.top < r.bottom);
    const xs = new Set([usable.left, usable.right]);
    const ys = new Set([usable.top, usable.bottom]);
    for (const r of overlays) {
      xs.add(r.left).add(r.right);
      ys.add(r.top).add(r.bottom);
    }
    const hits = (a, b) =>
      a.left < b.right &&
      b.left < a.right &&
      a.top < b.bottom &&
      b.top < a.bottom;
    let best;
    let bestArea = 0;
    for (const left of xs)
      for (const right of xs) {
        if (right <= left) continue;
        for (const top of ys)
          for (const bottom of ys) {
            const area = (right - left) * (bottom - top);
            if (area <= bestArea) continue;
            const candidate = { left, right, top, bottom };
            if (overlays.some((r) => hits(candidate, r))) continue;
            best = candidate;
            bestArea = area;
          }
      }
    return best;
  });

/** Projected screen rectangles of entity meshes, keyed by entity id. */
const entityRects = (page, ids) =>
  page.evaluate((wanted) => {
    const probe = window.__orbsieLookProbe.webgl;
    const { scene, camera, gl } = probe.three();
    const stages = new Map(
      probe.project().entities.map((entity) => [entity.id, entity.stage]),
    );
    const canvas = gl.domElement.getBoundingClientRect();
    const out = {};
    scene.traverse((object) => {
      const id = object.userData?.orbsieEntityId;
      if (!id || (wanted && !wanted.includes(id)) || !object.visible) return;
      const box = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
      const seed = stages.get(id) !== "ready";
      let shell = false;
      object.updateWorldMatrix(true, true);
      object.traverse((child) => {
        if (child.name === "formation-glow" && child.visible) shell = true;
        if (
          !child.geometry ||
          !child.visible ||
          child.name === "formation-glow"
        )
          return;
        if (child.type !== "Mesh" && child.type !== "Points") return;
        // Selection marks and ground decals (a seed's contact shadow, a
        // collectible's glow ring) lie on the ground, not on the object.
        if (
          child.name.startsWith("formation-selection") ||
          child.name.startsWith("formation-ground")
        )
          return;
        child.geometry.computeBoundingBox?.();
        const b = child.geometry.boundingBox;
        if (!b) return;
        for (let i = 0; i < 8; i++) {
          const corner = b.min.clone();
          corner.set(
            i & 1 ? b.max.x : b.min.x,
            i & 2 ? b.max.y : b.min.y,
            i & 4 ? b.max.z : b.min.z,
          );
          corner.applyMatrix4(child.matrixWorld).project(camera);
          if (corner.z > 1) continue;
          const x = canvas.left + ((corner.x + 1) / 2) * canvas.width;
          const y = canvas.top + ((1 - corner.y) / 2) * canvas.height;
          box.min[0] = Math.min(box.min[0], x);
          box.min[1] = Math.min(box.min[1], y);
          box.max[0] = Math.max(box.max[0], x);
          box.max[1] = Math.max(box.max[1], y);
        }
      });
      if (!Number.isFinite(box.min[0])) return;
      out[id] = {
        left: box.min[0],
        top: box.min[1],
        right: box.max[0],
        bottom: box.max[1],
        seedLike: seed,
        shell,
      };
    });
    return out;
  }, ids ?? null);

async function waitSettled(page) {
  await page.waitForFunction(() => {
    const probe = window.__orbsieLookProbe?.webgl;
    const snapshot = probe?.transition.snapshot;
    return (
      snapshot &&
      snapshot.target === 1 &&
      snapshot.settled &&
      snapshot.progress >= 1
    );
  });
}

async function submit(page, prompt, viewportName) {
  const input = page.locator("#prompt");
  await input.click();
  await input.fill(prompt);
  const create = page.getByRole("button", { name: "Create", exact: true });
  if (viewportName === "mobile") await create.tap();
  else await create.click();
  return Date.now();
}

async function waitComplete(page, text) {
  await page
    .getByText(text, { exact: false })
    .first()
    .waitFor({ timeout: 90000 });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 30000 })
    .catch(() => {});
}

async function screenshot(page, name) {
  const png = await page.screenshot({ path: join(out, `${name}.png`) });
  return decode(png);
}

const scaleOf = (page) => page.evaluate(() => devicePixelRatio);
const programCount = (page) =>
  page.evaluate(
    () =>
      window.__orbsieLookProbe.webgl.three().gl.info.programs?.length ?? null,
  );

// ---------------------------------------------------------------- sections --
/**
 * Seed legibility 3-5 s after submit, sampled on frozen frames: mean
 * luminance contrast between each seed's core and the ground around it.
 */
async function seedContrast(page, submittedAt, scale, name) {
  const seedSamples = [];
  for (const at of [3000, 3500, 4000, 4500, 5000]) {
    const wait = at - (Date.now() - submittedAt);
    if (wait > 0) await page.waitForTimeout(wait);
    await freeze(page);
    const rects = await entityRects(page);
    const image = await screenshot(page, `${name}-${at}`);
    await thaw(page);
    const seeds = Object.entries(rects).filter(([, r]) => r.seedLike);
    for (const [id, r] of seeds) {
      const w = r.right - r.left;
      const h = r.bottom - r.top;
      if (w < 4 || h < 4) continue;
      const cx = (r.left + r.right) / 2;
      const cy = (r.top + r.bottom) / 2;
      const core = {
        left: cx - w * 0.2,
        right: cx + w * 0.2,
        top: cy - h * 0.2,
        bottom: cy + h * 0.2,
      };
      const coreLuma = lumaStats(image, core, scale).mean;
      // Ground ring: a band just outside the object's projected bounds,
      // excluding pixels covered by any other entity.
      const others = Object.values(rects);
      const ring = [];
      const outer = {
        left: r.left - w * 0.6,
        right: r.right + w * 0.6,
        top: r.top - h * 0.3,
        bottom: r.bottom + h * 0.6,
      };
      rectPixels(image, outer, scale, (red, green, blue, x, y) => {
        const px = x / scale;
        const py = y / scale;
        if (
          others.some(
            (o) =>
              px >= o.left && px <= o.right && py >= o.top && py <= o.bottom,
          )
        )
          return;
        ring.push(luma(red, green, blue));
      });
      if (ring.length < 50) continue;
      const groundLuma = ring.reduce((s, v) => s + v, 0) / ring.length;
      seedSamples.push({
        at,
        id,
        seedLuma: +coreLuma.toFixed(3),
        groundLuma: +groundLuma.toFixed(3),
        contrast: +Math.abs(coreLuma - groundLuma).toFixed(3),
        glowShell: r.shell,
      });
    }
  }
  const meanContrast = seedSamples.length
    ? seedSamples.reduce((s, v) => s + v.contrast, 0) / seedSamples.length
    : 0;
  return { seedSamples, meanContrast };
}

async function defaultWorld(viewportName) {
  // The parcel lands in the planet's colour, so seed contrast depends on the
  // landing theme; LOOK_DEFAULT_THEME pins one for comparable runs.
  const { context, page, errors } = await open(viewportName, {
    theme: process.env.LOOK_DEFAULT_THEME || undefined,
  });
  const scale = await scaleOf(page);
  const result = {};
  await page.waitForTimeout(2000);
  const landingStart = await now(page);
  await page.waitForTimeout(3000);
  result.landingFrames = await frameStats(page, landingStart, await now(page));
  await screenshot(page, `${viewportName}-landing`);
  const submittedAt = await submit(page, FLAGSHIP, viewportName);
  const { seedSamples, meanContrast } = await seedContrast(
    page,
    submittedAt,
    scale,
    `${viewportName}-seeds`,
  );
  result.seeds = seedSamples;
  check(
    `${viewportName}: seed contrast 3-5 s after submit`,
    recordOnly || meanContrast >= THRESHOLDS.seedContrast,
    {
      meanContrast: +meanContrast.toFixed(3),
      samples: seedSamples.length,
      threshold: THRESHOLDS.seedContrast,
    },
  );

  const buildStart = await now(page);
  await waitComplete(page, "Your island is alive!");
  result.buildingFrames = await frameStats(page, buildStart, await now(page));
  await page.waitForTimeout(1500);
  const region = await sceneRegion(page);
  await freeze(page);
  const complete = await screenshot(page, `${viewportName}-complete`);
  await thaw(page);
  result.region = region;
  result.luminance = lumaStats(complete, region, scale);
  check(
    `${viewportName}: completed default world luminance std`,
    recordOnly || result.luminance.std >= THRESHOLDS.luminanceStd,
    {
      ...result.luminance,
      threshold: THRESHOLDS.luminanceStd,
    },
  );
  result.programsAfterBuild = await programCount(page);

  if (sections.has("selection"))
    result.selection = await selection(page, viewportName, scale);

  // Play: 60 fps target with the player moving.
  const clear = page.getByRole("button", { name: "Clear selected object" });
  if (await clear.isVisible().catch(() => false)) await clear.click();
  const play = page.locator(".play-toolbar button", { hasText: /^Play/ });
  if (viewportName === "mobile") await play.tap();
  else await play.click();
  await page.waitForTimeout(1500);
  const playStart = await now(page);
  if (viewportName === "desktop") {
    await page.keyboard.down("w");
    await page.waitForTimeout(1500);
    await page.keyboard.up("w");
    await page.keyboard.down("d");
    await page.waitForTimeout(1000);
    await page.keyboard.up("d");
  } else await page.waitForTimeout(2500);
  result.playFrames = await frameStats(page, playStart, await now(page));
  await screenshot(page, `${viewportName}-play`);
  const edit = page.locator(".play-toolbar button", { hasText: "Edit" });
  if (viewportName === "mobile") await edit.tap();
  else await edit.click();
  await page.waitForTimeout(1500);
  result.programsAfterPlay = await programCount(page);
  if (sections.has("selection")) {
    await page
      .getByRole("button", { name: "Show objects", exact: true })
      .click();
    await page
      .locator("#object-finder")
      .getByRole("button", { name: /Quiet pond/ })
      .first()
      .click();
    await page.waitForTimeout(800);
    const clearAgain = page.getByRole("button", {
      name: "Clear selected object",
    });
    if (await clearAgain.isVisible().catch(() => false))
      await clearAgain.click();
    await page.waitForTimeout(800);
  }
  result.programsAfterRepeat = await programCount(page);
  check(
    `${viewportName}: shader programs stable after warm-up`,
    recordOnly || result.programsAfterRepeat === result.programsAfterPlay,
    {
      afterBuild: result.programsAfterBuild,
      afterPlay: result.programsAfterPlay,
      afterRepeat: result.programsAfterRepeat,
    },
  );
  for (const [name, stats] of [
    ["landing", result.landingFrames],
    ["play", result.playFrames],
  ])
    check(
      `${viewportName}: ${name} frame rate`,
      recordOnly || (stats && stats.p50 <= 17.5 && stats.fps >= 55),
      stats ?? {},
    );
  result.errors = errors;
  await context.close();
  return result;
}

/** The fixture garden: luminance spread of the completed world. */
async function gardenWorld(viewportName) {
  const { context, page, errors } = await open(viewportName, {
    theme: process.env.LOOK_DEFAULT_THEME || undefined,
  });
  const scale = await scaleOf(page);
  const result = {};
  await submit(page, GARDEN, viewportName);
  await waitComplete(page, "Your little garden is ready.");
  await page.waitForTimeout(1500);
  const region = await sceneRegion(page);
  await freeze(page);
  const complete = await screenshot(page, `${viewportName}-garden-complete`);
  await thaw(page);
  result.region = region;
  result.luminance = lumaStats(complete, region, scale);
  check(
    `${viewportName}: completed garden world luminance std`,
    recordOnly || result.luminance.std >= THRESHOLDS.luminanceStd,
    {
      ...result.luminance,
      threshold: THRESHOLDS.luminanceStd,
    },
  );
  result.errors = errors;
  await context.close();
  return result;
}

/**
 * Seed contrast on every landing theme: the parcel lands in the planet's
 * own colour, so pale planets (ice, candy, lunar, ringed) are the hard case.
 */
async function themeSeeds(viewportName) {
  const themes = {};
  for (const theme of process.env.LOOK_THEMES?.split(",") ?? THEMES) {
    const { context, page } = await open(viewportName, { theme });
    const scale = await scaleOf(page);
    const actualTheme = await page.evaluate(
      () => document.querySelector("canvas")?.dataset.landingOrbTheme,
    );
    const submittedAt = await submit(page, FLAGSHIP, viewportName);
    const { seedSamples, meanContrast } = await seedContrast(
      page,
      submittedAt,
      scale,
      `${viewportName}-theme-${theme}-seeds`,
    );
    const contrasts = seedSamples.map((sample) => sample.contrast);
    const mean = (values) =>
      values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
    themes[theme] = {
      actualTheme,
      meanContrast: +meanContrast.toFixed(3),
      minContrast: contrasts.length ? Math.min(...contrasts) : 0,
      samples: seedSamples.length,
      seedLuma: +mean(seedSamples.map((s) => s.seedLuma)).toFixed(3),
      groundLuma: +mean(seedSamples.map((s) => s.groundLuma)).toFixed(3),
    };
    await context.close();
  }
  const worst = Math.min(
    ...Object.values(themes).map((theme) => theme.meanContrast),
  );
  check(
    `${viewportName}: seed contrast on every landing theme`,
    recordOnly ||
      (worst >= THRESHOLDS.themeSeedContrast &&
        Object.entries(themes).every(
          ([id, theme]) => theme.actualTheme === id && theme.samples > 0,
        )),
    { worst, threshold: THRESHOLDS.themeSeedContrast, themes },
  );
  return themes;
}

async function selection(page, viewportName, scale) {
  const kinds = [
    ["pond", "Quiet pond", "pond"],
    ["platform", "First platform", "platform-0"],
    ["crystal", "Crystal 1", "crystal-0"],
    ["portal", "Sunlight portal", "portal"],
    ["tree", "Friendly tree", "tree-0"],
  ];
  const results = {};
  for (const [kind, label, id] of kinds) {
    await freeze(page);
    const before = await screenshot(
      page,
      `${viewportName}-select-${kind}-before`,
    );
    const finder = page.getByRole("button", {
      name: "Show objects",
      exact: true,
    });
    if (viewportName === "mobile") await finder.tap();
    else await finder.click();
    const row = page
      .locator("#object-finder")
      .getByRole("button", { name: new RegExp(label) })
      .first();
    if (viewportName === "mobile") await row.tap();
    else await row.click();
    await page
      .locator("#object-finder")
      .waitFor({ state: "hidden", timeout: 3000 })
      .catch(() => {});
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++)
        await new Promise((r) => requestAnimationFrame(r));
    });
    const rect = (await entityRects(page, [id]))[id];
    const after = await screenshot(
      page,
      `${viewportName}-select-${kind}-after`,
    );
    await thaw(page);
    const clear = page.getByRole("button", { name: "Clear selected object" });
    if (await clear.isVisible().catch(() => false)) await clear.click();
    await page.waitForTimeout(300);
    if (!rect) {
      results[kind] = { error: "entity not projected" };
      check(
        `${viewportName}: selection visible on ${kind}`,
        recordOnly,
        results[kind],
      );
      continue;
    }
    let changed = 0;
    let total = 0;
    rectPixels(after, rect, scale, (r, g, b, x, y, o) => {
      total++;
      const d = Math.max(
        Math.abs(r - before.data[o]),
        Math.abs(g - before.data[o + 1]),
        Math.abs(b - before.data[o + 2]),
      );
      if (d > 24) changed++;
    });
    results[kind] = {
      coverage: +(changed / Math.max(1, total)).toFixed(4),
      boxPixels: total,
    };
    check(
      `${viewportName}: selection visible on ${kind}`,
      recordOnly || results[kind].coverage >= THRESHOLDS.selectionCoverage,
      {
        ...results[kind],
        threshold: THRESHOLDS.selectionCoverage,
      },
    );
  }
  return results;
}

async function reducedMotion() {
  const { context, page } = await open("desktop", { reducedMotion: true });
  resetGates();
  await submit(page, "look:bridge reduced", "desktop");
  await waitSettled(page);
  release("reserve");
  await page.waitForFunction(() => {
    const { scene } = window.__orbsieLookProbe.webgl.three();
    let found = false;
    scene.traverse((o) => (found ||= o.userData?.orbsieEntityId === "bridge"));
    return found;
  });
  await page.waitForTimeout(800);
  const seedSamples = [];
  for (let i = 0; i < 9; i++) {
    seedSamples.push(
      await page.evaluate(() => {
        const { scene } = window.__orbsieLookProbe.webgl.three();
        const values = [];
        scene.traverse((o) => {
          if (o.userData?.orbsieEntityId !== "bridge") return;
          o.traverse((child) => {
            if (child.material?.emissiveIntensity !== undefined)
              values.push(+child.material.emissiveIntensity.toFixed(4));
            const pulse = child.material?.uniforms?.uGlowPulse?.value;
            if (pulse !== undefined) values.push(+pulse.toFixed(4));
          });
        });
        return values.join(",");
      }),
    );
    await page.waitForTimeout(250);
  }
  release("coarse");
  release("refined");
  release("mushroom");
  release("commit");
  await context.close();

  const flagship = await open("desktop", { reducedMotion: true });
  await submit(flagship.page, FLAGSHIP, "desktop");
  await waitComplete(flagship.page, "Your island is alive!");
  await flagship.page.waitForTimeout(1000);
  const crystalSamples = [];
  for (let i = 0; i < 9; i++) {
    crystalSamples.push(
      await flagship.page.evaluate(() => {
        const { scene } = window.__orbsieLookProbe.webgl.three();
        let sample = null;
        scene.traverse((o) => {
          if (o.userData?.orbsieEntityId !== "crystal-0") return;
          o.updateWorldMatrix(true, true);
          const mesh = o.children.find(
            (c) => c.type === "Mesh" && c.name !== "formation-glow",
          );
          sample = [
            +o.matrixWorld.elements[13].toFixed(5),
            +(mesh?.rotation.y ?? 0).toFixed(5),
          ].join(",");
        });
        return sample;
      }),
    );
    await flagship.page.waitForTimeout(250);
  }
  await flagship.context.close();
  const seedStable = new Set(seedSamples).size === 1;
  const crystalStable =
    new Set(crystalSamples).size === 1 && crystalSamples[0] !== null;
  check("reduced motion: seed glow does not pulse", recordOnly || seedStable, {
    distinctSamples: new Set(seedSamples).size,
    first: seedSamples[0],
    last: seedSamples.at(-1),
  });
  check(
    "reduced motion: crystal position and rotation constant over 2 s",
    recordOnly || crystalStable,
    {
      distinctSamples: new Set(crystalSamples).size,
      first: crystalSamples[0],
      last: crystalSamples.at(-1),
    },
  );
  return { seedSamples, crystalSamples };
}

/** Pixel mask of one entity, rendered alone through an extra camera layer. */
/** Render one entity alone through an extra camera layer; returns its alpha. */
const RENDER_ALONE = (entityId) => {
  const probe = window.__orbsieLookProbe.webgl;
  const { scene, camera, gl } = probe.three();
  const size = gl.getDrawingBufferSize(new probe.Vector2());
  const target = (probe.target ??= new probe.WebGLRenderTarget(size.x, size.y));
  if (target.width !== size.x || target.height !== size.y)
    target.setSize(size.x, size.y);
  const layer = 7;
  const tagged = [];
  scene.traverse((o) => {
    if (o.userData?.orbsieEntityId !== entityId) return;
    o.traverse((child) => {
      if (
        (child.type === "Mesh" || child.type === "Points") &&
        child.name !== "formation-glow" &&
        !child.name.startsWith("formation-selection") &&
        !child.name.startsWith("formation-ground")
      ) {
        child.layers.enable(layer);
        tagged.push(child);
      }
    });
  });
  const view = camera.clone();
  view.layers.set(layer);
  const previousTarget = gl.getRenderTarget();
  const clear = gl.getClearAlpha();
  const background = scene.background;
  const fog = scene.fog;
  scene.background = null;
  scene.fog = null;
  gl.setRenderTarget(target);
  gl.setClearAlpha(0);
  gl.clear(true, true, true);
  gl.render(scene, view);
  const pixels = new Uint8Array(size.x * size.y * 4);
  gl.readRenderTargetPixels(target, 0, 0, size.x, size.y, pixels);
  gl.setRenderTarget(previousTarget);
  gl.setClearAlpha(clear);
  scene.background = background;
  scene.fog = fog;
  for (const child of tagged) child.layers.disable(layer);
  let points = false;
  let solid = false;
  for (const child of tagged)
    if (child.visible && child.parent?.visible !== false) {
      if (child.type === "Points") points = true;
      else solid = true;
    }
  return { pixels, width: size.x, height: size.y, points, solid };
};

const coverage = (page, id) =>
  page.evaluate(
    ([source, entityId]) => {
      const { pixels, points, solid } = (0, eval)(`(${source})`)(entityId);
      let covered = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) covered++;
      return { covered, points, solid };
    },
    [RENDER_ALONE.toString(), id],
  );

/** Top-down boolean mask (device pixels) of where one entity draws. */
async function entityMask(page, id) {
  const { data, width, height } = await page.evaluate(
    ([source, entityId]) => {
      const { pixels, width, height } = (0, eval)(`(${source})`)(entityId);
      const mask = new Uint8Array(width * height);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          mask[(height - 1 - y) * width + x] =
            pixels[(y * width + x) * 4 + 3] > 0 ? 1 : 0;
      let binary = "";
      for (let i = 0; i < mask.length; i += 0x8000)
        binary += String.fromCharCode(...mask.subarray(i, i + 0x8000));
      return { data: btoa(binary), width, height };
    },
    [RENDER_ALONE.toString(), id],
  );
  return { mask: Buffer.from(data, "base64"), width, height };
}

async function bridge(viewportName) {
  const { context, page } = await open(viewportName);
  resetGates();
  await submit(page, "look:bridge tree to mushroom", viewportName);
  await waitSettled(page);
  release("reserve");
  await page.waitForFunction(() => {
    const { scene } = window.__orbsieLookProbe.webgl.three();
    let found = false;
    scene.traverse((o) => (found ||= o.userData?.orbsieEntityId === "bridge"));
    return found;
  });
  await page.waitForTimeout(2500);
  const phases = [];
  for (const name of ["coarse", "refined", "mushroom"]) {
    await freeze(page);
    const start = await coverage(page, "bridge");
    const version = await page.evaluate(() =>
      JSON.stringify(
        window.__orbsieLookProbe.webgl
          .project()
          .entities.find((e) => e.id === "bridge")?.geometry ?? null,
      ),
    );
    release(name);
    await page.waitForFunction(
      (previous) =>
        JSON.stringify(
          window.__orbsieLookProbe.webgl
            .project()
            .entities.find((e) => e.id === "bridge")?.geometry ?? null,
        ) !== previous,
      version,
    );
    const frames = [];
    for (let i = 0; i < 75; i++) {
      await step(page);
      frames.push(await coverage(page, "bridge"));
      if (i === 20 || i === 40)
        await screenshot(page, `${viewportName}-bridge-${name}-${i}`);
    }
    await screenshot(page, `${viewportName}-bridge-${name}-end`);
    await thaw(page);
    await page.waitForTimeout(400);
    const final = frames.at(-1).covered;
    const minimum = Math.min(...frames.map((f) => f.covered));
    phases.push({
      name,
      startCoverage: start.covered,
      finalCoverage: final,
      minimumCoverage: minimum,
      minimumRatio: +(minimum / Math.max(1, final)).toFixed(3),
      pointFrames: frames.filter((f) => f.points).length,
      solidFrames: frames.filter((f) => f.solid).length,
    });
  }
  release("commit");
  await context.close();
  // The seed-to-coarse phase grows from a seed by design; the gate covers
  // the shape-to-shape bridges (coarse tree -> tree -> mushroom).
  const worst = Math.min(
    ...phases.filter((p) => p.name !== "coarse").map((p) => p.minimumRatio),
  );
  check(
    `${viewportName}: bridge coverage never below 60% of final silhouette`,
    recordOnly || worst >= THRESHOLDS.bridgeCoverage,
    {
      worst,
      phases,
    },
  );
  return phases;
}

/** Median colour of a rectangle, skipping pixels covered by `mask`. */
function medianGround(image, rect, scale, mask) {
  const channels = [[], [], []];
  rectPixels(image, rect, scale, (r, g, b, x, y) => {
    if (mask && mask.mask[y * mask.width + x]) return;
    channels[0].push(r);
    channels[1].push(g);
    channels[2].push(b);
  });
  if (channels[0].length < 12) return null;
  return channels.map((values) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
}

/** The workspace sky's horizon colour (the last gradient stop), as sRGB. */
const horizonColor = (page) =>
  page.evaluate(() => {
    const layers = document.querySelectorAll(".orb-workspace-sky-layer");
    const image = getComputedStyle(layers[layers.length - 1]).backgroundImage;
    const stops = [...image.matchAll(/rgba?\(([^)]+)\)/g)];
    return stops
      .at(-1)[1]
      .split(",")
      .slice(0, 3)
      .map((value) => Math.round(Number(value)));
  });

/**
 * Ground beside every row tree: its share of the horizon colour, measured
 * against the ground beside the tree nearest the camera. Objects take no
 * aerial haze, so none may stand on ground that has faded into the sky.
 */
async function groundHaze(page, name) {
  const ids = Array.from({ length: 6 }, (_, i) => `wide-${i}`);
  await freeze(page);
  const rects = await entityRects(page, ids);
  const distances = await page.evaluate((wanted) => {
    const { scene, camera } = window.__orbsieLookProbe.webgl.three();
    const out = {};
    scene.traverse((object) => {
      const id = object.userData?.orbsieEntityId;
      if (!wanted.includes(id)) return;
      const position = object.getWorldPosition(camera.position.clone());
      out[id] = +camera.position.distanceTo(position).toFixed(1);
    });
    return out;
  }, ids);
  const masks = {};
  for (const id of Object.keys(rects)) masks[id] = await entityMask(page, id);
  const image = await screenshot(page, name);
  await thaw(page);
  const scale = await scaleOf(page);
  const region = await sceneRegion(page);
  const horizon = await horizonColor(page);
  const trees = {};
  for (const id of ids) {
    const rect = rects[id];
    if (!rect || rect.bottom < region.top || rect.top > region.bottom) continue;
    const w = rect.right - rect.left;
    const h = rect.bottom - rect.top;
    // Left of the base: the key light throws shadows to the right and back.
    const ground = medianGround(
      image,
      {
        left: Math.max(region.left, rect.left - w * 0.9),
        right: Math.max(region.left, rect.left - w * 0.15),
        top: Math.max(region.top, rect.bottom - h * 0.12),
        bottom: Math.min(region.bottom, rect.bottom + h * 0.04),
      },
      scale,
      masks[id],
    );
    if (ground) trees[id] = { distance: distances[id], ground };
  }
  const nearest = Object.values(trees).sort(
    (a, b) => a.distance - b.distance,
  )[0];
  if (nearest) {
    const axis = horizon.map((value, c) => value - nearest.ground[c]);
    const length = axis.reduce((sum, value) => sum + value * value, 0);
    for (const tree of Object.values(trees))
      tree.hazeShare =
        length > 0
          ? +(
              tree.ground.reduce(
                (sum, value, c) => sum + (value - nearest.ground[c]) * axis[c],
                0,
              ) / length
            ).toFixed(3)
          : 0;
  }
  const worst = Math.max(
    0,
    ...Object.values(trees).map((tree) => tree.hazeShare ?? 0),
  );
  return { horizon, trees, worst };
}

async function wide() {
  const { context, page } = await open("desktop", {
    theme: "fern-archipelago",
  });
  await submit(page, "look:wide row of trees", "desktop");
  await waitComplete(page, "A long row of trees.");
  await waitSettled(page);
  await page.waitForTimeout(2500);
  const pose = () =>
    page.evaluate(() => {
      const { scene, camera } = window.__orbsieLookProbe.webgl.three();
      const trees = {};
      scene.traverse((object) => {
        const id = object.userData?.orbsieEntityId;
        if (id?.startsWith("wide-"))
          trees[id] = object
            .getWorldPosition(camera.position.clone())
            .toArray()
            .map((v) => +v.toFixed(1));
      });
      return {
        camera: camera.position.toArray().map((v) => +v.toFixed(1)),
        direction: camera
          .getWorldDirection(camera.position.clone())
          .toArray()
          .map((v) => +v.toFixed(2)),
        trees,
      };
    });
  // Frame the nearest tree, then pull back: the rest of the row recedes
  // ahead of the camera through the range where the old terrain haze
  // (36-60 m from a close camera) fell on the ground under objects.
  await page.getByRole("button", { name: "Show objects", exact: true }).click();
  await page
    .locator("#object-finder")
    .getByRole("button", { name: /Row tree 1\b/ })
    .first()
    .click();
  await page.waitForTimeout(400);
  await page
    .getByRole("button", { name: "Frame selected object" })
    .first()
    .click();
  await page.waitForTimeout(2500);
  const clear = page.getByRole("button", { name: "Clear selected object" });
  if (await clear.isVisible().catch(() => false)) await clear.click();
  await page.waitForTimeout(600);
  const zoomOut = page.locator('button[aria-label^="Zoom out"]').first();
  const viewDistance = () =>
    page.evaluate(() => {
      const { camera } = window.__orbsieLookProbe.webgl.three();
      const direction = camera.getWorldDirection(camera.position.clone());
      return direction.y < -1e-3 ? -camera.position.y / direction.y : Infinity;
    });
  let distance = await viewDistance();
  for (let i = 0; i < 10 && distance < 30; i++) {
    await zoomOut.click();
    await page.waitForTimeout(500);
    distance = await viewDistance();
  }
  await page.waitForTimeout(1500);
  const camera = await pose();
  const edit = await groundHaze(page, "wide-edit");
  edit.viewDistance = +(await viewDistance()).toFixed(1);
  edit.camera = camera.camera;
  const counted = Object.values(edit.trees).filter(
    (tree) => tree.distance > 36,
  ).length;
  check(
    "wide: ground under every object in a 90 m world stays clear of horizon haze (edit)",
    recordOnly ||
      (counted >= 2 && edit.worst <= THRESHOLDS.groundHazeUnderContent),
    { ...edit, treesBeyond36m: counted },
  );
  // Play: the close chase camera.
  const play = page.locator(".play-toolbar button", { hasText: /^Play/ });
  await play.click();
  await page.waitForTimeout(2500);
  const played = await groundHaze(page, "wide-play");
  check(
    "wide: ground under every object in a 90 m world stays clear of horizon haze (play)",
    recordOnly || played.worst <= THRESHOLDS.groundHazeUnderContent,
    played,
  );
  await context.close();
  return { edit, play: played };
}

/**
 * Every Formation's ground mark (shown, world radii, centre shade and ring)
 * and its body's material colour, plus the last frame's draw calls.
 */
const groundMarks = (page) =>
  page.evaluate(() => {
    const probe = window.__orbsieLookProbe.webgl;
    const { scene, gl } = probe.three();
    const stages = new Map(
      probe.project().entities.map((entity) => [entity.id, entity.stage]),
    );
    const marks = {};
    scene.traverse((object) => {
      const id = object.userData?.orbsieEntityId;
      if (!id) return;
      let shown = object.visible;
      for (let up = object.parent; up && shown; up = up.parent)
        shown = up.visible;
      const mark = object.children.find(
        (child) => child.name === "formation-ground-mark",
      );
      const body = object.children.find(
        (child) =>
          child.isMesh &&
          !child.name.startsWith("formation-") &&
          child.material?.isMeshStandardMaterial,
      );
      if (!mark) return;
      mark.updateWorldMatrix(true, false);
      const e = mark.matrixWorld.elements;
      marks[id] = {
        stage: stages.get(id),
        shown: shown && mark.visible,
        radius: [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6])],
        y: +e[13].toFixed(3),
        shade: +mark.material.uniforms.uShade.value.toFixed(3),
        ring: +mark.material.uniforms.uGlow.value.toFixed(3),
        body: body?.material.color.getHexString(),
        // CatalogStaticBatch hides the materials of the copies it draws.
        instanced: body?.material.visible === false,
      };
    });
    return { marks, calls: gl.info.render.calls };
  });

/**
 * Ground marks stay on the ground, bounded and cheap: nothing high above the
 * ground leaves a mark, a 40 m seed's pool stays near its footprint, phones
 * and instanced catalog copies draw no plain contact shadow, and only a
 * single-colour collectible body takes the emphasis tint.
 */
async function marks(viewportName) {
  resetGates();
  const { context, page, errors } = await open(viewportName, {
    theme: process.env.LOOK_DEFAULT_THEME || undefined,
  });
  const result = {};
  await submit(page, "look:marks field", viewportName);
  // Seeds of the island base, the cloud and the lamp, held.
  await page.waitForFunction(
    () =>
      ["slab", "cloud", "lamp"].every((id) =>
        window.__orbsieLookProbe.webgl
          .project()
          .entities.some((entity) => entity.id === id),
      ),
    null,
    { timeout: 60000 },
  );
  await waitSettled(page);
  await page.waitForTimeout(1200);
  const seeds = await groundMarks(page);
  await screenshot(page, `${viewportName}-marks-seeds`);
  release("seeds");
  const slab = seeds.marks.slab;
  // The placeholder seed spans the entity scale (40 m) plus a 0.12 m margin.
  const slabLimit = 20 + 0.12 + 2 + 0.05;
  result.seeds = { slab, cloud: seeds.marks.cloud, lamp: seeds.marks.lamp };
  check(
    `${viewportName}: marks: a 40 m seed's pool stays within 2 m of its footprint`,
    recordOnly ||
      (slab?.shown === true &&
        slab.shade > 0.2 &&
        Math.max(...slab.radius) <= slabLimit),
    { slab, limit: slabLimit },
  );
  const airborne = [];
  const sample = (state) => {
    for (const id of ["cloud", "lamp"])
      if (state.marks[id]?.shown) airborne.push({ id, ...state.marks[id] });
  };
  sample(seeds);
  const done = page
    .getByText("A field of marks.", { exact: false })
    .first()
    .waitFor({ timeout: 120000 });
  let building = true;
  done.then(
    () => (building = false),
    () => (building = false),
  );
  while (building) {
    sample(await groundMarks(page));
    await page.waitForTimeout(400);
  }
  await done.catch(async (error) => {
    await screenshot(page, `${viewportName}-marks-timeout`);
    console.error(
      JSON.stringify(
        await page.evaluate(() => {
          const entities = window.__orbsieLookProbe.webgl.project().entities;
          const stages = {};
          for (const { stage } of entities)
            stages[stage] = (stages[stage] ?? 0) + 1;
          return {
            entities: entities.length,
            stages,
            alerts: [...document.querySelectorAll("[role=alert], .toast")]
              .map((element) => element.textContent)
              .slice(0, 5),
          };
        }),
      ),
    );
    throw error;
  });
  await page.waitForTimeout(3000);
  const ready = await groundMarks(page);
  sample(ready);
  const frames = [];
  for (let i = 0; i < 5; i++) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve)),
    );
    frames.push((await groundMarks(page)).calls);
  }
  await screenshot(page, `${viewportName}-marks-ready`);
  check(
    `${viewportName}: marks: nothing high above the ground leaves a mark`,
    recordOnly || airborne.length === 0,
    { airborne: airborne.slice(0, 6) },
  );
  const entries = Object.entries(ready.marks);
  const shownOf = (prefix) =>
    entries.filter(([id, mark]) => id.startsWith(prefix) && mark.shown).length;
  const counts = {
    shown: entries.filter(([, mark]) => mark.shown).length,
    gridTrees: shownOf("grid-"),
    batchTrees: shownOf("batch-"),
    gems: shownOf("gem-"),
    flower: shownOf("bloom"),
    formations: entries.length,
    instancedCopies: entries.filter(
      ([id, mark]) => id.startsWith("batch-") && mark.instanced,
    ).length,
  };
  result.ready = { counts, drawCalls: frames };
  const phone = viewportName === "mobile";
  check(
    phone
      ? `${viewportName}: marks: phones draw no plain contact shadows, only rings`
      : `${viewportName}: marks: solid shapes keep contact shadows except instanced catalog copies`,
    recordOnly ||
      (phone
        ? counts.gridTrees === 0 &&
          counts.batchTrees === 0 &&
          counts.gems + counts.flower >= 1
        : counts.gridTrees > 0 &&
          counts.batchTrees === 0 &&
          counts.instancedCopies >= 3),
    result.ready,
  );
  // Residency may leave some collectibles as proxies; any formed gem counts.
  const gem = entries.find(
    ([id, mark]) =>
      id.startsWith("gem-") && mark.stage === "ready" && mark.body,
  )?.[1];
  const bloom = ready.marks.bloom;
  result.bodies = { gem: gem?.body, flower: bloom?.body };
  check(
    `${viewportName}: marks: only a single-colour collectible body takes the tint`,
    recordOnly ||
      (gem?.body !== undefined &&
        gem.body !== "ffffff" &&
        bloom?.body === "ffffff"),
    result.bodies,
  );
  result.errors = errors;
  await context.close();
  return result;
}

/**
 * Record-only captures of worlds where the sunlit pool must stay gentle: a
 * night sky, a dark basalt ground and a single object in daylight.
 */
async function outskirts(viewportName) {
  const result = {};
  for (const world of ["night", "basalt", "single"]) {
    const { context, page, errors } = await open(viewportName, {
      theme: process.env.LOOK_DEFAULT_THEME || undefined,
    });
    const scale = await scaleOf(page);
    await submit(page, `look:outskirts ${world}`, viewportName);
    await waitComplete(page, "The outskirts are ready.");
    await waitSettled(page);
    await page.waitForTimeout(2500);
    const region = await sceneRegion(page);
    await freeze(page);
    const image = await screenshot(page, `${viewportName}-outskirts-${world}`);
    await thaw(page);
    result[world] = { luminance: lumaStats(image, region, scale), errors };
    console.log(
      `RECORD ${viewportName}: outskirts ${world} ${JSON.stringify(result[world].luminance)}`,
    );
    await context.close();
  }
  return result;
}

async function shadows() {
  const { context, page } = await open("desktop");
  await submit(page, "look:shadows two trees", "desktop");
  await waitComplete(page, "Two trees for the shadow check.");
  await page.waitForTimeout(1000);
  const scale = await scaleOf(page);
  const result = {};
  for (const [id, label] of [
    ["near", "Near tree"],
    ["far", "Far tree"],
  ]) {
    await page
      .getByRole("button", { name: "Show objects", exact: true })
      .click();
    await page
      .locator("#object-finder")
      .getByRole("button", { name: new RegExp(label) })
      .first()
      .click();
    await page.waitForTimeout(400);
    await page
      .getByRole("button", { name: "Frame selected object" })
      .first()
      .click();
    await page.waitForTimeout(2500);
    const clear = page.getByRole("button", { name: "Clear selected object" });
    if (await clear.isVisible().catch(() => false)) await clear.click();
    await page.waitForTimeout(600);
    await freeze(page);
    const rect = (await entityRects(page, [id]))[id];
    const object = await entityMask(page, id);
    const lit = await screenshot(page, `shadow-${id}-on`);
    await page.evaluate(async () => {
      // The renderer re-applies castShadow every frame; fade the map instead.
      window.__orbsieLookProbe.webgl.key().shadow.intensity = 0;
      for (let i = 0; i < 4; i++)
        await new Promise((r) => requestAnimationFrame(r));
    });
    const unshadowed = await screenshot(page, `shadow-${id}-off`);
    await page.evaluate(async () => {
      window.__orbsieLookProbe.webgl.key().shadow.intensity = 1;
      for (let i = 0; i < 2; i++)
        await new Promise((r) => requestAnimationFrame(r));
    });
    await thaw(page);
    if (!rect) {
      result[id] = { error: "entity not projected" };
      continue;
    }
    const w = rect.right - rect.left;
    const h = rect.bottom - rect.top;
    const around = {
      left: rect.left - w * 1.5,
      right: rect.right + w * 1.5,
      top: rect.top - h * 0.5,
      bottom: rect.bottom + h * 1.5,
    };
    let darkening = 0;
    let shadowPixels = 0;
    const objectPixels = object.mask.reduce((sum, value) => sum + value, 0);
    rectPixels(lit, around, scale, (r, g, b, x, y, o) => {
      // Ground only: the object's own pixels also change with self-shadowing.
      if (object.mask[y * object.width + x]) return;
      const on = luma(r, g, b);
      const off = luma(
        unshadowed.data[o],
        unshadowed.data[o + 1],
        unshadowed.data[o + 2],
      );
      const d = Math.max(0, off - on);
      if (d > 0.01) {
        darkening += d;
        shadowPixels++;
      }
    });
    result[id] = {
      shadowPixels,
      objectPixels,
      darkening: +darkening.toFixed(2),
      perObjectPixel: +(darkening / Math.max(1, objectPixels)).toFixed(4),
    };
  }
  // Zoomed out over both trees, the followed shadow box (up to +-48 m) must
  // keep its ground and 6 m casters between the shadow camera's near and far
  // planes on every side, including the side toward the light.
  await page.getByRole("button", { name: "Frame content" }).first().click();
  const zoomOut = page.locator('button[aria-label^="Zoom out"]').first();
  for (let i = 0; i < 6; i++) {
    await zoomOut.click();
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(1500);
  result.overview = await page.evaluate(() => {
    const key = window.__orbsieLookProbe.webgl.key();
    const shadowCamera = key.shadow.camera;
    key.updateMatrixWorld();
    key.target.updateMatrixWorld();
    shadowCamera.position.setFromMatrixPosition(key.matrixWorld);
    shadowCamera.lookAt(key.target.getWorldPosition(key.position.clone()));
    shadowCamera.updateMatrixWorld();
    const extent = shadowCamera.right;
    const target = key.target.getWorldPosition(key.position.clone());
    const inverse = shadowCamera.matrixWorldInverse;
    const right = key.position.clone().set(1, 0, 0);
    const up = key.position.clone().set(0, 1, 0);
    right.transformDirection(shadowCamera.matrixWorld);
    up.transformDirection(shadowCamera.matrixWorld);
    const forward = target.clone().sub(shadowCamera.position).normalize();
    let minDepth = Infinity;
    let maxDepth = -Infinity;
    for (const sx of [-1, 0, 1])
      for (const sy of [-1, 0, 1])
        for (const height of [0, 6]) {
          const lateral = target
            .clone()
            .addScaledVector(right, sx * extent)
            .addScaledVector(up, sy * extent);
          // Slide along the light onto the ground plane under the focus.
          const ground = lateral.addScaledVector(
            forward,
            (target.y - lateral.y) / forward.y,
          );
          ground.y += height;
          const depth = -ground.applyMatrix4(inverse).z;
          minDepth = Math.min(minDepth, depth);
          maxDepth = Math.max(maxDepth, depth);
        }
    return {
      extent: +extent.toFixed(2),
      near: +shadowCamera.near.toFixed(2),
      far: +shadowCamera.far.toFixed(2),
      minDepth: +minDepth.toFixed(2),
      maxDepth: +maxDepth.toFixed(2),
    };
  });
  await screenshot(page, "shadow-overview");
  await context.close();
  check(
    "shadows: zoomed-out shadow box keeps ground and casters within near/far",
    recordOnly ||
      (result.overview.extent >= 30 &&
        result.overview.minDepth >= result.overview.near &&
        result.overview.maxDepth <= result.overview.far),
    result.overview,
  );
  const a = result.near?.perObjectPixel ?? 0;
  const b = result.far?.perObjectPixel ?? 0;
  const parity = Math.abs(a - b) / Math.max(a, b, 1e-6);
  check(
    "shadows: darkening under objects at 0 m and 40 m within 10%",
    recordOnly || (parity <= THRESHOLDS.shadowParity && a > 0 && b > 0),
    {
      ...result,
      parity: +parity.toFixed(3),
    },
  );
  return result;
}

/** Average art colour over a small cap around the landing parcel (+Z). */
function themeSample(themeId) {
  const theme = fixtures.LANDING_ORB_THEMES.find(({ id }) => id === themeId);
  const art = fixtures.landingOrbArt(theme);
  const sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < 49; i++) {
    const a = i * 2.399963;
    const r = 0.09 * Math.sqrt((i + 0.5) / 49);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    const z = Math.sqrt(1 - x * x - y * y);
    const { color } = art.surface(x, y, z, theme);
    for (let c = 0; c < 3; c++) sum[c] += color[c];
    count++;
  }
  return sum.map((v) => Math.round(v / count));
}

async function continuity() {
  const themes = {};
  for (const theme of process.env.LOOK_THEMES?.split(",") ?? THEMES) {
    const { context, page } = await open("desktop", { theme });
    resetGates();
    const actualTheme = await page.evaluate(
      () => document.querySelector("canvas")?.dataset.landingOrbTheme,
    );
    await submit(page, "look:environment hold", "desktop");
    await page.waitForFunction(
      () => window.__orbsieLookProbe.webgl.transition.snapshot.progress >= 0.9,
      null,
      { timeout: 20000 },
    );
    await freeze(page);
    const progress = await page.evaluate(
      () => window.__orbsieLookProbe.webgl.transition.snapshot.progress,
    );
    const region = await sceneRegion(page);
    const image = await screenshot(page, `continuity-${theme}-p90`);
    await thaw(page);
    const scale = await scaleOf(page);
    const cx = (region.left + region.right) / 2;
    const cy = region.top + (region.bottom - region.top) * 0.7;
    const patch = {
      left: cx - 30,
      right: cx + 30,
      top: cy - 20,
      bottom: cy + 20,
    };
    const terrain = medianColor(image, patch, scale);
    const sample = themeSample(actualTheme ?? theme);
    themes[theme] = {
      actualTheme,
      progress: +progress.toFixed(3),
      terrain,
      themeSample: sample,
      deltaE: +deltaE(terrain, sample).toFixed(2),
    };
    release("start");
    release("environment");
    release("commit");
    await context.close();
  }
  const worst = Math.max(...Object.values(themes).map((t) => t.deltaE));
  check(
    "continuity: terrain at p=0.9 within ΔE 10 of the theme sample",
    recordOnly || worst <= THRESHOLDS.continuityDeltaE,
    {
      worst,
      themes,
    },
  );

  const tween = {};
  for (const reduced of [false, true]) {
    const { context, page } = await open("desktop", {
      reducedMotion: reduced,
      theme: "fern-archipelago",
    });
    resetGates();
    release("start");
    await submit(page, "look:environment tween", "desktop");
    await waitSettled(page);
    await page.waitForTimeout(2000);
    const region = await sceneRegion(page);
    const scale = await scaleOf(page);
    const cx = (region.left + region.right) / 2;
    const cy = region.top + (region.bottom - region.top) * 0.75;
    const patch = {
      left: cx - 24,
      right: cx + 24,
      top: cy - 16,
      bottom: cy + 16,
    };
    await freeze(page);
    const colors = [
      medianColor(
        await screenshot(
          page,
          `environment-${reduced ? "reduced" : "motion"}-before`,
        ),
        patch,
        scale,
      ),
    ];
    const ground = await page.evaluate(
      () => window.__orbsieLookProbe.webgl.project().environment.ground,
    );
    release("environment");
    await page.waitForFunction(
      (previous) =>
        window.__orbsieLookProbe.webgl.project().environment.ground !==
        previous,
      ground,
    );
    for (let i = 0; i < 70; i++) {
      await step(page);
      const png = await page.screenshot({
        clip: { x: patch.left, y: patch.top, width: 48, height: 32 },
      });
      colors.push(
        medianColor(
          await decode(png),
          { left: 0, top: 0, right: 48, bottom: 32 },
          scale,
        ),
      );
    }
    await thaw(page);
    release("commit");
    await waitComplete(page, "The ground turned to warm sand.");
    await page.waitForTimeout(1500);
    const saved = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const request = indexedDB.open("keyval-store");
          request.onsuccess = () => {
            const get = request.result
              .transaction("keyval")
              .objectStore("keyval")
              .get("orbsie-draft");
            get.onsuccess = () =>
              resolve(get.result?.project?.environment ?? null);
            get.onerror = () => resolve(null);
          };
          request.onerror = () => resolve(null);
        }),
    );
    const steps = colors.slice(1).map((c, i) => deltaE(colors[i], c));
    const total = deltaE(colors[0], colors.at(-1));
    const framesToSettle =
      steps.findIndex((_, i) => deltaE(colors[i + 1], colors.at(-1)) < 1) + 1;
    tween[reduced ? "reduced" : "motion"] = {
      maxFrameDeltaE: +Math.max(...steps).toFixed(2),
      totalDeltaE: +total.toFixed(2),
      framesToSettle,
      before: colors[0],
      after: colors.at(-1),
      savedEnvironment: saved,
    };
    await context.close();
  }
  check(
    "continuity: set_environment max per-frame ΔE ≤ 5",
    recordOnly ||
      tween.motion.maxFrameDeltaE <= THRESHOLDS.environmentFrameDeltaE,
    tween.motion,
  );
  check(
    "continuity: set_environment snaps in one frame under reduced motion",
    recordOnly || tween.reduced.framesToSettle <= 1,
    tween.reduced,
  );
  const saved = [tween.motion.savedEnvironment, tween.reduced.savedEnvironment];
  check(
    "continuity: saved project.environment is the authored one",
    recordOnly ||
      saved.every(
        (environment) =>
          environment?.ground === ENVIRONMENT_CHANGE.ground &&
          environment?.sky === ENVIRONMENT_CHANGE.sky,
      ),
    { saved },
  );
  return { themes, tween };
}

try {
  report.results = {};
  if (sections.has("default") || sections.has("selection"))
    for (const viewportName of viewportNames)
      report.results[`default-${viewportName}`] =
        await defaultWorld(viewportName);
  if (sections.has("garden"))
    for (const viewportName of viewportNames)
      report.results[`garden-${viewportName}`] =
        await gardenWorld(viewportName);
  if (sections.has("themes"))
    for (const viewportName of viewportNames)
      report.results[`themes-${viewportName}`] = await themeSeeds(viewportName);
  if (sections.has("reduced")) report.results.reduced = await reducedMotion();
  if (sections.has("bridge"))
    for (const viewportName of viewportNames)
      report.results[`bridge-${viewportName}`] = await bridge(viewportName);
  if (sections.has("shadows")) report.results.shadows = await shadows();
  if (sections.has("continuity"))
    report.results.continuity = await continuity();
  if (sections.has("wide")) report.results.wide = await wide();
  if (sections.has("marks"))
    for (const viewportName of viewportNames)
      report.results[`marks-${viewportName}`] = await marks(viewportName);
  if (sections.has("outskirts"))
    for (const viewportName of viewportNames)
      report.results[`outskirts-${viewportName}`] =
        await outskirts(viewportName);
  if (report.externalRequests.length) report.failures.push("external requests");
  report.passed = report.failures.length === 0;
} catch (error) {
  report.passed = false;
  report.error = error.stack ?? String(error);
  console.error(error);
} finally {
  await writeFile(
    join(out, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
  transport.close();
  console.log(
    JSON.stringify({
      passed: report.passed,
      failures: report.failures,
      generationRequests: report.generationRequests,
    }),
  );
  if (!report.passed) process.exitCode = 1;
}
