import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { build, type Metafile } from "esbuild";
import { beforeAll, expect, it } from "vitest";
import {
  MAX_RUNTIME_JS_BYTES,
  PLAYER_RUNTIME_BUDGET_BYTES,
} from "../src/lib/publication-limits";
import {
  PLAYER_RUNTIME_BUILD_OPTIONS,
  PLAYER_STUBS,
} from "../scripts/player-stubs/player-build.mjs";

// Modules that only the stubbed originals import. If any reappears, a new
// static import has pulled editor or landing-only code back into the player.
const DROPPED_WITH_STUBS = [
  /^src\/lib\/landing-orb-miniatures\.ts$/,
  /^src\/lib\/landing-orb-model-[a-z]+\.ts$/,
  /^src\/lib\/server\/campaign-authoring\.ts$/,
  /^src\/lib\/campaign-verification\.ts$/,
];

let runtimeInputs: string[] = [];
let runtimeBytes = 0;

beforeAll(async () => {
  const result = await build({
    ...PLAYER_RUNTIME_BUILD_OPTIONS,
    outfile: "/dev/null/runtime.js",
    write: false,
    logLevel: "silent",
  });
  const metafile = result.metafile as Metafile;
  const [output] = Object.values(metafile.outputs).filter(
    (entry) => entry.entryPoint === "src/player/main.tsx",
  );
  runtimeInputs = Object.keys(output.inputs);
  runtimeBytes = output.bytes;
}, 120_000);

it("keeps the build budget below the publication verification ceiling", () => {
  expect(PLAYER_RUNTIME_BUDGET_BYTES).toBeLessThan(MAX_RUNTIME_JS_BYTES);
  expect(PLAYER_RUNTIME_BUDGET_BYTES).toBe(
    Math.floor(MAX_RUNTIME_JS_BYTES * 0.9),
  );
});

function runBuildGate(budgetOverride?: string) {
  return spawnSync(
    process.execPath,
    ["scripts/build-player.mjs", "--check-budget"],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        ORBSIE_PLAYER_RUNTIME_BUDGET_BYTES: budgetOverride ?? "",
      },
      timeout: 60_000,
    },
  );
}

it("fails the player build with actual and budget bytes when runtime.js is over budget", () => {
  const size = statSync("public/player/runtime.js").size;
  const gate = runBuildGate(String(size - 1));

  expect(gate.status).toBe(1);
  expect(gate.stderr).toContain(
    `runtime.js is ${size} B; budget ${size - 1} B`,
  );
});

it("passes the player build gate at the default budget", () => {
  const gate = runBuildGate();

  expect(gate.stderr).toBe("");
  expect(gate.status).toBe(0);
});

it("rejects a budget override above the publication ceiling", () => {
  const gate = runBuildGate(String(MAX_RUNTIME_JS_BYTES + 1));

  expect(gate.status).not.toBe(0);
  expect(gate.stderr).toContain(
    "ORBSIE_PLAYER_RUNTIME_BUDGET_BYTES must be a positive integer",
  );
});

it("ships a player runtime inside its build budget", () => {
  expect(
    readFileSync("public/player/runtime.js").byteLength,
  ).toBeLessThanOrEqual(PLAYER_RUNTIME_BUDGET_BYTES);
});

it("builds the player runtime from source inside its build budget", () => {
  expect(runtimeBytes).toBeGreaterThan(0);
  expect(runtimeBytes).toBeLessThanOrEqual(PLAYER_RUNTIME_BUDGET_BYTES);
});

it("bundles the stand-ins instead of landing-art and editor-only modules", () => {
  for (const stubbed of Object.keys(PLAYER_STUBS))
    expect(
      runtimeInputs.filter((input) => input.replace(/\.tsx?$/, "") === stubbed),
    ).toEqual([]);
  for (const dropped of DROPPED_WITH_STUBS)
    expect(runtimeInputs.filter((input) => dropped.test(input))).toEqual([]);
  expect(runtimeInputs).toContain("scripts/player-stubs/landing-art.ts");
  expect(runtimeInputs).toContain("scripts/player-stubs/editor-only.ts");
  // Themes and presentation stay real: the workspace still reads them.
  expect(runtimeInputs).toContain("src/lib/landing-orb-themes.ts");
  expect(runtimeInputs).toContain("src/lib/landing-orb-presentation.ts");
});

async function runtimeExports(entryPoint: string) {
  const result = await build({
    entryPoints: [entryPoint],
    bundle: false,
    metafile: true,
    write: false,
    format: "esm",
    outdir: "/dev/null",
    logLevel: "silent",
  });
  return Object.values(result.metafile.outputs)[0].exports;
}

it("gives every stand-in the runtime exports of the module it replaces", async () => {
  // Dynamic import() namespaces are not checked by esbuild, so compare the
  // export lists explicitly. Static named imports fail the build if missing.
  const stubExports = new Map<string, string[]>();
  for (const [source, stub] of Object.entries(PLAYER_STUBS)) {
    if (stub !== "editor-only.ts") continue;
    const path = `scripts/player-stubs/${stub}`;
    if (!stubExports.has(path))
      stubExports.set(path, await runtimeExports(path));
    const real = await runtimeExports(`${source}.ts`);
    expect(real.length).toBeGreaterThan(0);
    expect(stubExports.get(path)).toEqual(expect.arrayContaining(real));
  }
});

it("degrades the never-mounted landing globe instead of failing", async () => {
  const stub = await import("../scripts/player-stubs/landing-art");
  expect(stub.LandingOrbLandmarks({} as never)).toBeNull();
  const geometry = stub.landingOrbGeometry({} as never, undefined, false);
  expect(geometry.getAttribute("position").count).toBeGreaterThan(0);
  geometry.dispose();
});

it("rejects loudly if the player ever reaches editor-only code", async () => {
  const stub = await import("../scripts/player-stubs/editor-only");
  await expect(
    stub.runAuthoringPlaytest(
      {} as never,
      {} as never,
      new AbortController().signal,
    ),
  ).rejects.toThrow("editor-only");
  await expect(stub.createCampaignFromPrompt({} as never)).rejects.toThrow(
    "not part of the standalone player",
  );
});
