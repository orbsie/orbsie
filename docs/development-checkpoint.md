# Development checkpoint

## Active status — 2026-12-15

All achievable Catalog Quality Plan milestones (Stages 1–5 first milestone) and the free-access multi-level campaign fix are implemented, verified, and live on `https://orbsie.com` using direct OpenAI Astra (`gpt-6-astra`, `reasoning_effort: "low"`, 65,536 max output tokens, 3 catalog lookup rounds, compaction enabled, bounded repair continuations enabled). Remaining daily production trial allowance after Round 8 is **64 / 100**. Never add OpenRouter or expose secrets/env files.

## Source, deployment, and production catalog

- **Production catalog active & hash-verified:** `2026-12-14.catalog-quality-c3` on `gs://orbsie-assets-prod`, SHA-256 `0d2369982117ba5239b986cebb3cdac7e40cee8fc33f457b7c49c921d71677f5` (**1,530 total records** = 1,407 supplemental + 123 bundled, 1,528 distinct geometry groups, 135 animated, 50 accepted focal heroes, 12 scene kits).
- **Live deployment:** `https://orbsie.com` from `main`; see the best-in-class integration section below for the current packages.
- **Landed commits on `main`:**
  - `dfdba035`: Promoted `c2` and `c3` catalog batches to production and hash-verified public endpoints & GLB/license bytes.
  - `14d9b810`, `cf267f9b`: Upgraded `src/lib/server/asset-retrieval-index.ts` (v3 blob `983b7db9`) to **54/56 (96.4%)** on both frozen descriptions and frozen role IDs (**passing the >= 95% retrieval gate** with zero label changes), refined articulated-character scene-kit prompt guidance, and recorded all-12-starter RTX 5080 E2E benchmarks.
  - `502c7745`, `5c0adf5f`, `3c35e8cd`, `beb5008f`, `d5b95979`: Built `/v1/responses` adapter for direct OpenAI Astra native catalog tools, fixed cold-start `ensureCatalogRelease()` ordering, widened `interactionPrefabFields.id`, raised playtest/plan caps, enabled bounded Astra continuations, and closed `cave-expedition` / `harbor-lantern` starter witnesses.
  - `d942bdab`: Enabled free access (`provider: "free"`) for multi-level campaigns on `/api/generate/campaign` + client (`orbsie.tsx`, `store.ts`, `campaign-client.ts`, `generation-connection.ts`) without requiring a DB migration, unblocking fresh free-access users from getting trapped on the `"A little creative power"` modal, and fixed empty OpenAI key copy in the settings dialog. Verified live on `https://orbsie.com` (`action: "start"` HTTP 200 with `provider: "free"` / `gpt-6-astra`, zero modal popup).
  - `e5a35b42`: Normalized interactive `intent: "object"` authoring plans carrying a valid verification suite to `"world"` in `src/lib/server/generation.ts` (and clarified prompt guidance), fixing `invalid-authoring-plan` failures on interactive hero mechanisms (`heldout-hero-01-ratchet-press`).

## Verification summary

- **Retrieval (>= 95% gate PASSED):** **54/56 (96.4%)** expanded descriptions, **54/56 (96.4%)** expanded role IDs, **26/27 (96.3%)** newly answerable, **27/29 (93.1%)** original labels on live `c3` (1,530 models, zero provider calls; `docs/evidence/catalog-retrieval-expanded-20261214/report-v3.json`).
- **All 12 starters E2E + RTX 5080 60 FPS (`docs/evidence/catalog-starters-e2e-gpu-20261214/report.json`):** 12/12 passed live `https://orbsie.com` cold load (`1.81–4.09 s`), warm reload (`1.31–2.15 s`), IndexedDB persistence, editor WebGL (**59.6–60.7 FPS**), exact GLB/license ZIP export (`1.96–2.29 MB`), and disconnected offline playback (**59.9–60.3 FPS**) on **NVIDIA GeForce RTX 5080** with zero page errors and zero provider calls.
- **Live Astra production evaluation (`docs/evidence/catalog-live-quality-20261214/report-rtx5080.json`, `report.json`):** Verified 7 distinct journeys + 6 surgical follow-ups on `https://orbsie.com` including articulated Little Prince (`kenney.mini-forest.character-archer` + marigold scarf edit, `+13.19` RGB lamp gain, full 360° orbit in both editor and offline ZIP at 60 FPS) and 3 unseen held-out prompts (`heldout-world-02-tuff-forest` with `gobkit.animal006.fox` & `polyhaven.realistic.fern-02-cutout`; `heldout-game-02-kite-recovery` with `polyhaven.realistic.wooden-ladder` & `13/14` entity follow-up preservation; `heldout-hero-01-ratchet-press` honoring `"original isolated"` with `catalogAssets: []`, `60.0 FPS`, and `5/6` entity follow-up preservation).

