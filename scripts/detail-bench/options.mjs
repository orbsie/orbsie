/**
 * CLI checks for the detail bench that must fail before any capture starts:
 * comparison directories, the server port and the identity of the server
 * being measured.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { isAbsolute, join, resolve } from "node:path";
import { BENCH_ROOT } from "./corpus.mjs";

/** An invalid option or environment: the CLI prints the message without a stack. */
export function usageError(message) {
  const error = Error(message);
  error.code = "BENCH_USAGE";
  return error;
}

/**
 * Resolve --baseline or --compare. A relative path is tried against the
 * working directory first, then against the bench checkout, so
 * `--baseline docs/evidence/detail-bench-20261215/baseline` works from a
 * candidate worktree that does not have the baseline. Throws when the
 * directory lacks any of `require`.
 */
export function resolveRunDir(spec, { flag = "--baseline", require = ["metrics.json"], cwd = process.cwd(), benchRoot = BENCH_ROOT } = {}) {
  if (spec === undefined || spec === null || spec === false) return undefined;
  if (spec === true || String(spec).trim() === "") throw usageError(`${flag} needs a directory.`);
  const candidates = isAbsolute(spec) ? [resolve(spec)] : [resolve(cwd, spec), resolve(benchRoot, spec)];
  const tried = [];
  for (const dir of [...new Set(candidates)]) {
    const missing = require.filter((file) => !existsSync(join(dir, file)));
    if (!missing.length) return dir;
    tried.push(`${dir} (missing ${missing.join(", ")})`);
  }
  throw usageError(`${flag} ${spec}: no directory with ${require.join(" and ")}. Tried ${tried.join("; ")}.`);
}

function canListen(port, host) {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", (error) => done(error.code === "EADDRINUSE" || error.code === "EACCES" ? false : true));
    server.listen({ port, host, exclusive: true }, () => server.close(() => done(true)));
  });
}

function answers(port, host) {
  return new Promise((done) => {
    const socket = createConnection({ port, host });
    const finish = (value) => {
      socket.destroy();
      done(value);
    };
    socket.setTimeout(1000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/**
 * Throws when anything listens on the port, so `next start` cannot fail
 * with EADDRINUSE while another server answers the readiness poll.
 */
export async function assertPortFree(port, host = "127.0.0.1") {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw usageError(`Invalid port ${port}.`);
  const busy = (await answers(port, host)) || !(await canListen(port, host));
  if (busy) throw usageError(`Port ${port} is already in use on ${host}. Pick a free --port, or measure that server with --origin http://${host}:${port} --app-dir <its checkout>.`);
}

/** The checkout's last `next build` id, or null. */
export async function localBuildId(appDir) {
  const file = join(appDir, ".next", "BUILD_ID");
  return existsSync(file) ? (await readFile(file, "utf8")).trim() : null;
}

/**
 * True when the server at origin serves this build: its static build
 * manifest lives under /_next/static/<BUILD_ID>/, which no other build has.
 */
export async function servesBuild(origin, buildId) {
  try {
    const response = await fetch(`${origin}/_next/static/${encodeURIComponent(buildId)}/_buildManifest.js`, {
      signal: AbortSignal.timeout(5000),
    });
    await response.arrayBuffer().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Check that the server at origin was built from appDir. Throws on a
 * mismatch; returns { buildId, verified }.
 */
export async function verifyServedBuild(origin, appDir) {
  const buildId = await localBuildId(appDir);
  if (!buildId) return { buildId: null, verified: false, note: `${appDir} has no .next/BUILD_ID` };
  if (!(await servesBuild(origin, buildId)))
    throw usageError(`The server at ${origin} does not serve the build in ${appDir} (BUILD_ID ${buildId}). Another server may hold the port, or the checkout was rebuilt after the server started.`);
  return { buildId, verified: true };
}
