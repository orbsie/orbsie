#!/usr/bin/env node
/**
 * Builds the pinned detail-bench corpus from recorded evidence. Inference-free.
 *
 *   node scripts/detail-bench/build-fixtures.mjs          (write fixtures)
 *   node scripts/detail-bench/build-fixtures.mjs --check  (verify pins only)
 *
 * Writes tests/fixtures/detail-bench/:
 *   corpus.json                     sha256 pins for every source and output
 *   worlds/<name>/project.json      byte-identical project.json per world
 *   glb/<sha256>.glb                generated GLBs, shared and deduplicated
 *   live-structural.json            entity lists of 46 recorded live worlds
 *                                   (the set behind the structural facts)
 *
 * Generated GLBs come from each world.zip. tidepool-tea-scene.json was saved
 * without its GLBs, so its browser-manifold recipes are re-evaluated with the
 * app's own modeling worker in a loopback-only page; a model whose rebuilt
 * bytes differ from the recorded hash is re-keyed and listed as rebuilt.
 *
 * Catalog assets that a local server cannot serve (missing from the bundled
 * assets/catalog/manifest.json, or stored only in cloud storage) are replaced
 * with the locally served stand-in listed in CATALOG_STAND_INS, or removed
 * when no stand-in fits, and recorded in corpus.json under "substitutions".
 */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { buildSyntheticFixtures } from "./synthetic.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, "tests/fixtures/detail-bench");
const check = process.argv.includes("--check");

/**
 * Locally served stand-ins for catalog assets a local server cannot serve
 * (null would remove the entity). The tea table's stand-in is scaled to the
 * recorded table-top height (the stove stands at y 0.648); the canopy's is a
 * roof slab raised over the stall.
 */
export const CATALOG_STAND_INS = {
  "kaykit.hexagon.market-canopy": { assetId: "kaykit.space-base.roof-solar", position: [0, 2.3, -1.2], scale: [3, 1, 2.6] },
  "polyhaven.realistic.chinese-tea-table": { assetId: "kaykit.dungeon.long-table", scale: [0.6, 0.648, 0.3] },
};

/** Catalog assets served from this checkout (bundled and not cloud-only). */
async function localCatalogIds() {
  const manifest = JSON.parse(await readFile(join(ROOT, "assets/catalog/manifest.json"), "utf8"));
  return new Set(
    manifest.assets
      .filter((asset) => asset.storage !== "gcs" && existsSync(join(ROOT, "public", asset.path)))
      .map((asset) => asset.id),
  );
}

/** Corpus A, in the brief's order. */
export const CORPUS_A_SOURCES = [
  ["astra", "docs/evidence/oneshot-integration-20261213/astra-public-replay/world.zip"],
  ["courier", "docs/evidence/game-delight-20261213/live/courier-model-world.zip"],
  ["clockwork-theatre", "docs/evidence/game-delight-20261213/live/clockwork-theatre-world.zip"],
  ["lantern", "docs/evidence/game-delight-20261213/live/lantern-appearance-world.zip"],
  ["tidepool", "docs/evidence/game-delight-20261213/live/tidepool-tea-scene.json"],
  ["gateway-r5", "docs/evidence/provider-e2e/gateway-flagship-20260929-r5/gateway/world.zip"],
  ["flagship-openrouter", "docs/evidence/provider-e2e/flagship-openrouter/openrouter/world.zip"],
  ["garden", "docs/evidence/provider-e2e/garden-openrouter/openrouter/world.zip"],
  ["strawberry", "docs/evidence/provider-e2e/free-strawberry-current/free/world.zip"],
  ["chatgpt-input-game", "docs/evidence/provider-e2e/chatgpt-authored-input-game/chatgpt-local/world.zip"],
  ["post-residency", "docs/evidence/provider-e2e/openrouter-post-residency/openrouter/world.zip"],
  ["seven-export", "docs/evidence/provider-e2e/gateway-flagship-seven-export/gateway/world.zip"],
  ["solid-wall", "docs/evidence/solid-wall-browser/world.zip"],
  ["moving-bounce", "docs/evidence/moving-bounce-browser-ready/world.zip"],
];

/**
 * The 46 de-duplicated live model-authored worlds (test fixtures excluded)
 * behind the program's structural facts (median custom parts, non-grid
 * single-primitive share). Paths are relative to docs/evidence.
 */
