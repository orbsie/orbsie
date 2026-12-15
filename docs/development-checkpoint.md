# Development checkpoint

## Active status — 2026-12-14

All core catalog quality plan milestones are complete and live on `https://orbsie.com` using direct OpenAI Astra (`gpt-6-astra`, `reasoning_effort: "low"`, 65,536 max output tokens, 3 catalog lookup rounds, compaction enabled, bounded repair continuations enabled). Remaining free-trial allowance on production is **15 / 100** after Round 6; reserve remaining live calls for intentional new release checks. Never add OpenRouter or expose secrets/env files.

## Source, deployment, and production catalog

- **Production catalog active & hash-verified:** `2026-12-14.catalog-quality-c3` on `gs://orbsie-assets-prod`, SHA-256 `0d2369982117ba5239b986cebb3cdac7e40cee8fc33f457b7c49c921d71677f5` (**1,530 total records** = 1,407 supplemental + 123 bundled, 1,528 geometry groups, 135 animated). Evidence: `docs/evidence/catalog-production-release-20261214/`.
- **Recent landed commits on `main`:**
  - `dfdba035`: Promoted `c2` and `c3` catalog batches to production and verified public endpoint hashes and asset/license bytes.
  - `14d9b810`: Upgraded `src/lib/server/asset-retrieval-index.ts` (modifier filtering, living-subject cube disambiguation, search-time stemming, directional query expansions, multi-role token coverage).
  - `502c7745` + `5c0adf5f`: Built `src/lib/server/openai-responses-adapter.ts` to route direct OpenAI Astra native catalog-tool turns through `/v1/responses` (fixing the P0 400 error on `/v1/chat/completions` when function tools + `reasoning_effort: "low"` were combined) and added `cave-expedition` / `harbor-lantern` browser witnesses.
  - `3c35e8cd` + `beb5008f` + `d5b95979`: Fixed cold-start `ensureCatalogRelease()` ordering before `projectSchema` parsing across generate/review/campaign routes, widened `interactionPrefabFields.id` (`-` allowed, up to 20 chars), raised playtest `MAX_FRAMES` to 1,500 and plan `summary` cap to 240, enabled bounded Astra repair continuations, and hoisted catalog-first/craft instructions to the top of the system prompt.
  - **Current commit:** Regenerated `public/player/runtime.js`, `public/player/source.json`, and `public/modeling/game-verification-worker.js` via `npm run build` so standalone exports include all updated shared modules, and committed retrieval v2, starter witness, and sanitized live-quality evaluation evidence.

## Verification summary

- **Build & tests:** `TMPDIR=/dev/shm npm run build` and `npm run typecheck` passed; 186 tests across 16 Vitest suites passed (retrieval, `/v1/responses` catalog tools, direct OpenAI, interaction prefabs, strict protocol, generation format route, starters, live budget, player).
- **Starter tools & witnesses:** `scripts/verify-catalog-starter-tools.mjs` passed 12/12 kits against live production `c3` (max `4,237 B <= 8,192 B`, zero provider calls; `docs/evidence/catalog-starter-tool-20261214/report-c3.json`). Direct Chromium WebGL witnesses closed `cave-expedition` doorway traversal (`z = -1.31`) and `harbor-lantern` deck light pixels (`97.83 -> 114.68 -> 97.83`; `docs/evidence/catalog-scene-kit-starters-20261214/witness-cave-harbor-report.json`).
- **Offline retrieval (frozen labels, zero provider calls):** On live `c3` (`0d236998…`, ranker `083d3d05`), recall rose to **27/29 (93.1%)** original, **47/56 (83.9%)** expanded description, and **50/56 (89.3%)** expanded role-ID (`docs/evidence/catalog-retrieval-expanded-20261214/report-v2.json`).
- **Live Astra production evaluation (`docs/evidence/catalog-live-quality-20261214/report.json`):** 4/4 journeys (`prince`, `crystal-bounce`, `maze`, `underwater-lab`) + 2 follow-up edits (`prince-edit`, `maze-edit`) completed on `https://orbsie.com` with zero page errors, catalog assets on every creation, clean reload, and valid offline ZIP exports (`1.99–2.29 MB`). `prince` verified lamp switch RGB gain (`+12.94` editor / `+12.97` offline) and 360° spherical orbit (`radialError: 1.72e-15`).

## Remaining open items / next wave

1. **Retrieval 95% gate:** Expanded description recall is 47/56 (83.9%); closing the last context-dependent misses likely requires contextual/query-aware retrieval or hybrid reranking without modifying frozen labels.
2. **Visual & physical-device acceptance:** Physical-device FPS/memory, accessibility audit, 10-prompt held-out live suite, and blind preference study remain open. Minor live craft follow-ups: encourage catalog characters over oversized procedural humanoid heads and tighter initial framing when large fall planes are present.
3. **Future inventory:** Roadmap 3,000 / 10,000-model expansion tiers.

## Deploy order for the publish hardening (branch `bic/WP01`)

1. Ship the hotfix `00562d49` (runtime.js ceiling and player build gate) alone first. It has no schema dependency. Without it, every publish from `bad5f6a8` onward returns 413.
2. Run `npm run db:migrate` against each target database: development first, then production. It adds the `publish_attempts` table. Confirm with `SELECT to_regclass('public.publish_attempts')`.
3. Deploy `56cddcf2` and later only after step 2. Without the table, every first publish returns 500, and so does every publish when `ORBSIE_PUBLISH_DAILY_LIMIT` is set. Nothing in the Vercel build runs migrations.
4. Ship `afcc0efa` (guests get 403 on cloud features) only together with `1855fed3`, the editor change that keeps guest sessions signed out. Without that change, a browser with a leftover guest cookie fails every build at "completion could not be recorded".

## Operating notes

- Use `TMPDIR=/dev/shm` for builds/tests (intermittent `/tmp` quota errors).
- `gcloud`: `/home/marcos/.local/opt/google-cloud-sdk/bin/gcloud`; `vercel`: `/home/marcos/.local/bin/vercel` (scope `grappeggias-projects`).
- Keep `"use client"` as the first statement in client modules (e.g., `src/lib/store.ts`). Never print private env files or tokens.
- See [implementation status](catalog-implementation-status-20261214.md) and [archived earlier checkpoint](archive/development-checkpoint-pre-catalog-integration-20261214.md).
