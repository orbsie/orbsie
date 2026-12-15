import { build } from "esbuild";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { PLAYER_RUNTIME_BUILD_OPTIONS } from "./player-stubs/player-build.mjs";
// Publication verification rejects oversized player files, so the build fails
// closed before a release can ship a runtime that every publish would reject.
const {
  outputFiles: [publicationLimitsModule],
} = await build({
  entryPoints: ["src/lib/publication-limits.ts"],
  bundle: true,
  format: "esm",
  write: false,
});
const {
  MAX_PUBLICATION_ARTIFACT_BYTES,
  MAX_RIGID_BODY_JS_BYTES,
  MAX_RUNTIME_JS_BYTES,
  PLAYER_RUNTIME_BUDGET_BYTES,
} = await import(
  `data:text/javascript;base64,${Buffer.from(publicationLimitsModule.text).toString("base64")}`
);
// Tests may lower the runtime budget; it can never exceed the hard ceiling.
const runtimeBudgetOverride = process.env.ORBSIE_PLAYER_RUNTIME_BUDGET_BYTES;
const runtimeBudget =
  runtimeBudgetOverride === undefined || runtimeBudgetOverride === ""
    ? PLAYER_RUNTIME_BUDGET_BYTES
    : Number(runtimeBudgetOverride);
if (
  !Number.isSafeInteger(runtimeBudget) ||
  runtimeBudget <= 0 ||
  runtimeBudget > MAX_RUNTIME_JS_BYTES
)
  throw new Error(
    `ORBSIE_PLAYER_RUNTIME_BUDGET_BYTES must be a positive integer no larger than ${MAX_RUNTIME_JS_BYTES}.`,
  );
const playerFileBudgets = [
  ["runtime.js", runtimeBudget],
  ["rigid-body.js", MAX_RIGID_BODY_JS_BYTES],
  ["runtime.css", MAX_PUBLICATION_ARTIFACT_BYTES],
  ["generated-geometry-worker.js", MAX_PUBLICATION_ARTIFACT_BYTES],
  ["asset-geometry-worker.js", MAX_PUBLICATION_ARTIFACT_BYTES],
  ["asset-standalone-worker.js", MAX_PUBLICATION_ARTIFACT_BYTES],
];
async function enforcePlayerBudgets() {
  const overBudget = [];
  for (const [file, budget] of playerFileBudgets) {
    const { size } = await stat(`public/player/${file}`);
    if (size > budget)
      overBudget.push(`${file} is ${size} B; budget ${budget} B`);
  }
  if (overBudget.length) {
    console.error(
      `Player bundle exceeds its publication budget:\n  ${overBudget.join("\n  ")}`,
    );
    process.exit(1);
  }
}
// --check-budget runs only the gate, against the player files already built.
if (process.argv.includes("--check-budget")) {
  await enforcePlayerBudgets();
  console.log("Player bundle is inside its publication budget.");
  process.exit(0);
}
await mkdir("public/player", { recursive: true });
const catalogManifest = JSON.parse(
  await readFile("assets/catalog/manifest.json", "utf8"),
);
const playbackManifest = {
  maxAssetBytes: catalogManifest.policy.maxCheckedInBytes,
  assets: catalogManifest.assets.map(
    ({
      id,
      path,
      sizeBytes,
      sha256,
      bounds,
      tags,
      runtimeProfile,
      materialProfile,
      detailFamily,
    }) => ({
      id,
      path,
      sizeBytes,
      sha256,
      bounds: { min: bounds.min, max: bounds.max },
      tags: tags.filter((tag) => tag === "platform" || tag === "bridge"),
      ...(runtimeProfile ? { runtimeProfile } : {}),
      ...(materialProfile ? { materialProfile } : {}),
      ...(detailFamily ? { detailFamily } : {}),
    }),
  ),
};
await writeFile(
  "assets/catalog/playback-manifest.json",
  JSON.stringify(playbackManifest, null, 2) + "\n",
);
await import("./build-modeling-worker.mjs");
const generatedWorker = await build({
  entryPoints: ["src/lib/generated-geometry-worker.ts"],
  bundle: true,
  metafile: true,
  minify: true,
  format: "esm",
  outfile: "public/player/generated-geometry-worker.js",
});
const assetWorker = await build({
  entryPoints: ["src/lib/asset-geometry-worker.ts"],
  bundle: true,
  metafile: true,
  minify: true,
  format: "esm",
  outfile: "public/player/asset-geometry-worker.js",
});
const rigidBodyEngine = await build({
  entryPoints: ["src/lib/game-rigid-body.ts"],
  bundle: true,
  metafile: true,
  minify: true,
  format: "esm",
  platform: "browser",
  outfile: "public/player/rigid-body.js",
});
await copyFile(
  "node_modules/@dimforge/rapier3d-deterministic-compat/LICENSE",
  "public/player/rigid-body-LICENSE.txt",
);
const scopedPlayback = { ORBSIE_SCOPED_PLAYBACK: "true" };
const standaloneAssetWorker = await build({
  entryPoints: ["src/lib/asset-geometry-worker.ts"],
  bundle: true,
  metafile: true,
  minify: true,
  format: "esm",
  outfile: "public/player/asset-standalone-worker.js",
  define: scopedPlayback,
});
const player = await build({
  ...PLAYER_RUNTIME_BUILD_OPTIONS,
  outfile: "public/player/runtime.js",
});
for (const result of [player, standaloneAssetWorker])
  for (const output of Object.values(result.metafile.outputs))
    if (
      [
        "assets/catalog/manifest.json",
        "assets/catalog/playback-manifest.json",
        "src/lib/surface-material-library.json",
      ].some((path) => output.inputs[path]?.bytesInOutput)
    )
      throw new Error(
        "Standalone playback must carry only the world's catalog records.",
      );