const LIVE_STRUCTURAL_SOURCES = [
  "game-delight-20261213/live/clockwork-theatre-world.zip",
  "game-delight-20261213/live/courier-model-world.zip",
  "game-delight-20261213/live/lantern-appearance-world.zip",
  "game-delight-20261213/live/tidepool-tea-scene.json",
  "provider-e2e/gateway-current-full-story/gateway/story-created-project.json",
  "provider-e2e/gateway-flagship-20260929-r5/gateway/story-created-project.json",
  "provider-e2e/openrouter-flagship-20260929/openrouter/story-created-project.json",
  "oneshot-integration-20261213/astra-public-replay/world.zip",
  "provider-e2e/blender/chatgpt-local/world.zip",
  "provider-e2e/blender-openrouter/openrouter/world.zip",
  "provider-e2e/blender-packaged-chatgpt/chatgpt-local/world.zip",
  "provider-e2e/browser-deformation-openrouter/openrouter/world.zip",
  "provider-e2e/browser-extrusion-output-contract/openrouter/world.zip",
  "provider-e2e/browser-manifold-openrouter-origin/openrouter/world.zip",
  "provider-e2e/browser-procedural-live-openrouter/openrouter/world.zip",
  "provider-e2e/browser-revolution-openrouter/openrouter/world.zip",
  "provider-e2e/browser-routed-openai-openrouter/openrouter/world.zip",
  "provider-e2e/browser-vary-openrouter/openrouter/world.zip",
  "provider-e2e/chatgpt-authored-input-game-before-material-fix/chatgpt-local/world.zip",
  "provider-e2e/chatgpt-authored-input-game/chatgpt-local/world.zip",
  "provider-e2e/chatgpt-cloud-recovery/chatgpt-local/world.zip",
  "provider-e2e/chatgpt-interrupted-recovery/chatgpt-local/world.zip",
  "provider-e2e/chatgpt-local/world.zip",
  "provider-e2e/chatgpt-mixed/world.zip",
  "provider-e2e/chatgpt-reload-recovery/chatgpt-local/world.zip",
  "provider-e2e/flagship-openrouter/openrouter/world.zip",
  "provider-e2e/free-strawberry-current/free/world.zip",
  "provider-e2e/garden-openrouter/openrouter/world.zip",
  "provider-e2e/gateway-captured-offline/gateway/world.zip",
  "provider-e2e/gateway-captured-offline/gateway/world-goal-7.zip",
  "provider-e2e/gateway-flagship-20260929-r5/gateway/world.zip",
  "provider-e2e/gateway-flagship-offline-continuation/gateway/world.zip",
  "provider-e2e/gateway-flagship-seven-export/gateway/world-goal-7.zip",
  "provider-e2e/gateway-input-game-diagnostics/gateway/world.zip",
  "provider-e2e/gateway-reload-recovery/gateway/world.zip",
  "provider-e2e/gateway-strawberry-strict/gateway/world.zip",
  "provider-e2e/input-game-union-policy/openrouter/world.zip",
  "provider-e2e/luna-chatgpt-input-game/chatgpt-local/world.zip",
  "provider-e2e/openrouter-flagship-20260929/openrouter/world.zip",
  "provider-e2e/openrouter-flagship-set-label-live-20260925/openrouter/world.zip",
  "provider-e2e/openrouter-moving-bounce-guidance/openrouter/world.zip",
  "provider-e2e/openrouter-mushroom-replacement-current/openrouter/world.zip",
  "provider-e2e/openrouter-post-residency/openrouter/world.zip",
  "provider-e2e/openrouter-strawberry-envelope/openrouter/world.zip",
  "provider-e2e/openrouter-support-contact/openrouter/world.zip",
  "provider-e2e/openrouter/world.zip",
];

export const sha256 = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

/** Read project.json and generated GLBs from a world.zip or a scene JSON. */
export async function readWorldSource(path) {
  const bytes = await readFile(path);
  if (path.endsWith(".json"))
    return { sourceBytes: bytes, projectBytes: bytes, glbs: new Map() };
  const files = unzipSync(new Uint8Array(bytes), {
    filter: (file) =>
      file.name === "project.json" ||
      /^models\/generated\/[a-f0-9]{64}\.glb$/.test(file.name),
  });
  if (!files["project.json"]) throw Error(`${path} has no project.json`);
  const glbs = new Map();
  for (const [name, data] of Object.entries(files)) {
    const match = /^models\/generated\/([a-f0-9]{64})\.glb$/.exec(name);
    if (!match) continue;
    const actual = sha256(data);
    if (actual !== match[1])
      throw Error(`${path}: ${name} does not match its hash (${actual}).`);
    glbs.set(actual, Buffer.from(data));
  }
  return {
    sourceBytes: bytes,
    projectBytes: Buffer.from(files["project.json"]),
    glbs,
  };
}