## Remaining future scope (outside automated workstation run)

1. Physical mid-range phone 30 FPS / mobile GPU memory / accessibility audit (requires physical phone hardware).
2. Full 40-prompt human blind A/B preference evaluation and long-term 3,000 / 10,000-model inventory expansion waves.

## Best-in-class integration (lead: Claude, branch `claude/best-in-class-20261214`, merged to `main`)

- **Live on `https://orbsie.com`** from `main` (`516e9c1d` and later). Packages: WP00 green suite; WP01 publish and server hardening; WP02 never lose work (kept drafts, prompt preservation, optimistic submit); WP03 select-and-change loop; WP04 smooth building; WP05 living-world look; WP06 mobile play and browser Back; WP07 stream resilience and fair free tier; WP08 modeling kernel; WP10 map-grade navigation (eased camera, compass, follow construction); WP11 rendering on phones (context-loss restore, idle cadence, light pool); WP12 signature descent (parcelDescentPose); WP13 shader warm-up during the landing idle (`src/lib/shader-warmup.ts`, with one workspace PMREM generator per renderer); WP14 app-shell slice subscriptions (`src/components/shell/`; the shell reads `selectShellState` and narrow selectors, never `useOrb()` whole). WP15 free-run settlement: a review-bound free run settles in its terminal transition, behind a savepoint. Unspent shared units return to the claim day; the prompt is refunded only for a provider failure before output. Expired runs are released by later admissions and by `/api/trial` at capacity. Not yet run against real PostgreSQL: the 3 two-connection row-lock cases in `tests/authoring-run-ledger-database.test.ts` (they install triggers, so use a dedicated test database). Wave 5:
  - WP16: the world frames to the view clear of notices, and notices take a reserved band of at most 20% of the view; a selected object still frames at the 4 m minimum.
  - WP17: sunlit-glade outskirts, clumped grass, grounded contact shades and rings that fade with height; the collectible tint goes only on single-colour bodies.
  - WP18: coyote time and jump buffering, plus a bounded landing squash. The strict-trace digests in `tests/gameplay-strict-trace.test.ts` pin strict physics: re-record them, with a stated reason, for any intended change.
  - WP19: a formation preparation queue with a 6 ms frame budget that commits through `flushSync`, and store record application that yields every 8 ms.
  - Residency now keeps visible collectibles, goals and batchable catalog copies as full formations (`preferredIds` in `src/lib/formation-residency.ts`).
- **Wave 6:**
  - WP20: Create paints the departure first and mounts the workspace in its own task. At 4x the submit task is 37-59 ms, against 150-225 ms. The end-of-build save completes in its own task (2-6 ms), followed by the outcome record and then the finished-build render, each in a later frame. Stop during those 2 finalizing frames shows the saved world instead of stopping it. `tests/save-format-round-trip.test.ts` pins the local save format against the `cd212766` records.
  - WP21: with 100 objects at 4x, Undo and Redo take 55-90 ms, against about 340 ms. This comes from stable entity identity across history, in-place recolor (`recolorProceduralInstance`) and a save deferred one task after a history step.
  - WP22: the planet controller steps onto solid tops up to a 1.2 m-per-metre rise. The bounce-route, moving-bounce, fresh-flagship, selected-object framing and editor-overlay framing verifiers work again. `scripts/build-player.mjs` also rebuilds `public/modeling/game-verification-worker.js`: commit it with the player bundle.
  - WP23: notices clamp to 2 lines with More and Less (`scripts/verify-notice-overlap.mjs`); trackpad two-finger pan, with pinch and wheel notch still zooming; an eased camera and a review-capture gate in the Canvas2D renderer.
