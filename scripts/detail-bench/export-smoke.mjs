/**
 * Export smoke: pack the astra world with the target's freshly built
 * standalone player into /dev/shm, serve it on loopback and screenshot play
 * start on desktop and phone. Passes when build-player exits 0 (it fails
 * over budget) and the page shows 0 errors.
 *
 * The player is built in a scratch copy of the target (player-build.mjs),
 * never in the target checkout, whose public/player is tracked.
 *
 * The world comes from the pinned astra world.zip; its runtime files are
 * replaced the way src/lib/export.ts packs them (runtime.js, runtime.css,
 * generated-geometry-worker.js, and asset-standalone-worker.js served as
 * asset-geometry-worker.js) and index.html is rewritten with the current
 * player boot script.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { build } from "esbuild";
import { unzipSync } from "fflate";
import { chromium } from "@playwright/test";
import { BENCH_ROOT } from "./corpus.mjs";
import { exportPassed } from "./gates.mjs";
import { createRouteLog, guardSummary, installGuard } from "./guard.mjs";
import { decodeImage, encodeWebp } from "./metrics.mjs";
import { buildPlayerScratch } from "./player-build.mjs";
import { GPU_ARGS, SWIFTSHADER_ARGS, VIEWPORTS } from "./render.mjs";

const ASTRA_ZIP = "docs/evidence/oneshot-integration-20261213/astra-public-replay/world.zip";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".pbr": "application/octet-stream",
  ".png": "image/png",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function playerBootTag(appDir) {
  const result = await build({
    stdin: { contents: `export { PLAYER_BOOT_SCRIPT_TAG } from "./src/lib/player-boot";`, resolveDir: appDir, loader: "ts" },
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    logLevel: "silent",
  });
  try {
    const mod = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
    return mod.PLAYER_BOOT_SCRIPT_TAG ?? "";
  } catch {
    return "";
  }
}

function gitShow(dir, spec) {
  return new Promise((done) => {
    const child = spawn("git", ["-C", dir, "show", spec], { stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    child.stdout.on("data", (d) => chunks.push(d));
    child.on("close", (code) => done(code === 0 ? Buffer.concat(chunks) : null));
  });
}

/**
 * playerDir: a checkout copy whose public/player was just built (shared
 * with the bundle profile); playerBuild: that build's { exitCode, tail }.
 * Without them the player is built here, in a scratch copy of appDir.
 */
export async function exportSmoke({ appDir, out, log, renderer = "gpu", playerDir, playerBuild }) {
  const result = { world: "astra", pageErrors: 0, viewports: {} };
  const committed = await gitShow(appDir, "HEAD:public/player/runtime.js");
  if (committed) result.committedRuntimeJs = { bytes: committed.byteLength, sha256: sha256(committed) };
  let own;
  if (!playerDir) {
    own = await buildPlayerScratch(appDir, { log });
    playerDir = own.dir;
    playerBuild = own;
  }
  try {
    result.playerBuild = { exitCode: playerBuild?.exitCode ?? null, tail: String(playerBuild?.tail ?? "").split("\n").filter(Boolean).slice(-6), scratch: true };
    if (!existsSync(join(playerDir, "public/player/runtime.js"))) result.error = "build-player produced no runtime.js";
    else
      await smoke(result, { out, renderer, playerDir, committed }).catch((error) => {
        result.error = String(error?.message ?? error).split("\n")[0].slice(0, 300);
      });
  } finally {
    await own?.cleanup();
  }
  return await finish(result, out, log);
}

async function finish(result, out, log) {
  result.guard ??= { requests: 0, violations: 0, violationList: [], blockedWrites: [], api: {} };
  result.pass = exportPassed(result);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "export.json"), JSON.stringify(result, null, 1));
  log(`export smoke: ${result.pass ? "PASS" : "FAIL"} (build-player exit ${result.playerBuild?.exitCode}, ${result.pageErrors} page errors${result.error ? `, ${result.error}` : ""})`);
  return result;
}

async function smoke(result, { out, renderer, playerDir, committed }) {
  const player = join(playerDir, "public/player");
  const runtime = await readFile(join(player, "runtime.js"));
  result.runtimeJs = { bytes: runtime.byteLength, sha256: sha256(runtime) };
  result.runtimeMatchesCommitted = committed ? Buffer.compare(committed, runtime) === 0 : null;
  const dir = join("/dev/shm", `detail-bench-export-${process.pid}`);
  await rm(dir, { recursive: true, force: true });
  const files = unzipSync(new Uint8Array(await readFile(join(BENCH_ROOT, ASTRA_ZIP))));
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith("/")) continue;
    const path = join(dir, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }
  const replace = {
    "runtime.js": "runtime.js",
    "runtime.css": "runtime.css",
    "generated-geometry-worker.js": "generated-geometry-worker.js",
    "asset-geometry-worker.js": "asset-standalone-worker.js",
  };
  for (const [target, source] of Object.entries(replace)) await writeFile(join(dir, target), await readFile(join(player, source)));
  const project = JSON.parse(files["project.json"] ? Buffer.from(files["project.json"]).toString("utf8") : "{}");
  const title = String(project.title ?? "Orbsie").replace(/[<>&"']/g, "");
  await writeFile(
    join(dir, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${await playerBootTag(playerDir)}<title>${title} — Orbsie</title><link rel="stylesheet" href="runtime.css"></head><body><div id="root"></div><script type="module" src="runtime.js"></script></body></html>`,
  );
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
      const path = join(dir, rel.endsWith("/") ? `${rel}index.html` : rel);
      if (!path.startsWith(dir)) throw Error("outside");
      const body = await readFile(path);
      response.writeHead(200, { "Content-Type": MIME[extname(path)] ?? "application/octet-stream", "Cache-Control": "no-store" });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, args: renderer === "gpu" ? GPU_ARGS : SWIFTSHADER_ARGS });
  const routeLog = createRouteLog();
  await mkdir(join(out, "export"), { recursive: true });
  try {
    for (const viewportName of ["desktop", "phone"]) {
      const context = await browser.newContext({ serviceWorkers: "block", ...VIEWPORTS[viewportName] });
      await installGuard(context, routeLog);
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message.slice(0, 300)));
      page.on("console", (m) => {
        if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300));
      });
      const entry = { pageErrors, consoleErrors, shots: [] };
      result.viewports[viewportName] = entry;
      try {
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        const start = page.getByRole("button", { name: "Play", exact: true }).first();
        await start.waitFor({ timeout: 60000 });
        await page.waitForTimeout(1500);
        const card = join(out, "export", `${viewportName}-start-card.png`);
        await page.screenshot({ path: card });
        if (viewportName === "phone") await start.tap();
        else await start.click();
        await page.waitForTimeout(3000);
        const shot = join(out, "export", `${viewportName}-play-start.png`);
        await page.screenshot({ path: shot });
        for (const png of [card, shot]) {
          const image = await decodeImage(await readFile(png));
          const webp = png.replace(/\.png$/, ".webp");
          await encodeWebp(image.rgba, image.width, image.height, webp, { quality: 72 });
          await rm(png);
          entry.shots.push(webp.slice(out.length + 1));
        }
        entry.canvas = await page.evaluate(() => [...document.querySelectorAll("canvas")].map((c) => ({ w: c.width, h: c.height })));
      } catch (error) {
        entry.error = String(error?.message ?? error).split("\n")[0].slice(0, 300);
      }
      result.pageErrors += pageErrors.length;
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    await rm(dir, { recursive: true, force: true });
  }
  result.guard = guardSummary(routeLog);
}