/** Generated models a project needs: sha256 -> {entity, color, recipe}. */
export function generatedModels(project) {
  const out = new Map();
  for (const entity of project.entities ?? []) {
    const geometry = entity.geometry;
    if (geometry?.kind !== "generated" || !geometry.model?.sha256) continue;
    if (!out.has(geometry.model.sha256))
      out.set(geometry.model.sha256, {
        entity,
        recipe:
          geometry.job?.backend === "browser-manifold"
            ? geometry.job.recipe
            : undefined,
      });
  }
  return out;
}

/** Re-evaluate browser-manifold recipes with the app's worker (loopback only). */
async function rebuildGeneratedModels(requests) {
  if (!requests.length) return [];
  const { chromium } = await import("@playwright/test");
  const worker = await build({
    entryPoints: [join(ROOT, "src/lib/browser-modeling-worker.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    external: ["module"],
    write: false,
    logLevel: "silent",
  });
  const client = await build({
    stdin: {
      resolveDir: ROOT,
      contents: `
import {evaluateBrowserModelRecipeInWorker} from './src/lib/browser-modeling-queue';
import {bakeBrowserModelGLB} from './src/lib/browser-modeling-glb';
window.run = async (models) => {
  const results = [];
  for (const model of models) {
    const evaluation = await evaluateBrowserModelRecipeInWorker(model.recipe, new AbortController().signal);
    const glb = bakeBrowserModelGLB(evaluation, { color: model.color });
    results.push({ bounds: evaluation.bounds, glb: [...glb] });
  }
  return results;
};`,
    },
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    logLevel: "silent",
  });
  const resources = new Map([
    ["/", { type: "text/html", body: '<!doctype html><script type="module" src="/client.js"></script>' }],
    ["/client.js", { type: "text/javascript", body: client.outputFiles[0].contents }],
    ["/modeling/worker.js", { type: "text/javascript", body: worker.outputFiles[0].contents }],
    ["/modeling/manifold.wasm", { type: "application/wasm", body: await readFile(join(ROOT, "public/modeling/manifold.wasm")) }],
  ]);
  const server = createServer((request, response) => {
    const resource = resources.get(request.url);
    if (!resource) {
      response.writeHead(404);
      return response.end();
    }
    response.writeHead(200, { "Content-Type": resource.type });
    response.end(resource.body);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const blocked = [];
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      blocked.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.waitForFunction(() => typeof window.run === "function");
    const results = await page.evaluate((input) => window.run(input), requests);
    if (blocked.length) throw Error(`Rebuild requested ${blocked.join(", ")}`);
    return results.map((r) => ({ bounds: r.bounds, glb: Buffer.from(r.glb) }));
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
}

async function writeIfChanged(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  if (existsSync(path)) {
    const current = await readFile(path);
    if (Buffer.compare(current, Buffer.from(bytes)) === 0) return false;
  }
  if (check) throw Error(`${relative(ROOT, path)} is out of date.`);
  await writeFile(path, bytes);
  return true;
}

async function main() {
  const corpus = {
    version: 1,
    note: "Detail bench corpus. Regenerate with node scripts/detail-bench/build-fixtures.mjs; verify with --check.",
    worlds: [],
    glbs: {},
    liveStructural: undefined,
  };
  const pool = new Map();
  const projects = new Map();
  const catalogIds = await localCatalogIds();
  for (const [name, source] of CORPUS_A_SOURCES) {
    const { sourceBytes, projectBytes, glbs } = await readWorldSource(join(ROOT, source));
    const project = JSON.parse(projectBytes.toString("utf8"));
    const needed = generatedModels(project);
    const models = [];
    let rewritten = false;
    const substitutions = [];
    for (const entity of [...project.entities]) {
      const assetId = entity.geometry?.kind === "asset" ? entity.geometry.assetId : undefined;
      if (!assetId || catalogIds.has(assetId)) continue;
      const standIn = CATALOG_STAND_INS[assetId];
      if (standIn === undefined || (standIn && !catalogIds.has(standIn.assetId)))
        throw Error(`${name}: catalog asset ${assetId} is not served locally and has no stand-in.`);
      if (standIn === null) {
        if (project.entities.some((other) => other.parentId === entity.id))
          throw Error(`${name}: ${entity.id} has children and cannot be removed.`);
        project.entities = project.entities.filter((other) => other !== entity);
        substitutions.push({ entity: entity.id, from: assetId, to: null });
      } else {
        entity.geometry = { ...entity.geometry, assetId: standIn.assetId };
        if (standIn.position) entity.position = standIn.position;
        if (standIn.scale) entity.scale = standIn.scale;
        substitutions.push({ entity: entity.id, from: assetId, ...standIn });
      }
      rewritten = true;
    }
    const missing = [...needed.entries()].filter(([hash]) => !glbs.has(hash));
    if (missing.length) {
      const rebuilt = await rebuildGeneratedModels(
        missing.map(([, { entity, recipe }]) => {
          if (!recipe) throw Error(`${name}: ${entity.id} has no recipe to rebuild.`);
          return { recipe, color: entity.color };
        }),
      );
      for (const [index, [hash, { entity }]] of missing.entries()) {
        const { glb, bounds } = rebuilt[index];
        const actual = sha256(glb);
        if (actual !== hash) {
          // Re-key every entity that used the recorded model.
          for (const other of project.entities)
            if (other.geometry?.kind === "generated" && other.geometry.model?.sha256 === hash) {
              other.geometry.model = {
                ...other.geometry.model,
                sha256: actual,
                bytes: glb.byteLength,
                bounds,
              };
              rewritten = true;
            }
        }
        glbs.set(actual, glb);
        models.push({ sha256: actual, bytes: glb.byteLength, entity: entity.id, rebuilt: true, recorded: hash, exact: actual === hash });
      }
    }
    for (const [hash] of generatedModels(project))
      if (!models.some((m) => m.sha256 === hash)) {
        const glb = glbs.get(hash);
        if (!glb) throw Error(`${name}: generated model ${hash} is missing.`);
        models.push({ sha256: hash, bytes: glb.byteLength });
      }
    const outProject = rewritten
      ? Buffer.from(`${JSON.stringify(project, null, 2)}\n`)
      : projectBytes;
    for (const model of models) pool.set(model.sha256, glbs.get(model.sha256));
    await writeIfChanged(join(OUT, "worlds", name, "project.json"), outProject);
    projects.set(name, JSON.parse(outProject.toString("utf8")));
    corpus.worlds.push({
      name,
      corpus: "A",
      source,
      sourceSha256: sha256(sourceBytes),
      project: { path: `worlds/${name}/project.json`, sha256: sha256(outProject), rewritten },
      models,
      ...(substitutions.length ? { substitutions } : {}),
    });
  }

  for (const fixture of buildSyntheticFixtures(projects)) {
    const bytes = Buffer.from(`${JSON.stringify(fixture.project, null, 2)}\n`);
    await writeIfChanged(join(OUT, "worlds", fixture.name, "project.json"), bytes);
    const models = [...generatedModels(fixture.project).keys()].map((hash) => {
      if (!pool.has(hash)) throw Error(`${fixture.name}: model ${hash} is not in the pool.`);
      return { sha256: hash, bytes: pool.get(hash).byteLength };
    });
    corpus.worlds.push({
      name: fixture.name,
      corpus: "synthetic",
      source: "scripts/detail-bench/synthetic.mjs",
      project: { path: `worlds/${fixture.name}/project.json`, sha256: sha256(bytes) },
      models,
    });
  }

  for (const [hash, glb] of [...pool.entries()].sort()) {
    await writeIfChanged(join(OUT, "glb", `${hash}.glb`), glb);
    corpus.glbs[hash] = glb.byteLength;
  }
  // Remove stale pool entries.
  if (!check && existsSync(join(OUT, "glb")))
    for (const file of await readdir(join(OUT, "glb")))
      if (!pool.has(file.replace(/\.glb$/, ""))) await rm(join(OUT, "glb", file));

  const live = [];
  for (const path of LIVE_STRUCTURAL_SOURCES) {
    const full = join(ROOT, "docs/evidence", path);
    const { sourceBytes, projectBytes } = await readWorldSource(full);
    const project = JSON.parse(projectBytes.toString("utf8"));
    live.push({
      source: `docs/evidence/${path}`,
      sourceSha256: sha256(sourceBytes),
      title: project.title ?? null,
      entities: project.entities ?? [],
    });
  }
  const liveBytes = Buffer.from(`${JSON.stringify({ version: 1, worlds: live })}\n`);
  await writeIfChanged(join(OUT, "live-structural.json"), liveBytes);
  corpus.liveStructural = { path: "live-structural.json", sha256: sha256(liveBytes), worlds: live.length };

  await writeIfChanged(join(OUT, "corpus.json"), Buffer.from(`${JSON.stringify(corpus, null, 2)}\n`));
  console.log(
    `${check ? "Verified" : "Wrote"} ${corpus.worlds.length} worlds, ${pool.size} GLBs, ${live.length} live structural worlds.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main();