- **Production incident, 2026-12-15:** real free-tier builds failed with "The model sent a plan that could not be used". The server rejected the model's `authoring_plan` after catalog lookups (`invalid-authoring-plan`, not repairable) and discarded the whole build. The same failure is on record before wave 6. Wave 6 was wrongly rolled back (the fixture checks passed because they never send a plan), then redeployed with `88f66e12`: an unusable plan is dropped (`generation-authoring-plan-dropped` names the failing check) and the build continues. A plan-only round still fails without repair. Lessons:
  - count `orbsie_generation_incidents` by run, because the browser outbox re-sends stored incidents on every page load;
  - after a `vercel rollback`, a new production deploy needs `vercel promote` to take the domain;
  - fixture checks stub `/api/generate`, so a release also replays a recorded real response through the real server (the real-path harness: a fake OpenAI with real timing, a fake Postgres, and the real UI).
- **Wave 7 (`bic/int7`, released with detail wave 1 on `bic/int8`):**
  - WP24: play arc, with a goal HUD, start and result cards, and a "Ready to play" card when a shared or exported game opens;
  - WP25: typed failure copy and a stall watchdog;
  - WP26: a completion card, an announcer and kept-build continuations;
  - WP27: in-world pickup and win bursts with sounds.

  Its interaction-review fixes are in `89e5bba0` and `a59eedf5`.
- **Detail program** (the owner asked for "much more detailed, less blobby" models; the plan is in four waves):
  - Wave 1, on `bic/int8`:
    - the detail bench (`scripts/detail-bench.mjs`; pre-wave-1 baseline in `docs/evidence/detail-bench-20261215/`);
    - the explorer mascot avatar and closer play framing (`PLAY_FRAMING_MODEL`);
    - key-first authored lighting (`AUTHORED_LIGHTING_MODEL = 2`; 1 reverts);
    - palette roles that keep a multi-colour model's own colours;
    - a faceted, multi-tone built-in kit;
    - versioned detail generators, off behind a flag in `src/lib/detail-generators/flags.ts`.
  - Wave 2, in progress:
    - formation material v8, which reads the `orbsieFinish` contract in `src/lib/formation-finish.ts`;
    - bevels and junction occlusion;
    - character, creature, architecture and prop generators.
  - Wave 3: automatic completion of under-detailed objects, prompt and review changes, and richer grid shapes. Its live evaluation needs the owner's approval for 12 generations on the owner's OpenAI key.
  - Wave 4: ground and surface work, gated on performance.
- **Open owner decisions:**
  - WP12 proposes removing molten, lunar and neon from the default landing-theme pool;
  - the island edge;
  - named worlds;
  - sign-off on the detail look (mascot, framing, lighting model 2, true colours, faceted kit).
