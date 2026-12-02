import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const project = dirname(root);
const outputDirectory = join(project, "public/modeling");
const nodeWorkerDirectory = join(project, ".orbsie/manifold-preflight");

await mkdir(outputDirectory, { recursive: true });
await Promise.all([
  build({
    entryPoints: [join(project, "src/lib/browser-modeling-worker.ts")],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    external: ["module"],
    outfile: join(outputDirectory, "worker.js"),
  }),
  build({
    entryPoints: [join(project, "src/lib/server/manifold-preflight-worker.ts")],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "node",
    target: "node22",
    outfile: join(nodeWorkerDirectory, "worker.mjs"),
  }),
  build({
    entryPoints: [join(project, "src/lib/game-verification-worker.ts")],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    define: {
      ORBSIE_SCOPED_PLAYBACK: "true",
      ORBSIE_BROWSER_VERIFICATION_WORKER: "true",
    },
    supported: { "template-literal": false },
    plugins: [
      {
        name: "simulation-three-core",
        setup(builder) {
          // Simulation uses geometry and transforms without loading a renderer.
          builder.onResolve({ filter: /^three$/ }, () => ({
            path: fileURLToPath(import.meta.resolve("three/src/Three.Core.js")),
          }));
        },
      },
    ],
    outfile: join(outputDirectory, "game-verification-worker.js"),
  }),
]);
await copyFile(
  join(
    project,
    "node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm",
  ),
  join(nodeWorkerDirectory, "emscripten-module.wasm"),
);

// Keep the pinned runtime asset and its license beside the worker. The
// provenance record is committed separately and remains untouched here.
await copyFile(
  join(project, "node_modules/manifold-3d/manifold.wasm"),
  join(outputDirectory, "manifold.wasm"),
);
await copyFile(
  join(project, "node_modules/manifold-3d/LICENSE"),
  join(outputDirectory, "manifold-LICENSE.txt"),
);
