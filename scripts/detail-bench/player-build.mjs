/**
 * Standalone player builds and bundle sizes for the detail bench.
 *
 * scripts/build-player.mjs writes tracked files (public/player/*,
 * public/modeling/*, assets/catalog/playback-manifest.json). The bench never
 * runs it inside a target checkout: it copies the sources into a scratch
 * directory under /dev/shm (no node_modules, .next, docs, tests, .git, public
 * or env files; node_modules is symlinked), builds there and reads the sizes
 * from the copy. The target worktree is left untouched.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, stat, symlink } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";

/** Bundle files the bench reports, relative to the checkout. */
export const BUNDLE_FILES = {
  runtimeJs: "public/player/runtime.js",
  runtimeCss: "public/player/runtime.css",
  generatedGeometryWorker: "public/player/generated-geometry-worker.js",
  assetGeometryWorker: "public/player/asset-geometry-worker.js",
  assetStandaloneWorker: "public/player/asset-standalone-worker.js",
  modelingWorker: "public/modeling/worker.js",
};

/** Top-level entries never copied into the scratch build. */
const SKIP_TOP = new Set([
  "node_modules",
  ".next",
  ".git",
  "docs",
  "tests",
  "public",
  ".orbsie",
  ".vercel",
  "test-results",
  "playwright-report",
]);

/** True when a path (relative to the checkout) is left out of the scratch copy. */
export function skippedFromScratch(rel) {
  if (!rel) return false;
  const parts = rel.split(sep);
  if (SKIP_TOP.has(parts[0])) return true;
  const name = basename(rel);
  return name.startsWith(".env") || name.endsWith(".tsbuildinfo");
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function sizeOf(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return null;
  }
}

function git(dir, args, { binary = false } = {}) {
  return new Promise((done) => {
    const child = spawn("git", ["-C", dir, ...args], { stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    child.stdout.on("data", (d) => chunks.push(d));
    child.on("close", (code) => {
      if (code !== 0) return done(null);
      const out = Buffer.concat(chunks);
      done(binary ? out : out.toString("utf8").trim());
    });
    child.on("error", () => done(null));
  });
}

/** Sizes of the bundle files committed at HEAD of dir (git cat-file; read-only). */
export async function committedBundle(dir) {
  const out = { source: "committed", note: `git HEAD:public/ of ${dir}; candidates do not commit public/player, so this is not their build.` };
  for (const [key, path] of Object.entries(BUNDLE_FILES)) {
    const size = await git(dir, ["cat-file", "-s", `HEAD:${path}`]);
    out[key] = size === null ? null : Number(size);
  }
  const runtime = await git(dir, ["show", `HEAD:${BUNDLE_FILES.runtimeJs}`], { binary: true });
  out.runtimeJsSha256 = runtime ? sha256(runtime) : null;
  return out;
}

/** Sizes of the bundle files under a built checkout (or scratch copy). */
export async function builtBundle(dir) {
  const out = {};
  for (const [key, path] of Object.entries(BUNDLE_FILES)) out[key] = await sizeOf(join(dir, path));
  const runtime = existsSync(join(dir, BUNDLE_FILES.runtimeJs)) ? await readFile(join(dir, BUNDLE_FILES.runtimeJs)) : null;
  out.runtimeJsSha256 = runtime ? sha256(runtime) : null;
  return out;
}

/**
 * Copy appDir into a scratch directory and run scripts/build-player.mjs
 * there. Returns { exitCode, tail, seconds, dir, cleanup }. exitCode is
 * non-zero when the build failed or a player file is over its budget
 * (build-player writes the files first, then enforces the budget).
 */
export async function buildPlayerScratch(appDir, { log = () => {}, scratchRoot = "/dev/shm" } = {}) {
  const dir = join(scratchRoot, `detail-bench-player-${process.pid}-${Date.now().toString(36)}`);
  const started = Date.now();
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    await cp(appDir, dir, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => !skippedFromScratch(relative(appDir, source)),
    });
    await symlink(join(appDir, "node_modules"), join(dir, "node_modules"), "dir");
  } catch (error) {
    await cleanup();
    throw error;
  }
  log(`building the standalone player in a scratch copy (${dir})`);
  const built = await new Promise((done) => {
    const child = spawn(process.execPath, ["scripts/build-player.mjs"], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, TMPDIR: process.env.TMPDIR ?? "/dev/shm" },
    });
    let tail = "";
    const keep = (d) => (tail = (tail + d).slice(-2000));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("close", (code) => done({ exitCode: code, tail }));
    child.on("error", (error) => done({ exitCode: -1, tail: String(error) }));
  });
  return { ...built, seconds: Math.round((Date.now() - started) / 100) / 10, dir, cleanup };
}

/**
 * The bundle record for metrics.json from a scratch build: fresh sizes plus
 * the committed sizes for reference.
 */
export async function bundleFromBuild(appDir, build) {
  const fresh = build.exitCode === 0 || existsSync(join(build.dir, BUNDLE_FILES.runtimeJs)) ? await builtBundle(build.dir) : {};
  return {
    source: "built",
    note: "Fresh scripts/build-player.mjs output from a scratch copy of the target checkout.",
    ...fresh,
    build: { exitCode: build.exitCode, seconds: build.seconds, tail: build.tail.split("\n").filter(Boolean).slice(-6) },
    committed: await committedBundle(appDir),
  };
}
