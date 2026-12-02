#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const app = process.env.TEST_URL ? new URL(process.env.TEST_URL) : undefined;
if (
  !app ||
  app.protocol !== "http:" ||
  !["localhost", "127.0.0.1", "[::1]"].includes(app.hostname) ||
  app.href !== `${app.origin}/` ||
  process.argv.length !== 3
)
  throw Error(
    "Run with TEST_URL set to a running local Orbsie build and pass a new evidence directory.",
  );

const output = resolve(process.argv[2]);
const scripts = fileURLToPath(new URL(".", import.meta.url));
await mkdir(output);
const cases = [
  { name: "maze", file: "verify-grid-controller-browser.mjs" },
  {
    name: "object",
    file: "verify-authoring-review-loop.mjs",
    args: [join(output, "object")],
    env: {
      AUTHORING_REVIEW_OBJECT_INSPECTION_ONLY: "1",
      AUTHORING_REVIEW_FAILURE_ONLY: "",
    },
  },
  { name: "world-edit", file: "verify-queued-follow-up.mjs" },
  { name: "assembly", file: "verify-assembly-fit-browser.mjs" },
  {
    name: "animated-platformer",
    file: "verify-game-traversal-browser.mjs",
    args: ["--keyframes"],
  },
  {
    name: "independent-export",
    file: "verify-model-export.mjs",
    args: [join(output, "export")],
    env: { ORBSIE_VERIFY_ARCHIVE: "1", ORBSIE_VERIFY_MATERIAL_SLOTS: "1" },
  },
];
const startedAt = new Date().toISOString();
const results = [];
for (const { name, file, args = [], env = {} } of cases) {
  const started = performance.now();
  const log = `${name}.log`;
  let result;
  try {
    result = await run(process.execPath, [join(scripts, file), ...args], {
      env: { ...process.env, TEST_URL: app.origin, ...env },
      timeout: 180_000,
    });
  } catch (error) {
    result = error;
  }
  await writeFile(
    join(output, log),
    [result.stdout, result.stderr].filter(Boolean).join("\n"),
  );
  const status = result instanceof Error ? "failed" : "passed";
  const elapsedMs = Math.round(performance.now() - started);
  results.push({ name, status, elapsedMs, log });
  console.log(`${name} ${status} in ${(elapsedMs / 1000).toFixed(1)} s`);
}
const passed = results.every(({ status }) => status === "passed");
await writeFile(
  join(output, "benchmarks.json"),
  `${JSON.stringify({ startedAt, evidenceType: "browser-fixtures", passed, results }, null, 2)}\n`,
);
process.exitCode = passed ? 0 : 1;