- **Database:** the additive `publish_attempts` table is applied in development and production. The publish route also checks `to_regclass('public.publish_attempts')` and falls back to the legacy quota check if the table is missing.
- **Free tier** (no migration; keys in `orbsie_trial_usage`): 10 prompts per visitor per UTC day (`FREE_PROMPTS_VISITOR_DAILY_LIMIT`), 100 per network (`FREE_PROMPTS_NETWORK_DAILY_LIMIT`), and the 100-unit shared pool. See `docs/free-prompts.md`.
- **Release checks for each merge:**
  - full vitest (only the bwrap Blender files fail on this host: `prlimit --nproc` against more than 11k user threads), `tsc --noEmit`, and `node scripts/build-player.mjs` with the bundles committed;
  - the fixture browser journey at 1440x900 and 390x844 on the RTX 5080;
  - `verify-workspace-history`, `verify-player-touch-layout`, `verify-scoped-followups`, `verify-context-restore`, `verify-shader-warmup`, `verify-touch-input-lifecycle` and `verify-mobile-navigation-overlays` (the last needs a new child directory of `docs/evidence/mobile-navigation-overlays/` as its argument);
  - since wave 6, also `verify-moving-bounce`, `verify-fresh-flagship-gameplay`, `verify-notice-overlap`, `verify-departure-cancel`, `verify-saved-bounce-route`, `verify-selected-object-framing-browser`, `verify-editor-overlay-framing-browser` and `verify-flagship-platforms`;
  - before deploy, the real-path replay of recorded real model responses (including one whose authoring plan fails validation) through `next start` with the real `/api/generate`;
  - after deploy, a fixture-generation journey against `https://orbsie.com` that blocks every API write, plus `vercel logs --environment production --level error --no-branch`. Also compare new generation-incident runs per hour with the previous build.
- **Pulling:** pull before deploying from any checkout. A local `main` behind `origin/main` would roll production back.
- **Warm-globe memory:** WP12 keeps the landing globe resident in the workspace for an instant return: about 36-47 MB on the high tier and 10-13 MB compact. It stays warm only with `deviceMemory >= 4` or a fine pointer.
- **Known follow-ups:**
  - cloned BufferGeometry shares `userData` with cached templates;
  - a dithered globe fade;
  - formation particle instantiation still makes one 50-66 ms task at 4x CPU throttle (spread it across frames);
  - Play mode still re-renders the shell on each store change, because campaign playback reads progress at render;
  - the workspace mount after Create is still one 107-185 ms task at 4x. It covers React commit, framing layout reads and the run() prologue; see WP20's profile;
  - each streamed `set_material` record costs 27-47 ms at 4x, because World subscribes to the whole project (narrow its selector and make Scene's memos incremental);
  - a follow-up submit in a 100-object world is a 318-473 ms task at 4x (scene-review capture inside the submit handler);
  - burst completion at 4x is 1.25-1.5 s, against about 1 s before WP19, because shapes commit one per frame;
  - after the faceted kit, the mobile garden's luminance std is 0.1007 against the 0.10 floor of `verify-look-metrics` (rel/look gave the pond's shallows and the flower's inner petals their own colour), so re-run it after any kit restyle;
  - the cost of the compact tier is not measured on a real Android device;
  - in a 650x420 fine-pointer window, the heading-row notice sits above the scrolled view;
  - on the planet controller, step-down reach depends on frame rate below about 45 Hz;
  - WP15: a review-only recovery prompt is never refunded, and a refund that times out on a finalized run keeps its units charged;
  - review round 2 (after wave 5) produced the wave 7 packages (WP24-WP27) and a wave 8 backlog: reload during the first build loses the world (RB1), phone and 200% zoom layout, play camera occlusion, Canvas2D redraw cost, keyboard orbit, named worlds and link previews.

## Operating notes

- Use `TMPDIR=/dev/shm` for builds/tests; `gcloud` at `/home/marcos/.local/opt/google-cloud-sdk/bin/gcloud`, `vercel` at `/home/marcos/.local/bin/vercel` (scope `grappeggias-projects`).
- Hardware WebGL2 in Playwright Chromium works with `--ignore-gpu-blocklist --use-gl=angle --use-angle=vulkan --enable-features=Vulkan --disable-gpu-sandbox` (NVIDIA GeForce RTX 5080).
- Keep `"use client"` as the first statement in `src/lib/store.ts`. Never print private env files or tokens.
- See [implementation status](catalog-implementation-status-20261214.md) and [archived earlier checkpoint](archive/development-checkpoint-pre-catalog-integration-20261214.md).
