# Development checkpoint

## Active status — 2026-12-15

All achievable Catalog Quality Plan milestones (Stages 1–5 first milestone) and the free-access multi-level campaign fix are implemented, verified, and live on `https://orbsie.com` using direct OpenAI Astra (`gpt-6-astra`, `reasoning_effort: "low"`, 65,536 max output tokens, 3 catalog lookup rounds, compaction enabled, bounded repair continuations enabled). Remaining daily production trial allowance after Round 8 is **64 / 100**. Never add OpenRouter or expose secrets/env files.

## Source, deployment, and production catalog

- **Production catalog active & hash-verified:** `2026-12-14.catalog-quality-c3` on `gs://orbsie-assets-prod`, SHA-256 `0d2369982117ba5239b986cebb3cdac7e40cee8fc33f457b7c49c921d71677f5` (**1,530 total records** = 1,407 supplemental + 123 bundled, 1,528 distinct geometry groups, 135 animated, 50 accepted focal heroes, 12 scene kits).
- **Live deployment:** `https://orbsie.com` (`e5a35b42`, deployment `https://orbsie-cqzvqlov5-grappeggias-projects.vercel.app`).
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

## Deploy order for the publish hardening (branch `bic/WP01`)

1. Ship the hotfix `00562d49` (runtime.js ceiling and player build gate) alone first. It has no schema dependency. Without it, every publish from `bad5f6a8` onward returns 413.
2. Run `npm run db:migrate` against each target database: development first, then production. It adds the `publish_attempts` table. Confirm with `SELECT to_regclass('public.publish_attempts')`.
3. Deploy `56cddcf2` and later only after step 2. Without the table, every first publish returns 500, and so does every publish when `ORBSIE_PUBLISH_DAILY_LIMIT` is set. Nothing in the Vercel build runs migrations.
4. Ship `afcc0efa` (guests get 403 on cloud features) only together with `1855fed3`, the editor change that keeps guest sessions signed out. Without that change, a browser with a leftover guest cookie fails every build at "completion could not be recorded".

## Operating notes

- Use `TMPDIR=/dev/shm` for builds/tests; `gcloud` at `/home/marcos/.local/opt/google-cloud-sdk/bin/gcloud`, `vercel` at `/home/marcos/.local/bin/vercel` (scope `grappeggias-projects`).
- Hardware WebGL2 in Playwright Chromium works with `--ignore-gpu-blocklist --use-gl=angle --use-angle=vulkan --enable-features=Vulkan --disable-gpu-sandbox` (NVIDIA GeForce RTX 5080).
- Keep `"use client"` as the first statement in `src/lib/store.ts`. Never print private env files or tokens.
- See [implementation status](catalog-implementation-status-20261214.md) and [archived earlier checkpoint](archive/development-checkpoint-pre-catalog-integration-20261214.md).
