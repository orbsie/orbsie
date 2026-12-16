/**
 * Model-facing exposure of the detail generator shorthand. While false, no
 * command schema, prompt or catalogue text offers `{kind:"detail"}` to any
 * provider, so the stream expansion stays inactive and every system prompt is
 * byte-identical to the release without generators. W3-AUTHOR flips this
 * single revert constant after its live check. Server code (deterministic
 * completion) may still expand generators while this is off.
 *
 * Blockers for turning this on. Each limit predates the generators, but every
 * distinct seed, size or colour is a distinct model, so generator worlds reach
 * them routinely. Measured by the W1-GENCORE review and detail bench:
 *
 * 1. Decode queue (W3-GLBFINISH): generated-geometry-queue.ts MAX_QUEUED
 *    holds 8 queued decodes plus 1 active and rejects the rest; nothing
 *    retries them (use-generated-geometry.ts keeps the error), so a world
 *    with more than 9 distinct generated models shows formation shells.
 * 2. Generated-model export budget (W3-GLBFINISH): generated-bundle.ts
 *    TOTAL_BUDGET and orb-archive.ts MAX_GENERATED_BUNDLE_BYTES are 6 MB,
 *    about 25-30 distinct broadleaf trees (190-235 KB each); export and
 *    publish fail beyond it.
 * 3. Server pre-bake limit (owner of initial-authoring-geometry.ts):
 *    MAX_INITIAL_GEOMETRY_BAKES is 16 distinct jobs, keyed by recipe and
 *    colour. Above it the server bakes nothing for the whole world and every
 *    bake moves to the device, about 1 s each at 4x CPU throttling.
 * 4. Memory (W3-GLBFINISH with the lead): a 96-tree world of 9 distinct
 *    generator models raised the JS heap from about 73-111 MB to about
 *    215-228 MB and restore time by 0.9-3.1 s, through the existing render
 *    path for generated models. Phones need a budget before the flip.
 * 5. Selected-object snapshots (W3-AUTHOR): the generation.ts call
 *    `project: modelingSceneSnapshot(project)` must pass `{ selectedId }` so
 *    the selected generator object keeps its full recipe.
 * 6. Prompts (W3-AUTHOR): ask the model to reuse one seed and size for
 *    repeated objects, so identical specs share one model and one bake.
 */
export const DETAIL_GENERATORS_MODEL_FACING = false;
