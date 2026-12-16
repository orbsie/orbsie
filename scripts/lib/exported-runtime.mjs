// Replaying a pinned saved export with another standalone player build.
//
// A saved world ZIP carries the player it was exported with. To check that
// today's player still plays it, a verifier serves the same project, page and
// models with only the runtime files replaced, for example from public/player
// after `node scripts/build-player.mjs`.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Exported file name -> file name in a scripts/build-player.mjs output. */
export const EXPORTED_RUNTIME_FILES = Object.freeze({
  "runtime.js": "runtime.js",
  "runtime.css": "runtime.css",
  "generated-geometry-worker.js": "generated-geometry-worker.js",
  "asset-geometry-worker.js": "asset-standalone-worker.js",
});

/** The runtime files of a player build, under the names an export uses. */
export async function readExportedRuntimeOverride(runtimeDir) {
  const overrides = {};
  for (const [exported, built] of Object.entries(EXPORTED_RUNTIME_FILES))
    overrides[exported] = new Uint8Array(
      await readFile(join(resolve(runtimeDir), built)),
    );
  return overrides;
}
