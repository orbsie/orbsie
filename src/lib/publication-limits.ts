// Shared by publication verification (server) and scripts/build-player.mjs.
// Keep this module dependency-free: the build script loads it with esbuild.

// Hard ceilings enforced when a publication manifest is produced and again
// when the public deployment is verified. Raising a ceiling only loosens the
// checks, so releases that were already published keep verifying.
export const MAX_RUNTIME_JS_BYTES = 3 * 1024 * 1024;
export const MAX_RIGID_BODY_JS_BYTES = 5 * 1024 * 1024;
export const MAX_PUBLICATION_ARTIFACT_BYTES = 2 * 1024 * 1024;

// The player build fails when runtime.js grows past this budget, leaving
// 10% headroom below the verification ceiling so a release can never ship a
// runtime that every publish would reject.
export const PLAYER_RUNTIME_BUDGET_BYTES = Math.floor(
  MAX_RUNTIME_JS_BYTES * 0.9,
);
