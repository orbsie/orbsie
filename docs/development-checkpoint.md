# Development checkpoint

## Active task and authorization — 2026-12-14

Implement the [catalog quality plan](catalog-quality-plan-20261214.md). Owner said “continue,” explicitly overriding the below-20% Codex stop rule for this work. Direct OpenAI Astra low remains the funding/model path, with production generation maximum 65,536 and compaction. Never add OpenRouter or share credentials with workers.

**No new paid inference is authorized.** The earlier eight-call allowance is exhausted. A pending async question asks for four user turns (two creations, two follow-ups), at most16 provider requests including catalog lookups, 16,384 output tokens per request, no retry/review/automatic continuation. Do not infer approval from elapsed time. All current acceptance uses authored fixtures and zero provider calls.

## Source and integration

Main `71ec25c8` includes bounded native catalog tools, visual references, part editing, articulation/animation, interaction templates, spherical traversal, light switching, material profiles, adaptive texture families, conservative planar LOD and static instancing. Exactly50 independently reviewed focal candidates and12 coherent kit guides are integrated. Typed actual starter scenes are the last pending product integration.

Latest changes after the tested candidate:
- `77a900bc`: explicit `ORBSIE_CATALOG_LOOKUP_ROUNDS=3` can retain bounded lookups when `ORBSIE_GENERATION_CONTINUATIONS=0`; default legacy behavior remains off. `/api/config` reports the effective ceiling.41 targeted tests passed.
- `e08ae46f`/`71ec25c8`: first-party obsolete editor streams return409 `EDITOR_UPDATE_REQUIRED` before admission/provider/free-charge. Current clients send `X-Orbsie-Editor-Scene-Stream:1`. Worker178 tests passed. Root restored store's first-statement `"use client"`; do not put imports before it.
- Root dirty `asset-catalog-tools.ts` awaits worker's `catalog-scene-kit-starters.ts`: returns compact measured `starterLayout`, never the whole project. Root config ceiling regression is also pending test/commit.

Build/release changes need final integrated tests and optimized rebuild after starters land. Generated player/workers/source were last rebuilt at `bad5f6a8`; regenerate for final source.

## Workers

Isolated worktrees live under `../.orbsie-catalog-20261214/`.
- `catalog_browser`, branch `codex/catalog-scene-kit-starters-20261214`: owns new starter helper/tests/browser script and evidence. All12 construct and render. Final cave control occlusion/harbor framing/maze blocked shortcut corrections underway. API `createCatalogSceneKitStarter(id, resolveAsset?)` returns project, pins, roles, verification, compact layout. Send helper commit first, evidence follow-up. No paid calls.
- `catalog_acceptance`: independent starter source-fit/visual/input review; owns untracked `docs/catalog-starter-composition-review-20261214.md`. Simulated witnesses must remain distinct from actual browser input. Review final corrected batch.
- `catalog_planet`, branch `codex/catalog-live-harness-20261214`: prepare-only bounded live harness, ledger, evidence/accounting tests and docs. No inference without root approval. Root owns secrets, authorization artifact and actual execution.
- Generation/runtime/ingestion workers completed and integrated; no further work assigned.

## Deployment and storage

Production app is still `b9c35a72cb3954fb618b5bfa5c0b21b8966c9537`, deployment `dpl_8Mscd1z8GVF53REW81ogWANqsgyt`, https://orbsie.com. Catalog pointer still `3810cfa3e6164f6935b31c2cba2501a04326fc737bdfd233d2251d64d41f7196`. No catalog-wave production promotion yet.

Protected candidate source `bad5f6a8`: https://orbsie-lq8hpd12c-grappeggias-projects.vercel.app / `dpl_3s6wN1DHcehhKZQnogaQwsK7L8m5`. Build, config GET and free-access resume browser fixture passed, zero provider calls. Evidence `docs/evidence/catalog-protected-candidate-20261214`. This candidate predates starter/lookup/compatibility changes; deploy final candidate before promotion.

Development catalog fully promoted: `2026-12-14.catalog-quality-c3`, SHA `9e013254ac78d576f9de9e4558c89d85044dc3d2bd88669ee00b40897413f146`,1407 supplemental +123 bundled =1530 records/1528 geometry groups/135 animated. Evidence `docs/evidence/catalog-quality-20261214/dev-release.json`.

**All production immutable assets are uploaded and hash-verified**, with no pointer change. Sequential batches: first442 records/459 unique objects, next285/297objects, final138/147objects. Logs `/dev/shm/orbsie-catalog-{next285,final138}-prod-upload.log`. Publish compatible app first, then promote catalog batches (24 stage directory maximum per command):
1. `review-approved-static-v2/*`, `review-approved-animation-v3/*`, `review-approved-static-wave-two-v2/*`:20dirs/442records.
2. `review-approved-static-wave-three-v2/*`, `review-approved-motion-supply-v3/*`:21dirs/285records.
3. `review-approved-static-wave-four-v2/*`, `moon-rock-01-detail-candidate-20261214`, `fern-02-cutout-admission-20261214`:8dirs/138records.
All paths relative to sibling `staged/`. CLI `node scripts/catalog-release.mjs promote gs://orbsie-assets-prod VERSION DIRS...` validates immutable bytes and CAS/readback. Root owns promotion; no worker cloud writes.

## Evidence and honest limits

Optimized source `bad5f6a8` build passed; disconnected228-file reconstruction passed; integrated168 tests/13suites plus6 release CLI checks passed. Final parts/reference/storybook fixtures are committed in `docs/evidence/catalog-final-*`. Storybook actual editor WebGL and disconnected WebGL/Canvas2D touch all passed independent light pixel on/off/reset, held animated lantern, radial orbit, collect/restart, persistence and exact GLB/license ZIP. These are authored fixtures, not fresh one-shot generation or physical phones.

Catalog inventory:863 ordinary additions +MoonRock family +Fern card derivative; three texture resolutions are one model.50 of62 focal candidates accepted after124 close views and34 source poses,17 animated. Moon Rock1K improves measured pitting vs512;2K benefit at measured camera is not demonstrated. Fern is a36-triangle authored cutout derivative, not native scanned geometry.

Frozen expanded retrieval31/56 answerable top-five description queries;95% target unmet. Do not tune held-outs or relax labels. No new live quality, blind preference, physical-device FPS/accessibility or GA claim. Later3000/10000 inventory stages remain future roadmap. See [implementation status](catalog-implementation-status-20261214.md).

## Next steps / operating notes

Integrate starter and harness commits; verify all12 tool layouts fit8KiB and respect digest/capability gates. Run changed tests, optimized build and disconnected source reconstruction; commit generated artifacts and push. Deploy protected final candidate with normal production budget; validate current free-access fixture and obsolete-client409 using invalid bodies (zero inference). Promote app, then three catalog batches; verify public config/runtime hashes and new exact model/license bytes. Run isolated bounded live validation only if the pending authorization arrives. Update this checkpoint/status with final source/deployment/catalog identifiers.

Local stale optimized server3148 session45098 uses bad5 build; stop before rebuilding. Use `TMPDIR=/dev/shm` (intermittent /tmp quota errors), Vitest maxWorkers4, slowCLI maxWorkers1/testTimeout15000. Private bypass `/tmp/orbsie-delight-bypass.private.env`; never print. Vercel CLI `/home/marcos/.local/bin/vercel`, scope `grappeggias-projects`. Keep main source directive first. Use completion notifications, not repeated status polls.

[Archived earlier checkpoint](archive/development-checkpoint-pre-catalog-integration-20261214.md)