await enforcePlayerBudgets();
const paths = [
  "src/player/main.tsx",
  "src/player/player.css",
  "src/components/world.tsx",
  "src/lib/store.ts",
  "src/lib/generation-connection.ts",
  "src/lib/modeling.ts",
  "src/lib/modeling-policy.ts",
  "src/lib/browser-modeling.ts",
  "src/lib/browser-modeling-connection.ts",
  "src/lib/browser-modeling-kernel.ts",
  "src/lib/browser-modeling-errors.ts",
  "src/lib/browser-modeling-manifold.ts",
  "src/lib/browser-modeling-glb.ts",
  "src/lib/browser-modeling-queue.ts",
  "src/lib/browser-modeling-worker.ts",
  "src/lib/assembly-fit.ts",
  "src/lib/assembly-fit-client.ts",
  "src/lib/assembly-inspection.ts",
  "src/lib/assembly-solid-kernel.ts",
  "src/lib/object-mesh-inspection.ts",
  "src/lib/object-review-evidence.ts",
  "src/lib/object-review-evidence-client.ts",
  "src/lib/generated-models.ts",
  "src/lib/cloud-generated-models.ts",
  "src/lib/cloud-generation-journal.ts",
  "src/lib/generation-journal.ts",
  "src/lib/parcel-transition.ts",
  "src/lib/generated-glb.ts",
  "src/lib/generated-geometry.ts",
  "src/lib/generated-geometry-core.ts",
  "src/lib/generated-geometry-error.ts",
  "src/lib/generated-geometry-queue.ts",
  "src/lib/generated-geometry-worker.ts",
  "src/lib/use-generated-geometry.ts",
  "src/lib/asset-catalog.ts",
  "src/lib/asset-policy.ts",
  "src/lib/asset-geometry.ts",
  "src/lib/asset-geometry-core.ts",
  "src/lib/asset-geometry-error.ts",
  "src/lib/asset-geometry-queue.ts",
  "src/lib/asset-geometry-worker.ts",
  "src/lib/use-asset-geometry.ts",
  "assets/catalog/manifest.json",
  "src/lib/protocol.ts",
  "src/lib/fixtures.ts",
  "src/lib/geometry.ts",
  "src/lib/gameplay.ts",
  "src/lib/game-program.ts",
  "src/lib/game-session.ts",
  "src/lib/render-budget.ts",
  "scripts/player-stubs/player-build.mjs",
  "LICENSE",
];
const sources = {};
const bundledSources = [
  rigidBodyEngine,
  generatedWorker,
  assetWorker,
  standaloneAssetWorker,
  player,
].flatMap((result) =>
  Object.keys(result.metafile.inputs).filter(
    (path) =>
      path.startsWith("src/") ||
      path.startsWith("assets/") ||
      path.startsWith("scripts/player-stubs/"),
  ),
);
for (const path of new Set([...paths, ...bundledSources])) {
  if (path === "assets/catalog/manifest.json") {
    sources[path] = JSON.stringify({
      ...catalogManifest,
      assets: [],
      sources: [],
    });
  } else if (path === "assets/catalog/playback-manifest.json") {
    sources[path] = JSON.stringify({ ...playbackManifest, assets: [] });
  } else if (path === "src/lib/surface-material-library.json") {
    sources[path] = JSON.stringify({ version: 1, materials: [] });
  } else {
    sources[path] = await readFile(path, "utf8");
  }
}
sources["build-source.mjs"] =
  `import {build} from 'esbuild';import {existsSync} from 'node:fs';import {playerStubPlugin} from './scripts/player-stubs/player-build.mjs';if(existsSync('rigid-body.js'))await build({entryPoints:['src/lib/game-rigid-body.ts'],bundle:true,minify:true,format:'esm',platform:'browser',outfile:'rigid-body.js'});await build({entryPoints:['src/lib/generated-geometry-worker.ts'],bundle:true,minify:true,format:'esm',outfile:'generated-geometry-worker.js'});await build({entryPoints:['src/lib/asset-geometry-worker.ts'],bundle:true,minify:true,format:'esm',outfile:'asset-geometry-worker.js',define:{ORBSIE_SCOPED_PLAYBACK:'true'},alias:{'@':'./src'}});await build({entryPoints:['src/player/main.tsx'],bundle:true,minify:true,jsx:'automatic',format:'esm',outfile:'runtime.js',define:{'process.env.NODE_ENV':'"production"',ORBSIE_SCOPED_PLAYBACK:'true',ORBSIE_STANDALONE_PLAYER:'true',ORBSIE_STANDALONE_WORKER:JSON.stringify('./generated-geometry-worker.js'),ORBSIE_STANDALONE_ASSET_WORKER:JSON.stringify('./asset-geometry-worker.js')},alias:{'@':'./src'},plugins:[playerStubPlugin]});`;
await writeFile("public/player/source.json", JSON.stringify(sources));
