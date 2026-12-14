# Development checkpoint

## Catalog implementation in progress — 2026-12-14 (18:14 PST)

Owner's “continue” overrides the below-20% execution stop for this catalog task (prompt.md). **No new paid model calls: the eight-call allowance remains exhausted.** Main includes direct Astra bounded catalog search/inspect, four-angle catalog browser, actual client-rendered visual-reference images, articulated/skinned playback and game-driven blends, checked attachment nodes, spherical gameplay/camera, entity lights, persisted interaction prefab bindings and independent switch witnesses. **Not deployed yet.** Production is still b9c35a72 / dpl_8Mscd1z8GVF53REW81ogWANqsgyt below. Do not say catalog changes are live.

Key recent integration: capability headers separately gate articulation and material profiles, including shortlist/tools/application and campaigns. Old clients receive supported static assets. Reference images are bound to exact hash/project/revision/selected target, bounded to two views, kept ephemeral, omitted on incompatible/campaign/missing/stale references, and validated before free-usage admission. Tool inspect carries measured reference/clip/node metadata. Catalog search document-frequency weighting improves frozen same-inventory top-five description recall 20→22/29 (75.9%), with all 200 fixed role dispositions recorded; 95% target not met. No held-outs used. Source metadata for editable rigid parts is integrated; actual part editing/UI still in flight. Rich material profile descriptor is integrated; runtime still in flight and no such records published.

Tests: integrated 96 catalog/prefab/planet/protocol/binding tests, 44 capability/lookup tests, 43 free-generation tests (including no charge for stale reference), typecheck green. Optimized build before later attachment/reference integration passed; final root build still required. Browser: real Archer rig + attached lantern moves, pauses and accepts game-selected clip in WebGL/Canvas2D, original GLB preserved; spherical full orbit, south jump/landing/collect/reset passed both adapters; independent catalog desktop keyboard/phone touch passed search/retry/stale results/4 angles/draft; visual-reference fixture passed eight checks with six intercepted submissions, zero model calls. New combined storybook pilot still pending. Existing root optimized server 3148 uses older build and BETTER_AUTH_URL=http://127.0.0.1:3148; may now rebuild. /tmp EDQUOT: use TMPDIR=/dev/shm for tests/browser profiles and on-disk asset staging.

Active workers, isolated under ../.orbsie-catalog-20261214/: runtime implements editable named source parts (core contract/raycast scopes); browser third-mode UI; planet worker now explicit cutout/emissive static material profile (coordinates shared renderer patches); ingestion batches acquisitions/visual reviews. PM owns scripts/verify-storybook-catalog-pilot.mjs + evidence (in flight) and independent cohort reviews. Do not add worktree node_modules symlinks. Root owns integration/secrets/releases/public generated artifacts.

Assets: 165 static first-wave + 27 animated reviewed, exact-byte verifier passed. Final animation metadata is staged at `staged/review-approved-animation-v3/*/` (Fox verified parts node3–7; Archer node6 arm-right), static `review-approved-static-v2`. First192 models plus license objects uploaded/verified **dev only**. Started dev snapshot promotion then stopped before CAS to retain final Fox metadata; readback still baseline c88c0d742b65b0d88fa32ddb42c038dbe94c78f4787189217b4df25569e5769b / 2026-12-01.realistic-props-c2. No production uploads/pointer changes yet. Root can promote only final frozen v3 metadata. Wave-two250 static reviewed/metadata corrected, exact-byte verification report docs/evidence/catalog-quality-20261214/wave-two-staged.json; dev object upload session15768 in progress. Staging review-approved-static-wave-two-v2. Third325 static browser review pending. New official Gobkit source120 animals plus5 KayKit Adventurers pass technical admission; source scale normalization and fresh motion review in progress, not approved/published. First192+250 would total1107 with original665; never claim1500/100 animated yet.

Production DB raw-provider round constraint migrated transactionally to1–6, read back; other limits preserved. Root helpers scripts/verify-catalog-staged-release.mjs verify license/hash/metadata/bounds/clip/node/part against actualGLBs; scripts/measure-catalog-role-retrieval.mjs measures frozen200 label fixture offline. Source commits pushed through retrieval change; push latest coherent integrations after remaining tests. Generated public runtime/worker/source files are dirty from earlier build: final rebuild and disconnected source reconstruction required before committing/releasing them.

Next: integrate final part/material/UI commits; finish combined actual-click/light pixel/attachment/planet/save/export pilot; finish broader reviewed inventory and curate actual scene kits/detail tiers; final optimizedbuild + source-rebuild + independently served/browser checks; protected Vercel deploy and promote only verifiedcandidate; upload/promote immutable catalog dev→prod after matchingcode live. Full roadmap remains unfinished (higher-detail/LOD tiers, scene-kit milestone, retrieval95%, live quality and physical devices). Preserve honest fixture vs actualgeneration boundaries. Don't ask for fresh paid allowance until concrete integrated output is reviewable.

## Catalog audit and improvement proposal — 2026-12-14

Owner asked whether reusable models are broad/detailed enough and for a major improvement plan. [Audit and staged proposal](catalog-quality-plan-20261214.md) is complete; no implementation requested in this turn. Read-only production status confirmed release `2026-12-01.realistic-props-c2` / `3810cfa3e6164f6935b31c2cba2501a04326fc737bdfd233d2251d64d41f7196`: 123 bundled + 542 supplemental = 665 models, 552 textured, 123 with at least three maps, zero animated; median 176 triangles, p90 3,125. Source review found active catalog search/inspect still Gateway-gated, so direct OpenAI Astra only receives the automatic shortlist (up to 12). Static import merges parts and rejects skins/animations. Plan prioritizes OpenAI tool access, visual/semantic reference records, articulated/animated runtime profiles, coherent catalog expansion, typed interactive prefabs, and fixed-budget quality benchmarks. No product changes, downloads, tests, model calls or deployments for this audit. Latest reliable quota **19%**: owner rule requires subagents and tests stopped below 20%; audit proceeded directly with read-only inventory/source review and documentation. Read fresh quota before further execution.

## Interactive world plan rejection fixed and live — 2026-12-14

**Production:** https://orbsie.com, source `b9c35a72cb3954fb618b5bfa5c0b21b8966c9537`, deployment `dpl_8Mscd1z8GVF53REW81ogWANqsgyt` (`orbsie-98fr8zqk2-grappeggias-projects.vercel.app`). Public browser smoke, exact player/worker hashes and config passed. Astra low remains direct OpenAI / 65,536 with compaction and checkpoints. [Release evidence](evidence/interactive-world-plan-20261214/production/report.json).

**Latest incident:** automatically retrieved session `violet-maple-ub21ajzs17bqjsdpoq00rdmvkw`, request `37d30223-bd20-4500-991c-be93648bfa49`. The first plan passed its schema but compilation rejected a gameplay verification suite under `intent:world`; zero scene commands ran. Fix `69ff38f6` allows one bounded interaction proof for worlds, keeps object and duplicate-proof restrictions, and adds a missing input-response check only to an existing input trace within unchanged suite limits. Original checks remain; normalization is idempotent. Guidance describes open-ended worlds without requiring win/loss. Exact captured plan now passes the server envelope on one fixture provider response, persists through resume/follow-up, and the actual verifier distinguishes a click-driven light switch from a timer-driven imitation. [Incident, implementation and limits](interactive-world-plan-fix-20261214.md).

**Validation:** worker 273 focused tests plus typecheck; integrated stream/contract/feedback 186 tests; optimized build and disconnected 202-file source rebuild passed. No new paid model calls. This fixes the reported plan rejection, not the older geometry failure or every possible later generation issue. The old additional diagnostic-call authorization remains pending. Pre-existing server review selection of the first gameplay requirement remains a separate limitation for plans with multiple gameplay requirements; this exact plan has one. All workers finished. Latest reliable quota 20% remaining; read fresh quota before resuming, stop workers/tests below 20%. The landing/free-access changes below remain included. Prompt-refinement and input/output-control proposals remain proposals; do not claim GA.

## Ten landing orbs and free-access fix live — 2026-12-13

**Production:** https://orbsie.com, source `4c9a1d9f6628d46737d047a9b95a61f133bd69a6`, deployment `dpl_87Hb5Zf4XEfJK99Spzsc3zQcJtPP` (`orbsie-hc7f5laf8-grappeggias-projects.vercel.app`). This includes the separately shipped free-access hotfix and the full ten-theme landing update. Vercel optimized build and public v11 manifest parity passed; see [release evidence](evidence/landing-orb-implementation-20261213/production/report.json). Server funding remains direct OpenAI Astra low / 65,536 with compaction. No new paid generation calls ran.

**Free access:** production baseline reproduced zero generation requests after choosing Use free access. Fix `2a2f0f74` now rechecks allowance and resumes exactly once, retaining selected-object scope/draft. Multi-level builds no longer offer an unsupported free path. Five model-free hosted fixtures and public runtime/worker-hash smoke passed on the isolated hotfix deployment before inclusion here. [Evidence](evidence/free-access-resume-20261213/hosted-fixture.json). Local alternate webpack validation hit an existing generated queue callback type mismatch; the normal Vercel and integrated Turbopack builds succeeded.

**Landing:** all ten terrain/hero scenes, shared WebGL/Canvas2D camera and rings, bounded adaptive tiers, staged maps, reduced motion, theme lighting, local accents and context-loss recovery are integrated. All v11 maps and two portraits per theme are baked and checksummed. Ice/Desert/Molten had an organic-landform refinement; gas framing was corrected for short landscape and desktop sail bounds. 115 focused orb tests, optimized build and disconnected 202-file source rebuild passed. Initial gallery: 10 desktop WebGL + 10 phone WebGL + 10 Canvas2D cases. Ten targeted recovery/motion/resource cases plus ten final changed-theme cases passed. Final 24 served art files matched source. Composer DOM/focus/canvas and queued text survived a held-response transition. Maximum compact/high map payloads: 277,908 / 848,254 bytes. GPU resources stable across five returns; post-GC heap still drifts. [Status/limits](landing-orb-implementation-status-20261213.md), [final screenshots](evidence/landing-orb-implementation-20261213/presentation-final/README.md).

**Prompt-refinement plan:** [proposal](prompt-refinement-plan-20261213.md) recommends a same-response creative brief preserving original requirements and reversible choices, followed by functional core, verification and art refinement. Planning only, not implemented. The separate input/output-control plan also remains a proposal. No physical phone was attached; mobile performance, matched cold/warm baseline, independent blind art review and full accessibility audit are not certified. Do not claim GA.

**Still pending:** one extra Little Prince diagnostic call requires explicit authorization; the original eight-call allowance is exhausted. The prepared harness and protected alias in the section below remain applicable. Last reliable quota 22% remaining; stop workers/tests below 20%. Latest docs/evidence commits follow the deployed source without product changes. All isolated workers have finished. Local optimized review server is http://127.0.0.1:3147. Do not reread the historical log to resume.

## Game/model improvements live; Little Prince diagnosis pending — 2026-12-13

**Live:** https://orbsie.com, source `dc728f2f936ab1e22dfd665bdca0b3423b7d9fe0`, deployment `dpl_FsP4cq68MikmAor4cQ3q3x1d6AZ5` (`orbsie-odxg0rtaq-grappeggias-projects.vercel.app`). Public smoke and exact player/worker hash checks passed. Production remains direct OpenAI Astra low, regular tier, 65,536 output tokens, compaction and review enabled; retired hosted ChatGPT stays disabled. [Release report](evidence/game-delight-20261213/production/report.json). Do not claim GA or that Little Prince is fixed.

Implemented: game intent; frozen locally checked gameplay while details build; exact Stop/reload recovery; owner/cloud-base/journal-prefix and accepted-review-draft CAS bindings; queued scoped edits; game-system/model-kit compilers; semantic feedback; lossless oversized GLB indexing; 512-character game instructions; explicit new multi-step planning guidance; geometry diagnostic stages/codes and Next post-response raw trace finalization; shared active clock for countdowns/keyframes; bounds-fitted object inspection in editor/standalone. All worker fixes integrated. Last optimized build and 200-file portable source rebuild passed. Actual original theatre ZIP independently won/restarted; same exact scene with rebuilt runtime reaches curtain Y 2.94 before winning. Actual courier grows from ~90 px to 348 × 354 px with working zoom/frame; game-start/click/reset parity passed. Full optimized guest fixture passed keyboard/emulated touch/Stop/truncation/429/export/rebuild and strict diagnostic serialization. [Status and limits](game-delight-status-20261213.md).

**The eight approved live calls are consumed:** six creations and two successful scoped follow-ups, one provider round each, all audited at Astra low / 16,384 / regular. Three creations saved (theatre, tea, courier) and three failed (night-market old 240-character instruction cap; unsafe roof stairs; Little Prince geometry). Exact night-market command passes new 512 limit offline, but the captured response had no commit. Stair geometry correctly remains rejected and guidance explains the required run. Both follow-ups changed only the requested property. Original reports retain failures; original export equality false was harness undefined-vs-JSON comparison and independently corrected. [Eight-call ledger](evidence/game-delight-20261213/live/ledger.jsonl), [provider parameters](evidence/game-delight-20261213/live/provider-parameters.json), [last follow-up](evidence/game-delight-20261213/live-followup/report.json).

**Pending permission:** owner was asked for ONE additional Little Prince diagnostic reproduction (at most 16,384 tokens, no retries/reviews/continuations). No answer yet; **do not run it without explicit approval**. Prepared harness `scripts/verify-little-prince-diagnostic-live.mjs` requires `ORBSIE_EXTRA_PRINCE_APPROVED=1`, exact eight-slot ledger and both reports, and creates a separate exclusive diagnostic ledger. Original files `/tmp/orbsie-delight-live-20261213/ledger.jsonl`, `evidence/report.json`, `last-followup/report.json`; ninth ledger/output do not yet exist. If approved, use `TEST_URL=https://orbsie-delight-check-20261213.vercel.app`, current protected alias points to updated diagnostics deployment `orbsie-pssvda63l-grappeggias-projects.vercel.app` (source 0464d7d7, app identical toproduction), config verified OpenAI/Astra/low / 16,384 / reviews false / continuations false. Load existing private bypass env through Node; never print secrets. It observes the browser's existing stream reads to retain a private prefix without independently draining an aborted response. Reproductions are not authorized by a product change.

Prince original request `e30a5f47-95c1-4bcf-868c-69ce75b0501c` and fresh request `9ed9c959-1ce2-40a5-863f-5d9a12b6c77b` lost their geometry output on cancellation under the previous tracing path; only the exact prompts/input are retained. Fresh failure was geometry preparation after 1 environment update and 9 reservations, client parser/invalid-input, no exact bake code. New automatic reports work and the first two real failures were privately retrieved. Production table migration and synthetic typed-report POST202/private exact read passed. Next-after trace behavior is unit-tested, but a real hosted disconnect still needs acceptance. All private captures in `/tmp/orbsie-delight-live-20261213/captures`.

**New user request completed:** parallel investigation of all ten landing orbs produced [detailed plan](landing-orb-detail-plan-20261213.md), commit 7cb61388, with 22 public browser captures, 40 source tests, geometry/asset measurements and per-theme proposals. Pilots: Neon reactor, recessed Crystal geode, mobile-safe rings. Documentation/evidence only; no landing-art implementation was requested. Separate [input/output plan](input-output-control-plan-20261213.md) is also still a proposal; custom Q/A/W/S/E/D remapping is not implemented. Latest reliable Codex quota 25% remaining; stop all work below 20%. Earlier command aborts have cleared. Finish release documentation/push; wait for diagnostic authorization if absent. Do not reread the historical log.

## Direct OpenAI API funding and 65,536 tokens — 2026-12-13, live

Released source `e7c7b9a365f31e3b1e6f943c495608d1ead8e23c` on deployment `dpl_Fsdn4EEBgb1eA3uHPWqWdYmwsLBJ`, alias **https://orbsie.com**. Server-funded Astra now uses direct OpenAI (`gpt-6-astra`, low reasoning, regular service tier), with the owner's supplied key stored as sensitive production `OPENAI_API_KEY`. The owner reports Pro API-credit linking complete; billing is the linked API organization's balance, not ChatGPT message usage. Read-only authenticated model discovery returned 200 and Astra/Sol/Luna. No inference or balance verification is claimed.

Latest owner request raises the default and maximum generation output to **65,536 tokens** across standard, sponsored, Extended and campaign generation. Explicit lower operator caps remain honored; reviews retain 4,096 default/8,192 maximum. Initial generation retains up to two admitted compactions within the existing overall deadline and the safe manual continuation pause. Production config confirms OpenAI/Astra/low/65536/continuations enabled. Retired ChatGPT/Gateway generation remains disabled; existing explicit OpenRouter connections remain provider-bound with no fallback. Personal OpenAI API connections validate the account-specific model catalog; keys stay in tab memory and clear on reload/disconnect. Durable background review remains OpenRouter-only.

Validation: 339 integrated generation/route tests, 81 client tests, typecheck, optimized build and 196-file portable source rebuild passed. Worker PostgreSQL/route suite passed 105 tests and the additive migration twice against the prior schema. Lead applied and verified only `scripts/openai-provider-schema.sql` in production. Browser acceptance against source `9b3f39e2` (same app source as released build) passed desktop Astra/Luna and 390px Sol-only connection, rejected-key disconnect, retained drafts, one real local generation request with three simulated native OpenAI calls at 65536, two compactions, game reload/win/reset/export, and no persisted credentials. No real model inference; both earlier paid test calls remain consumed. Production read-only smoke and runtime/worker hashes passed. Exact-key scan found zero matches in 5,030 tracked/unignored paths. The temporary key copy was removed after Vercel upload.

[Browser evidence](evidence/openai-direct-20261213/browser-report.json), [production release](evidence/openai-direct-20261213/production/report.json), [live config](evidence/openai-direct-20261213/production-config.json), [funding setup](openai-api-credits.md). No automatic recharge or credit purchase was enabled. Current limitations remain: no fresh live inference quality proof, no verified credit balance, no physical-device/performance GA certification. Historical funding proposals below are superseded by this release.

## 32,768 tokens, compaction and subscription switch — 2026-12-13

Released source `3abbc495` on `dpl_HjrAS3g1useucZ89hV5mzxNhuoFo`, alias **https://orbsie.com**. All generation profiles now default to 32,768 output tokens, preserving lower operator caps and separate review limits. Initial generation compacts the accepted working scene at the output cap, preserves scope/plan/IDs, discards truncated tails and continues up to twice within one 295-second deadline. Review-bound calls spend their existing reservation and retain a final review slot; ordinary sponsored continuations reserve additional shared units. The editor validates continuation notices and offers a non-error Continue building pause from the last safe checkpoint when capacity is exhausted. Pause metadata is session-local. Review/campaign-stage executors retain their separate budgets. No new paid inference was performed; both authorized test calls remain consumed.

Source integration through `dcfe1913`: 88 core/route/ledger tests, 190 generation/editor tests, optimized build and 195-file source rebuild passed. PostgreSQL contention/accounting checks passed separately (96 tests). The broader free-generation suite exposed six legacy expectations for the old wire protocol; all 42 tests pass after asserting the new bounded protocol. Another 140 review/route/trial regressions and 57 activity/limit tests passed. The model-to-game browser fixture passed coherent game design, retained IDs, editor win/loss/reset, reload and offline export. The real-route browser fixture passed two compactions then a verified playable game, plus two compactions then a manual continuation pause. Each case made one browser request and three simulated provider calls; no real credentials or inference. Public config confirms 32768, continuations enabled, Astra low and retired connectors false. Production smoke and exact runtime/worker hashes passed. [Release evidence](evidence/generation-compaction-20261213/production/report.json), [compaction browser](evidence/generation-compaction-20261213/compaction-report.json). Five seconds remain for failure cleanup before the 300-second host limit; forced termination can leave a conservatively charged active row until expiry.

The exact model-to-game clarification now promotes project scope, gameplay intent and game-specific purpose/controls/objective while preserving earlier style and unrelated design constraints. Recent production logs show a probable matching follow-up reaching the 4,096-token cap after 45.2 provider seconds (request `52561b59-f958-4ff4-abb3-ed4cd9e1a9e4`). The supplied device-local session cannot be opened here; the actual user's artifact has not been repaired or retested. [Sanitized logs](evidence/pacman-followup-20261213/recent-production-terminals.json). [Detailed games proposal](detailed-games-plan-20261213.md).

Latest owner direction requests Astra through their OpenAI subscription, superseding the earlier planning-only deferral. The owner was asked to check [OAuth apps](https://platform.openai.com/oauth-apps) for registration availability. [Concrete registration packet](openai-subscription-registration.md) and [engineering plan](openai-subscription-plan-20261213.md) are prepared. No registration, grant, token exchange or subscription inference has been verified. The existing legacy hosted connector remains disabled. Official docs still require an Orbsie client with separate plan permission and a supported user-controlled inference runtime; the public loopback flow does not fulfill the browser-only requirement. The plan preview rejects `max_output_tokens`, so a provider-enforced 32,768-token ceiling is not yet established for that route. Production remains OpenRouter-funded until an approved replacement is verified.

## Astra low and one-shot authoring release — 2026-12-13

Astra low (`openai/gpt-6-astra`, reasoning `low`) is live at **https://orbsie.com**, source `11493794`, deployment `dpl_EunmE5Y6VojxFkCgC5rmtVezfibo`. Sponsored prompts and fresh OpenRouter connections default to Astra; explicit saved choices stay unchanged. ChatGPT and Gateway generation are disabled. Production config confirms Astra/low, plan/checkpoints enabled, existing review enabled, and retired connectors false. Production smoke, player/worker hashes and all three live-generated material files passed. The default and checkpoint environment settings are persisted for future production builds.

One-shot implementation includes persisted measurable requirements, scoped atomic follow-ups, editable recipe/graph patches, input-dependent win and reset/replay checks, Play instructions, server-enforced output ceilings, exact-snapshot cloud finalization and no inference replay for metadata-sync failure. Ordinary follow-ups preserve previous requirements; explicit redesign can replace them. Sponsored generation supports the one-stream plan.

Validation before Astra default: 3,369 tests/303 files, 59 tests/six optional-integration suites skipped, four further cloud-contract regressions, optimized build and 195-file portable source rebuild. After the default/effort changes: 397 targeted tests and optimized build `MuznpufMSXTRD6ConHvVZ` passed. Fresh synthetic OAuth selects Astra even when it is third in the catalog, preserves manual Luna/DeepSeek choices and drafts, and does not persist credentials. Native Blender and two retired ChatGPT helper suites remain excluded for documented namespace/instruction-size limits.

The two authorized live calls are **consumed**. First DeepSeek reached the 4,096-output cap without a usable scene. The owner then authorized the remaining call with Astra low, same cap, no retries/review/continuations. Astra request `c8c676ea-e5de-4f85-b0c2-175746ec7fd3` created Clockwork Courier in 30.7 seconds. Actual keyboard play scored five, won, restarted at zero, reloaded and repeated. Export on the protected acceptance alias failed because material fetches intentionally omit credentials and Vercel returned 302; the same public files return verified HTTP 200. Retained-response public export passed with the exact scene and all material hashes, editor and disconnected ZIP win/restart, and zero further inference. Automatic verification correctly rejected two model-authored witnesses: a route target that the key hides, and a permanent wall asserted as an opening passage. The exact artifact was reconstructed; independent input/neutral/restart tests passed and the unchanged original passage check failed. Generation guidance is clarified; no new model call validates that guidance yet. No fresh live follow-up or visual-quality distribution is claimed.

Deterministic evidence also covers sixteen scoped browser checks/ten edits, four game families winning/losing/restarting in editor and ZIP, browser Manifold editing with exact GLB parity, and WebKit emulated mobile play. Software-rendered performance plateaued in resources but missed provisional latency goals; physical-device and GA gates remain open.

The requested [ChatGPT subscription plan](openai-subscription-plan-20261213.md) uses OpenAI's approved partner path. Registration, browser-runtime permission, credential lifecycle and enforceable output budgets remain external gates; no connector is re-enabled or intake submitted. [Implementation/gates](one-shot-authoring-status.md), [Astra evidence](evidence/oneshot-integration-20261213/astra-validation.json), [production](evidence/oneshot-integration-20261213/production-astra-final/report.json). Do not make additional live model calls without authorization; retain failed attempts.

## OpenRouter-only scope and one-shot authoring proposal — 2026-12-13

The owner deferred ChatGPT and requested OpenRouter-only connections plus a comprehensive one-shot games/models and follow-up plan. Source now removes ChatGPT/Gateway choices, clears the legacy startup preference, rejects retired connections before client requests, disables hosted login/generation/review regardless of old flags, and rejects Gateway API generation/review/catalog requests. Authenticated legacy cancel/logout cleanup remains available. Sponsored generation uses OpenRouter only and fails closed on stale Gateway configuration. Normal build/dev no longer builds the ChatGPT host. Saved project formats remain unchanged. These changes are local, not deployed.

Updated `prompt.md`, README and the release ledger to defer provider-specific launch gates. The proposed implementation sequence, source findings, acceptance metrics, budgets and GA gates are in `docs/one-shot-authoring-plan.md`. This proposal does not authorize broader model spending.

Validation: optimized build/typecheck and 192-file standalone source rebuild passed. Targeted client connection/OAuth/follow-up/review tests passed, including 67 review/store tests after moving historical Gateway fixtures to OpenRouter. Server policy and affected route suites passed 168 tests across 14 green suites; 14 PostgreSQL integration tests were skipped without an isolated test DB. `scripts/verify-openrouter-only.mjs` passed desktop and 390px browser checks against both development and optimized builds with stale hosted config/preference fixtures. Synthetic OAuth success and cancellation preserved drafts and made no model calls. The disabled ChatGPT private HTTP suite has 19 failures and one unhandled error from oversized legacy modeling instructions; the worker reproduced them on untouched `c8071e3d`. No full-suite, real OAuth, live model, physical-device or deployment acceptance is claimed.

## Finish dictation reliably after Stop

Released `785f9f67` on `dpl_9Xb6Et8bKTrXSCBwLjVgUKp1dFjJ`. Stop clears
the listening state immediately and gives new final words two seconds to
arrive. A session that never sends its end event is aborted. If the browser
withdraws interim words during that interval, the visible draft stays
intact. The landing microphone also has a higher contrast keyboard focus
outline.

Native Chrome's isolated synthetic audio probe showed Listening after audio
ended without an end event. A separate fixture reproduced the UI failure
against the previous build. The optimized correction passed 12 browser
checks. Live desktop and emulated touch probes accepted a late final result,
released the session at two seconds and ignored subsequent callbacks.
The build, portable source rebuild and production smoke passed. The native
probe of the corrected hook was inconclusive after a development reload.
Physical microphone transcription remains open.
[Native Stop before](evidence/dictation-stop-20261202/native-stop-before.json),
[editor fixture](evidence/dictation-stop-20261202/editor-fixture.json),
[served Stop](evidence/dictation-stop-20261202/served-stop.json),
and [production](evidence/dictation-stop-20261202/production.json).

The reported provider-interruption banner can result from a provider
response read failure or a browser response transport failure before the
editor confirms the commit. Two targeted regression tests passed, including
rollback to the previous committed scene. The recent production query
showed a nearby admission with no terminal event. The affected request
has no confirmed server-side correlation.

## Improve dictation contrast on the landing composer

Released `19b23096` on `dpl_6tWqjaqockEJ9fNbMpVLtguKfgvb`. The landing
microphone increased from 1.28:1 to 6.65:1 contrast, and the Listening label
increased from 1.54:1 to 6.54:1 against the light composer. The optimized
Chromium fixture passed nine checks, including desktop and emulated touch
Create and selected-object Change this, permission errors, and late results.
The served control passed desktop and touch checks after production promotion.
The optimized build, 191-file portable source rebuild, and production smoke
passed.

The integration fixture simulated browser speech results and routed its four
generation submissions locally. Native Chrome reached speech detection with
a synthesized phrase in a private virtual microphone and loopback-only
browser. It produced no transcript in that probe. Actual microphone
transcription on representative devices remains open.
[Optimized editor](evidence/dictation-contrast-20261202/editor-fixture.json),
[native audio probe](evidence/dictation-contrast-20261202/native-synthetic-input.json),
[served colors](evidence/dictation-contrast-20261202/served-contrast.json),
and [production smoke](evidence/dictation-contrast-20261202/production.json).

## Verify the retained Gateway game and long-distance editing

The retained Gateway ZIP from revision 39 is live as a new revision-1 test
Orb on deployment `dpl_5FB1xDdd8oVBzgvK685YvxRMheSv`. One synthetic account,
one save and one publication used zero model calls. The public scene matches
the retained scene with a new ID, a new revision and an empty conversation.
Its catalog asset and license bytes match the ZIP. The current catalog
re-stamped the provenance header with its release version, while every
asset and license record stayed identical. The verifier now checks the
publication digest and the archived records independently. The served
player, stylesheet and both workers match the production release files.

Signed-out keyboard users reached all three moving platforms, collected five
crystals, won through the portal, and restarted at zero. Headed Chromium
passed the same route with emulated touch and forced Canvas2D. Headless
Chromium suspended animation callbacks for 5.33 seconds in one fallback
attempt, while the renderer remained mounted and its heartbeat ran. That
attempt timed out. An independent trace reproduced the pause in a bare
document animation callback alongside the app. Chromium delivered timers
while compositor BeginFrame events paused. Physical device checks and a
real ERROR replacement preserving the previous release remain open.
All 111 publication and
flagship tests passed.
[Public Orb](https://orbsie.com/o/pub-free-816671b2-cf71-4c75-bd96-d4dc88a42a03),
[keyboard proof](evidence/public-flagship-gateway-20261202/webgl-keyboard.json),
[touch proof](evidence/public-flagship-gateway-20261202/canvas2d-touch.json),
[headless diagnostics](evidence/public-flagship-gateway-20261202/headless-scheduling-diagnostic.json),
and [frame delivery probe](evidence/public-flagship-gateway-20261202/chromium-frame-delivery.json).

The six-case browser edit benchmark passed, including Stop and reload of a
paused prompt. A separate ferry validator journey resumed a scoped reader
edit with the grey pedestal preserved, exported both entities, and imported
the ZIP into a fresh signed-out browser. These browser runs used fixtures.
[Edit benchmark](evidence/browser-journeys-20261202/queued-edits.json) and
[ferry validator](evidence/browser-journeys-20261202/ferry-validator.json).

The expanded benchmark measured six return trips with 160 entities. Each
settled endpoint retained 48 full entities and the same geometry, texture
and program counts. On one RTX 8000 workstation, p95 was 16.8 ms between
animation callbacks during the automated run, 16.9 ms from a trusted zoom
click to a rendered camera change, and 15.3 ms from a validated transform to
its draw. Forced-GC tab heap rose from 22.29 to 23.45 MiB over the native
run. SwiftShader repetitions had p95 frame intervals of 33.4 and 66.6 ms.
These timings include browser automation where it ran inside the sampling
window. GPU memory, sustained physical phone play and representative laptop
performance remain open.
[Workstation evidence](evidence/growing-world-workstation-20261202/).

## Keep the world and composer continuous through descent

Released `81c124b7` on `dpl_Ed3DY2Gr4fofveW7851nH5QRs2cY`.
The globe fades into streamed terrain while seeds appear in place and the
same composer moves into the workspace. Chromium desktop and emulated
phone retests kept the composer and its controls onscreen, entered Play
before commit, and saved only the selected Platform recolor. Reduced
motion went directly to the workspace. Returning from a collapsed
landscape sheet briefly expands it to keep the landing controls reachable.
Trusted touch also scrolled a single wrapped timer in the new player.

The seven richer-modeling features remain live. A brass lantern fixture
stayed playable during geometry preparation. A follow-up changed three
studs to five and preserved the other nodes, game, and exact reload and
export geometry. The Rapier fixture moved the hinged gate, crossed the
sensor, scored eight, and reset to zero in the editor and offline player
using WebGL and Canvas2D. The scripted game requested no Rapier files
and its ZIP omitted the engine. All 125 focused tests, the optimized
build, portable source rebuild, and production smoke passed. The served
runtime and Rapier files matched the tested build. These were fixture
and emulated-phone runs. Physical devices and new model runs remain open.

[Descent](evidence/parcel-descent-touch-20261202/descent.json),
[standalone touch](evidence/parcel-descent-touch-20261202/player-touch.json),
[staged modeling](evidence/parcel-descent-touch-20261202/staged-model-recheck.json),
[Rapier](evidence/parcel-descent-touch-20261202/physics-recheck.json),
and [production](evidence/parcel-descent-touch-20261202/production.json).

## Keep standalone countdowns touch-scrollable

Released `faada4ec` on `dpl_ASMXns2gaDkhy68YnCTU4Yz1Tzk3`.
The standalone player now reserves space for countdowns above the button
row and passes touches through the gaps between movement buttons. Trusted
Chromium swipes reached the sixth timer in both the offline ZIP and a
cross-origin sandboxed player. Right, Jump, restart, and expanded graphics
advice remained usable in the same runs. WebKit verified touch targets,
keyboard scrolling, Jump, and restart on the rebuilt player. The physical
phone gate remains open. In short landscape, a single timer with a long
wrapped name still needs touch scrolling enabled.

The optimized build, 20 targeted tests, offline source rebuild, and
production smoke passed. The live runtime, CSS, and source manifest match
the tested files. This player ships with new downloads and publications.
[Package matrix](evidence/standalone-countdown-touch-20261202/package-matrix.json),
[WebKit](evidence/standalone-countdown-touch-20261202/webkit.json),
and [production](evidence/standalone-countdown-touch-20261202/production.json).

## Keep mobile campaign play and recovery controls reachable

Released `c6733977` on `dpl_GdQboTrM8gKP7LyDvSfiPh3eokS3`.
In short landscape Play, the editor gives recovery, graphics advice, the
conversation, and touch controls room to operate together. Campaign results
sit below Edit and Play. Touching Edit and then returning to Play retains
the result and its score. The short results can scroll to expose all actions.

The editor and offline player now show the active stage's authored
instructions or saved objectives. The disclosure works with touch and
keyboard through a checkpoint reload. Tests cover expanded graphics advice
and conversation at 568×320 and 740×320. A 73-character replay label could
push the disclosure off the screen at 360 px. The new button width kept
both actions reachable in the same browser scenario.

Press-mode grid movement now retains up to three pending taps in order and
clears the queue on focus loss or reset. In Cinderline Relay, the same three
trusted taps at about 83 ms spacing now finish at ten points and consume the
carried item in the editor and independent ZIP. Restart returns the score to
zero. The optimized build, 171 focused tests, deterministic source rebuild,
and production smoke passed. Chromium and WebKit used fixture generation
and touch emulation. The touch lifecycle harness has a separate Chromium
CDP capture-event observation gap.

On the previous release, the RTX 8000 workstation's settled 14-entity
fixture measured 16.7 ms p95 frame intervals. The next animation frame after
prompt submission arrived in 77.6–94.0 ms in three native-GPU samples and
185.1 ms in one SwiftShader sample. These are scheduler observations on one
workstation. A separate 740×320 stress case found that the standalone touch
control strip can cover six countdowns. Physical phone acceptance is open.
[Campaign](evidence/mobile-campaign-play-20261202/campaign.json),
[expanded landscape](evidence/mobile-campaign-play-20261202/expanded-landscape.json),
[replay](evidence/mobile-campaign-play-20261202/long-replay-title.json),
[workstation](evidence/mobile-campaign-play-20261202/workstation-performance.json),
[countdowns](evidence/mobile-campaign-play-20261202/standalone-countdown-gap.json),
and [production](evidence/mobile-campaign-play-20261202/production.json).

## Extend repeated cuts and finish mobile detail and recovery checks

Released `c7f91658` on `dpl_6LMecKpTZnpPAUMuaUMGa44yt2CS`.
The agent receives an editable recipe for repeated through-cuts. A count-only
edit produced one additional hole with the expected volume and the same stock
bounds. Exact geometry loads ahead of optional visual reduction, with one
reduction allowed to wait. A forced overlap now produces both 5,270-triangle
detail meshes while retaining the two exact 12,096-triangle sources. Mixed
worker and runtime versions still deliver exact geometry.

Back to planet preserves the saved conversation and interrupted review. The
composer follows the keyboard's visible viewport, and the downloaded player's
graphics advice leaves the countdown list and restart controls usable. Android
15 Chrome submitted Create and Change this with 71 CSS pixels visible above
Gboard. Resume, reload, pinch, and independent ZIP playback passed. WebKit
passed create, a selected-part edit, failed-edit recovery, and ZIP win and
restart. These used an Android emulator, browser touch emulation, and fixtures.
A separate editor check still found that an expanded recovery message can
cover Jump in landscape.

265 focused tests, the optimized build, source rebuild, and production smoke
passed. The worker passed six additional Blender-backed cases. Local reruns of
that suite hit the workstation process limit before assertions. Chromium and
Node reproduced the same Rapier hinge, sensor, and restored checkpoint trace.
The live player, worker, Rapier module, and license bytes matched this build.
[Deferred detail](evidence/richer-modeling-follow-through-20261202/deferred-detail.json),
[Android](evidence/richer-modeling-follow-through-20261202/android.json),
[WebKit](evidence/richer-modeling-follow-through-20261202/webkit.json),
[Rapier](evidence/richer-modeling-follow-through-20261202/rapier.json),
[production](evidence/richer-modeling-follow-through-20261202/production.json).

## Publish the exact local world and verify share links

Released `ae8876f1` on `dpl_bZxuUfejZ4o9BdfjUCZWAXezZL3c`.
Publish now saves the finished draft to the intended account, or reuses
an existing identical save, before requesting a deployment. The verified
receipt binds the complete account snapshot under the server's row lock.
Account changes and conflicts stop the request. A known delayed save can
establish ancestry without publishing the old draft. An interrupted save
with no verifiable receipt or ancestry still requires opening the account
copy before continuing. Existing public Orbs stay playable during a
replacement. The editor compares the served scene with the current draft
before treating the published link as current, including same-revision
replacements and conversation-only edits.

The scratch PostgreSQL and Better Auth run reproduced wrong-artifact reuse
at revision 9. The new route rejected the stale token with 409 and zero
Vercel calls, kept the older public release during a protected replacement,
and reused one deployment for two concurrent requests for the same content.
Chromium exercised a local-only draft through real sign-in, account save,
and verified publication. Its served snapshot omitted private messages.
Generation and per-Orb Vercel calls used synthetic responses.

Quick links now enforce both the 50,000-character and 1,000,000-byte reader
limits when written. A fresh signed-out browser played a compact link.
The independent published viewer no longer prefetches the editor. Keyboard
and emulated phone touch passed an embedded Brassgate Roll in WebGL and
Canvas2D, including win and restart. All 130 targeted tests, the optimized
build, source rebuild, and production smoke passed.
[First publish](evidence/sharing-release-20261202/first-publish-browser.json),
[PostgreSQL race](evidence/sharing-release-20261202/snapshot-publication.json),
[final browser checks](evidence/sharing-release-20261202/editor-final-browser.json),
[signed-out viewer](evidence/sharing-release-20261202/signedout-viewer.json),
[production](evidence/sharing-release-20261202/production.json).

## Complete the richer-modeling and on-demand physics checks

Released `d93d327c` on `dpl_9mHC2ETMPuuxu6aYCTjBvDaiNApG`.
Editable bevels can round selected profile edges at either end of a convex
extrusion. Existing recipes still bake the same two rims byte for byte.
DeepSeek on OpenRouter receives current-revision silhouettes, part bounds,
and conservative gap evidence before the first request for a selected or
clearly named procedural object. Both Free and Extended use this context.
The evidence is omitted when the current request or authoring scope gives
no single eligible object. Existing review and usage limits still apply.

Keeping exact mesh decoding ahead of optional visual reduction frees the
next scene object to load. The queue has at most one active exact decode
and one optional reduction. If the optional slot is occupied when another
exact mesh arrives, that mesh can skip reduction for its current cache
entry. New non-colliding decorations can appear as inexpensive shapes
while their exact models bake. In both renderers the staged lantern game
reached its gate and scored five before the detailed mesh arrived. The
swap preserved player position and the ongoing round. A follow-up raised
the stud count from three to five and left the other recipe nodes, gate,
and rules unchanged. Reload and the independent ZIP preserved exact GLB
bytes and the game restarted from zero.

Rapier remains immediately available to authoring and loads when the game
or a campaign level declares rigid-body physics. The gate-and-sensor
fixture passed verification and reached eight in both editor and ZIP
renderers, with a zero-score restart. The scripted fixture used zero
Rapier requests and its ZIP omitted the engine and license. In 18 cold
loopback iframe runs, the 360 px touch WebGL median first-ready time was
489 ms with physics and 406 ms with the scripted controller. Median
per-run p95 frame intervals were 17.1 and 16.8 ms. Phone timings used
Chromium emulation. Native phone and GPU memory measurements remain open.

The 567 focused tests, final provider route regressions, TypeScript,
optimized build, deterministic source rebuild, and production smoke
passed. Browser generation and provider validation used fixtures.
[Staged geometry and ZIP](evidence/modeling-completion-20261202/staged-detail.json),
[physics playback](evidence/modeling-completion-20261202/physics-browser.json),
[phone emulation](evidence/modeling-completion-20261202/phone-physics.json),
[production](evidence/modeling-completion-20261202/production.json).

## Resume missing campaign levels, including after a mid-build reload

Released `bbd50ab3` on `dpl_JCPRWzR7jeeBz2uQhXikPK6a3vBa`.
Build remaining levels replays the exact saved campaign before admission
and builds only missing levels. The saved plan, earlier scenes, shared
models, and player checkpoints retain their identity. The action works
in Edit and at an unfinished Play intermission. Stop leaves the verified
levels playable. Each explicit attempt uses at most ten model calls in
fifteen minutes.

In a Chromium run with a real scratch PostgreSQL ledger, an intentionally
dropped unload cancellation left the old Tide Station claim active
through reload. Reload made no inference request. On the explicit resume,
the old claim was abandoned and its late result was rejected before the
new run received exactly one Tide Station claim. The saved Freight Yard
scene kept its four points and Copper Seal. The editor and independent
ZIP restored Tide Marker and finished with 15. If the tab never received
the original run receipt or could not store it, the old allowance may
hold until expiry. The editor identifies that conflict.

Chrome also passed explicit Stop and retry and a 360 px Canvas2D layout
with the graphics advice clear of campaign progress. The physics
publication artifact rebuilt with this release passed signed-out WebGL
and Canvas2D playback. All 318 focused tests, including PostgreSQL,
the optimized build, source rebuild, and production smoke passed.
Generation and publication acceptance used simulated provider responses.
[Active reload and ledger](evidence/campaign-resume-20261202/active-reload.json),
[narrow layout and Stop](evidence/campaign-resume-20261202/campaign-browser.json),
[published physics replay](evidence/campaign-resume-20261202/published-physics.json),
[production](evidence/campaign-resume-20261202/production.json).

## Restore dedicated publishing and include Rapier where needed

Released `62eb1a57` on `dpl_EyYdLGpj6J8mBiVEu3PPi2jrM4pZ`.
The publication verifier now accepts the shipped player bundle. Its
old reserved size limit rejected the player before deployment. New
physics publications include Rapier and its license, even when only
a later campaign level uses physics. Both files are checked with the
rest of the immutable art and runtime. The Next.js publication
function trace adds exactly those two files.

All 78 targeted publication tests, the optimized build, source rebuild
and production smoke passed. Mocked publication created the exact
Brassgate package. Signed-out Chromium loaded its local engine,
opened the gate, crossed the sensor, scored eight, and restarted
at zero in WebGL and Canvas2D.
[Signed-out playback](evidence/rapier-publication-20261202/browser.json),
[build trace](evidence/rapier-publication-20261202/trace.json),
[production](evidence/rapier-publication-20261202/production.json).

## Match campaign edit scope and recover expired OpenRouter drafts

Released `dab7fa0d` on `dpl_CGrViadUzsMt4tzmTaSDURSx6ifA`.
The previous editor showed Potting Market after selecting Rainhouse.
Edit now opens the selected scene and its objects. Play keeps its own
level and checkpoint. An explicit paused edit returns to the saved scope
and object. Shared sources remain selected across editing and history.
Saved shared-model bindings determine the actual source, affected levels,
and instance geometry, including imported IDs. The source retains a
new-only asset policy through an edit.

Chromium covered four campaign journeys on the release source. WebGL and
Canvas2D drew the Rainhouse edit through undo, redo, and same-tab reload.
The independent ZIP resumed at the bench with three points and finished at
twelve. A shared-source GLB contained the single 3.5 m Fern Screen and
the third level kept its instance placement and scale. The paused-edit
action restored the text and focus without submitting another request.

A matching same-tab OpenRouter return can recover the unsent prompt and
selected object after sign-in expires. The ten-minute authorization
deadline still governs exchanges. Both expired callback fixtures preserved
revision 9 and made zero exchanges. Five callback scenarios passed.
The 212 focused tests, source rebuild, optimized build, and production
smoke passed. Browser coverage used synthetic responses.
[Campaign evidence](evidence/campaign-scope-oauth-20261201/campaign-browser.json),
[connection evidence](evidence/campaign-scope-oauth-20261201/openrouter-browser.json),
[production](evidence/campaign-scope-oauth-20261201/production.json).

## Refine editable assemblies, verify fit, and retain exact exports

Released `fe771ab7` on `dpl_E6cWNpp5pjatCpW6rfm9kuRMyRJ3`.
Assemblies retain their source parameters, part IDs, named anchors, and
surface assignments. Follow-ups can change supported dimensions and edit a
specific part. The Portal Bay fixture widened the opening from 2.40 m to
3.05 m, finished the head in satin brass, and preserved both jamb meshes and
the survey marker through reload and export. Independent geometry inside a
stable assembly group prepares two parts at a time and applies in journal
order.

Distant generated models can use a bounded visual mesh while the editable
geometry, collision, and export retain their original data. The browser and
downloaded player reduced the sample from 12,096 to 5,270 triangles and
restored exact detail when closer. Maximum measured silhouette difference was
1.864%. The ZIP retained the original GLB hash.

The review loop checks a requested assembly clearance again after repair on
the same parts and revision. The pin-and-sleeve test measured 9.95 mm after
repair. Inconclusive or still-penetrating repairs retain the saved revision.
Editable decals attach to a surface, follow its movement, and export with
it in GLB and in both player renderers. The editor and downloaded players
accepted a physics launch through a visible decal in Play, then reached
score eight and reset.

The 961 focused tests, 35 tests repeated after the final input change,
optimized build, deterministic source rebuild, and production smoke passed.
Seven environment-gated tests were skipped. Browser authoring used simulated
DeepSeek responses.
[Assembly edit](evidence/richer-modeling-physics-20261201/assembly-edit.json),
[render detail](evidence/richer-modeling-physics-20261201/render-detail.json),
[decals](evidence/richer-modeling-physics-20261201/decals.json),
[marked physics control](evidence/richer-modeling-physics-20261201/marked-physics-control.json),
[production](evidence/richer-modeling-physics-20261201/detail-follow-through-production.json).

## Make Rapier available on demand and extend editable modeling

Released `f9a3cc2b` on `dpl_GzMuXHQrWnFvKyEiWWKFfXdQoqDL`.
Authoring can declare bounded fixed and dynamic bodies, sensors, a
revolute hinge, and rule-driven impulses. Physics scenes load the pinned
Rapier module. Existing games use their established controller. Physics
downloads include the local engine and its license.

The Brassgate Roll fixture played, moved the gate 1.363 m, scored eight,
and restarted in both editor renderers and both independent players.
Canvas2D now picks the visible mesh center, including a low launch pad.
The legacy fixture finished without a physics request or archive entry.
A two-stage fixture carried eight points out of its physics stage and
finished at ten. The 766 focused tests, source rebuild, and production
smoke passed. Seven environment-gated tests were skipped. Browser
acceptance used synthetic responses and zero live inference.
[Editor and ZIP evidence](evidence/richer-modeling-physics-20261201/editor-and-offline.json),
[campaign physics](evidence/richer-modeling-physics-20261201/campaign-physics.json),
[production](evidence/richer-modeling-physics-20261201/production.json).

The model can create opening frames, shaft-and-sleeve fits, and curved
rail assemblies from typed dimensions. Parts and anchors retain stable
IDs. Independent geometry preparation overlaps across streamed
reservations and applies in journal order. Cached browser geometry can
reuse the evaluated mesh across color changes or restore exact saved GLB
bytes on a matching hit. Named material slots can rotate, scale, offset,
and fit curated texture atlas regions in the editor and exported GLB.
The ongoing work covers parametric follow-up edits, progressive mesh
detail, attached decals, and measured assembly repair.
[Geometry cache evidence](evidence/richer-modeling-physics-20261201/geometry-cache.json).

## Show the next level while the first is playable

Released `b05f7e9c` on `dpl_HKvs27upBcXDH3mmi8Lh3pzGqUWN`.
The campaign shows how many levels are ready, the actual level in
progress, and elapsed time every four seconds. The screen-reader status
stays steady while time advances. The 1200 px composer click and the
360 px campaign intermission passed touch and keyboard checks.
[Progress evidence](evidence/campaign-build-progress-20261201/browser.json),
[production](evidence/richer-modeling-physics-20261201/campaign-progress-production.json).

## Reuse modeling workers and carry catalog-backed campaign levels

Released `de0abff3` on `dpl_9Cu7MYKyDYVFtQFyqypjgi9bmUqt`.
Spline sections now accept a signed roll at each knot. Chromium baked
ten successive booleans in 106–144 ms with one worker and 733–782 ms
with ten cold workers, with pairwise identical GLB hashes. This
measures the local geometry routine. Campaign stage responses also
carry exact validated catalog descriptors. A two-level fixture and a
shared-asset follow-up passed with the catalog endpoint unavailable.
[Worker evidence](evidence/richer-modeling-physics-20261201/warm-workers.json),
[production](evidence/richer-modeling-physics-20261201/modeling-production.json).

## Keep catalog-backed scenes saving through a metadata outage

Released `62491a0c` on `dpl_E66MoWuwLHBb9USkTWX7a37bVVHW`.
The generation stream now sends validated catalog playback metadata
before the first use of each asset. New editors can apply the command
without a second metadata request. Older editors retain their existing
response format and lookup path.

The captured Solar Willow response ended normally and reached revision 31. Chromium saved it and reached the review request with both catalog
descriptors available. Blocking the metadata endpoint reproduced an
apply failure on the previous build. The same scene with inline metadata
saved revision 31 without a lookup. The blocked lookup was simulated.
The original client failure and review outcome are unconfirmed. All 168
focused tests, the optimized build, source rebuild, and production smoke
passed. [Replay evidence](evidence/campaign-and-catalog-20261201/catalog-replay.json),
[production smoke](evidence/campaign-and-catalog-20261201/catalog-production.json).

## Stage multi-level games and make room in the editor conversation

Released `ed1bc0fa` on `dpl_91Ngcin2ziv76b3nizXyePArcL9V`.
Separate stages can publish as they pass their gameplay checks. A
campaign retains its ready stages when a later one fails. Named save
points carry score, inventory, and game state across reload. Stages can
share editable asset geometry with distinct materials and scale, and
follow-ups can target a level or a shared asset. The campaign ledger
bounds build and repair calls to ten in fifteen minutes.

A two-level fixture verified early play, an item-gated exit, reload,
material variants, and the final score in the editor and downloaded
players. A later-stage failure kept the first stage playable. Tests used
replayed responses with zero live inference. The conversation header is
gone. Object search remains reachable by keyboard and touch through
the composer. Production smoke, source rebuild, and the three-size
object finder fixture passed.
[Browser evidence](evidence/campaign-and-catalog-20261201/campaign-browser.json),
[production smoke](evidence/campaign-and-catalog-20261201/campaign-production.json).

## Preserve selection and recover accepted plans that stop early

Released `1e8c510d` on `dpl_2JfTCoBkNeEi63mn8mpLZa6Ltkr7`.
A secondary click or rotation now keeps the selection in WebGL. The old
release could clear it when the context menu fired before movement.
The four Chromium editor checks covered primary selection and camera
gestures in both renderers. A valid DeepSeek plan followed by a clean
stop now uses one eligible continuation with the compiled plan and
requires actual scene changes plus a commit. All 280 generation tests
passed against fixture streams.

The isolated native modeling job now saves editable transform keyframes
in Blender and emits a frame-one GLB. Blender 5.0.1 reopened and verified
nine curves on one part, and a targeted final-key edit preserved the
other part. The static GLB matched its previous bytes. All 105 modeling
tests passed. Production smoke and source rebuild passed.
[Production evidence](evidence/plan-stop-input-native-motion-20261201/production.json).

## Compose and revise connected level zones

Released `0d2030e` on `dpl_9nmaTyXdxrFCp95zpkWuPzAwZQSz`. The agent can
build named non-grid zones connected by physical stairs, bridges, and
other traversal geometry. The saved layout keeps endpoints, route
requirements, and seeded dressing. A zone edit replaces its generated
parts and affected connectors. It rejects conflicting collisions and
broken routes before saving. Unrelated scene elements keep their IDs and
references.

The 385 focused tests and optimized build passed, including actual
fixed-step traversal and rejected disconnected layouts. Two editor
fixtures and two downloaded-player fixtures traversed the revised
elevated route, collected its objective, and restarted in Chromium WebGL
and Canvas2D. The layout and its return route survived reload and ZIP
export. The browser runs used fixture responses with zero external
requests. [Browser evidence](evidence/connected-levels-20261201/browser.json),
[production smoke](evidence/connected-levels-20261201/production.json).

## Compose gameplay mechanics and save art direction

Released `1b25754` on `dpl_FCKMCeU7AtEh1v7Jbo5zTW4Pz5is`. New game modules
support inventory, health, checkpoints, and phases. A revision-checked
module edit preserves other rules and modules. Checkpoint respawn keeps
score and inventory. Saved palettes, lighting, camera presets, and
gameplay cues travel with the project. The shared runtime supports
walkable ramp geometry and preserves the first input when entering Play.

Chromium verified gates, health-based loss, checkpoint recovery, restart,
and winning routes in two games. A checkpoint move by 1.6 m survived
reload and offline play. Each restyle used one environment update. The
exact release ran four editor and four offline art/game checks in WebGL
and Canvas2D with zero external requests and no live model calls.
[Art and input](evidence/modular-games-art-direction-20261201/art-direction.json),
[offline games](evidence/modular-games-art-direction-20261201/offline-games.json),
[production smoke](evidence/modular-games-art-direction-20261201/production.json).

The [multi-level campaign plan](one-prompt-platform-plan.md#multi-level-and-multi-asset-games)
starts with a verified two-level game, a shared editable asset, and a
save/resume route. Connected zones in one scene are a separate capability.

## Recover scene edits that stop after progress notes

Released `79655fe` on `dpl_HxgkWZBC7nvxZfHWwXtajnWtgNnE`. An OpenRouter
DeepSeek edit ended with `stop` after four valid progress notes and no
scene commands. The recovery guard required an earlier command. The saved
revision remained intact. A notes-only stop now requests the scene change
once using the existing continuation allowance and still requires a valid
model-issued commit. The build prompt and explicit retry both tell the
model to prioritize scene commands. Diagnostics identify notes-only
responses and whether recovery could start.

The reproduced response shape, successful repair, repeated notes-only
response, and denied repair passed in a fixture. All 234 focused tests,
the optimized build, standalone source rebuild, and
[production smoke](evidence/notes-only-recovery-20261201/production.json)
passed. Verification used no live inference against the user's scene.

## Put camera actions in the Edit and Play toolbar

Released `be83384` on `dpl_E3cfDL7t9f3H5pvp351NLE2aqQkF`. The editor's
three camera buttons show plus, minus, and frame icons while in Edit.
Accessible names identify each action. The frame action uses the selected
object when applicable and the full scene otherwise. The camera state
stays with the renderer while the controls sit in the editor toolbar.

WebGL and Canvas2D fixtures verified zoom, whole and selected framing,
keyboard use, and direct touch at 320 × 568 and 568 × 320. The measured
short-landscape notices cleared the toolbar and chat, with both dismiss
buttons reachable across four emulated touch layouts. The 56 focused tests,
optimized build, standalone source rebuild, and production smoke passed.
[Portrait](evidence/editor-camera-toolbar-20261201/portrait.png),
[landscape](evidence/editor-camera-toolbar-20261201/landscape.png),
[overlay checks](evidence/editor-camera-toolbar-20261201/mobile-overlays.json),
[production](evidence/editor-camera-toolbar-20261201/production.json).

The prior and current WebGL editor both clear selection on secondary
pointer-down before rotation begins. The Canvas2D path preserves it. This
gesture behavior is a separate reproducible issue.

## Show the first-update wait and keep failed edits with their prompt

Released `dc19ae9` on `dpl_2P2nKE1937pLto4e7X1zorKdhJ5R`. The elapsed
label updates during the initial wait and clears as soon as the editor
validates the first real update, including when the chat message is still
coalescing. It stays outside the live announcement region. A failed edit
keeps its prompt immediately above the failure in the live conversation.
The exact saved project remains available for retry or reload. The failed
attempt is transient across reload.
[Initial status](evidence/authoring-status-and-native-loft-20261201/first-status.json),
[retry and export](evidence/authoring-status-and-native-loft-20261201/failed-edit-conversation.json).

The editor and downloaded player name the countdown whose delivered expiry
actually caused the loss. WebGL editor, Canvas2D editor and the offline player
passed the scored countdown route, loss and restart.
[Countdown check](evidence/authoring-status-and-native-loft-20261201/countdown-loss.json).

The isolated Blender runner now accepts lofts between positioned, rotated
profiles. It uses the browser's checked triangulation and saves an editable
mesh with the original part ID. A 50% widening of the final profile kept the
second part's exact triangles and material. Both native files reopened in
Blender 5.0.1. The JSON job remains the source for profile edits.
[Original loft](evidence/authoring-status-and-native-loft-20261201/loft-before.json),
[profile edit](evidence/authoring-status-and-native-loft-20261201/loft-after.json).

The optimized build, standalone source rebuild, 135 focused tests, and
production smoke passed. Prompt presentation candidate `3af1051` reduced
synthetic requests by 15.5–16.4% and reconstructed the full original schema
across 32 profiles. It awaits model behavior acceptance before promotion.
[Production check](evidence/authoring-status-and-native-loft-20261201/production.json).

## Build capped partial revolutions in the isolated Blender runner

Released `448862d` on `dpl_ExMyozNc2v7r7EqttYhcMbGZ2aZi`. A typed offline
job can sweep a closed radius/height profile through a partial angle about
Y, with both ends capped. The isolated Blender 5.0.1 runner reopened an
editable 90° sector with the original part ID, 132 vertices, and 260
triangles. The bounds and volume matched the browser fixture. The legacy
lathe GLB remained byte-identical.
[Native result](evidence/blender-revolve-parity-20261201/native-revolve.json),
[job schema example](agent-blender-runtime.md).

The 79 focused tests, production build, standalone source rebuild, and
production smoke passed. Chromium edited only the sweep angle, preserved
the saved profile after an invalid edit, and verified Undo, Redo, reload,
and the baked offline ZIP. WebKit 26.6 emulated touch passed signed-out
landing and offline movement, restart, win, and loss. The WebKit check
used a local launch wrapper to load the host's compatible libraries.
Physical iOS and Android device coverage remains open. These regression
runs used fixtures and made zero live model calls.
[Editor result](evidence/blender-revolve-parity-20261201/editor-revolve.json),
[WebKit smoke](evidence/blender-revolve-parity-20261201/webkit-smoke.json),
[production](evidence/blender-revolve-parity-20261201/production.json).

A fresh Beacon Pedestal browser journey exercised the released Try again
button. Rejection restored exact saved revision 5, including the selected
pedestal. The second request carried the allowlisted missing-object reason
and saved revision 9. Reload and the ZIP retained the revised GLB and the
untouched marker. The earlier failed prompt returns to the composer, but
the failure row can still appear underneath the previous conversation.
[Retry journey](evidence/blender-revolve-parity-20261201/selected-retry.json).

## Keep Play controls aligned and show accurate countdowns

Released `301f7dc` on `dpl_HnVpRiQL82KHBsBbdN4aAcz5YXQR`. Continuous movement
follows the editor Play camera, including an explicit reset north. First
Play uses the established traversal heading until the player chooses one.
Returning to Edit restores the saved camera. Grid controls and the offline
movement basis retain their existing behavior.

Authored countdowns appear in the editor and downloaded games. They use
active foreground time while physics and legacy timers retain their capped
simulation step. In the Storm Shutter Depot browser fixture, a 3 s timer
expired after 3.053 s and a 6 s follow-up after 6.015 s. Restart, Edit and
Play, reload, and the offline keyboard and touch routes passed. Three- and
six-second stand-alone expiry passed in both renderers under imposed slow
frames. Visibility transitions were simulated in that timing check.
[Editor timing](evidence/play-countdown-and-camera-20261201/storm-foreground-clock.json),
[standalone timing](evidence/play-countdown-and-camera-20261201/standalone-countdown-timing.json).

On 320 × 568 and 568 × 320 emulated touch, players could scroll 12 active
timers without moving, open and dismiss compatibility options by direct
touch, and finish the game. The expanded portrait panel can cover part of
the timer list until dismissed. The short landscape panel stays within the
viewport and clear of the timer list.
[Touch layout](evidence/play-countdown-and-camera-20261201/touch-layout.json).

Explicit generation retries now carry the validated reason when the editor
rejects a command locally. The fixtures preserve the exact saved checkpoint
and selected object and make one additional call only on explicit retry.
Malformed cloud acknowledgements remain completion-record failures.

The build, standalone source rebuild, 202 focused tests, and production
smoke passed. All six browser journeys passed on `2893a53`. The final build
passed the affected camera, grid, ferry, and standalone touch checks.
[Benchmarks](evidence/play-countdown-and-camera-20261201/fixture-benchmarks.json),
[ferry](evidence/play-countdown-and-camera-20261201/ferry.json),
[production](evidence/play-countdown-and-camera-20261201/production.json).

## Preserve the rejection reason when retrying creation

Released `d4e85cd` on `dpl_21f7gVuQEKWnr4FqpN6fNSqyN2XM`. If the bounded
format repair fails, the editor now keeps the validated protocol reason
for an explicit retry. The retry tells DeepSeek which response format was
required. It uses the same call budget. Interrupted reviews show the
category returned by the server and keep the saved scene available.
Canvas2D honors planar texture projection for whole recipes and named
material slots, including projection-only edits.

All 259 focused tests, the production build, TypeScript, standalone source
rebuild, the keyframed ferry journey, and production smoke passed. The rebuilt standalone
player is 2,238,378 bytes. Browser texture verification measured the
expected UV projection and confirmed one material load and restoration of
legacy coordinates when the projection was removed.
[Texture check](evidence/authoring-retry-recovery-20261201/planar-texture.json),
[ferry check](evidence/authoring-retry-recovery-20261201/animated-traversal.json),
[production check](evidence/authoring-retry-recovery-20261201/production.json).

The repeat scene-error report has no matching request ID yet. The latest
retained production stream after the previous release included a commit.
Replaying it with the catalog asset Orbsie served saved revision 21 and
rendered nine ready objects in WebGL and Canvas2D. This confirms that
stream succeeded and leaves the reported failure uncorrelated.
[Replay results](evidence/authoring-retry-recovery-20261201/production-stream-replay.json).

The default editor camera change is held. It changed the heading used
by the keyboard, and the keyframed ferry route missed the spring in the
first integration candidate. The narrower released build passed that
route through both editor renderers and the independent ZIP.

The Storm Shutter Depot journey verified a timer edit from three seconds
to six, reload, a keyboard win and timeout, and an independent touch win.
Commit `20c0970` is a separate candidate that displays the timer in
editor Play and the ZIP. The visible countdown, restart, active reload,
and twelve simultaneous timers passed in Chromium. Clock behavior under
slow rendering still requires separate work.
[Baseline](evidence/authoring-retry-recovery-20261201/storm-shutter.json),
[countdown candidate](evidence/authoring-retry-recovery-20261201/storm-countdown-candidate.json).

## Recover DeepSeek progress records emitted at the JSON root

Released `88e7c9e` on `dpl_GTtiUcvxToVQ6xGkW8A5CbWekk9L`. Two retained
production DeepSeek responses through different OpenRouter upstreams
began with a root `authoring_note` record. The requests required a
`commands` array but illustrated progress notes as bare records before
scene commands. The parser stopped at operation zero. Recovery did not
admit that early failure.

Gemini's patch puts notes, plans, and checkpoints explicitly inside the
array in structured mode. The incremental parser distinguishes a
completed root command discriminator from malformed syntax. DeepSeek
can use one existing budget-admitted correction that restates the
required envelope. The editor records a specific format failure when
the turn cannot recover. Unverified responses cannot commit a scene.

Both observed SSE split patterns failed through the old sponsored route
and passed after the fix. The regression tests verify an editable scene
commit, no provider call beyond the existing budget, and no commit after
an invalid repair. All 309 focused tests, the build, the standalone
source rebuild, and production smoke passed. Regression runs used
fixtures. [Production check](evidence/structured-root-repair-20261201/production.json).

## Repair the growing-world touch fixture

Commits `a8c35df` and `e506ae4` correct test infrastructure. The initial
Android run stopped at −450 m after one 150 m move. The direct SoftwareWorld
fixture recreated its gesture callbacks after each pan update, so the
renderer reattached listeners and reset the active swipe. Desktop Chromium
reproduced the same stop with trusted touch. Stable callbacks delivered all
eight pan commands and reached +600 m.
[Callback reproduction](evidence/android-gesture-fixture-20261201/gesture-reset.json).

The return leg began over a projected object. The real renderer reported
an object hit and kept +600 m. A quarter-height start on empty canvas
reported a background hit and returned to −600 m using the same travel
distance. The Android harness now verifies one trusted pointer through
each swipe and captures the distant screenshot before returning home.
[Return-leg reproduction](evidence/android-gesture-fixture-20261201/gesture-hit-area.json).
The Android 15 emulator passed all four travel and reentry cycles with
160 ready entities using direct Canvas2D. The same revision stayed loaded
with no observed replay. Home reentry heap fell by 120,908 bytes between
cycles two and four. Across 358 frame intervals, the median was 33.3 ms and
the 95th percentile was 100 ms. Physical-device coverage remains open.
[Emulator report](evidence/authoring-retry-recovery-20261201/android-travel.json).

## Give the small landing props recognizable silhouettes

Released `e6f7683` on `dpl_3t6yWaRGy2TrVWWrYTZ2ENf5aon2`. Repeating
vegetation, reef life, rocks, minerals, and small accessories use shaped
volumes and theme colors. Peak landmark triangles across the ten globes
fell from 69,600 to 54,550, excluding the globe terrain and shadow pass.
The portraits use the same revised meshes.

The production build, standalone source rebuild, 53 focused tests, and
30 desktop, emulated phone, and compatibility browser cases passed.
Production smoke, six production browser cases, and byte checks of all
20 portraits also passed.
[Gallery](evidence/landing-props-20261201/gallery.webp),
[comparison](evidence/landing-props-20261201/comparison.webp),
and [browser results](evidence/landing-props-20261201/browser.json).

## Start Play at the outpost and restore the editor overview

Released `43e0d33` on `dpl_9WZwcFoi4GAu6Tcj4uEp3aGJVnCy`. The build,
standalone source rebuild, 49 focused tests, and production smoke passed.
The deployed offline player is 2,229,646 bytes.

The former follow camera reused the whole-world framing distance. The
synthetic regression measured 2,419.6 m from spawn before the change and
12 m after it, matching the independent player's starting scale. Play now
uses player-scale framing when the editor distance came from framing the
entire scene. Explicit editor zoom and heading still work. Returning to
Edit restores the previous editor pose.

The exact 1.6 km outpost kept its spawn and revision. The baseline editor
Play produced one saturated mast pixel. The candidate produced 4,472 in
WebGL and 4,555 in Canvas2D. Returning via Edit restored 0.8% zoom and
the same rendered camera position and forward vector in both. The tall
dish starts above the viewport, as in the independent ZIP. The runs used
fixtures and Chromium, with zero live model calls.
[WebGL](evidence/far-play-entry-20261201/webgl.json),
[Canvas2D](evidence/far-play-entry-20261201/software.json),
and [outpost screenshot](evidence/far-play-entry-20261201/play.png).

OpenAI now documents a hosted-partner Sign in with ChatGPT path. Orbsie
still needs hosted plan-usage approval, a registered HTTPS callback,
approved runtime and token custody, and a live entitlement check.
[Provider evidence and draft intake](chatgpt-subscription-oauth-feasibility-20260922.md).

## Frame distant objects, map textures, and clear input on restart

Released `028a61d` on `dpl_Fi1urqMaE84QWN4ZXeaPCgaHesoN`. All 113 integrated
focused tests, six [benchmark journeys](evidence/far-world-controls-20261201/benchmarks.json),
the standalone source rebuild, and production smoke passed. The deployed
offline player is 2,229,384 bytes.

- Frame selected made the weather mast 1.6 km from the trailhead visible
  at 180% zoom. Frame content still restores 0.8%. The selected dish edit
  settled in 241 ms, survived reload, and matched the baseline ZIP fields.
  The ZIP accepted keyboard movement and restart at the far outpost.
  [Before](evidence/far-world-controls-20261201/baseline.json),
  [after](evidence/far-world-controls-20261201/candidate.json),
  and [framed mast](evidence/far-world-controls-20261201/selected-mast.png).
- A named mesh-local plane removed the shared-vertex seam on the oak lens.
  Whole-mesh and per-slot planar UVs matched WebGL and GLB export. Existing
  assignments retain their box projection. Canvas2D still approximates the
  material color. [UV checks](evidence/far-world-controls-20261201/planar-uv.json).
- Manual and rule-driven restart now clear held keys and pending taps in
  WebGL and Canvas2D, including the independent player.
  [Restart checks](evidence/far-world-controls-20261201/restart.json).
- Node geometry validation can wait up to 250 ms for a busy worker, within
  its original deadline. The queue accepts at most two waiting validations
  and clears on cancellation.
- After recognizing the current shader family, the 160-object SwiftShader
  fixture reported 48 residents, 112 proxies, and stable geometry, texture,
  and program counts through six reentries. Median interval was 16.7 ms and
  p95 was 50 ms. The first Android emulator attempt reached the starting
  scene and stopped after the first travel increment. Physical-device
  verification remains open.
  [Desktop report](evidence/growing-world-runtime/160-entity-swiftshader-2026-12-02T02-57-52-005Z/report.json)
  and [Android attempt](evidence/android-growing-world-runtime/160-entity-2026-12-02T02-56-58-809Z/report.json).

No live provider calls ran. The Play camera entry change is a separate candidate.

## Set smaller, more three-dimensional models into the landing globes

Released `a8aaf54` on `dpl_GrRmY4sJUDdtZpaY3xcvH4TWujYs`.
Across the ten globes, the prominent models are mostly 21–24% narrower.
Tall features retain enough height to read from the opening view. The fern
bridge keeps its bank-to-bank span with a slimmer deck. The cottage moved
fully onto land, and ground models follow the local slope. Glass, stone,
and metal respond differently to the lighting, which casts closer contact
shadows. Compatibility mode uses the same models, materials, and poses.

The build, standalone source rebuild, 53 focused tests, 30 visual browser
cases, and nine transition scenarios passed. Phone browser checks used
emulated viewports. Production smoke, six visual cases, and byte-for-byte
verification of all 20 compatibility portraits passed.
[Gallery](evidence/grounded-landmarks-20261201/gallery.webp) and
[browser results](evidence/grounded-landmarks-20261201/browser.json).

## Restore publishing and preserve the previous public Orb

Production serves `0a469b7` on `dpl_222gAYVZqNaGH9DuUQmpncqnFbKs`.
The production build, source rebuild, smoke checks, and all six
[browser fixture journeys](evidence/publication-recovery-20261201/benchmarks.json)
passed. The deployed player is 2,226,137 bytes.

- Publish previously returned HTTP 413 because the shipped player exceeded
  the generic 2 MiB per-file budget. Only the reserved `runtime.js` path now
  has a 2.25 MiB budget. The same path rule applies when creating, parsing,
  and verifying a manifest. The route regression accepted the actual player
  bundle and rejected a same-size wrong-hash file.
- The editor now resolves the relative `/o/{id}` link against its own origin
  and shows the last verified revision alongside the latest attempt. The
  Lantern fixture previously crashed when Share opened with the real READY
  response shape. The candidate retained revision 6 during building, reload,
  failure, and verification. One explicit retry advanced the same public
  path to revision 8 after the verified response. The selected loop edit
  preserved both positions and the compass. Fixture creation and edit settled
  in 1.060 s and 0.563 s. [Before](evidence/publication-recovery-20261201/baseline.json)
  and [after](evidence/publication-recovery-20261201/candidate.json).
- The browser checked that publishing continues after Share closes, a late
  response cannot cross project boundaries, and a transient polling error
  retries. An existing production Orb opened without cookies and accepted
  Restart on desktop and emulated phone. This release used intercepted
  deployment responses for the new publishing flow.
- The isolated Blender executor preserves per-part roughness and metalness
  in GLB and editable Blender files. Blender reopened a five-part native file
  and verified three distinct finishes. An older fixture exported identical
  GLB bytes. [Material evidence](evidence/publication-recovery-20261201/blender-finishes.json).
- Review regression coverage now models archived candidate rows and retains
  the ten-call and fifteen-minute limits. Forty disposable PostgreSQL tests
  passed. Hosted instruction tests cover the UTF-8 byte boundary.

The local suite passed 2,884 tests in the non-Blender batch and 14 in the
installed-Blender batch. A Manifold preflight check returned unavailable
under concurrent load, then passed with its six related checks in isolation.
An earlier CPU-constrained flagship case also passed on isolated rerun.
Blender ran with CPU affinity and the documented workstation resource profile.
Fresh live DeepSeek authoring, a new external publication, and actual-device
coverage remain open.

## Recover cutoffs and carry game objectives into downloads

Released `834636e` on `dpl_HGMJAePwgcM9RACkiCwAWoninmSA`.
The production build and smoke checks, standalone source rebuild, all 451
focused tests, and all six [browser fixture journeys](evidence/authoring-player-20261201/benchmarks.json)
passed. The full suite reproduced the same
13 baseline test failures and one environment-dependent suite setup failure.
The stale creative prompt assertion is fixed.

- A complete, validated DeepSeek commit survives a delimited output cutoff
  when upstream stays open. The stream waits up to one second for trailers,
  then finalizes the same draft without an additional model call. Partial,
  refused, and aborted streams retain their existing handling.
- A grid route with an elevated objective can now wait for a scheduled pose
  change after a clipped search. The exact Signal Beacon fixture went from
  0 of 1 waypoints at frame 1 to a verified win at frame 78. The permanently
  elevated variant still produces no witness.
- Browser mirror recipes support an editable off-origin plane. A follow-up
  changed only the plane and kept the shape's IDs and source. The oblique
  test kept normals and materials. The isolated Blender bake matched the
  browser mesh bounds within 0.000001 m.
- Object Finder now supports arrow navigation between visible results. A
  39-object fixture passed in Chromium and Firefox on desktop and emulated
  phone layouts, including same-name objects, reordering, and deletion.
- A game can carry short player instructions into the standalone player.
  The Clockwork Parcel Workshop fixture formerly showed generic controls and
  omitted the scan required for delivery. Its ZIP now shows the objective
  before anyone plays and excludes the authoring chat. Desktop keyboard and
  emulated portrait touch verified collection, scan, five-point delivery,
  and restart. The objective also passed the landscape layout check.
  [Product journey](evidence/authoring-player-20261201/parcel-objective.json)

A single authorized DeepSeek Flash 1017 request through the existing
OpenRouter connection reached the 4,096-token staging ceiling before its
first command. The server recorded `finishReason: length` at operation zero.
Live creation and follow-up acceptance remain open. The device checks used
emulated viewports. [Capped request](evidence/authoring-player-20261201/capped-deepseek.json)

## Seat the ten landing globe landmarks on their terrain

Released `e198abf` on `dpl_9W3y8X9YXFcP5AR3rr5YBRFTUsJG`.
The centerpieces are 37% narrower and 33% shorter. The secondary models
shrank by 18–25%. The land-based models sit in the terrain and the fern
bridge spans both banks. The brighter directional key casts shadows from
the landmarks while the fine props stay instanced. All twenty compatibility
portraits were rebuilt with the same models and lighting.

All 97 focused tests, 30 desktop, emulated phone, and compatibility browser
cases, the globe-to-world transition, and the standalone source rebuild
passed. Production smoke, two live themes in both renderers, and byte-for-byte
checks of all twenty portraits passed. The phone landmarks clear the composer.
The gas ring still overlaps the small balloon, whose silhouette remains
visible. [Phone comparison](evidence/grounded-landing-orbs-20261201/comparison.webp)
and [desktop gallery](evidence/grounded-landing-orbs-20261201/gallery.webp).

## Recover finished reviews and verify interactive routes

Released `16d51cb` on `dpl_8Ee1wXfujKAoBS2ngEDZevedo6sy`.
The production build, standalone source rebuild, 376 focused tests, all six
[browser fixture benchmarks](evidence/authoring-interactions-20261201/benchmarks.json),
and production smoke passed.

- A complete, non-streaming OpenRouter DeepSeek review can finish when its
  connection stays open. Orbsie gives the JSON body one second to close, then
  validates the exact observed bytes and verdict. Refusals, invalid trailers,
  partial JSON, and caller cancellation are handled separately. Diagnostics
  record clean EOF or grace expiry. The recovery spends no additional call.
- A grid route can now reach and activate a switch before choosing the next
  path. Relay Switch previously stopped at 1 of 2 targets. Both updated
  fixtures completed 3 of 3 targets in 38 frames, then passed controls, score,
  win, and restart checks. A separate WebGL visibility fix kept hidden geometry
  out of hit testing. The exact painted point that previously missed the
  switch now activated it in a single click. [Browser comparison](/tmp/orbsie-pm-switch-grid.lqB4EL/candidate-evidence.md)
- Releasing the keyboard and sampling the painted target after the camera
  settled corrected stale coordinates in the Canvas2D acceptance script.
  Click, hide, reposition, path movement, and restart passed in both the
  editor and exported player.
- Editable revolve recipes accept a capped partial sweep. A browser fixture
  changed 90° to 210° while preserving the cross section, undo history, reload,
  and offline export. Its baked mesh also exported through the isolated Blender
  5.0.1 CLI. Browser and Blender bounds agreed within one millionth of a meter.
  Older strict provider responses can omit the newly optional sweep and click
  fields. Supplied values still pass through the strict schema.
- Object Finder lists nested group paths and accepts pasted breadcrumbs. A
  duplicate-label test changed only the Iron Cart wheel after selection and
  preserved the result after reload. Finder checks passed on Chromium and
  Firefox at desktop, emulated phone portrait, and emulated landscape sizes.

Four isolated Sol worktrees and a product review delivered this release.
Fixture reports are in `/tmp/orbsie-interaction-wave-gR2fto`. Live DeepSeek
and physical-device acceptance remain open.

## Complete valid streams, reveal timed targets, and edit radial arrays

Released `8fa4c41` on `dpl_BGf2UEtSkbpSgwz6Mh5WMGhVmaJT`.
The production build, standalone source rebuild, 394 focused tests, browser
reproductions, and production smoke passed.
All six [browser fixture benchmarks](evidence/authoring-routing-20261201/benchmarks.json)
passed, including the animated platformer and independent export.

- NDJSON and structured builds with a fully framed stop and complete candidate
  commit after a single one-second window if the provider keeps the stream
  open. The window preserves arriving usage and raw bytes. Diagnostics
  distinguish expiry from clean EOF. Partial and refused responses still fail
  validation, and caller cancellation takes precedence. The repro used one
  provider request and a cancellation promise that stayed pending.
- A model recipe can repeat an already-positioned part around any named axis,
  keep or rotate its orientation, and patch the arc independently of the
  source. A six-part fixture committed in 1.076 s and its wider arc committed in
  0.527 s. An overlapping edit preserved the last saved version. Undo, redo,
  reload, ZIP, and the offline player retained the six copies.
- The Lantern Exit verifier formerly stopped at frame 1 with zero targets
  reached even though manual play could win after the reveal. It now advances
  the live countdown within budget and verifies the route at frame 91. In
  Chromium, manual play also won three points after restart and a second reveal.
- Build updates can select the exact rendered object. The browser checked
  duplicate labels, keyboard activation, continued typing focus, deletion,
  and a new object that reused the deleted ID. The same object stays selectable
  through refinement, and deleting it clears the old selection.

Four isolated Sol worktrees and a product review delivered this release.
Fixture evidence is in `/tmp/orbsie-routing-wave-xocPzn`. The product review
records the [before and after Lantern Exit run](/tmp/orbsie-pm-lantern-candidate.2kgApv/candidate-evidence.md).
Live DeepSeek and physical-device acceptance remain open.

## Rebuild the ten landing globes as detailed dioramas

Released `6cc6605` on `dpl_En6vBcer7a3omegUKGKKumkbzi3r`.
Each globe has two redesigned showcase models. The new details include
terraced forest buildings, a docked submersible and service crane, a lunar
sampling drill, and layered minerals inside the open geode. Repeating props
use lightweight silhouettes. The densest globe draws 69,600 landmark triangles.

The landing renderer applies globe rotation to each model's complete authored
orientation. The geode opening stays visible across project seeds, and the
larger bridge, lander, and basalt cluster fit the phone composition. The
1024 px and 2048 px compatibility portraits were regenerated from the same
models. Production returned all twenty portraits byte for byte.

All 95 focused tests, 30 Chromium desktop and emulated phone visual checks,
nine transition scenarios, standalone source rebuild, production build, and
production smoke passed. The transition checks included reduced motion. Two
native RTX 8000 samples reached 16.7–16.8 ms p95 frame intervals at both
viewport sizes. The browser checks used fixtures without live model calls.

See the [ten-globe gallery](evidence/landing-orb-dioramas-20261201/gallery.webp).
The browser and release reports are in `/tmp/orbsie-orb-studios-tpy3SW`.

## Edit polygon sweeps and export transform animation

Released `68c4005` on `dpl_2HvELifjExhbwXYNcFmnd2NbCfi3`.
Feature release `80d3423` passed all six fixture-backed browser benchmarks,
275 focused tests, TypeScript, standalone source rebuild, production build,
and smoke checks. The follow-up passed the finder checks in Chromium and
Firefox, including clearing the query when Play collapses the phone sheet.

- The whole scene or selected object can export explicit transform tracks as
  editable GLB clips. The exporter preserves nested transforms and samples
  easing and multi-axis rotation within a bounded buffer. A ferry export
  produced a 1.8 s clip. Independent playback matched five sampled poses
  within 0.000001 per component. The static GLB matched the earlier bytes.
  The offline game also passed ride, jump, win, and restart.
- A sweep accepts a simple convex or concave polygon cross section with up to
  24 normalized points. A browser fixture deepened a curved channel without
  changing its path, bounds, material, or neighboring mesh. Reload and the
  ZIP retained its edited recipe. The fixture settled in 1.401 s on creation
  and 0.435 s on edit. Existing sweep fixtures retained their exact mesh bytes.
- The provider shortlist uses current material assignments on generic selected
  edits. It retains exact requested material priority and keeps stable slot IDs.
- The object finder matches names and IDs. A 39-object fixture passed on desktop,
  320×568 portrait, and 667×320 landscape. Keyboard and touch checks covered
  hit targets, duplicate names, project switches, and unchanged selection while
  filtering.

The six-agent wave used four isolated Codex worktrees and a separate product
review. Fresh prompts used fixture replies. Live DeepSeek and physical-device
acceptance remain open. Browser evidence is in
`/tmp/orbsie-pm-capability-accept.12GlnV/candidate-acceptance.md` and
`/tmp/orbsie-capability-bench-80BTle/evidence/benchmarks.json`.

## Verify material packages and preserve delivery error headers

Released `50d9a18` on `dpl_2Sr1euMnbBgL265inEsxJepqRwjX`.
The local optimized build loads verified source packages by digest. A deployed
bundle uses object storage when the local package is absent. The rewrite keeps
the material route's `no-store` response on errors. Production checks confirmed
the exact Herringbone bytes and a `no-store` response for an unknown digest.

The formerly failing Herringbone edit repainted correctly and survived reload,
GLB export, offline ZIP playback, and fresh import. The two material slots and
all six embedded GLB images remained intact. The 28 focused tests and production
smoke passed. See `/tmp/orbsie-pm-material-final.78GJMi/material-candidate.md`.

## Recover complete streams and verify timed scenes

Released `5f335e3` on `dpl_CA6ozciQ3sDgWXieHTMvYgG72FJD`.
The production build, smoke checks, standalone source rebuild, 302 focused
tests, and all six fixture-backed Chromium journeys passed.

- Fully framed provider stops can preserve a validated newline-delimited
  commit after a transport read failure. Partial, malformed, or refused
  output cannot use this path. Diagnostics record the read failure even when
  the scene saves. The fixture made one mocked request and no continuation.
- Review now reports up to three conservative part separations and three
  bounds-overlap candidates per measured object, indexed to its exact
  procedural geometry. The tests cover side gaps, rotated profiles, revised
  parts, and a hollow form whose overlapping bounds need further evidence.
- The grid verifier can wait for a delayed gate and replan from the live
  player state within the existing frame and search budgets. Countdown and
  keyframed gates, including a gate that closes during replay, passed the
  traversal, actual crossing, win, and restart checks. Static blockers,
  blocked spawns, and openings beyond the budget are still detected.
- The editor refits framed content when the measured chat overlay changes.
  It preserves a user-selected camera pose and waits for an in-progress
  gesture. In the phone fixture, reopening chat previously kept 60–61% of
  each object visible. The new fit preserved 100% in WebGL and Canvas2D.

A six-agent wave used four independent Codex worktrees and a separate product
review. Fresh Chromium fixtures passed selected latch editing and reload with
6 cm clearance, and timed greenhouse play with keyboard, touch, and the
offline player. The Android 15 emulator with Chrome 158 reproduced and
verified the sheet fix, then passed offline touch, win, loss, and restart in
Canvas2D. WebKit 26.6 passed signed-out editor and offline-player checks.
The desktop greenhouse probe took 6.28 s to settle in one retry under local
load. These runs used fixtures. Live DeepSeek and physical-device acceptance
remain open.

Evidence is recorded in `/tmp/orbsie-roadmap-bench-WH0K7v/evidence/benchmarks.json`
and `/tmp/orbsie-pm-sheet-candidate.fck6Kq/candidate-report.md`.

## Sculpt richer models across all ten landing globes

Released `f0e2efe` on `dpl_ALWMQjjLeJqL3pi92hKDuh2A3zHv`.
Twenty original model designs appear across 42 landmark placements. Each theme
has two showcase designs, including a paneled ocean station and curved manta,
an open crystal geode, a trussed lander, a carved sandstone arch, and a
segmented orbiting station. The main models use larger framing and indexed,
instanced geometry. The twenty regenerated 1024 px and 2048 px compatibility
portraits share the same designs and placement. All deployed portraits matched
the release files byte for byte.

The 75 focused tests, standalone source rebuild, production build, and smoke
check passed. Chromium passed 30 desktop, phone-sized, and Canvas2D views and
20 phone touch checks. Two reduced-motion globe-to-parcel fixture builds
passed. The two final composition changes passed six additional browser views
and 35 targeted tests. The six-agent team delivered this release with four
isolated model worktrees and a separate product review.

Interleaved RTX 8000 Chromium samples across four themes put steady p95 frame
time at 16.7 ms on both versions. The median first observed globe frame moved
from 624 to 690 ms on desktop and 678 to 740 ms at a phone-sized viewport.
The timing samples were local and mobile coverage used emulation.

## Keep framed content clear of editor controls

Released `35aa870` on `dpl_HbYL2bGQRqDBnPrZzALXeSUpLGMT`.
Production smoke, 69 focused tests, and standalone source rebuild passed.
Both automatic and manual framing fit the committed bounds in the visible area
of the canvas after measuring editor overlays. Resizing refits the last framed
scene until the user navigates. The same camera logic is shared by WebGL and
Canvas2D. All eight browser checks passed at desktop and phone viewport sizes.

The pilot improved from five to six passing creation journeys. The before and
after timings, follow-up result, and current coverage are recorded in
[Six-agent delivery pilot](swarm-delivery-pilot.md).

## Six-agent pilot and saved authoring recovery

Released `fae9813` on `dpl_2KKckR34aJLggv9iRMEN99hKAG5p`.
Production smoke, 231 focused tests, and the standalone source rebuild passed.
The policy in `7fe8f6c` enables the project manager, product manager, and four
engineering lanes. The first pilot ran the product manager in this session
and engineering in four independent local Codex worktrees.

A same-tab reload restores the queued prompt and its target as a paused
draft scoped to the saved project and account. The browser recorded no
generation request until the user accepted the restored edit. The error
toast also offers the eligible existing resume action for a saved review.

Text-only review now measures four 16×16 silhouettes, part bounds, and
coplanar surface shares from the renderer's custom-part meshes. It binds the
evidence to the exact reviewed snapshot and measures the repaired version.
A fixture changed an organic contour while retaining untouched parts.
Structured scene streams preserve a validated commit after a framed stop
followed by a read failure. Grid passage verification now checks actual
crossing of the closed gate's bounds and subsequent target contact, including
for rotating and shrinking gates. Extended runs have a ten-call and
fifteen-minute limit.

Fixture-backed Chromium baseline evidence is in
`/tmp/orbsie-pm-baseline.awU1Lv/baseline.md`. The six-case runner is
`scripts/verify-goal-benchmarks.mjs`. Its initial evidence identified hidden
content after framing on desktop and mobile, addressed in `35aa870`.

## Animate entities with transform keyframes

Production serves `88d3d45` on `dpl_3mWY1cneen4bKfpR1C8QrirjzRxQ`.
Production smoke passed with matching player and verification worker bytes.

Game rules can start and stop independent position, rotation, and scale
tracks on ready entities. Each track has 2–16 keys, linear or eased segments,
and once, loop, or ping-pong playback. Position is in world space. Rotation
and scale apply locally before the parent transform. The exact evaluated pose
drives the draw, platform support, solid bounds, contacts, and verification.
Saved and exported scenes retain the tracks. Extended run limits remain ten
model calls and fifteen minutes.

168 focused tests and standalone source rebuild passed. A deterministic
Chromium fixture verified the ferry's position, rotation, and scale tracks,
player carrying, jump, bounce, score, win, and restart in WebGL, Canvas2D,
and the offline ZIP player. The original path also passed. The fixture now
declares jumping explicitly, and its teleport variation fails ride proof.

## Archive authoring requests and enrich the ten landing globes

Production serves `0d7d406` on `dpl_AEp2oua3QLT6tsd7ii53kUMjgN7q`.
Production smoke and byte-for-byte checks of all twenty portraits passed.

The private authoring archive captures accepted scene input, provider input,
raw output, and the delivered scene commands or validated review under one
request ID. New records hold up to 10 MiB, five times the former cap. The
server masks recognized credentials before storage and logs capture metadata.
The migration preserves old records. Expired records are pruned during writes.
The 227 focused tests passed. A disposable PostgreSQL run stored all four
stages under one request ID and verified a truncated 10 MiB response.

Thirty-five original miniature designs fill 3,290 positions across the ten
globes, five times the previous count. The smallest props use compact meshes
and upload after the main landmarks paint. All thirty desktop, phone-sized,
and compatibility visual cases passed. Interleaved GPU startup samples
showed 98 to 74 ms median first paint on desktop and 68 ms on both phone
versions. The compact globe variant held a 16.7 ms median on the hardware GPU
in both sampled themes. SwiftShader was slower in three of four comparisons.

## Stop Extended refinement when it repeats a version

Production serves `300afb0` on `dpl_2bShPx6CzNyy3bju6yxMMGXiisuA`.
Production smoke passed.

The review coordinator compares proposed authored content with the reviewed
scene and earlier candidates recorded in the run's archive. Project and
recipe revision numbers, conversation messages, and derived mesh caches
are excluded from the comparison. A repeat ends the run under its current
lease, preserves the last saved scene, and leaves the unresolved finding
available for a follow-up. It spends no further calls. The same archive
works for the editor, an in-flight disconnect, and a new queue invocation.

176 focused tests, 40 disposable PostgreSQL tests, the production build,
and standalone source rebuild passed. Fixtures used simulated replies for
an unchanged correction and a return to the starting scene. They verified
terminal archive replay, background redelivery, and restoration without a
provider key.

## Place editable parts along 3D paths

Production serves `0e20212` on `dpl_79FbsbfAXQihtMFHCy2GkeT23hWr`.
Production smoke passed and both geometry workers match the released bytes.

The browser recipe's `path-array` node spaces copies of an arbitrary input
by distance along an open or closed polyline. Copies can keep their
orientation, stay upright and turn to follow the route, or follow the full
3D tangent. The node preserves the source part and its material assignments.
Follow-up edits can update just the route against the saved recipe revision.
The existing geometry budgets and separation checks apply to all copies.

Focused recipe, transport schema, and generation tests passed. The Chromium
fixture used simulated replies to build and extend a route, reject overlapping
copies, undo and redo the edit, and reopen the same session. The downloaded
world preserved the editable recipe and rendered all copies from its baked
GLB. The production build and standalone source rebuild also passed.

## Show build progress during quiet streams and sharpen landing globes

Production serves `dc7929f` on `dpl_36UPDvtgLG5ReQwKPAfu6MzYD7CH`.
Production smoke passed and all 40 globe assets match the release bytes.

DeepSeek receives guidance to send up to eight short public notes at concrete
build milestones. Foreground review has its own progress message. During
quiet periods the newest activity shows elapsed wait time every four seconds.
The timer clears on the next update, completion, or cancellation. The
timeline receives only milestone messages.

All ten globe themes use irregular terrain and material detail with
2,048 × 1,024 color and normal maps. Compatibility graphics use square
1,024 and 2,048 px portraits from the same models. The former surface waves,
grids, and temporary Canvas2D strokes were removed.

The 196 focused tests, production build, and standalone rebuild passed.
Chromium verified four- and eight-second updates on a delayed fixture and
checked every theme on desktop, phone-sized WebGL, and compatibility mode.
The progress fixture used simulated provider replies.

## Queue the first review from a saved build

Production serves `8e3304f` on `dpl_H3mat5yHawNwWjhE1KwYhqRC8uSk`. The
production migration, release smoke, and save-confirmation origin checks
passed.

An opted-in Extended OpenRouter build now stages the first review at the
initial commit. The worker waits for the editor to confirm that the bound
revision and its recovery record are saved. The live editor can claim that
same review slot while it gathers evidence. A staged job that never receives
save confirmation expires without spending a review call. The original
fifteen-minute and ten-call limits still apply. The editor shows Resume and
Stop controls if a queued pass has started or already finished.

The worker rebuilds missing geometry from the exact committed snapshot,
reuses geometry for linked copies, and checks its binding after baking. It
uses the generation-time color for stable mesh hashes after recoloring.
Game review requires declared checks and acceptance uses matching gameplay
evidence. A tab closed before the initial scene and recovery record are
saved still uses the editor's recovery path.

The 302 focused tests, 40 disposable PostgreSQL tests, production build, and
standalone rebuild passed. The PostgreSQL fixture exercised the first queued
game review, foreground takeover, and the unconfirmed-save timeout. Chromium
confirmed the saved revision, showed the background controls, and restored
without a key. All model replies in these checks were simulated.

## Run Extended refinement across invocations

Production serves `76aad16` on `dpl_3id1Dj7MwUFKazTwnRPKwMqbDzdt`.
Production smoke, the queue callback probe, and the additive PostgreSQL
migration passed. `ORBSIE_DURABLE_REVIEW_QUEUE` is enabled in Production.

OpenRouter users can opt into background refinement from the Extended builds
setting. When a tab closes during an eligible review, the server archives the
validated revision and queues its next pass. Each delivery admits one pass
under the original fifteen-minute, ten-call budget. A stale worker loses its
lease, and any call it already admitted stays spent. The next delivery uses
the last archived candidate. Game candidates repeat the declared gameplay
checks and still require a matching revision and mesh digest.

Queue messages contain run and job IDs. The ledger holds a short-lived
encrypted credential, scene, and feedback. Stop and Disconnect revoke review
authority. A fresh tab can restore a finished review from the same saved
checkpoint without sending a provider key or starting inference. A build
closed before review admission still uses the existing editor recovery path.

The 173 focused tests, 37 disposable PostgreSQL integration tests, production
build, and standalone source rebuild passed. The integration fixtures ran an
object and a game through separate queue deliveries with intercepted DeepSeek
replies. Chromium verified explicit consent, keyless restore, and the
Disconnect request. Production accepted a synthetic queue wake and returned
HTTP 200 from the private worker. These checks made zero live model calls.

## Complete missing finishes and link editable scene objects

Production serves `ab4b727` on `dpl_2Y7jtp1PuzxUZ8oJDrdLXdyADEPu`. The
production smoke checks passed.

DeepSeek's automatic surface pass previously skipped selected-object turns,
required an identifiable material on most new geometry, and dropped any
matching grid batch larger than twelve objects. It now supports unambiguous
finish edits to saved objects, suggests finishes for recognized structural
roles, and finishes repeated grid roles as a batch within the scene command
budget. It also uses existing Manifold preflight evidence to finish a uniform
procedural mesh. Explicit assignments, deliberate effects, imports, gameplay
cues, and compound colors without known slots keep their authored treatment.
Saved scenes receive a finish from an applicable follow-up. The exact reported
sessions were unavailable for correlation.

Linked objects keep independent placements, identities, and surface
assignments while sharing an editable geometry source. A source edit updates
its linked copies. Making a copy unique allows an independent geometry edit.
The follow-up snapshot stores one recipe per linked source. The exported
world restores the links and includes one GLB per distinct baked mesh.

The 306 focused tests, final relay retest, production build, and standalone
rebuild passed. Chromium fetched and verified three live texture packages,
observed their WebGL upload, changed only the selected object's finish, and
restored the finishes on reopen. A second browser fixture reopened four
objects, edited a detached copy independently, and exported three
checksum-verified GLBs. Both fixtures used intercepted model replies.

## Verify gameplay during detached Extended review

Production serves `82a2466` on `dpl_B2V9BFww84X1XXDcj7raULDfaBpB`. The
production smoke checks passed.

An admitted Extended OpenRouter review can continue after the editor closes
when the build supplied playable game checks. The server runs those checks
on each archived candidate before admitting another review. A failed check
can guide a repair, and acceptance requires passing coverage on the exact
candidate. The archive binds acceptance to the authored scene and to the
baked mesh hashes and bounds used by the simulation. Reopening the saved
checkpoint restores matching proof without spending another call.

An object-only review keeps its existing behavior. Games without an eligible
suite, a tab closed before review admission, and work beyond the invocation
deadline still use editor recovery. The five-minute invocation limit and
the Extended run's fifteen-minute and ten-call limits still apply.

The 47 focused simulation and detached-review tests, 135 integration tests,
28 disposable PostgreSQL tests, production build, and standalone source
rebuild passed. The PostgreSQL fixture verified a failed score check, a
corrected rule, and terminal acceptance from the exact original checkpoint.
The built app repeated this sequence after a real HTTP socket disconnect.
It archived two corrections and a verified acceptance, then restored them
from the original checkpoint without a fourth provider call. The tests
used intercepted DeepSeek replies.

## Structural review without capture and automatic surface finishes

Production serves `ebe1fb9` on `dpl_EmyLSFnGBfWar8EgmAGJPEhYPzVZ`.
The production smoke checks passed.

A nearby production build reached generation and had no review request in
the available logs. Its exact user prompt was not correlated. The previous
structural review path required a successful renderer capture even for
text-only models. Structural review now proceeds on the saved scene and can
include measurements tied to resolved baked mesh hashes. A vision-capable
review can fall back if capture fails, including on resume or after a
correction. Gameplay checks and revision binding still run against the exact
saved candidate. The terminal message reflects the evidence actually used.

DeepSeek review can use a fully validated verdict at a length cutoff.
Incomplete, stale, and otherwise invalid verdicts still fail. Independent
review input limits remain in place, with a larger bounded outbound allowance
for images combined with strict correction schemas. The browser reproduced
working structural review for a text-only model and after a forced PNG
capture failure for a vision-capable model. The 132 focused review tests
passed.

DeepSeek generation now completes identifiable material finishes on eligible
new original geometry before the commit. The server emits ordinary surface
operations within the existing scene limit. Named slots preserve compound
appearance. Explicit finishes or clears, established objects, and gameplay
indicators keep their authored treatment. The 104 focused surface and
generation tests exercised mixed finishes, recovery, and exact scene binding.
Four sampled production texture files matched their catalog hashes.
A Chromium fixture ran the actual generation relay with an intercepted
DeepSeek response that omitted textures. It assigned White Oak Grain and
Honed Basalt Blocks, fetched both packages from production, verified their
hashes, and observed both color maps upload to WebGL. The assignments
persisted in the saved scene. The integrated 168 tests, build, and
standalone source rebuild passed.

## Editable profile lofts and live planning notes

Released `ee47256` on `dpl_2Rg5UdcB9faAXtVPFKm1x6b9eDhE`. Production smoke
checks passed.

Browser modeling accepts lofts with 2–12 rotated sections and 3–24 aligned
profile points per section. Closed meshes support concave caps, stable recipe
edits, Boolean operations and material slots. The existing solid validator
rejects self-intersections and enforces a bounded geometry workload.

DeepSeek over OpenRouter can stream up to five short progress updates through
the existing generation request. A planning status is grounded in a provider
reasoning event and public notes describe the next build choice or check.
The editor ignores malformed, duplicate and excess notes. Notes bypass mesh
work without changing the scene, command budget or saved chat history.

The browser fixture showed notes before geometry, built a curved shade, and
updated its outlet from a second prompt while preserving the mounting bracket.
The provider fixtures verified the progress stream while withholding private
provider reasoning fields. The loft suite, generation and diagnostics tests,
typecheck, production build, and standalone source rebuild passed. The tests
used intercepted inference responses.

## Named attachment points and alignment

Production serves `d12db65` on `dpl_Buoighph9zAWs1wqXPqYziYEV9Jo`. The
production smoke checks passed.

Entities and groups can store up to 16 case-sensitive named local points.
Generation and review can define, remove, or reuse them to align one part
with another. The alignment keeps the parent, rotation, and scale, moves the
source group with its descendants, and checks point coincidence within 1 µm
in world space. Invalid references and precision failures leave the scene
unchanged. Both entity and group points participate in the revision binding.

A Chromium test used three intercepted generation responses to make a frame
and bracket, fit the bracket to one socket, and fit it to another after
reopening the saved scene. The source was under a rotated and non-uniformly
scaled group. The 263 focused tests, production build, and typecheck passed.
Point alignment applies one translation. Follow constraints and orientation
alignment remain open.

## Editable Blender projects from the isolated runner

Production serves `b5b971c` on `dpl_BU64YP9rtqByf9dSBaqWEoBAKGWZ` and the
web smoke checks passed. Native export runs through the local CLI.

The local `run-blender-job.mjs --blend` option writes a native project beside
the baked GLB. It preserves independent part objects, source IDs, mesh data,
node materials, and live bevel and subdivision modifiers. The runner checks
the native header and end block and records the file size and SHA-256. The
default invocation still produces the GLB and metadata only.

Blender 5.0.1 reopened the fixture in the sandbox with separate 8-vertex and
3-vertex parts, their node materials, and the original modifier settings.
The fixture's GLB was identical with and without `--blend`. The 28 focused
tests and typecheck passed, with three optional packaged-runtime tests
skipped. This workstation used the opt-in `workstation` resource profile.
Editor export and the portable runtime remain open.

## Continue eligible OpenRouter refinements after closing the editor

Production serves `16aae28` on `dpl_87xXV385wBXNAuu6yKRGCMEKipPj`.
If an Extended OpenRouter review is underway when the editor disconnects,
the server can run later structural passes within that invocation. Each
candidate uses the exact revision and a replayable archive. Geometry changes
need the worker's baked result before the following pass. The original
ten-call and fifteen-minute run limits still apply, including the last
verdict-only call. DeepSeek's review lease accounts for its longer HTTP
deadline. Stop fences server work before the editor aborts its fetch.

The built app completed three intercepted OpenRouter passes after a real
HTTP socket close, archived two revisions and one acceptance, and recovered
the entire chain from the initial checkpoint. The 110 focused tests, 27
PostgreSQL tests, build, standalone source rebuild, and production smoke
passed. Game verification, a disconnect before review admission, and work
that reaches the invocation deadline still rely on editor recovery. The
provider key stays in the invocation. Cross-invocation scheduling remains
open.

## Editable spline sweeps

Production serves `f7f27d5` on `dpl_7T3PDqNAFQnn6M5m5hnt77LccBwf`.
The browser recipe and agent examples support sampled centripetal
Catmull–Rom paths, elliptical and rounded rectangular sections, and an
explicit section width direction. Older rectangular recipes retain their
vertex and triangle bytes. The mesh validator checks the capped solid for
self-intersection and exhausted work. Thin, dense curves can exhaust that
budget and now return guidance to reduce samples or segments.

The Manifold fixture measured a reduction in the gap to a fixed plate from
35 to 15 mm after thickening one section. Chromium displayed the generated
mesh, saved and reopened its edited recipe and changed GLB, and preserved
the plate in a two-prompt OpenRouter fixture without live inference. The 126
focused tests, production build, standalone source rebuild, and production
smoke passed. Headless Blender support for these editable sweep fields and
durable scheduling of later passes remain open.

The landing audit produced the [ten-theme diorama plan](landing-orb-diorama-plan.md).
It starts with Fern, Deep-sea, and Neon and measures visual legibility and
performance on physical phones before expanding the treatment.

## OpenRouter DeepSeek output limits and recovery

Production serves `9f58e54` on `dpl_A7w6ztYkTHF41a2jLiDpeUZJEwKP`.
New DeepSeek requests require OpenRouter. Flash 1017 generation and review
request 393,216 completion tokens and `xhigh` reasoning. OpenRouter connections
can use the Extended profile and its ten-call, fifteen-minute budget. The
updated constraint supports both connected providers and was verified on the
production ledger before promotion.

The previous 4,096-token cap included thinking. A capped diagnostic run
spent all 4,096 tokens on thinking before it emitted any scene commands.
The relay now gives one eligible same-draft recovery call the main output
budget, accepts a fully validated and framed commit when it precedes a length
finish, and keeps the previous saved scene if both attempts fail. The exact
reported user request was not correlated with a provider trace.

The isolated staging run used production's existing OpenRouter connection,
requested `xhigh` at the 4,096-token live test cap, and returned four commands
ending in a commit for an editable box. Regression fixtures exercised the
production token request, clipped streams, completed commits, and exhausted
recovery. The 253 focused tests, 26 PostgreSQL tests, production smoke,
build, and standalone source rebuild passed. The Blender capability roadmap
is in [the object-refinement plan](object-refinement-plan.md#blender-capability-roadmap).

## Core-first builds and background gameplay verification

Production serves `61fdb86` on `dpl_BBZXQxixCez1ELuxaR4WcHmEW8Yv`.
Capped DeepSeek V4.1 Flash 1017 builds request the smallest functional scene
first. Extended AI Gateway runs can spend one existing slot on a same-draft
repair for eligible output cutoffs, malformed commands, rejected scene
changes, or deterministic geometry failures. The binding and draft are
preserved. The run keeps its ten-call and fifteen-minute limits, including
the last verdict-only call. Per-round usage is recorded when supplied.

The four single-call DeepSeek retests had no observed output cutoff. The
rooftop scene saved, but its gameplay trace failed. The garden stream had
malformed JSON and the first press stream failed on a surface command. A
separate press request and the wave both returned structural commits, but
the mesh worker rejected their overlapping solids in `compose`. A synthetic
repair with the real geometry worker and a verified Boolean union passed.
That automatic repair path was not exercised with live inference.

Typed gameplay checks run in a browser worker on the exact project and its
referenced asset and surface records. Chromium loaded the worker, saved and
reopened rooftop revision 18, and reported that jumping remained unverified.
Focused unit tests, 26 disposable PostgreSQL tests, the build, standalone
source rebuild, and production smoke passed. Continuing later passes after
the tab closes still needs durable scheduling. The next rendering tools are
editable spline and loft profiles plus intent-aware fit checks on baked
assemblies.

## Worker verification for generated review corrections

Production serves `6d949d8` on `dpl_9BtvSE3Q6y9EC96ALdZ1WEuimNqD`.
The review worker resolves QuickJS sources, evaluates Manifold recipes,
bakes validated GLBs, and measures dimensions, components, and silhouettes.
It replays proposed corrections in order and checks the resulting scene
binding. The worker returns the prepared snapshot and assets internally.
Known invalid geometry stops the review before an invalid correction can
be archived. Worker saturation, expiry, or batches above four geometry jobs
leave verification to the browser. No inference calls were added.

Chromium and Node produced identical mesh buffers from the same material-slot
QuickJS source. One color channel differed at floating-point precision, so
the complete GLBs had different hashes. Each asset uses the hash of its own
validated bytes. Focused worker, review, and model storage tests passed, as
did the build, standalone source rebuild, and production smoke. The next
review still starts in the editor.

## Four-prompt DeepSeek benchmark

Two Sol reviewers each ran two original prompts. All four used DeepSeek
V4.1 Flash 1017 on AI Gateway with one call and a 4,096-token cap. Rooftop
courier and clockwork garden both reached the cap before gameplay rules or a
commit. The desktop press reached the cap after four buildable steel parts
and before the brass screw or walnut plate. The ceramic wave committed and
reopened with both editable meshes. Four-view inspection showed a faceted
curve and measurements found a 69 mm gap between the wave and its base.
Chromium replayed all captures without new inference. Automatic repair,
account persistence, and publication were outside this benchmark.

## Continue an admitted review after closing the editor

Production serves `df3400d` on `dpl_G5Q3PqmnVz494qc5tQcxRgEHdoVv`.
An admitted Extended review continues after the editor disconnects. Its
result and scene binding commit atomically in the existing replay ledger.
The original 15-minute and ten-call limits apply, including the single
verdict-only final call. Explicit Stop and Use this version revoke the run's
remaining reviews and fence a late response. The provider request observes
the revoked lease on its next check. Provider keys remain in the invocation.

The built local app completed an intercepted DeepSeek review after an HTTP
disconnect and recovered its verdict with one synthetic request. Disposable
PostgreSQL tests covered a different visitor attempting Stop, an in-flight
owner Stop, and rejection of a later review. The 110 focused unit tests,
25 PostgreSQL tests, build, standalone source rebuild, and production smoke
passed. The editor still prepares evidence and starts each later review.
Continuing a sequence while closed needs bounded worker-side verification
and durable scheduling between review calls.

## Two-finger editor camera controls

Production serves `8800c81` on `dpl_2wb59m8eWxfjXaHxG8wdQF7Xavco`.
Both editor renderers use the shared touch controller for pinch, twist, and
midpoint motion. The camera preserves the point on the target-height plane
beneath the touch midpoint within navigation limits. A touch pair can start
over scene objects, suppresses selection after gesture recognition, and
rebases when fingers are lifted or drawn very close together. The gestures
are available in the editor view.

Production Chromium at 390 × 844 verified a 30° twist, pinch zoom, and a
combined reverse twist and zoom in WebGL and forced Canvas2D. The marked
entity stayed selected and saved placement was retained. Touch was injected
through Chromium, and the scene came from an intercepted fixture without a
model call. The 63 focused tests, production smoke, and standalone source
rebuild passed.

## Review capture on slow devices

Production serves `ceb8cc8` on `dpl_9xYrJpd4YQEHYugFGQaqXpTPrcAb`.
The production run immediately before the reported review failure saved
revision 33 with all three standard review slots still available. Its initial
DeepSeek reply placed the grid spawn before the controller, and the continuation
corrected that ordering and committed. No review request reached the server.

A browser replay of the 33 accepted commands and 73 resulting entities
reproduced the reported message with 400 ms frame gaps. The assets were ready,
but per-frame caps stretched the descent beyond the ten-second review capture
deadline. The descent and composer now use elapsed time. Spin and gameplay
physics retain their frame caps. WebGL and Canvas2D require a painted workspace
frame of the reviewed revision. Downloaded diagnostics now identify capture
failures with bounded reason codes.

At the same throttling level the rebuilt editor sent a review request for
revision 33 with gameplay evidence on both renderers. The replay intercepted
that request without live inference. The 89 focused tests, build, standalone
source rebuild, and production smoke passed.

## Replay completed Extended review passes

Production serves `08b20a2` on `dpl_Hs22wEMKRnLvJX8McbS7AnDkNH7V`.
The ledger stores validated Extended review results and their before and
after bindings atomically with phase completion. The original run, deadline,
and remaining calls govern recovery. A reopened editor rebuilds provisional
geometry from the saved scene and validates each reconstructed revision.
A completed accept or final partial verdict can be used with zero slots left.
If the browser cannot rebuild an archived correction, the next resume can
start from the saved scene using the remaining calls.

Stored results contain validated public review responses and expire with the
run. Each is limited to 256 KiB. Subsequent Extended admissions prune expired
rows in batches. Runs that lack a complete archive can still rewind to the
saved scene while their original budget permits.

Chromium restored revision 6 from saved revision 3 both with seven calls left
and with a completed verdict and zero calls left. The latter replay issued no
new review request. Twenty-four portable PostgreSQL tests covered the ledger
and public route, including a lost completion acknowledgement. The matched
production migration, build, source rebuild, and smoke passed.
The editor still schedules further passes and captures scene evidence.

## Resume closed or interrupted extended builds

Production serves `89832b2` on `dpl_3KFPfNaUdeC9WLTch68EZjLbiDyj`.
After the initial scene commits, Extended builds keep a local recovery record
and the ledger keeps its canonical binding. Reopen the saved scene, reconnect
the original AI Gateway model, and choose **Resume build** to continue. The
original run ID, deadline, and remaining calls still apply. Calls already
admitted count toward ten. The last call is verdict-only.

The ledger stores only the checkpoint binding for recovery. It discards
unaccepted corrections on reconnect, and an active review fences another
request for up to 190 seconds. Newly admitted runs can recover after migration.
Existing rows without a saved checkpoint binding return an unavailable
response. Explicit Stop and Use this version remove local recovery.
The editor must be open to capture evidence and schedule further calls.
Durable candidate replay and execution with the editor closed remain open.

The Chromium replay reloaded mid-review, exercised the original connection
and deadline with seven calls remaining, and preserved the saved revision.
The standard resume replay, 22 disposable PostgreSQL cases, targeted unit
checks, production build, and standalone source rebuild passed.
The additive migration was verified against the production database. The
production smoke and missing-run recovery check passed.

## Sponsored DeepSeek geometry preflight

Production serves `bde5255` on `dpl_7ytUQuBfgQ2L7h7414pA219xf8qX`.
Touching solids can satisfy the recipe schema and still fail when the
Manifold worker tries to compose them. Sponsored DeepSeek now gets one
budgeted repair from the validated draft when the same pinned Manifold
evaluator rejects a recipe on the server. The retry includes the worker's
diagnosis and preserves accepted commands. A second rejection exits
without a commit. The relay logs preflight outcomes separately and the
editor identifies confirmed geometry failures in its downloadable diagnostics.

The worker runs with a two-second deadline and a two-thread process cap.
Browser validation remains active when the preflight cannot run, and the
browser still handles procedural execution, GLB export, and local storage.
The latest user report could not be matched to an exact request ID.

The 280 focused cases, production build, and standalone source rebuild
passed. The real Node worker rejected the touching table parts and
accepted a Boolean union with overlapping parts. In Chromium, the
browser fallback preserved the saved scene, sent the rejection in the
next correction request, and saved the repaired mesh.
Production smoke passed. Live DeepSeek request
`cf2157e8-bf3a-418b-b64b-7510dfeb6999` passed preflight and committed a
browser-manifold model in one provider call. Its private capture retained
all 20,972 observed bytes and the terminal stop.

## Bounded DeepSeek repair, material regions, and extended builds

Production serves `eef1ee8` on `dpl_BUyk7aKdo8PkAPPVWtNRnG7UJCpj`.
Optional **Extended builds** on a connected AI Gateway model admit one
generation call, up to eight correction-bearing reviews, and a final
verdict-only call. The ledger limits the whole run to 15 minutes and
the browser stops review and discards an unverified candidate at expiry.
Acceptance can end the run early. A stale phase token, profile downgrade,
or review-only restart cannot expand the run's budget. The free allowance
and ordinary automatic review keep their existing caps. Current evidence
capture needs an open browser.

An islet response on the prior release failed at operation 5. Its bounded
log showed a generated recipe and misplaced asset policy, which is a
known normalizable shape. The exact remaining validation issue was outside
that retained sample. Sponsored DeepSeek now has one shared-budgeted
continuation for eligible schema and application failures, output cutoff
after valid commands, or a clean stop without a commit. Subsequent updates
still pass canonical validation. A second failure preserves the last
saved scene. The production-shaped synthetic cases cover rejected
geometry, cutoff, refusal, missing commit, and exhausted shared capacity.

Production privately stores the provider bytes it receives under the
request ID and provider round. Each capture records whether it reached
the end and is limited to 2 MiB. Writes prune expired rows after seven
days. The initial schema check reached the local database because of
dotenv precedence. The corrected migration ran in a clean directory
using the verified deployment credential. A fresh live DeepSeek request
then committed and its captured SSE contained all 31,229 observed bytes,
103 frames, and the terminal stop. [Generation reliability](generation-reliability.md)
documents capture lookup and the remaining modeling-worker recovery work.

DeepSeek can assign a different library material to each named region of
an editable model and change a region during refinement. A live DeepSeek
plinth request committed with distinct oak and brass assignments. WebGL
and Canvas2D replays independently changed a tabletop finish and kept the
marble base and baked mesh hash. Both exported the two PBR sets into GLB
and loaded the referenced textures from the standalone ZIP offline.

The extended release passed 134 focused tests, 19 disposable PostgreSQL
tests, the build, standalone source rebuild, a Chromium composer check,
and a production smoke check against the deployed runtime. Its maze,
multipart object, and multi-step edit benchmarks passed in 24.8 s,
54.0 s, and 12.1 s with zero provider calls. A measured threefold release
speedup remains open.

## DeepSeek recipe recovery and automatic refinement

Production serves `ad76b51` on `dpl_7xsRMS2wFEqmaz8jWe16XUx1NjnP`.
A post-release request failed at operation 10. Both nodes in its
browser-manifold plate recipe were unreachable from the declared output.
The allowlisted raw capture retained the cylinder and transform and omitted
the declared output string. A matching two-node replay reproduced the
rejection. The relay now recovers a dangling output only when one terminal
node leads to a fully valid graph. It preserves an existing valid output
and still rejects ambiguous roots, broken references, and invalid budgets.
Future private diagnostics include the rejected output and input references.
The 159 focused tests and production smoke check passed.

The prior production trace stopped after 20 valid scene commands with no
commit. The sponsored DeepSeek path now offers one continuation from the
validated draft if shared inference capacity is available. The extra call
uses at most 1,024 output tokens and consumes no second visitor prompt.
The existing terminal and rollback checks still apply. Both the NDJSON and
structured-response regressions passed.

Refinement starts automatically when available, including for follow-up
prompts. **Use this version** remains available during review. The visitor
and daily network caps are 100. The editor displays the remaining allowance
as a percentage. The shared daily inference ceiling remains separate.
The preceding release passed 191 tests and targeted Chromium review cases.

The [goal benchmark workflow](goal-benchmark-workflow.md) now runs the
maze, multipart object, and multi-step edit against one built editor.
The baseline cases passed in 22.5 s, 51.5 s, and 10.1 s respectively with
zero provider calls. The first captured missing-commit regression ran at
17:13:49 UTC and that release passed the production endpoint check by
17:22:08 UTC on December 1. There are insufficient comparable release
cycles to report a measured speedup.

## Editable object refinement in production

Production serves `ec39c68` on `dpl_r5o8mAZBmDYjdgEfmJJWWUwHjj4S`.
**Refine after building** is available as an unchecked option. The plan
and review flags are also set for later production releases. A chosen
run can bake two independent parts concurrently and applies their scene
updates in order. Review sees model-local dimensions, connected parts,
named material regions, and three silhouette masks bound to the rendered
revision and baked mesh hash. Vision-capable connections can also use
the existing four-view capture.

Generated-object repairs stay provisional until the reviewer accepts the
rendered candidate. A rejection or interrupted run retains the saved
model. **Use this version** ends review at the saved checkpoint. A new
prompt can patch a named node using the latest saved recipe revision.
Accepted cloud corrections use the same optimistic snapshot guard as
ordinary cloud saves.

The build, 175 focused tests, and standalone source rebuild passed.
Chromium cases covered accepted and rejected geometry, resume after
reload, and a scoped second prompt. The production worker and runtime
matched the release bytes, and the phone-sized landing showed the
unchecked option with no model requests. The allowance remains 25.

In a bounded live Gateway test, DeepSeek widened a baked enclosure from
4 m to 5 m and preserved a separate stand. Its final reply failed the
review response contract. A separate one-call final check accepted the
corrected dimensions. Full live quality benchmarks across organic,
hard-surface, and multipart designs remain open.

## DeepSeek recipe recovery and 1,000 original materials

Production serves `ab71190` on `dpl_GfywHZLRrgziPFbS5ymVr8nyhjv7`.
A production DeepSeek request failed at operation 11. Its browser recipe
declared an output that did not reference three additional nodes. The
relay now drops unused nodes only when that is the entire validation
failure and preserves the declared geometry. Canonical saved recipes
remain strict. Missing references, cycles, duplicate IDs, invalid
dimensions, and exceeded budgets still fail. The relay records when it
prunes unused nodes. The production-shaped replay and 101 focused tests
passed. The earlier grid merge event was on a deployment preceding that
fix.

All 1,000 original 256-pixel material packages are available to the
generation shortlist and the editor, with 976 stored in private Google
Cloud storage. The 48 existing packages kept exact identities. The 952
new finishes add 136 base patterns across 17 families. Their packed color,
normal, and occlusion/roughness/metalness maps passed validation. All
1,000 public URLs served 161,539,596 verified bytes, with immutable cache
headers. Shortlisting honors exact IDs and keeps broad searches diverse
across base patterns. The standalone player ships only each world's
referenced materials.

A single capped DeepSeek V4.1 Flash 1017 request applied Ginkgo Leaf
Imprint and committed without rebuilding geometry. WebGL and Canvas2D
production browser replays kept the mesh through reload, embedded all
three maps in GLB, and loaded the one requested material offline in the
ZIP. The botanical mask came from built-in OpenAI ImageGen using a
flat grayscale ginkgo-and-fern filigree stencil with black tile edges.
The retained source is `assets/surface-materials/sources/ginkgo-fern-relief.png`.
The build and standalone source rebuild passed. The free prompt limit
remains 25.

## Sharper landing worlds and object refinement proposal

Production serves `e3c8ea7` on Vercel deployment
`dpl_ARYiDFFWsJc98gXATBbDqW2xs4fH`. All ten randomly selected landing
worlds now have sculpted terrain, filtered color and normal maps, and a
distinct modeled landmark framed above the composer on phones. WebGL
adapts the landing resolution within a separate pixel budget. Canvas2D
uses responsive 512 and 1,024 pixel portraits baked from the same models.

All 30 preview checks passed across desktop WebGL, phone-sized WebGL,
and Canvas2D. Twelve production browser checks covered four representative
worlds across the same three paths. All 40 production WebPs and the
standalone player matched the release bytes. The build, standalone source
rebuild, and globe-to-world transition checks passed, including reduced
motion. Representative desktop GPU and forced Canvas2D runs met the
performance target on median first paint and frame time. Phone viewports
were emulated on desktop hardware. The free prompt limit remains 25.

[Multi-step object refinement](object-refinement-plan.md) proposes a
coordinator-led build, inspection, and bounded repair loop with live
part-level progress and verification against the rendered revision.

## Private object storage for surface textures

Production serves `36c7b71` on Vercel deployment
`dpl_9zK4JEDBjRz4VwcKUeZMRfZey8UC`. The app now serves the 24 expanded
texture packages from private Google Cloud object storage at their
existing immutable Orbsie URLs. The 24 pilot files are still bundled.
All 48 URLs returned the exact 7,128,715 bytes in the current manifest.
The production release archive fell from 12.2 MB to 8.6 MB. An
unauthenticated direct bucket request was denied. Unknown material IDs
returned uncached 404s without a cloud read.

The uploader publishes content-addressed objects with a create-only
condition, checks exact bytes on readback, and validates the dimensions
and channels of all three maps. A malformed package fixture reached no
storage command. The current 24 remote packages pass those checks.
The staged originals are excluded from the Vercel release and future
generated texture binaries default to upload staging instead of Git.

A signed-out production replay of a prior DeepSeek edit fetched the
cloud-backed herringbone, preserved the mesh through reload and GLB
export, and played the resulting ZIP offline. Publication sizes now
account for known texture bytes before reading package data.
The build, 56 focused tests, and standalone source rebuild passed.
Trial cap remains 25. The production catalog still has 48 of the
planned 1,000 materials.

## Grid merge validation hotfix

Production serves `5c35a69` on Vercel deployment
`dpl_2wyGVqY2hCFhcjpbgPc54NLK9ZaC`. The reported merge error came from
rejecting an entire layout when its optional merge flag was true for a
tile that must retain a cell ID. The relay now sends `merge: false` for
these tiles, including to older editor tabs. Only full-cell static or
solid boxes are eligible for rectangular merging. The compiler now also
uses the authored footprint when creating each tile's geometry.

A captured DeepSeek tidal layout was replayed through the provider relay
with four incompatible merge entries on collectible, portal, and narrow
gate tiles. The corrected layout built 99 ready entities. All eight
runtime verification checks passed. The local and production browsers
then traversed the same level with WebGL keyboard and Canvas2D touch
controls, reached the three-point win, restarted, and replayed the actual
offline ZIP. The isolated replay made zero new inference calls. The
production build, 131 focused tests, and standalone source rebuild passed.
The exact affected tile in the user's request was not independently
recovered from production logs. The free prompt limit remains 25.

## Scoped texture playback and 48 original materials

Production serves `e93e767` on Vercel deployment
`dpl_3m3Y9P5QfLD5o6JxJJyoTzQSJtCn`. The second batch brings the library
to 48 seamless PBR textures across 12 families, including herringbone,
coursed brick, ceramic hexagons, bamboo, leather, cast iron, snow, and ice.
All 48 public packages matched their expected digests and immutable cache
headers. Deterministic regeneration reproduced 7,128,715 compressed bytes.

New published and exported project snapshots carry a bounded index for the
material IDs they actually use. Their players check the exact references
before opening the project and verify the content hash before decoding
each package. The 2,070,127-byte standalone player and its included source
exclude the expanding global texture catalog. The player retains the 24
immutable pilot descriptors so an index-free pilot ZIP can still open.
The server requires a verified index for new textured publications and
accepts existing pilot publications.

One live Gateway request used DeepSeek V4.1 Flash 1017 with a 4,096-token
cap. It assigned Kiln-Fired Herringbone with `set_surface` and committed
without issuing geometry commands. The production browser replay preserved
the original mesh hash through reload, embedded all three maps in GLB, and
loaded the one referenced package from the offline world. A forced
Canvas2D replay also passed with an index-free pilot fixture. The production
build, 139 targeted tests, and standalone source rebuild passed. Trial
allowance remains 25. Cloud delivery for a much larger catalog and
texture assignments to existing named slots within one mesh remain open.

## Original surface material pilot

Production serves `574efcf` on Vercel deployment
`dpl_ChcEoABbDMrBM3LmqRba1Ub2zAd2`. The library has 24 original seamless
256-pixel surface packages across nine families. Each content-addressed
package carries sRGB base color, a linear normal map, and a linear packed
occlusion, roughness, and metalness map. The 24 verified packages total
3,303,345 bytes. Generation and hosted ChatGPT edit context include a
bounded material shortlist. The `set_surface` operation applies an ID
and optional meter-scale repeat to original objects without rebaking
geometry. Non-WebGL playback approximates base color per triangle.

A live DeepSeek V4.1 Flash 1017 request created and committed an editable
browser-manifold object with White Oak Grain in four commands. A preceding
three-level design exhausted the 4,096-token output budget before applying
its materials. Each prompt made one live Gateway call. A production browser
replay replaced the oak with Green Veined Marble while preserving the baked
mesh hash, reloaded the saved scene, exported a GLB with three embedded
maps, and rendered the ZIP offline with all external requests blocked.
The signed-out replay passed in WebGL and forced Canvas2D. The deterministic
browser verifier is `scripts/verify-surface-material-browser.mjs`.

The build, 199 targeted tests, standalone source rebuild, hosted instruction
size checks, and exact deployed runtime and material byte checks passed.
Publication artifact verification rejects missing or wrong material bytes.
A newly textured world was exercised through download, and publication was
verified with a simulated deployment. The trial limit remains 25.

For expansion, store the large catalog outside the standalone runtime budget
and give each exported world an index of only its referenced materials.
The pilot uses object-level texture projection. Retaining explicit UVs and
binding these maps to the existing named material slots within one mesh are
separate work. The full 1,000-material library remains open.

## Private rejected scene values

Production serves `67c08ae` on Vercel deployment
`dpl_JDj6ZaYVdVDAt1nkee9Z6LcUW97j`. Local and Vercel production builds
passed. The public endpoint returned a request ID for an invalid test
request, and that ID resolved to the matching Vercel route event. The
free prompt limit remains 25. Rejected model values were verified with
synthetic provider streams.

Private Vercel logs now emit version 2 of `generation-rejected-values`.
Look up the request ID from Download diagnostics to see up to 16 exact
allowlisted scene values, including sampled vectors, grid rows, tile
fields, and the operands from commands rejected during application. Each
string is bounded to 256 UTF-16 units and the serialized samples to 6 KiB.
The event carries the operation number, known command type, application
reason, and provider stop reason when available. Invalid JSON records log
bounded punctuation and known field names. Recognized credential signatures
and free text in structured fields are redacted. Browser diagnostics retain
safe paths and reason codes. Use the project-scoped Vercel log query
`vercel logs --environment production --no-branch --since 1h --query REQUEST_ID --expand`
to correlate records. Historical logs cannot recover omitted values.

The focused suite passed 123 tests covering hosted and gateway relays,
diagnostics, secret redaction, sampling limits, and client response
isolation. No live inference was used for validation.

## Production layout rejection and cell-based spawn

Production serves `54435d0` on Vercel deployment
`dpl_7wuybs1bgmQKSDTR989RG8RURE1K`. A 06:47 Pacific sponsored DeepSeek
request applied one command and rejected its next `build_grid_layout`
with `invalid_format` at `tiles[1].key` and custom issues at
`rows[2]` and `rows[4]`. The old logs did not retain the values.
A fixture with an explicit dot tile and two short rows reproduced that
exact signature on the previous release and passed the new validator.

Grid layouts now accept printable Unicode glyphs and short rows.
Unlisted dots, spaces and omitted trailing cells stay empty. Actual
undefined tiles retain a rejection with row and column and clear user
copy. Private server logs can retain up to six rejected field samples
under their request ID. Strings are bounded to 128 UTF-16 units, and
recognized credential signatures are redacted. Client diagnostics keep
bounded paths and reason codes. Local relay tests verified both outputs.

`set_grid_spawn` resolves an authored starting cell using the current
group transform and saves an ordinary world-space player position.
One live Gateway call used only DeepSeek V4.1 Flash 1017 and a 4,096-token
cap. The original tidal observatory stream authored its own map and built
99 pieces in four commands. Its named start was resolved to
`[3, 0.42, 9]`; all eight checks passed, including the three input-driven
pickups, required gate, score, win, and restart. There were no retries.
The exact DeepSeek scene passed signed-out production keyboard and
touch play, reload, and offline ZIP playback through a win and restart.

The production build, 233 targeted tests and standalone source rebuild
passed. Hosted edit instructions measured 64,226 UTF-8 bytes under the
65,536-byte limit. The public trial cap remains 25 and the 665-model
catalog remained active. Development
instructions now specify GPT-6.2 Sol with low reasoning for delegated work
and retain DeepSeek-only live validation.

## Grid generation compatibility and terminal recovery

Production serves `33636aa` on Vercel deployment
`dpl_4CisTohUzPj2FceccGskuftDPCBZ`. The HTTP NDJSON relay may recover one
missing array delimiter in the final verification command. The resulting
command must be uniquely valid and the provider must signal a clean
stop. A token limit, refusal, missing stop, or later scene command
prevents the repaired commit. The recovery emits an allowlisted phase.

DeepSeek-only live validation is now recorded in the development
instructions. The first live Gateway request under that policy used
`deepseek/deepseek-v4.1-flash-1017`. Its grid tile keys were valid. The
rejected field was `assetPolicy: "catalog-allowed"`, which the grid
schema had excluded. Grid commands now use the shared scene asset policy
schema. Original-only requests still mark every emitted object new-only.

A separate single-call DeepSeek run through Gateway authored a 27-piece
mountain relay from a prescribed map in three commands. The 4,096-token
cap held, and all four route targets and all eight checks passed,
including a required shutter, three input-driven collections, exact
score, win, and restart. A synthetic replay deleted the terminal cases
bracket from that DeepSeek capture. The relay restored the exact parsed
commands and passed the same checks without another inference call.
The recovered DeepSeek scene passed signed-out production WebGL keyboard
play, Canvas2D touch play, reload, and standalone ZIP keyboard play
through a three-point win and restart.
OpenRouter live validation and freeform map quality remain open.

The build, 193 targeted tests, and the standalone source rebuild passed.
The production trial limit remains 25, and catalog search still serves
the 665-model release.

## Verification of earned collectibles and required passages

Production serves `8fcd965` on Vercel deployment
`dpl_BqB3iNYsWwaujrSDF1AN4KTAdgon`. A verification case can compare a
pickup against a same-duration neutral replay. A required grid blocker
can be measured from the spawn or from an authored checkpoint. The
bounded probe searches with the obstacle present and absent. The actual
case also has to contact the target after the blocker hides or moves.
Grid route generation and blocker probes share scene collision geometry.

On the prior live greenhouse capture, the six existing observations
other than the first collection still passed, including the win. Adding
the two stronger criteria exposed both an automatic pickup and a gate
bypass. A separate enclosed corridor passed the stronger checks and
played through the gate to a keyboard win and restart. Signed-out
production Chrome passed both replays with zero inference calls.

The original museum and later clockwork archive prompts each used one
live Gateway Luna call, a 4,096-token cap and no retries. Both stopped at
operation one with an invalid `build_grid_layout` tile key. The legend
schema now accepts single printable ASCII symbols such as `=` and `*`.
The clockwork request still failed after that change. The exact rejected
value was not retained in either live run. Local opt-in schema capture
now saves the offending NDJSON in a mode-0600 file. A synthetic provider
stream confirmed that the public response retained the schema path
without returning the raw value. The live behavior remains unresolved.

The production build, 198 combined targeted tests, the capture suites,
and an offline rebuild of 127 source files passed. The public workshop
fixture passed WebGL keyboard, Canvas2D touch, and offline ZIP play.
The production player bytes match the release. The free cap is 25 and
the 665-model catalog remains active.

## Scene-derived grid game verification

Production serves `2bd060d` on Vercel deployment
`dpl_6Fwvv46XktJL2K9jr7Kd4DDfkcWX`. Grid cases can name up to 12 ordered
targets instead of supplying timed key segments. The verifier searches
bounded cardinal moves using the shared collision calculation, replays
them through the actual session, and plans the next leg after observing
each contact. The case still checks gameplay outcomes and restart. A
regression verifies that collecting a key can open a route, and a closed
gate leaves the objective unverified while retaining observed checks.
Existing manual traces and their strict wire encoding still work.

Two independent live Gateway Luna prompts used one request each with a
4,096-token cap and zero retries. The first created a 34-piece maze and
committed with its spawn inside the perimeter wall. The exact stream now
reports the blocking object `crystal-maze-r0-c0`. Changing only the spawn
from `[-4.5,0.42,4.5]` to `[-3,0.42,6]` made all four route targets and
all eight checks pass. The corrected capture also passed keyboard play
and restart locally with no new provider calls.

The second prompt built a 29-piece greenhouse in three commands. Its
original output verified all four targets, score, win, and restart. A
signed-out production replay used actual keyboard presses to win at
three points and restart. The model put the first seed at spawn, and the
visible gate could be bypassed. This run verifies its observed play
path. Stronger checks for objective and interaction intent and live
DeepSeek quality remain open.

The public browser also saved and reopened the blocked draft with the
starting-point diagnosis. The workshop fixture passed route verification,
WebGL keyboard play, Canvas2D touch play, and offline ZIP playback.
The production build, 189 focused tests, and the standalone source
rebuild passed. Public player bytes match the release, the free cap is 25,
and the 665-model catalog remains active.

## Compact editable grid layouts

Production serves `c959773` on Vercel deployment
`dpl_DWUP6Q6KkF3j2yFW4GMM4r5c67E1`. One `build_grid_layout` command
creates ready scene entities from a tile legend and up to 24 rows and
columns. Full-cell wall and floor boxes can merge into editable rectangles.
Interactive cells keep stable IDs for rules and later edits. The command
applies atomically within the existing scene limits and respects original
geometry policy. The model still defines mechanics and proposes tests.

Signed-out Chromium on the public domain checked the verification result,
reopened the saved scene, used keyboard in WebGL and touch in Canvas2D,
and exported a ZIP that passed offline keyboard play. The downloaded
project retained the layout group, all seven children and the targeted
exit rename. Local and Vercel builds, 192 focused tests, and the standalone
source rebuild passed. The production player bytes matched the release,
the 665-model catalog remained active, and the public prompt cap is 25.

A separate live Gateway run using `openai/gpt-6-luna` used one request
with a 4,096-token cap and zero retries. Three commands totaling 1,822
bytes built a 23-piece crystal maze, attached rules, and committed. The
actual revision passed input, all three collections, exact score and
restart checks. Its submitted route failed the win check, so the overall
gameplay verdict remained unverified. This run did not establish whether
the exit was unreachable or the proposed inputs stopped short. A next
verification step can derive a bounded route from authored targets and
replay it against the same scene physics. DeepSeek live quality remains
to be measured separately.

## Shared trim textures, reflections, and realistic models

Production serves `b7b9414` on Vercel deployment
`dpl_8M1t2gZM8N9U8E1F3yUKd9Zme2gm`. Catalog data from `0e94ead` is
active in `2026-12-01.realistic-props-c2` at
`3810cfa3e6164f6935b31c2cba2501a04326fc737bdfd233d2251d64d41f7196`.
The final release has 542 supplemental searchable IDs and 91 sources.
With the bundled 123 models, production has 665 approved models.
The development snapshot is `c88c0d742b65b0d88fa32ddb42c038dbe94c78f4787189217b4df25569e5769b`.
The free-prompt cap is 25.

The release adds 42 Quaternius sci-fi modules and 39 Poly Haven props,
totaling 26,710,744 GLB bytes. The Quaternius archive had 190 glTF entries.
The current opaque single-set profile staged 49 and duplicate review
held seven. Of 60 Poly Haven candidates, 46 yielded compatible source
archive layouts and 39 passed staging. A repeated temporary ZIP path
was caught at staging and fixed before release. A new regression verifies
all outputs from a multi-candidate acquisition retain their own hashes.
Both buckets verified the derivative and license bytes. All 40 source
archives were copied by SHA-256 to private production storage and read
back. Independent checks matched 405 source member hashes, unmodified
mesh buffers, transforms, and material coefficients. Geometry fingerprints
found no duplicates among the 81 additions or against the 584-model baseline.

Quaternius shared 2K trim maps are resized to the existing compact runtime
limits. A local reflection texture restores readable highlights on metallic
surfaces in the editor, player, and model inspection. A fixed Chromium review
crop of the same metal floor measured median 8-bit luma of 6 before the
reflection, 101 in the daytime fixture and 40 in the reduced-intensity fixture.
The production dark-world fixture also played offline with exact model and
license hashes. Production Chromium rendered all 81 models from three
angles with no page errors or external requests and passed all 74 labeled
retrieval cases. A sci-fi crate and a Bunsen burner both passed standalone
ZIP playback and GLB export with their PBR maps. The production build,
71 focused TypeScript tests, and four offline acquisition tests passed.
These checks made zero inference calls.

## Catalog tools during connected generation

Production serves `181ded8` on Vercel deployment
`dpl_7yFtZNrgjXkw2VLgkpUfQoArD5P7`. Eligible connected Gateway models
can make up to two catalog tool calls in one batch during NDJSON
generation. The relay continues from the same scene cursor with the
remaining verified output budget. Original-only requests and the shared
free credential follow their existing path. The production cap is 25.

Search uses the release selected at the start of the run and filters
by dimensions and source kit before ranking. Inspection returns measured
bounds, origin, collision guidance, mesh counts, materials, and the
model digest. Tool arguments and provider reasoning stay out of logs
and client streams. Diagnostics distinguish malformed tool turns from
missing or insufficient provider-reported budget.

A live Vercel AI Gateway test with `openai/gpt-6-luna` searched for
an approved bridge, placed it, and committed. Both requests returned 200. The first had a cap of 4,096 tokens and reported 25 used, leaving
a cap of 4,071 for the second. There were two calls and zero retries.
The exact DeepSeek Flash 1017 request shape passed deterministic stream
tests. The live test used Luna under the project's inference policy.
The production build and 225 targeted tests passed with one optional
skip. The live 584-model catalog passed all 58 retrieval cases.
Production Chromium exported a mixed roundabout scene and played it
offline with exact asset and license hashes. The public generation route
returned a request ID for a rejected invalid request.

## Texture-free city layout catalog

Production serves catalog release `2026-12-01.city-layout` at
`c6b9529d3219c8e988c132c8a52b32039878f0f5f963f3b8b44906dd7218fd72`.
It has 461 supplemental searchable IDs and 51 sources. With the 123
bundled models, production has 584 distinct IDs and GLB digests. The
preceding transport snapshot is `fbf0bc37f574257951a784bc7aa5b646403409b443623e902653e19cffe65a9c`.
The development snapshot is `4457f57b12a3e92923863f9c7a0848624f6cd6f342b4113af21db5f49ebbf66d`.
Both buckets verified all 103 GLBs and both exact CC0 licenses before
promotion. The release uses the existing browser decoder on Vercel
deployment `dpl_C1RtiutBWTUrSvy7XtH6hraMfZ6n`. The free cap remains 25.

Source `06ee5f4` admits 67 road and 36 suburban models, totaling
1,590,972 bytes. The stager verifies and preserves the original
texture-free GLB bytes and still rejects active unlit material extensions.
Geometry fingerprints found all 103 assets distinct from each other
and from the full 481-model baseline. Visual review identified 21
standalone barrier overlays. Search metadata distinguishes them from
road surfaces and describes house features such as carports and roofs.

Production Chromium rendered all 103 models from three angles with
zero page errors and external requests. The roundabout and L-shaped
carport house passed editor-to-ZIP export and scoped offline playback
with exact model and license hashes. The production search passed the
12 city, 22 modular-world, and 24 kitchen retrieval cases against the
release checksum. The build and 45 targeted tests passed. These checks
made zero inference calls. Rigged and additional material profiles,
broader sourcing, and paired real-provider performance remain open.

## Modular infrastructure and transport catalog

Production serves `524c01b` on Vercel deployment
`dpl_C1RtiutBWTUrSvy7XtH6hraMfZ6n`. The active catalog release
`2026-12-01.transport-models` at
`fbf0bc37f574257951a784bc7aa5b646403409b443623e902653e19cffe65a9c`
has 358 supplemental approved records and search IDs. With 123
bundled models, production has 481 distinct IDs and GLB digests.
The preceding infrastructure snapshot is
`6e578bba726da80ad72f575fd483b6f96164e65380f888a8a98ff89403ac5a50`.
Both storage environments verified each model and its license
before promotion.

The new Kenney cohort contains 62 building modules, 40 conveyor
and factory parts, 39 road vehicles and parts, and 40 watercraft
and harbor props. The 181 GLBs total 7,809,564 bytes. The publisher
archives contain 334 source GLBs across six packs. Four reviewed
packs had 50 candidates held for variants, duplicate geometry,
animation, or alpha blending. The 103 road and suburban candidates
were held because the pack stager required a texture atlas. Their
GLBs list an unused unlit extension.

Material-independent fingerprints of transformed triangles
found 181 distinct candidates and no duplicates among all 300
previously approved meshes. Production Chromium rendered every
new mesh at three angles. An arched doorway, fenced roller conveyor,
ambulance, and rowboat each passed an editor-to-ZIP test, including
scoped offline playback and exact model and CC0 license hashes.

Before the search fix, the new detailed panels matched a fossil
prompt through a style adjective. The index now requires a
matching subject and retains style modifiers as ranking evidence.
The retrieval verifier now exits with failure when a case misses.
The live release passed all 22 modular-world cases and all 24
interiors and kitchens cases. The production free-prompt cap is 25.
The local warm ranking measurement used 920 queries per snapshot
and observed a p95 of 0.082 ms at 300 models and 0.213 ms at 481.
These are in-process measurements. The production build and
91 focused tests passed. These checks made zero inference calls.

## Hosted browser-modeling request budget

Production serves `88b921f` on Vercel deployment
`dpl_2FvnA1bi94drBnjcdnhJbJQrrcbX`. Browser-modeling creation
instructions reached 67,085 UTF-8 bytes and recipe-edit instructions
reached 78,974 bytes. The shared 65,536-byte hosted instruction
guard rejected both before opening a provider turn. The browser
reported a scene-application error even though the model had never
received the request.

The NDJSON prompt uses local JSON Schema references for repeated
definitions. Expanding them reproduces the full command schema,
including direct model-recipe edits. The measured create and edit
prompts now use 59,342 and 60,217 bytes. Structured-output wire
schemas keep their existing representation. Hosted diagnostics
report bounded instruction and input byte counts and preserve
the fixed `request` / `instruction-limit` values for this rejection.

All 23 private HTTP cases now pass, including incremental output,
credential finalization, completion verification, and cancellation.
The browser-modeling store test now holds history loading open
while an aborted builder returns and checks both worlds. The
previous test read the store before its asynchronous load finished.
The browser modeling policy test now covers the editable block
and inspection guidance appended by the current implementation.

TypeScript, the production build, and 284 targeted tests passed.
The broader non-Blender run passed 2,297 tests with 30 optional
skips and a 15-second default test timeout.
Production smoke checks verified the signed-out route's request ID,
the exact player build, the prior 34-model public link, and the
25-prompt trial cap. These checks made zero inference calls.
The earlier user-reported DeepSeek failure remains uncorrelated
to a request trace. A real provider quality comparison is pending.

The local Blender suites still require working sandbox resources.
The runner applies a per-user ceiling of 4,096 threads before
namespace creation on a workstation with over 6,700 threads for
that UID. Moving the cap inside the sandbox allowed bootstrap but
Blender then raised a resource-unavailable error. The deployed release
retains the previously reviewed sandbox settings.

## Large hosted world publications

Production serves `76b1c1d` on Vercel deployment
`dpl_oDDm3va1UceikGw31J34mhVNHS4s`. The old publisher returned
HTTP 500 for the saved 34-model workshop exhibit and had no
deployment record. With the new build, the exact saved revision
submitted successfully and reached READY. Its manifest contains
75 verified files totaling 20,380,917 bytes.

[Catalog Workshop Exhibit](https://orbsie.com/o/1fc11330-6437-4f4e-aca3-9337e5e0ff85)
opened in a signed-out Chromium session. The player decoded all
34 model files with their normal and packed metallic-roughness
maps, and all 34 public license paths matched the recorded SHA-256.
There were no page errors or requests outside the Orbsie page
and its immutable player deployment. The fixture made no model calls.

Artifacts above the original 8 MiB or 64-file budget use manifest
v5, which allows 64 MiB and 336 files. The server uploads exact
bytes by transport digest with four concurrent requests and
preserves every approved license path. It recovers an accepted
deployment before uploading. It leaves the previous published
revision live until all files in the new revision have passed
anonymous SHA-256 verification. Smaller publications retain their
v4 format and inline upload. The per-file limit remains 2 MiB.

The production build and all 130 targeted tests passed. The full
suite passed 2,276 tests and reproduced the same 25 failing tests,
suite failure, and unhandled error on the parent commit across the
isolated Blender, private authoring, browser-modeling store, and
modeling policy suites. The production free prompt cap is 25. The
active catalog still contains 300 approved models.

## Compact realistic models and ZIP license delivery

Production serves `a6ef47c` on Vercel deployment
`dpl_9W14U2sTENsARvZvhkpxppQ8KKCb`. The active immutable snapshot
`2026-12-01.compact-props-b` at
`ec2f5f58a34df1a78c39c3eee2082537411c08fb1c3ac0251e06bfb3892cdf57`
contains 177 supplemental records and search IDs. Combined with the
bundled 123 records, Orbsie has 300 distinct approved asset IDs and
content hashes. The rollout adds 34 individually credited Poly Haven
props, totaling 16,677,564 bytes of GLB data. Both storage environments
verified the model and license hashes before promotion.

The opt-in compact profile uses a baseline JPEG base-color texture up
to 512 pixels per edge and lossless normal and packed metallic-roughness
PNGs up to 256 pixels per edge. On the same eight pilot models, it reduced
GLB bytes from 12,833,400 to 4,015,688 and decoded RGBA texture bytes
from 25,165,824 to 12,582,912. The earlier eight models retain their
approved bytes. The cohort held 16 of 50 reviewed candidates due to
publisher file requirements or incompatible material and mesh data.

ZIP exports request one copy of each distinct verified license by
SHA-256 and preserve the exact bytes at every original per-source
path. The endpoint still supports requests keyed by license path.
The 34-source production request returned all credits with one
9,400-byte base64 license value. The same request using the original
path-based response exceeded its 256 KiB license budget.
Chromium rendered all 34 public models from three angles, with both
surface maps and no page errors. The catalog search ranked the new
planter, school desk, and tape measure first for a combined prompt.
All 24 labeled retrieval checks passed. A mixed scene using the
compact toolbox exported all three maps to GLB and played offline
with both surface maps when opened from its ZIP. The public editor
exported a 15,882,772-byte ZIP with all 34 new models and credits.
All model and license files passed checksum verification, and the
standalone player loaded all 34 with both maps and no external requests.
The production build and 560 targeted tests passed, with one
optional skip. Browser and retrieval fixtures made zero inference
calls. The production free-prompt cap remains 25.

At this checkpoint, hosted publications enforced an 8 MiB aggregate
artifact limit and a 64-file manifest limit. Future catalog gates
include support for rigged and additional material profiles, wider
category coverage, and a paired model-backed generation benchmark.

## Realistic catalog materials

Production serves `1ee4b25` on Vercel deployment
`dpl_EsLAwCo8EFz5WyF7zaiUzMEtXXQo`. The active snapshot
`2026-12-01.realistic-props-restored` at
`7ddaa60a77501d3227d6643765edd66827743a3a1d1b61dcf52052b75c521f40`
has 143 supplemental records for 266 approved searchable models.
The eight new CC0 assets preserve
the exact source mesh buffers, transforms, and material factors.
They include individually attributed Poly Haven tools, furniture,
storage, and a food prop. Their derived GLBs total 12,833,400 bytes.

The browser worker decodes the base-color, normal, and packed
metallic-roughness maps and accounts for all decoded pixels. The editor,
standalone player, and GLB exporter use the maps. The offline stager
reduces suitable publisher images to a maximum 512-pixel edge and
embeds the PNGs. It rejected the oversized tool cart. The radio and wall
lamp were outside the pilot material profile. Rebuilding two original
source archives from publisher downloads reproduced their exact SHA-256.

The release CLI can promote up to 24 reviewed directories in one
compare-and-swap update. Development and production read back every
GLB and the shared CC0 license object. The first public GLB download
exposed a Three.js normal-map error. Merged catalog geometry derives
its tangent basis and requires the glTF loader's negative Y normal
scale. Search temporarily withdrew the eight props while approved IDs
continued to resolve. Production restored all eight after the fix.

Chromium rendered all eight models from three angles. The public
editor's mixed tool-chest export preserved all three textures
pixel-for-pixel in the GLB. The exported ZIP and a rebuild from its
source played offline with both surface maps and no external requests.
The build and 550 targeted tests passed, with one optional skip.
The 12 affected texture and export tests passed again after the fix.
All 24 labeled retrieval checks passed against the restored snapshot.
The fixtures made zero inference calls. The free prompt cap is 25.

Next catalog gates include a lower-transfer material profile, support
for additional materials and rigs, and deduplicating identical license
bytes in the editor export response before admitting large per-model
source sets. The paired live generation comparison remains open.

## Furniture and kitchen catalog expansion

Production serves `16042bd` on Vercel deployment
`dpl_ELRE5fy8y96Wfj2oKrU37U77Q88X`. The app bundles 123 records and
reads 135 additional records from the active catalog release, for 258
distinct approved models. The two new releases add 25 KayKit furniture
models and 94 Kenney food, cookware, and tableware models. Their 119
GLBs total 2,763,340 bytes. Both GCS buckets passed model and license
readback and serve snapshot `2026-12-01.kitchens` at
`d38dc82d760e8ac2e833525908cc52c10f0ef89a31cf4a37a1df25423851bd7b`.
The preceding furniture snapshot is `ac9a3bbf3340`.

Kenney's GLBs include an external palette and declare double-sided
materials. Staging embeds the pinned palette and removes the redundant
default UV declaration. Independent checks matched source mesh bytes,
UV accessors, scene transforms, and license digests for all 119 models.
The renderer carries uniform double-sided material settings through the
decoder, editor, standalone player, and GLB export. The initial CLI
deploy included development tests whose imported scripts were excluded.
An archive of the committed production source built and deployed cleanly.

Retrieval gives explicit object phrases coverage within the existing
12-record limit. Production passed all 20 positive cases and three of
four empty-result cases against the exact active snapshot. The word
“detailed” still returned a bush for an unavailable trilobite fossil.
The local 10,000-record synthetic benchmark measured 3.02 ms p95 over
240 warm queries. It measured index CPU and excluded network and
generation time. The build and 544 targeted tests passed with one
optional skip. The public free prompt cap is 25.

Public Chromium rendered all 119 additions and confirmed double-sided
materials on all 94 Kenney models. A separate production editor fixture
rendered an open pizza box alongside procedural geometry and exported a
ZIP with its exact model and license. The ZIP opened offline with no
external requests, including a descriptor test with an asset ID absent
from the player binary. Fixtures made zero inference calls. More
rendering profiles, publisher coverage, and a paired live generation
comparison remain open in the 10,000-model plan.

## Independent catalog releases

Production serves `0211d21` on Vercel deployment
`dpl_75jdCydtHX3mSafPvVkmq8znejPf`. The app bundles the 123-model
baseline. A separately promoted storage release contributes 16 CC0
infrastructure and landmark models from KayKit Medieval Hexagon,
bringing the searchable total to 139. These 16 models total 952,496
bytes. Both existing GCS buckets passed readback of every model and
the original license. The upload command now writes from verified
temporary files after stdin uploads timed out in both buckets.

The protected deployment resolved the first 10-model release before
promotion. The public app discovered the second batch of six without
another deployment. The rollback retained 16 approved records and
limited search to 10. Public search omitted the hilltop castle, while
playback and provenance returned its exact bytes and license. Chromium
rendered all 16 additions from production. During rollback, a mixed
scene with the castle exported and played offline. A fresh editor
imported that ZIP and reopened its new session with the model available.

The final selection is `2026-12-01.restored` at snapshot
`90ee6b13be16b97e4c29d0c9a0925c5fa5ab8d47679bc48cbb9552308df4bad3`.
The preceding searchable batches use `f9a49f576565` and `c5ffbcf8271a`.
The rollback rehearsal uses `f438419beb1d`. The production build passed,
along with 517 targeted app tests, two release CLI tests, and one
optional skip. The fixtures made zero inference calls. The public free
prompt cap is 25.

The full acquisition plan remains in `docs/catalog-integration.md`.
Further work includes inventory and admission across more publishers
and styles, additional rendering profiles, labeled retrieval grading,
and the controlled live comparison.

## Cloud-backed catalog admission

Production serves `7e24bbf` on Vercel deployment
`dpl_51T9qDSaZUzuA4jVGL1dUCZT3Spt`. The catalog now has 123 approved
models. The 27 added KayKit Medieval Hexagon models total 1,447,584
bytes and use checksum-addressed paths in the existing private GCS
buckets. Create-only uploads and readback verified the 27 GLBs and the
original license in both buckets. Retrying development admission
verified the existing objects. The approved publisher archive is cached
locally as `~/.cache/orbsie/source-archives/kaykit-medieval-hexagon-84fa4e91.zip`.
All prior 96 asset and five source records compared equal to the
previous release.

Public Chromium decoded and rendered all 27 additions. The cloud
windmill loaded in the editor, exported with exact model and license
bytes, and played offline. A fresh editor imported the ZIP and
reopened its new session with the same entities. The same-origin
media endpoint verified the windmill on a cache miss and returned
identical bytes on a CDN hit. An unlisted checksum returned 404.
Mixed checked-in and object-backed publication packaging passed
fixture checks. The free prompt limit is 25.

The publisher release build and 392 targeted tests passed, with one
optional skip. The admission audit verified all 123 transformed bounds.
The larger index had exposed a ranking gap where common modifiers hid
exact usage aliases. The updated lexical matcher restored those matches
and retrieved the new windmill and river tile in a provider fixture.
These verifications made zero inference calls.

At that release, all approved metadata shipped with the app.

## Bounded catalog downloads for large scenes

Production serves `1c4404a` on Vercel deployment
`dpl_HHRitRY11ssutFPMffDLhLJmdBmz`. A browser stress fixture
previously overran the geometry queue. A shared gate now admits three
loads from before fetch through verified decode. Waiting jobs hold no
GLB bytes, cancelled jobs leave the waiting list, and the decoder still
processes one asset at a time.

Chromium decoded all 96 catalog models in one authored fixture both
locally and on the public domain. Peak observed GLB downloads was two
in each run, with zero model load errors. The direct ZIP and its source
rebuild both played offline. The 14 public startup scripts and HTML
contained none of the 96 catalog digests. The production runtime file
matches the local build at 2,035,863 bytes. The production build and
453 targeted tests passed, with one optional skip. Fixtures made zero
inference calls. The public free prompt cap is 25.

The catalog remains at 96 approved models. The 10,000-model inventory,
immutable storage and publication resolver, supported model profiles,
and controlled live comparison still require implementation or evidence.

## Scoped editor catalog playback

The editor starts with an empty catalog registry and requests approved
descriptors for the exact IDs referenced by a saved project, imported
ZIP, shared link, generation command, or review correction. Its schema
still requires approved IDs. Descriptors are installed atomically and
kept for the session. Catalog failures leave the last working scene
available and have their own user-facing error message.

Production build `5050b19` ran on deployment
`dpl_3kK5AZjmromqE4Uqh2g1byGp4EsW`. Local build and 436 targeted tests
passed with one optional skip. The 26 local browser chunks and 14 public
startup scripts contained none of the 96 catalog digests. Public
Chromium verified a zero-lookup landing, one playback lookup for a mixed
world, a checksum-verified offline export, and a fresh editable ZIP
import and session reopen with keyboard play. A malformed lookup in a
fixture preserved the prior crystal and issued no model GLB fetch.
The free prompt limit is 25. Fixtures made zero inference calls.

## Modular dungeon catalog and acquisition plan

The catalog contains 96 approved GLBs from five source records. The
39 additions are a curated subset of KayKit Dungeon Remastered
from the publisher's pinned archive, cached locally as
`~/.cache/orbsie/source-archives/kaykit-dungeon-b0ca9bd9.zip`.
The new staging mode optimizes single embedded PNGs to at most
256×256, including images between geometry buffers. Independent
comparison verified exact source accessors, transforms and mesh
buffer bytes for 39 derivatives and byte-for-byte regeneration of
the two older KayKit packs. All 96 models passed the bounds audit.

Production serves `4b98aa1` on Vercel deployment
`dpl_4DMQUXmq3aHuqqKfxM46zrCWuYJi`. Local and public Chromium
rendered all 39 additions. The treasure chest and procedural crystal
fixture exported a mixed world, verified its exact model and license
hashes, and played offline without outside requests. A provider
fixture put the doorway, stairs, and chest in the bounded shortlist
and applied an approved ID. Production build and 488 targeted tests
passed with one optional skip. The focused authoring and admission
tests passed again after visual review. Fixtures made zero inference
calls and the public free prompt cap is 25.

The 10,000-model plan is in `docs/catalog-integration.md`. Remaining
catalog work includes diversity and source inventory, scoped editor
descriptor delivery, immutable storage with a publication resolver,
larger licensed batches, and a controlled live speed comparison.

## On-demand editor catalog attribution

The editor fetches source attribution for the distinct catalog IDs in
the selected GLB export, review view, or world ZIP. ZIP export also
fetches and verifies the exact license bytes. Procedural-only exports
skip catalog lookup. Client chunks carry compact playback records, and
the portable source packet contains zero bundled catalog licenses.
Normal editor decoding uses the same descriptor-driven worker as
standalone playback. Existing editor workers remain available to
older clients.

Production serves `8ff2286` on Vercel deployment
`dpl_BjucPmfaqjsn4aFxCJErp3dWn5Mp`. Public Chromium loaded the taxi
through the catalog-free worker, made one provenance request for the
ZIP, verified its model and license hashes, and played it offline.
The GLB and editable ZIP round trip and the local textured catalog
fixture passed. The production build and 485 targeted tests passed,
with one optional check skipped. Fixtures made zero inference calls.
The public trial cap is 25. The editor catalog contains 57 approved
models. Selective delivery of editor playback records and further
asset curation remain open.

## Per-world catalogs for standalone playback

Exported and published worlds hydrate a validated asset registry from
their existing `assets/catalog/used-assets.json` before scene parsing. A
catalog-free scene opens without fetching that file. The standalone worker
receives the exact asset descriptor and verifies the GLB size and SHA-256.
The editor retains its local registry and existing worker entry point.
ZIP source metadata and license files are scoped to the referenced models.

Production serves `80e571a` on Vercel deployment
`dpl_Eb29eeV43D8ipvsQMtKJ9NNqZB8W`. The standalone runtime is 2,033,659
bytes and the standalone asset worker is 413,322 bytes. The build checks
that neither includes the full catalog manifests. Public Chromium
downloaded a mixed taxi world, verified its license and model bytes, and
played it offline. A fixture then used the same model bytes under an ID
absent from both binaries for two entities, refused missing metadata
before requesting the model, and opened a procedural-only variant without
a catalog request. The previous landing-pad ZIP and a rebuild from the new
ZIP source both played offline.

The production build and 474 targeted tests passed, with one optional
check skipped. The public editable ZIP and independent textured playback
fixtures passed. They made zero inference calls. The public trial cap is 25. The editor catalog remains at 57 approved models. Large-catalog
delivery for the editor and additional curation remain open.

## KayKit catalog admission and playback metadata

The reviewed catalog contains 57 CC0 GLBs. The 46 additions come from the
publisher-pinned KayKit City Builder and Space Base packs. The staging
command verifies exact archive and license hashes, preserves source mesh
data and transforms, embeds the original palette resized to 256×256, and
records hashes for each original mesh, scene, and PNG. Both admitted
archives are cached under `~/.cache/orbsie/source-archives/`. The offline
inspector checks static GLB compatibility, geometry limits, and transformed
bounds before staging.

Playback and the geometry worker use a compact build-generated asset
manifest. The full provenance remains in the app and export source.
Per-world ZIPs include the referenced models and their exact license bytes.
The deployed standalone runtime is 2,047,042 bytes, below its existing
2 MiB per-file publication limit. A portable rebuild played the real
landing pad with no outside requests.

Production serves `dbd20d0` on Vercel deployment
`dpl_8xmxhyKewprr8eJrzqAy8cbux6uL`. Chromium decoded and rendered all
46 additions on the public domain. The taxi and landing pad passed mixed
editor and offline ZIP fixtures with matching model and license hashes.
The production build and 456 targeted tests passed, with one optional
check skipped. Fixture runs made zero inference calls. The public trial
cap is 25. The 10,000-model ingestion and large-catalog delivery design
still need implementation.

## Prompt-based catalog retrieval

Generation ranks reviewed asset metadata with a reusable lexical index and
passes at most 12 candidates to DeepSeek and ChatGPT. It prioritizes the
selected model's measured bounds and can retain up to two other models
from the scene. Original-geometry requests receive an empty shortlist.
The wire schema describes the ID shape and runtime validation checks
membership in the approved catalog. Server observations include shortlist
count and search duration.

Production serves `38abc99` on Vercel deployment
`dpl_7aKyzChjwT577Sj92oFYtUfaKcur`. The production build and 425 targeted
tests passed, with one optional check skipped. Public Chromium verified
the textured catalog mushroom with procedural geometry, matching GLB and
license hashes in the ZIP, standalone decode, original-geometry scope,
and editable ZIP reopening with a playable scene. Provider and browser
fixtures made zero inference calls. The public trial cap is 25.

The footbridge and Fly Agaric prompt sent 1,123 bytes of catalog metadata
instead of the previous 5,239. Local search over 10,000 synthetic metadata
records measured 7.21 ms p95 in a 240-query sample. The production catalog
contains 11 approved GLBs. Acquisition and end-to-end generation speed
with a larger collection remain open.

## Compact edits to saved model recipes

Normal generation can update one to eight existing nodes in a ready
direct browser model recipe. The command must name the saved recipe revision.
The relay validates the entire rebuilt graph and sends a canonical geometry
change to the editor. One accepted patch advances the recipe revision once.
Procedural authoring sources, graph additions, and node removals use a full
geometry change.

Production serves `a5d586d` on Vercel deployment
`dpl_3wdxqycPPrm4CaH9Vj8ziivCEdAM`. Signed-out Chromium on the public
domain and local Chromium and WebKit verified a two-node geometry and
material edit, rejection of a stale edit, and a real editable ZIP
round trip with independent GLB measurements and offline keyboard play.
That edit serialized to 249 bytes compared with 787 for the full recipe.
The production build, 372 targeted tests, and a final 77-test shared
protocol and relay rerun passed. Relay and browser tests used fixtures
with zero inference calls. The public trial cap is 25.

## Ordered gameplay traversal checks

One fixed-time verification case can require up to eight physical waypoints
in order. A waypoint can witness a landing, a bounce, uninterrupted travel
while carried by the same platform, or a named contact. Playback and the
verifier use the same player physics. A discrete platform reposition
breaks the ride measurement. Verification-only contacts are excluded
from game rule dispatch. Progress is bound to the current round and the
exact scene revision.

When a route fails, Orbsie names the first unwitnessed step and sends its
progress to the optional scene reviewer. Touch waypoints also work in grid
games. Landing, riding, and bouncing use continuous movement.

Production serves `d728850` on Vercel deployment
`dpl_FbPMzCBofJGDpKfqXfUpScTs1MpL`. A signed-out Chromium fixture on the
public domain verified the ordered ferry landing, ride, spring bounce,
and beacon contact. Keyboard play reached the beacon for three points
and restarted in both editor renderers and the downloaded offline player.
A negative fixture met the score and win but failed the ride waypoint
after the ferry was teleported. These fixture commands made zero inference
calls. The production build and 490 targeted tests passed. The public
trial cap is 25.

## Queued authoring follow-ups

The editor can queue one follow-up while a prompt builds. The current run
must finish and save successfully before a queued request can start. The
request uses the saved revision and the target selected when it was queued.
The workspace keeps the user's live selection and any new composer text.

Stop, failed or partial builds, a removed target, and changes to provider
settings pause automatic dispatch. The user can edit or remove a paused
prompt. The queue is local to the open editor and is cleared when leaving
the world. Ordinary submission rechecks the current connection and prompt
allowance before making the request.

Production serves `7253eb0` on Vercel deployment
`dpl_5K2hzf5VwbUbSbQB2kHy5jF64pVs`. Signed-out Chromium passed five
desktop and mobile-emulated scenarios on the public domain. They covered
the saved-revision handoff, preservation of the live selection and new
composer text, pausing on stop and failure, removing a queued prompt, and
refusing to send an edit after its target was removed. The browser fixture
used synthetic streams and made zero inference calls. The local composer
continuity regression, production build, and 435 targeted tests passed.
The public trial cap is 25.

## Action-triggered game countdowns

Rules can start, replace, or cancel named countdowns from existing gameplay
events. Expiry can award points, change an object, start another phase, or
end the round. The runtime limits programs to 16 countdown names and clears
active timers and expiry counts on restart. The fixed-time verifier can
measure delivered expiries in the current round and distinguish them from
an undeclared timer.

The production build serves `b073639` from Vercel deployment
`dpl_ARdZu1UZk86ie8FLSkMrPebxoabr`. A signed-out Chromium fixture on the
public domain opened a greenhouse valve to start a leak, cancelled it with
a repair action, and waited for a second timer to award a four-point win.
Letting the leak expire produced a one-point loss. Both outcomes restarted
at zero. The fixture passed in the WebGL editor, Canvas2D editor, and the
downloaded ZIP player without external requests in offline playback. It
used synthetic generation and made zero inference calls. The production
build and 397 targeted tests passed. The public trial cap is 25.

## Playable checkpoints and partial builds

Connected build plans can declare a suite of gameplay checks for the
first playable core. Before saving a game checkpoint, Orbsie checks the
suite's coverage of the current rules and runs it on the candidate revision.
The final save reruns the planned tests on the final scene and can include
additional checks for later mechanics. An unmet planned check or missing
required object leaves the scene saved as a partial build.

The local pilot records the outstanding requirements with the exact saved
revision. A session URL reopens that draft with Continue building. Restarting
play preserves this action. Continuation takes an explicit request and carries
the prior requirements when the provider omits a new plan.

Production serves `831fc20` on `dpl_83uQGye6BhHqrgLGTFjCf4NbJH5N`.
Signed-out Chromium on the public domain passed synthetic-stream cases for
rollback, a playable checkpoint, a partial final save, and a final commit
whose passing suite could not override an earlier failed requirement. It
played the reopened game to a four-point win, restarted it, and resumed
construction without rebuilding the core. The production build, 427 targeted
tests and seven local gameplay verification browser cases passed. The public
trial cap is 25. The public planning and checkpoint flags remain off pending
live connected-provider acceptance. The browser fixture enabled the flags
in its own context and made zero inference calls.

## Object contact rules

Games can watch a named pair of ready objects and run ordinary rules on
contact and physical separation. Each continuous overlap emits one entry
and one exit. The engine checks world-space geometry bounds, including
group transforms, and sweeps the bounds between continuous samples to
detect thin sensors. Explicit repositioning uses endpoint checks. Hidden
or unavailable objects disarm the pair.

The editor, standalone player and fixed-time verifier share the same
contact events. The controlled fixture drives a cart through a sensor,
awards four points at contact and six at separation, and ends the round
while the player stands elsewhere. After restart, teleporting the cart
across the sensor leaves the score at zero. These checks use synthetic
generation.

Production serves `8c70eda` on Vercel deployment
`dpl_3G1vLyerEZf23M8imZqYMr8uii9c`. Signed-out Chromium passed this
fixture in the WebGL and Canvas2D editors and in the offline ZIP export.
The production build and 238 targeted tests passed. The public trial
allowance is 25.

## Rule-driven game characters

Game rules can make a character follow or retreat from the player or
another entity. They can switch a character between steering, an authored
patrol path, and a stop at its current position. Speed, sensing range, wall
clearance, and following distance are editable gameplay data. Movement
stays on the character's horizontal plane. The shared runtime checks ready
solid bounds for direct paths and detours. The bounded planner uses corners
from up to twelve obstacles and checks every route segment against all
relevant obstacles. Characters pause when they have no clear route.

The same positions drive rendering, contact rules, and fixed-time game
verification. A verification case can measure a named character's
displacement from its authored starting point. The browser fixture checked
an original sentinel routing around a wall and scoring on contact, a scout
following a beacon, and a player action that changes the sentinel to
retreat and stops the scout after restart. It exercised both editor
renderers and the offline archive using synthetic generation.

Production serves `761100c` on Vercel deployment
`dpl_36qVgCbgvXvmL9S57iRxsbgxoBEJ`. The signed-out character fixture
passed all three surfaces on the public domain without provider calls.
The production build and 223 targeted tests passed. The public trial
allowance is 25.

## Grid movement for games

An authored game can select cardinal grid movement with a cell size, step
interval, and a choice of one step per press or repeat while held. Cell
centers are anchored at the spawn, and movement stays at its height.
Keyboard and touch events use the same camera-independent directions in
WebGL, Canvas2D, the standalone player, and the gameplay verifier. Space
remains available for a declared game action. Programs without a controller
keep the continuous player physics.

An obstructed step stays at its starting cell and reports the nearest
blocked contact. Successful steps test the full path for collectibles and
triggers. Focused tests cover thin and transformed barriers, mid-cell
pickups, buffered turns, large positions, and repeat cadence at 30 and 60 Hz.

The browser fixture uses a glass barrier between cell centers, two chips
around a corner, a score-gated dock, and restart. It exercises live
keyboard input in the editor, touch in Chromium's mobile Canvas2D fallback,
and the exported ZIP in a separate offline player. The same fixture
verifies the route at fixed time during authoring. It uses synthetic
commands and makes zero inference calls.

Production serves `c738618` on Vercel deployment
`dpl_4kpbcFyDtjMYQv71fF6ujMeQGpDq`. Signed-out Chromium passed the editor
WebGL keyboard, mobile-emulated Canvas2D touch, and offline ZIP stages on
the public domain. The production build and 217 targeted tests passed.
The continuous-game browser regression also passed locally. The public
trial allowance is 25.

## Game verification across several requirements

A final generation command can supply up to four fresh-run cases. The same
suite works on sponsored and connected generation. Orbsie uses the shared
rules and player physics to observe movement or an input effect, terminal
outcomes, score, collected objects, progress variables, and restart. For
control checks it compares against a neutral run of the same game. An
untested authored win, loss, or scoring path leaves the game marked
unverified. The saved draft and older single-trace commits remain usable.

When the bounded scene reviewer is enabled, it receives the checks and
observations for the saved revision before deciding on corrections. The
same tests run on the corrected revision. A fixture corrected an award of
one point to the requested four and verified the new digest and score
within the existing review call budget. Verification uses browser work
and does not add an inference request to a normal generation.

The browser fixture exercises a two-pickup maze with a gated exit, a
collision loss, a visible score, and restart. It also covers a timed
interaction, omitted score coverage, a game that wins before input has an
effect, and the older single-trace and scenery-only outcomes.

Production serves `59004ca` on Vercel deployment
`dpl_CVd6RD672QWUdvCrL98P7Az2z2wA`. All seven signed-out Chromium cases
passed on the public domain without provider calls. The maze was also
played via actual keyboard input through collection, a visible HUD score,
win, loss, and both restarts. The timed interaction used a targeted
GameSession click. The production build and 247 targeted tests passed.
The public trial limit is 25, and automatic review is disabled.

## Baked assembly fit

The browser measures up to six nearby pairs of ready browser-generated solids
within an authored group. It reads the same baked geometry used to render
each part and applies the full resting world transform. The result records
penetration volume, near contact, measured clearance within one meter, a
lower bound, or an inconclusive outcome. Catalog objects and unbaked parts
keep the existing bounds-based report.

DeepSeek and API-connected models receive the measurements on the next edit,
bound to the project revision and both mesh hashes. The bounded review loop
can use the same evidence on its candidate and corrected revisions. The
feature requires no additional inference request. The automatic review
rollout remains separate.

The Chromium fixture used a rotated, nested assembly with a material-slotted
sleeve. It measured 0.1990 m of clearance, then 0.0757 m³ of overlap when the
carriage moved, then the restored clearance. Each result used the revised
transform and the original two mesh hashes. Synthetic commands exercised
the public generation request path without provider calls.

Production serves `8b6edb1` on Vercel deployment
`dpl_3dyHj21AriD4HEPPNAGKWDw5nUjU`. The same signed-out Chromium fixture
passed on the public domain. The production build and 182 focused tests
passed. Public trial allowance is 25, and automatic review is disabled.
Fit is measured at the recentered Float32 mesh's precision. Results near
the 0.1 mm contact threshold can differ from ideal arithmetic by a few
micrometers.

## Editable material slots

Generated recipes can assign up to sixteen named material nodes to parts of
one mesh. Each node has a stable ID and controls color, roughness, and
metalness. Manifold carries source assignments through placement, repetition,
assembly, and Boolean operations. Apply geometry-rebuilding deformations
before assigning the slots. Old unslotted assets keep their existing bytes
and display path.

WebGL and the orthographic review sheet preserve the physical finish.
Canvas2D preserves each region's color. Static GLB export preserves the names
and physical values. Chromium edited one slot while keeping the graph IDs and
geometry bounds. Chromium and WebKit reopened a real editable ZIP and
exported the named materials again. The Khronos validator reported zero
errors or warnings on three inspected GLBs. The tests used synthetic commands
with zero provider calls.

Production serves `d801997` on Vercel deployment
`dpl_4xC9VHwMQLBLLkbGsRyMVYJPp4ct`. The public signed-out slot-edit and model
export fixture passed. The public trial allowance remains 25.

## Editable browser modeling blocks and inspection

Modeling requests include five editable source families for profiles and paths,
solid modifiers, assembly connections, repetition, and per-entity surfaces.
The examples provide parameters, stable IDs, and mating anchors. They use
Orbsie's typed recipe graph and no downloaded reference meshes. The new nodes
support a varying rectangular sweep, an open shell from a convex profile, and
one- to six-segment bevels on the ends of a convex extrusion.

Generation and the existing bounded review workflow receive resting dimensions
and assembly bounds for the exact project revision. Gaps are lower bounds on
clearance. The report supplies disjoint bounds clusters and candidate overlaps.
WebGL review can render a four-view orthographic sheet from verified baked
geometry without moving the live camera. Canvas2D can still supply its normal
review capture. Individual generated objects can be grouped and colored
independently.

The browser fixture baked a sweep, shell, and bevel in one graph, captured
the resulting revision in WebGL, and verified normal Canvas2D capture and a
revision replacement. All five reference geometries baked in the Manifold tests.
The focused set passed 184 tests. Live model quality and rollout of automatic
review remain separate acceptance gates.

Production serves `d3a2348` on Vercel deployment
`dpl_xnErEb1gcgGaibUob6pcG2RGak38`. The signed-out modeling fixture passed on
the public domain with synthetic commands and no provider calls. The free
allowance remains 25.

## Gameplay verification in the generation stream

The final scene command can propose a bounded game playtest through the same
free or connected generation request. The saved candidate runs in the shared
game session and physics, with keyboard, targeted click, timer, collectible,
and restart evidence. The thread records whether an objective passed, remained
unverified, or still needed rules. Explicit game prompts returning only
scenery keep the saved draft and show the missing gameplay. A malformed
optional proposal leaves a usable draft. Connected plan traces still work.

The Chromium fixture used one synthetic free request per case. It verified
an input-driven win and restart with the real player, an unreached objective,
and a scenery-only result. All three results survived reopening the session.
No provider calls ran. This check covers the submitted objective trace.

Production serves `2b1c97a` on Vercel deployment
`dpl_Hh5o4VXzhzc8WmW8EbyxpRNKEAm4`. The signed-out fixture passed all three
cases on the public domain. The public trial allowance remains 25.

## Nov 30 richer landing worlds and daylight lighting

Fern Archipelago, Neon Circuitry, and Crystal Geode were reviewed against
`c37af30` at desktop and phone sizes before the treatment was extended to
all ten themes. The ten have their own silhouettes, surface relief, landmarks,
and palettes. WebGL uses instanced landmark meshes. Canvas2D draws simpler
landmarks from the same art data. Random choice varies across reloads, and the
selected Orb stays in place through descent.

The editor and standalone player derive fill, shadows, and backdrop from the
authored sky and ground. The island and workshop use warm daylight. The
midnight fixture keeps the dark palette, with enough fill to read the barrier
and beacon. Both renderers passed keyboard scoring on all three fixtures.
The browser also completed the authoring transition with reduced motion.

The same Chromium and GPU setup rendered 30 matched theme cases across
desktop WebGL, phone-size WebGL, and phone-size forced Canvas2D. The largest
increase in first observed orb frame was 5.6%. The largest landing frame
p95 increase was 0.6%. All six gameplay p95 measurements stayed within 1%.
Median browser first paint in the phone-size Canvas2D repeat was 44 ms,
compared with 46 ms on the baseline across 22 matched navigations.
The date-stamped evidence directory contains the screenshots and timing
samples. Phone sizing was emulated on the desktop host. The browser tests
used fixtures and made zero provider calls.

Production serves `288f264` at `orbsie.com` on Vercel deployment
`dpl_HthPVTeQDU3YfdcTErqq3yfbsXKh`. Signed-out browser checks passed for
four WebGL themes, two Canvas2D themes, and the theme change on reload.
The public trial endpoint still reports 25 prompts.

The platform plan now documents the gap between a structurally valid game
stream and playable completion, plus the proposed revision-bound geometry
inspection and repair loop.

## Nov 30 editable archives, session links, and generation diagnosis

The world library imports existing Orbsie ZIP exports as new editable local
copies. The reader opens only project data and required baked model files,
checks recognized scene data, provenance, hashes, and bounds, and limits
archive bytes, entry count, and actual inflated output. The project and its
baked bytes become durable in one IndexedDB transaction. Bundled source and
runtime files are ignored. The Chromium round trip used a real downloaded
archive with a catalog texture, browser Boolean model, hierarchy, and an input
rule. A separate browser profile reopened the imported session, won the game
with Space, exported its model, and rejected a corrupt archive without
replacing the open draft. No inference was called.

The workspace URL carries a reversible `session` value with two readable
words and the full project identity. Reload opens the latest saved local
revision or an authorized cloud revision. A public lookup redirects only
promoted releases to their play page. Quick play links carry the same session
alongside the existing content fragment. Private URLs do not disclose
conversation or unpublished scenes to other visitors.

In the sampled 90-minute production log window, three generation requests
ended in scene validation and one reached the output limit. DeepSeek's
`set_game` was rejected at operation 2 because at least one referenced
object was missing or unfinished. An earlier `create_group` was rejected at
operation 3. Those logs could not distinguish an existing ID from the group
limit. A third parser failure predates command-level tracing. Provider,
route, and downloaded diagnostics now carry an allowlisted application
reason and counts of missing or unfinished game references. Explicit retries
receive the relevant ordering instruction. Sponsored generation also instructs
DeepSeek to finish referenced objects and create parent groups first.

Deployment `3358cef` raised both the visitor and per-network daily allowance
to 25, carrying existing usage over. The separate shared inference budget
still applies. The public quota endpoint confirmed 25 before this release.

Production serves `c37af30` at `orbsie.com` from Vercel deployment
`dpl_8X7oUyxrCD8toXaM5o4EaSygeXEu`. The public trial limit is 25, and the
session lookup returned 404 for an unpublished ID. The signed-out Chromium
fixture on production also changed the imported copy, saved the edit under
the same session URL, and confirmed the original kept its material.
Chromium and WebKit round trips and 156 focused tests passed. The checks used
controlled streams. Live DeepSeek improvement and signed-in cloud session
reopening still need dedicated verification.

## Nov 30 static 3D model downloads

Share Orb can download the finished scene or a selected object as a standalone
GLB. It uses the existing procedural geometry and verified baked/catalog
loaders. Local transforms and group ancestry preserve placement, scale, and
rotations. Embedded textures, vertex colors, and catalog provenance travel
with the model. Gameplay uses the existing standalone ZIP. The GLB contains
no conversation, code recipes, or gameplay. Export fails for unbaked or
over-limit geometry instead of publishing placeholders.

The browser fixture `node scripts/verify-model-export.mjs` created a procedural
case nested under a scaled group, a textured catalog mushroom, and a browser
Boolean ring. Chromium and WebKit downloaded the full and selected models with
the original world-space bounds, and the Khronos validator reported zero
errors and warnings for all four files. Both test lanes made zero inference
calls. The live original-asset prompt and editable import round trip remain
open for the full platform milestone.

Production serves `24eeb72` at `orbsie.com` from Vercel deployment
`dpl_2xFF4MhRJsVwAFjbZP34qLm8HyMv`. The signed-out Chromium fixture downloaded
and inspected both models on the public deployment with zero inference calls.
The public free-prompt cap is 10. The focused build and geometry regression
set passed all 54 tests.

## Nov 30 scene validation and local build recovery

A production sponsored DeepSeek Flash request accepted one scene command
before rejecting the next update. The browser showed the Landing Rocket seed
and kept the last committed world. The provider's terminal category and the
size of the error record indicate a command schema rejection. The original
logs did not retain the specific command or validation paths. Parser terminals
and browser diagnostic downloads now keep the bounded operation, recognized
command type, and allowlisted schema issue paths, with the request ID for
correlation. Raw model output, field values and prompts are excluded.

`ORBSIE_AUTHORING_CHECKPOINTS=1` enables the local checkpoint pilot alongside
`ORBSIE_AUTHORING_PLAN=1` for eligible connected streams without cloud journals
or authoring review. Each declared step must pass scope and readiness checks.
Game checkpoints require one declared trace that covers the completed gameplay
requirements and passes on that exact scene. One local transaction saves the
world, history, and remaining plan steps. Chromium verified a synthetic stream
that saves a finished object, rolls back a later provisional object after an
error, reopens the saved project after reload, and finishes through a single
explicit continuation. No inference calls were made. Leave both flags off for
general production traffic until live provider acceptance and playtest coverage.

Production serves `e3dda94` at `orbsie.com` from Vercel deployment
`dpl_3s3MenWT5myWpprpqEgwtPEQijEp`. The staged and public endpoints reported
the 10-prompt cap and grounded progress, with the connected pilots off.
The full test run passed 2,046 tests. Two Blender suites could not complete
because bubblewrap could not create an isolated namespace on this host.

## Nov 30 landing Orbs

The landing canvas selects one of ten procedural themes on each fresh load.
Selection happens before the first draw and remains stable through descent and
renderer fallback. Tabs with session storage skip the last theme on reload.
The desktop Chromium gallery rendered all ten themes and a visible composer.
Two mobile-sized Canvas2D cases and the reload selection passed. The same
production build passed the connected plan and Boolean shape fixture after
entering the editor. See the [gallery](evidence/landing-orb-themes-20261130/gallery.webp)
and [report](evidence/landing-orb-themes-20261130/report.json).

Production serves `093dbc2` at `orbsie.com` from the verified Vercel deployment
`dpl_7zesgjVtPtYeL8BSyTxwa9HaPFuf`. A clean public Chromium tab rendered Desert
Canyons, then Molten Cracks on reload, with the composer visible, zero page
errors, and zero inference calls. The staged and public quota checks reported
the 10-prompt limit. The grounded progress flag is durable on the production
project. Continue staging and promoting verified slices as they are ready.
The working release package came from the tracked production files and build
inputs. A full-checkout archive failed when it retained tests whose helper
scripts were excluded. Keep the connected plan and simulated game pilot gated
pending live quality evidence.

## Nov 30 one-prompt authoring implementation

`ORBSIE_GROUNDED_AUTHORING_PROGRESS=1` enables activity grounded in accepted
scene operations, browser modeling work, and confirmed draws of the exact
entity revision. WebGL uses the workspace camera and framebuffer, and Canvas2D
uses actual painted faces or seed markers. Stop and replacement runs discard
pending progress. `ORBSIE_AUTHORING_PLAN=1` pilots one validated dependency plan
as the first record of an eligible connected provider stream. It shares the
existing request budget and final commit protocol. A plan is advisory and
cannot grant scene mutation or publish authority.

The local production build passed the Boolean model fixture with normal and
reduced motion and forced Canvas2D, plus 15 gameplay checks during a live
synthetic stream while score and play stayed active. The Canvas2D lane
intentionally forced WebGL initialization failure. See the
[browser results](evidence/grounded-authoring-20261130/report.json). Unit and
route fixtures cover stale draws, Stop, plan graph rejection, and early command
delivery before EOF on one provider request. These runs made no inference
requests. The connected browser fixture also passed with a synthetic OpenRouter
connection, showing the validated plan before the first reservation and
finishing the original stream. The game pilot can now run an optional bounded
keyboard trace over the committed scene using the existing rules and physics.
The witness carries a scene digest, bake hashes and bounds, and the observed
outcome. A test proved a real simulated collection and win, and a stationary
control left the same goal unresolved. Native device performance, live complex
plan quality, durable intermediate checkpoints, browser playtest evidence for
generated traces, and broader modeling and game capabilities remain open.

The sponsored DeepSeek route received an output-limit report. The matching
production trace had emitted zero scene commands. The request allowed provider
default reasoning within the 4,096 output-token cap; token-level usage for
that request was not available. Sponsored initial generation now explicitly
disables reasoning, requires parameter support, and prompts for an early
complete core and final commit. An explicit length retry requests a smaller
complete pass. Connected-provider policy and sponsored quotas retain their
existing behavior. The focused integration set passed 86 tests. No live
DeepSeek test was run under the Luna-only rule. Deployment `024b6cc` was
promoted to `orbsie.com` after confirming a 10-prompt limit and renderer-backed
progress on the staged build. The authoring plan pilot remains opt-in.

## Nov 30 sponsored generation migration

Free generation and review can use OpenRouter's pinned DeepSeek V4.1 Flash
1017 with `FREE_GENERATION_PROVIDER=openrouter` and a sensitive inference key.
The Gateway setting remains available for rollback. The visitor allowance and
the per-network daily allowance are 10, carrying over existing usage. The
global inference reservation, token caps, and connected-provider routing still
apply. See [free prompts](free-prompts.md) for operations and verification.

The production build served an enabled 10-prompt allowance locally through the
real OpenRouter key and trial database probes. The development database
concurrency test admitted 10 of 12 requests, rejected a new visitor on the same
network, and passed refund checks. Synthetic route tests exercise both models.
DeepSeek inference quality remains unverified under the Luna-only live test
rule. Type checking, the production build and 161 deterministic tests passed,
plus both tests in the opt-in development database run. Production deployment
`orbsie-4yd091mec-grappeggias-projects.vercel.app` from `e423957` was staged,
verified with Vercel CLI, and promoted to `orbsie.com`. The public `/api/trial`
returned `enabled:true`, `remaining:10`, `limit:10`. The existing key is stored
as a sensitive Vercel variable and has no provider-side spend limit. The app's
shared limits still apply. Production authoring review was verified off.
A fresh Chromium browser showed “10 free prompts” in the public composer with
zero inference requests and zero page errors.

The [one-prompt platform plan](one-prompt-platform-plan.md) proposes grounded
formation updates as the first implementation slice. A streamable plan,
durable playable checkpoints and revision-bound gameplay verification follow
before raising complexity limits. This is a proposal.

## Nov 13 publish-readiness execution (partial; owner gates open)

The remaining local gates ran on the production build with SwiftShader
(`docs/evidence/publish-gates-20261113.md`). Composer continuity passed 11/11
and input feedback passed, but measured 133.3 ms submit-to-DOM and 1105.8 ms to
the next animation frame, both missing the 100 ms goal on this host; the
14-entity render fixture measured 133.3 ms median / 249.9 ms p95 / 366.7 ms p99.
Those numbers are software-rendering evidence and close no performance gate.
Fixing the fixtures surfaced one real defect class: four release scripts still
selected the removed `.building-message` class instead of the current
`.authoring-activity-message .pulse-orb` in-progress indicator, so their
recorded passes could not be reproduced. With the selector corrected, composer
continuity and input feedback pass. `verify-play-during-stream.mjs` initially
failed because it read mid-stream state from IndexedDB, which the app only
writes at `commit_revision`; after moving readiness to a canvas pixel probe and
the material result to the committed project, it passes 15/15 (play before
commit, score 7 during streaming, material reaching the app before EOF with
play and score preserved, then a real ArrowUp win). The September claim was
fixture staleness, not a streaming regression. World navigation passed
only its mobile touch lane; both desktop lanes failed on a marker pixel
threshold and a screenshot timeout.

Locally provable gates were run after the code fixes. `42fcd3a` adds the
synthetic OpenRouter OAuth fixtures passing on the production build
(`docs/evidence/openrouter-oauth-synthetic-20261113/`: UI, draft/cancel recovery
and storage/race paths; no live provider call), the three-mode catalog
comparison with zero external requests
(`docs/evidence/catalog-comparison-20261113/`, SwiftShader, no performance
claim), and the far-world fixture's WebGL lane passing every check including
an isolated standalone player. Harness fixes behind those runs: locator
expectations now use the page's own timeout budget, screenshots allow 60 s
under software rendering, and the exported standalone player gets a separate
browser so a long editor journey cannot exhaust WebGL contexts. The forced
Canvas2D far-world lane still stops on a screenshot timeout on this host and
its report is retained as a failure (`docs/evidence/far-world-browser/
current-20261113/`, status failed) rather than reported as a pass.

`docs/publish-readiness-plan-20261113.md` maps 13 pre-launch blockers, three
launch steps and two post-launch groups against the current brief;
`docs/publish-readiness-status.md` tracks execution per item. Planning inputs
were the full brief and this checkpoint; no deployment, migration or provider
call was made while producing the map.

Free authoring accounting was wrong: a run admits an initial generation plus
three review calls, but the shared daily ceiling reserved only three units, so
a full-length free run could overspend it. `7fc8653` derives both constants from
one import-free module (`src/lib/server/authoring-run-limits.ts`), makes
`trial.ts` accept units up to the derived maximum, exports the pure budget
arithmetic, and adds `tests/authoring-run-accounting.test.ts`. The real
PostgreSQL gate is still unrun: this host has no Postgres or Docker daemon, so
`RUN_AUTHORING_LEDGER_DATABASE_TEST=1` needs an isolated database elsewhere, and
production ledger schema remains unconfirmed.

`4d01008` fixed three environment-bound gates: Blender 5.0.1 now passes the
isolated-job assertions (4.x/5.x accepted after every shape, bounds and material
assertion passed), the hosted-verifier guard test got time for its four
subprocess runs, and the fresh-gameplay movement probe polls to a distance
threshold instead of a fixed 280 ms hold that a loaded machine could starve.
`b58fd2f` repointed evidence JSONs whose only change was the container path
after the repository moved from Disk-Combined-5.5TB to Disk-Combined-8TB.

Local L01 evidence at `b58fd2f`: `npm test` 216 files / 2,018 passed / 30
skipped / 0 failed; `tsc --noEmit` clean; `npm run build` compiled; catalog
verification (11 GLBs, 11 transformed bounds) and the standalone source rebuild
(89 files, no network installs) passed. These are deterministic results only;
no live-provider, account, publication or physical-device evidence was produced.
Production authoring review remains off, the three-review ledger migration is
still unconfirmed in production, and B01/B02/B03/B05/B06/B07/B08/B09/B10/B11/
B12/B13 plus L02/L03 still need owner access, provider consent, hardware or a
production decision.

## Sep 29 release (owner-approved): clean worktree of `c2aee61` deployed with

`vercel deploy --prod` to `https://orbsie-kdakp16wl-grappeggias-projects.vercel.app`,
aliased to `https://orbsie.com`. Smoke: root 200, unauthenticated projects
401, served `player/runtime.js` SHA-256 equals the local build, `/api/config`
reports `authoringReview:false`. `main` pushed to the public GitHub repo
(`422e03b..c2aee61`, fast-forward) after a pickaxe scan of all history for
every local secret value found only non-secret identifiers (GCS bucket,
Vercel team ID, model name, format override).
Post-release regression: fresh OpenRouter flagship on a new disposable dev DB
(`orbsie_diag_20260929_b`) passed creation, mushroom, seven-crystal, Undo,
export and standalone win/reset in exactly three Luna calls; only publication
phases were not run. Evidence: `docs/evidence/provider-e2e/openrouter-flagship-20260929/`.
Review generalization (OpenRouter, 4 calls, strawberry plant prompt,
`authoring-review-strawberry-four-call-20260929`): bounded-incomplete. Two
corrections turned tiny berries hidden under flat green discs into four
readable pointed red strawberries with visible seeds; the final review still
flagged the requested leafy tops as flat caps (a fair finding). Claude's view:
legible fruit, but the plant is a bare pole with arms, not yet delightful.
After adding foliage guidance (leaves, petals and leafy tops from several
thin radiating parts, in both authoring and review), the same strawberry prompt
**passed** in 4 calls (`authoring-review-strawberry-foliage-four-call-20260929`):
leafy pointed tops from creation, two corrections separated overlapping berries
and exposed seeds, and the final review accepted. Claude's check: four distinct
leafy-topped strawberries with seeds; the berry-to-arm attachment is not clearly
visible and the seeds are few and large. Not yet deployed.
Gateway reliability after the foliage change: flagship run 6 passed creation
and mushroom, then the platform edit failed. A one-call replay of that edit with
private capture showed a genuinely malformed NDJSON `set_game` line (the model
closed the last rule and the command but omitted the `]` closing `rules`); per
the framing task this is not silently repaired. Production's format override
targets the old `gateway:openai/gpt-5.6-luna` ID, so Gateway `gpt-6-luna` uses
NDJSON. A local `{"gateway:openai/gpt-6-luna":"json-schema"}` override run failed
on its first call with `set_game` sent before its referenced entities were
reserved ("Unknown game-program entity"), so JSON-schema is not a drop-in fix.
Gateway Luna therefore has occasional model-output failures (about half of
today's flagship attempts after the new-only fix); the in-app Try again is the
recovery. Evidence: `gateway-flagship-20260929-r6/`,
`gateway-flagship-jsonschema-20260929/`; raw streams stay private.
Held despite approval:

- Enabling production review: no record shows `scripts/authoring-run-schema.sql`
  (with the Sep 24 three-review constraint) applied to the production DB, and a
  read-only production DB check was blocked by the session permission
  classifier. The review toggle defaults on, so enabling the flag without the
  ledger would fail initial generation with 503. Owner: run the migration
  (`node --env-file=<production env> scripts/migrate.mjs`) or confirm it, then
  add `ORBSIE_AUTHORING_REVIEW=1` for Production and redeploy.
- Gateway signed-out publication: `verify-free-artifact-publication.mjs` signs
  up a synthetic account and enters a password on production orbsie.com, which
  Claude does not do; the owner can run it against the run-5 export
  (`docs/evidence/provider-e2e/gateway-flagship-20260929-r5/gateway/world.zip`,
  revision 39) with `ORBSIE_FREE_ARTIFACT` and the test-account variables.

Sep 29 (Claude Code session). The Sep 27 guidance run's pre-inference 503 was
reproduced with zero inference: `next start` inherits `VERCEL=1` from
`.env.production.local`, so anonymous admission requires Vercel's forwarded-IP
header. `scripts/start-isolated-review-server.mjs` now reads only a disposable
`orbsie_*` `DATABASE_URL` and forces `VERCEL=0`, loopback auth URL, review and
4,096-token settings (`8ec0844`). The post-reload Edit/Play capture now resumes
the saved world from the landing pill first (`022c9ca`). Full unit suite was
red (21 failures from stale lathe-sentence assertions and route tests missing
the free-provider availability mock); fixed in `cb91926`, now 214 files /
2,009 tests pass with typecheck and production build. Ordinary test runs no
longer rewrite tracked standalone fixture evidence (`794210f`;
`ORBSIE_REFRESH_EVIDENCE=1` refreshes it).

Three bounded OpenRouter `openai/gpt-6-luna` runs (default tier, 4,096 cap, no
retries, zero external requests), same tiny-island pink-mushroom prompt:

1. `authoring-review-guidance-four-call-20260929`: 4 calls, bounded-incomplete.
   New review guidance behaved: it fixed a real 0.17 m cap/stem gap and no
   longer inferred grass or chased hidden instances, but 4 of 5 spot spheres
   stayed buried in the lathe cap. The prompt had lost the lathe profile format.
2. `authoring-review-lathe-surface-four-call-20260929` after `8442634` (profile
   format plus upper-surface height formula in authoring and review): 4 calls,
   bounded-incomplete; three spots visible, but a tiny mushroom with hidden stem
   on a wide island. Edit/Play captures worked.
3. `authoring-review-subject-scale-four-call-20260929` after `d7703de`
   (support only modestly wider than subject, exposed stem): **passed** in 2
   calls, first review accepted. Claude inspected the settled Edit and Play
   captures: legible pink cap on visible pale stem, five pale spots, small
   grass-topped island; the two far spots look slightly raised above the rim.
   The accept path skipped correction, which runs 1-2 exercised.
   Gateway credits read HTTP 200, balance about $19.99 (no inference). The review
   verifier accepts `ORBSIE_PROVIDER=gateway` (`59735d6`). Two bounded Gateway
   Luna runs, same prompt and limits (4 calls each, within the 5-call Gateway cap):
4. `authoring-review-gateway-four-call-20260929`: bounded-incomplete; the
   corrections surfaced five spots, but a wide low cap kept hiding the stem
   through three reviews.
5. `authoring-review-gateway-hidden-support-four-call-20260929` after the
   review instruction gained a hidden-support correction strategy (lengthen
   the support and raise the cap and details together, or narrow the cap):
   **passed** through the full path. Creation rendered a pink blob sunk in the
   island; review 1 moved the buried spots onto the cap, review 2 exposed the
   stem, and the final review accepted. Claude inspected the captures: a clear
   mushroom with visible stem, cap resting on it, five spots, and a small island.
   Gateway three-call flagship attempt (`gateway-flagship-20260929`): creation
   passed with movement during generation, five crystals, portal win and reset;
   the selected tree became a giant pink mushroom (revision 54). The third edit
   (slower middle platform plus two crystals) returned HTTP 200 but the server
   logged `parser-failure` after one command (106 output bytes) and the browser
   rejected operation 2; nothing committed. **Call-limit overrun:** the isolated
   server had review enabled and the harness did not opt out, so creation and the
   mushroom edit each added three review calls: nine Gateway calls against the
   owner's five-per-test limit. `cb0f3f5` now opts out in the UI and aborts any
   review-route request. One separate instrumented Gateway replay of that edit
   against the saved revision-54 project (`diagnose-scene-json.mjs --project`,
   raw SSE private under `~/.cache/orbsie/provider-tests/gateway-flagship-edit3-capture-20260929/`)
   produced six valid commands, so the failure did not reproduce. The review loop
   had also left a 12.6 m mushroom cap covering the game; the subject-sizing rule
   is now scoped to bases created for one subject and forbids enlarging objects to
   fill a shared game island. The failure screenshot is kept privately
   (`~/.cache/orbsie/provider-tests/gateway-flagship-20260929-private/`).
   Gateway flagship reruns with review opted out (3 calls each, no budget
   violations): run 2 and run 3 failed the mushroom/platform edits with
   `command-apply-rejected`. The new opt-in local capture
   (`ORBSIE_PRIVATE_PARSER_CAPTURE_DIR`, `private-generation-capture.ts`) showed
   Luna sending `set_transform {assetPolicy:"new-only"}` for the selected catalog
   tree before its replacement geometry, which the protocol rejects. `73f5ec6`
   defers that premature mark (regression test verified to fail without it). Run
   4 then applied all three edits (revisions 28, 32, 38) and stopped only because
   the story check required the old path-rule ID; Luna had correctly split the
   shared start rule into outer paths (unchanged) and the middle path (4 s to
   8 s), added crystals 6 and 7 and raised the portal goal to 7. `b25338a`
   accepts such a split under strict conditions. Evidence:
   `docs/evidence/provider-e2e/gateway-flagship-20260929-r2..r4/`; failure
   screenshots are private. Occasional single test failures under host load
   average around 50 did not reproduce on rerun.
   **Gateway flagship run 5 passed every requested phase in one continuous
   session** (`docs/evidence/provider-e2e/gateway-flagship-20260929-r5/`):
   exactly three HTTP 200 `openai/gpt-6-luna` calls at the 4,096 cap, no retries
   or budget violations. Creation (revision 28) with movement during generation,
   five crystals, portal win and reset; selected tree to giant pink mushroom
   (32); middle platform slower plus two crystals with a seven-crystal win and
   reset (38); UI Undo to five crystals with win and reset (39); export; and
   standalone gameplay win and reset. The strict journey is incomplete only for
   the signed-out publication phases, which were not requested (publishing is off
   on the isolated server). Claude viewed the mushroom capture: large pink cap at
   the island edge, route, crystals and portal visible.
   After scoping, OpenRouter run `authoring-review-scoped-scale-four-call-20260929`
   passed in 3 calls (one stem/cap gap correction, then accept). Claude's check:
   legible stem, cap and five spots, but the spots are oversized and lined along
   the front rim, and the island reads as a sandy slab with water.
   This is the first live create, render, inspect, targeted revise, final-check
   pass that needed real corrections, on both OpenRouter (accept-first path) and
   Gateway (two-correction path). Single samples; quality still varies by run. Production
   `authoringReview` remains off; nothing deployed. Private images are under
   `~/.cache/orbsie/authoring-review/*-20260929`. The disposable dev-Neon DB
   `orbsie_diag_20260927_39edc5` was dropped after these runs (none remain) and
   the loopback server stopped. Next: Gateway signed-out publication, production
   release of these fixes, GitHub push (all need owner approval), ChatGPT consent
   and physical phones (external).

Sep 27 the review instruction now reassesses the complete current scene on
every pass, uses user-stated constraints rather than inferred exact material
or detail counts, prioritizes the dominant requested form and surface over
minor accents, and preserves intentional walkways and floating details. Its
final verdict treats three visible instances as potentially satisfying an
unspecified "several" while honoring explicit counts and requiring contact
only for details meant to attach. Focused provider-instruction tests passed
(30), along with TypeScript typecheck, Prettier and diff checks. This is
instruction-construction evidence only; no live model call or deployment has
validated the new guidance, and authoring review remains off in production.

Sep 27 one isolated OpenRouter authoring-review test completed the full
four-call budget on source `6256d43`: initial creation and three visual+
structural reviews all returned HTTP 200 with exact `openai/gpt-6-luna`,
default tier, 4,096 output-token caps, and no retry/fallback or external
requests. Creation saved revision 12, the first two reviews returned revise
and applied correction revisions 15 and 17, and the final verdict-only review
still returned revise at revision 17. Reload restored that revision. Astra
inspected the private review images: the pink mushroom and stem are legible,
but a large white rectangular surface dominates the requested tiny island;
three pale spots are clearly visible. The reviewer repeatedly pursued
an additional spot that was hidden on the far side, while the white surface
remained. Its final finding also treated "grassy" as a defining requirement
although the user only requested an island; that material requirement was
inferred, not explicit. Exact post-correction transforms, controlled settled
capture, and
Play view were not retained, so visual acceptance remains unmet. The exact
isolated DB was verified, dropped and confirmed absent, and the server stopped.
Sanitized evidence:
`docs/evidence/provider-e2e/authoring-review-contact-gap-four-call-20260927-r2/report.json`.

Sep 27 production deployment `https://orbsie-poa87eqwm-grappeggias-projects.vercel.app`
completed its Vercel build and was aliased to `https://orbsie.com`. The live
`/api/config` response reports accounts and publishing enabled, hosted ChatGPT
generation enabled, and `authoringReview:false`; the experimental review loop
remains off in production. `/` returned HTTP 200 and the regular Chrome browser
rendered the landing planet using compatibility graphics without a graphics
unavailable dialog. The live `/api/trial` response reports
`enabled:true,remaining:3,limit:3`, so the free-prompt offer is currently
advertised again; no new free-mode inference was spent in this smoke check.
This deployment includes the prompt, safe protocol diagnostics, and truthful
precommit preview wording described below. The isolated review-test server was
stopped, its exact disposable database was dropped after verifying its name
and base host, and its one-file private connection directory was removed.

Sep 27 one live authoring-review run against loopback source `ab3a1a1` used
`openai/gpt-6-luna`, low/default, 4096 output cap, with a three-call maximum and
no retries/fallback. Creation returned HTTP 200 and saved revision 6; the first
visual+structural review returned HTTP 200, verdict revise, and correction
binding revision 8. The verifier blocked the next review request before the
server because the sequence required four-call approval; only two provider
calls were made, and no final review ran. The private first-review finding
cited a 0.03 m separation, but the browser verifier does not retain the
server-to-provider request body, so the numeric value cannot be attributed
directly to `customPartContactObservation`. The post-correction editor capture
appears to show the pink cap touching its pale stem, with five small pale raised
details in a row; it was not captured after a controlled settle delay, and no
player/standalone view or post-correction transform metrics were retained.
Visual quality remains unverified. No external requests or page errors; no
deployment. Raw images/findings remain private. Sanitized report:
`docs/evidence/provider-e2e/authoring-review-contact-gap-20260927/report.json`.

Sep 27 scene review now receives a bounded server-derived custom-part contact
observation for up to three ready, root-level custom multipart entities, with
the selected entity first. It compares Y bounds for the two largest supported
parts by scaled primitive volume after part and entity scale; lathe volume is
estimated from profile frustum segments. Supported zero-rotation pairs report a
rounded nonnegative gap, while parented/rotated or otherwise unsupported cases
are inconclusive. The advisory includes IDs, part indices/shapes, status, and
gap only, does not mutate or reject a scene, and tells review to verify user
intent/image, repair intended attachments, and preserve intentional floating.
Focused tests cover the retained 0.72 m cap/stem gap, touching bounds,
prioritization, the three-entity limit, label omission, and unsupported
transforms. Scene-review plus helper tests pass (36), TypeScript typecheck and
Prettier checks pass. No model call or deployment occurred. Axis-aligned Y bounds
are a limited advisory and zero gap does not prove surface contact.

Sep 27 post-formula mushroom quality run used one fresh Gateway browser
invocation: exactly two `openai/gpt-6-luna` low/default generation requests,
both HTTP 200, with a 4096-token cap, no retry/fallback, and no blocked external
requests. Tiny-island creation, selected-tree edit, revision-9 save, local
recovery, export, standalone readiness, and playback passed; publication was not
requested. The updated structural check passed for six custom parts, including
the pink part material, with no overriding global tint. A separate zero-model
IndexedDB replay reopened revision 9 and captured editor and Play views after
12 and 8 seconds; it made zero generation/external requests and had no page
errors. The cap renders clearly pink. Exact saved transforms put the unit
cylinder stem top at world Y=1.36 m and the lathe cap underside at Y=2.08 m, a
0.72 m gap. The close editor angle masks most of that separation, while the
player view clearly shows a floating cap over the short stem. Several pale
details render, but prominent front domes look oversized rather than like small
scattered spots. Harness structural and playback checks passed; manual visual
acceptance remains not met. No deployment occurred. Sanitized report:
`docs/evidence/provider-e2e/mushroom-contact-post-formula-20260927/report.json`.

Sep 27 one post-diagnostics Gateway mushroom run used two Luna requests, both
HTTP 200, with no retries or fallback. Creation passed and the edited project
was saved at revision 9; the harness then stopped at its pink-material check,
with no protocol diagnostic. The check missed the pink custom cap-part color;
the saved geometry has no global tint, so its teal entity fallback color does
not override that explicit part color. The initial editor capture's cyan/blue
flecked canopy was taken after save, but whether its formation animation had
settled is unknown. A zero-generation local replay reopened revision 9, waited
10 seconds, then captured editor and Play views with zero generation requests,
external requests, or page errors. The pink cap fits both views, but the editor
angle hides most of the stem and the complete joined form is unclear in Play;
the pale details do not read as visible spots. Renderer transforms put the
stem top at world Y=2.42 m and cap underside at Y=2.97 m, leaving a 0.55 m gap,
so they do not contact. Visual acceptance remains unmet. The authoring prompt
now gives the unit-cylinder/lathe contact formulas and retains intentional
floating forms. Mushroom-replacement harness checks now honor global tint over
part colors and admit ready labeled custom multipart geometry with computed
part bounds using the renderer's exact Three.js matrix/Euler transform; a
multi-axis rotated nonuniform-scale fixture checks each resulting dimension.
They report structural/backend status separately from pending manual visual
quality. Focused generation and harness tests plus typecheck pass. The shared
authoring prompt grew by 57 ASCII bytes in every capability and output-format
branch. No model call or deployment occurred. Sanitized report:
`docs/evidence/provider-e2e/mushroom-contact-post-diagnostics-20260927/report.json`.

Sep 27 precommit generation activity now uses preview wording for new objects,
geometry, entity edits, world rules, and atmosphere; the committed final-update
wording is unchanged. A focused stream test holds a selected-object edit open,
checks the preview trace, then closes without commit and verifies scene rollback.
Authoring activity tests pass (13) and TypeScript typecheck passes. No model call
or deployment occurred.

Sep 27 zero-model review of the rejected mushroom edit found the retained
sanitized run record contains only `INVALID_SCENE_PROTOCOL`, operation 3, zero
schema issues, and a null finish reason; it does not preserve enough information
to distinguish event or command parsing, policy enforcement, turn completion,
or command application. The exact cause remains unknown. Generation diagnostics
now include an allowlisted protocol subreason for those failure stages without
exposing error text. The
focused parser/stream suite passes (67 tests) and TypeScript typecheck passes.
This improves future diagnosis only; it does not repair or visually validate
the prior model response.

Sep 27 fresh Gateway mushroom-replacement attempt ran after the local cap was
corrected to 4096. Exactly two generation requests returned HTTP 200 with no
retry, fallback, budget violation, or blocked external request. Tiny-island
creation passed; the selected-object edit was rejected as
`INVALID_SCENE_PROTOCOL` (operation 3), so recovery/export/player never ran.
Inspected seed and failure screenshots show the original tree and an explicit
unapplied-change error. Only the pre-edit island/tree snapshot exists; no
mushroom contact geometry or player framing could be assessed. This is not
visual acceptance evidence. Sanitized result:
`docs/evidence/provider-e2e/mushroom-contact-prompt-20260927-cap4096/report.json`.

Sep 27 mushroom-replacement Gateway run stopped at harness preflight: the app's
`/api/config` reported `generationMaxTokens: 10000`, while this test requires an
exact 4096-token cap. No provider request was sent; creation/edit and visual
inspection did not start, so this run provides no visual acceptance evidence.
That earlier attempt predates the runtime cap correction. Sanitized result:
`docs/evidence/provider-e2e/mushroom-contact-prompt-20260927/report.json`.

Sep 27 shared generation prompt now states that custom-part coordinates compose
through part, entity, and parent transforms, gives a small lathe-profile contact
example, and directs intended attachments to transformed support contact and
camera-visible surfaces. Floating gaps and embedded forms remain valid when
intended. The shared prompt grows by 393 ASCII characters/bytes in every
capability and output-format combination. Prompt-branch and hosted-adapter
coverage passes (40 tests) with TypeScript typecheck. No live model evaluation
ran, and this prompt contract change does not establish visual acceptance.

Sep 27 cloud-save fix release: clean source `c9c7369` deployed as Vercel
`dpl_y9Srao3nYCRBicCQt4DkBKnTHTcr` (READY) and aliased to
`https://orbsie.com`. Owner Chrome main page rendered with compatibility
graphics; public config still has accounts/publishing and hosted ChatGPT flags,
free trial is enabled with one prompt remaining for this test egress, robots
returned 200, and the previously published flagship project remains 200. No
model call or production account write occurred during this release smoke.
The signed-in save fixture passed on the local production build connected to
the same synthetic account/database, not on the deployed alias. Evidence:
`docs/evidence/cloud-save-reload-browser-20260927/deployment.json`.

Sep 27 integration of the cloud-save reload fix: a rebuilt loopback production
app and synthetic signed-in browser context passed local revision 42 reopening
after reload, cloud revision 35 verification, ordinary UI Save HTTP 200, exact
scene/transcript preservation, then a competing cloud update blocked before a
second PUT while the local draft remained unchanged. Zero generation requests
and browser page errors. `npm run build` passed. The first fixture attempt
stopped before Save on an outdated account-button name; the corrected fixture
passed on one fresh synthetic project. The script and sanitized evidence are
`scripts/verify-cloud-save-reload.mjs` and
`docs/evidence/cloud-save-reload-browser-20260927/report.json`. This is a
synthetic-account integration check, not a fresh owner-session provider journey.

Sep 27 cloud-save reload recovery: Save now fetches the owned cloud row just
before writing, verifies its canonical snapshot token, and accepts a prior
base only when an account/project-scoped acknowledgement or the active local
past history proves ancestry. It merges local/cloud transcripts only when one
is a prefix of the other, persists any merged messages locally before one
server-CAS PUT, and retains the local draft with an open-cloud/export path when
proof is missing or the histories diverge. Server conflict checks are
unchanged. Focused helper and project-route coverage passes (15 tests), as does
TypeScript typecheck. At this implementation checkpoint no live model or
browser journey had run; the synthetic signed-in fixture above now covers
reload/reopen/Save and a competing update. Legacy drafts without a receipt can
continue only when active past history proves the cloud revision; redo or
unordered history cannot establish ancestry.

Sep 27 one fresh Gateway BYOK browser journey passed the standard tiny-island
create, selected-object material edit, local recovery, export, and standalone
readiness checks against the loopback production build at
`http://127.0.0.1:3055`. Exactly two `openai/gpt-6-luna` generation requests
returned HTTP 200 with low reasoning, default tier, a 4,096-token ceiling,
and no fallback, retries, budget violations, or blocked external requests.
Standalone playback had zero page errors. The route-guard probe returned its
expected HTTP 400 and is not counted as a model call. The initial launcher
preflight stopped locally before credential read; the corrected harness ran
once. Publication, cloud recovery, and account writes were not requested, so
this result does not address the separate cloud-baseline reload/save 409 gap
documented in `docs/cloud-save-reload-contract.md`. Codex quota was 97%
remaining before the run. Raw evidence remains in the mode-0700 local cache;
the sanitized summary is
`docs/evidence/provider-e2e/gateway-standard-create-edit-20260927/report.json`.

Sep 27 one fresh anonymous production free-mode browser run on
`https://orbsie.com` passed the standard tiny-island create, selected-object
material edit, local recovery, export and standalone readiness checks at
revision 9. It used exactly two `openai/gpt-6-luna` requests (both HTTP 200),
low reasoning, default tier and a 4,096-token ceiling per request, with no
fallback or generation-budget violation. Trial response headers recorded the
allowance moving 3→2→1; no separate final `/api/trial` refresh was performed.
Standalone playback had zero page errors and blocked external requests. No
publication or flagship gameplay traversal was requested; the harness's
flagship journey field remains incomplete outside this run's scope. Codex quota
was 97% remaining before the run. Raw evidence remains in the mode-0700 local
cache; sanitized summary:
`docs/evidence/provider-e2e/free-trial-production-luna-create-edit-20260927/report.json`.

Later Sep 27 funding check: the same private Vercel AI Gateway test key's
read-only `/v1/credits` response now has a positive balance. Production
`https://orbsie.com/api/trial` reports `enabled:true,remaining:3,limit:3` for
a fresh visitor. This removes the prior unfunded-provider availability gate;
it does not yet prove a free-mode generation or complete Gateway create/edit
run. The owner authorized bounded live Gateway tests after funding, using
Luna only and no automatic retries.

Sep 27 the retained OpenRouter flagship revision-42 cloud continuation passed
after one direct CAS-assisted recovery save from the verified revision-35
ancestor. The first browser stopped before UI save/publish because its account
list still held the startup revision-35 row; no publish request was sent. A
separate zero-direct-CAS resume reloaded once, verified the same project and
revision-42 retained snapshot with all five cloud messages, opened that cloud
row in Orbsie, then completed the normal UI cloud save (HTTP 200, revision
42), real Vercel deployment (READY), and signed-out published iframe gameplay.
Five crystals, all three moving/bouncy platform contacts, portal win at score
5, and UI restart to score 0 passed; generation, editor/provider, and external
request counts were zero. The continuation used the retained artifact and
made no new model call; it is separate from the original live authoring browser
session. Its initial incomplete report and successful resume summary are
`docs/evidence/provider-e2e/openrouter-flagship-cas-assisted-publication-20260927/report.json`
and
`docs/evidence/provider-e2e/openrouter-flagship-cas-assisted-zero-write-resume-20260927/report.json`.

Sep 27 fresh OpenRouter flagship live milestone: one corrected preflight and
then exactly three `openai/gpt-6-luna` requests (HTTP 200, low reasoning,
default tier, 4,096 output-token cap, no fallback) created the five-crystal
island, revised a selected tree to a pink mushroom, changed the objective to
seven crystals, and restored five crystals through the UI Undo on the same
project. Browser gameplay passed at creation revision 30, seven-crystal
revision 41, and undo revision 42: movement, all collectibles, three moving
platform and bounce contacts, portal win, and reset. The original journey
stopped at export comparison because two in-memory `assetPolicy: undefined`
fields were omitted by correct JSON export. The harness comparison now uses
the JSON wire shape (`b86b847`, 54 focused tests and typecheck passed). A
zero-model-call replay of the retained revision-42 ZIP then passed standalone
gameplay, five collections, win/reset, no page errors, and no external
requests (`c0e3924`). This replay is separate from the live browser session;
the later cloud-publication continuation validated the retained ZIP and
current player bytes but stopped at cloud save HTTP 409: a read-only account
check found the same project at revision 35 with different snapshot content,
while the retained ZIP is revision 42.
Deployment and signed-out published gameplay were not reached, and the replay
was not retried. Its incomplete sanitized report is
`docs/evidence/provider-e2e/openrouter-flagship-offline-publication-replay-20260927/report.json`.
The earlier committed sanitized summaries are in
`docs/evidence/provider-e2e/openrouter-flagship-continuous-publication-20260927-retry-after-preflight/`;
raw artifacts and account state are mode-0600 files under a mode-0700 local
cache, not in Git. Visual review finds the scene recognizable and playable but
still simple; visual delight needs a separate pass.

Sep 27 read-only external gate check: the private Gateway test key's `/v1/credits`
request returned HTTP 200 with a negative balance; no Gateway inference was
attempted. The production `/api/trial` endpoint still reports
`enabled:false,remaining:0,limit:3`, so free prompts remain unavailable.
Computer use can now inspect the owner's existing Chrome profile: one Orbsie
tab has an OpenRouter-connected completed castle draft, while a separate
`Connect ChatGPT` attempt reached OpenAI's `Sign in to Codex with ChatGPT`
consent page. The owner approved that specific Continue action, but before it
was clicked the tab advanced to a separate Codex CLI device-code challenge.
No code or grant was submitted, and Orbsie still showed ChatGPT disconnected.
The current official
App Server guide still documents a localhost managed browser callback rather
than an Orbsie HTTPS subscription OAuth callback; see
`docs/ai-connection-priority.md`. `adb devices -l` lists no physical Android
device. These checks made zero model calls and did not change account grants.

Sep 27 the fresh publication harness now traverses the validated signed-out
player inside its exact iframe: desktop keyboard focus/input stays in that
frame, gameplay observations must match the current project/revision and five
crystal set, and reports retain win/restart or bounded failure evidence. A
browser-backed replay of the retained revision-42 export passed movement, all
three bounce contacts, five collections, portal win, and UI restart from a
cross-origin iframe served on a second loopback port, with zero external or
editor/provider requests. Ordinary publication still reports deployment READY
without running flagship gameplay. A failed or missing flagship traversal
retains failure evidence, blocks the configured run, and records deployment
READY separately. Missing and stale gameplay bindings are rejected. Focused
tests and typecheck pass; no live provider call or publish was run, so a fresh
provider-created publication journey remains unverified.

Sep 27 corrected mobile-emulated OpenRouter journey passed on the loopback
production build. The fresh `openai/gpt-6-luna` create and selected-object edit
used exactly two HTTP 200 model calls with low reasoning, default tier, and a
4,096 output-token cap per call; there was no retry or fallback. Local recovery,
export, standalone playback, editor reachability, and a real Chromium touch
gesture moving the player 0.64 world units passed at 390×844/DPR 2 with no
horizontal overflow. The initial preflight stopped at HTTP 403 before any
model call because `BETTER_AUTH_URL` did not match the loopback origin; matching
the origin resolved it. The live screenshot lost the touch controls after a
redundant CDP touch-emulation override was detached. A separate zero-model-call
offline replay of the retained export after removing that override confirmed
all five controls stayed visible and in bounds through touch release and
screenshot capture; Right moved the player 1.3116 units, and the screenshot was
visually reviewed. The live and offline results do not establish physical
Android performance, a scored/winning game, cloud publication, or a Gateway or
ChatGPT provider run. Evidence:
`docs/evidence/provider-e2e/openrouter-mobile-create-edit-corrected-20260927/`
and
`docs/evidence/provider-e2e/openrouter-mobile-standalone-offline-recheck-20260927/`.
Harness and focused regression commits: `63ed7e9`, `b272e1a`; live evidence:
`be45390`. Focused tests passed 8/8 after the harness correction.

Sep 27 signed-out Android Chrome acceptance for the published OpenRouter
revision-9 island is now passed for the applicable touch gameplay interaction
(`29fbe7a`). The earlier one-finger camera-drag assertion was invalid for a
published player: `World` intentionally reserves canvas navigation for editing
and exposes separate play controls. The revised harness held Forward for one
second in the Android 15 initialized non-Play AVD clone; before/after gameplay
captures visibly shifted the island and tree, with 67,191 changed pixels
(4.25%). It served the exact revision-9 project and two catalog GLBs; cookies,
provider/generation/editor/external requests, page errors and console errors
were zero. The run used SwiftShader with automatic Canvas2D compatibility
graphics, not physical-device or hardware-WebGL evidence. This small island
has no authored score/win objective, so it does not replace the separate
flagship gameplay acceptance. Evidence:
`docs/evidence/android-openrouter-publication/revision-9-clean-avd-20260927/touch-controls-gameplay-20260927/`.

Sep 27 read-only follow-up in the owner's existing Chrome tab after the earlier
OpenRouter OAuth exchange: Orbsie displayed `OpenRouter · Balanced`, `AI key
added`, `Generation complete. Changes are applied`, and five ready castle,
princess, tree, pine, and garden entities for the retained `princess in a
castle` prompt. A production `/api/generate` observability record at
2026-09-27T17:17:12Z shows an HTTP 200 OpenRouter
`openai/gpt-6-luna` first byte on the deployment then serving Orbsie. The
browser scene was visually recognizable in compatibility graphics. This is
strong evidence that the OAuth-connected browser subsequently generated an
Orb, but the log alone does not attest to the key's issuance source, final
commit, or output-token request cap. It also does not verify a fresh
unmodified OAuth redirect after the callback fix. No new inference ran in this
follow-up; the owner tab was left connected.

Sep 27 free-mode production diagnosis: `AI_GATEWAY_API_KEY_FREE` is configured,
but `https://orbsie.com/api/trial` reports `enabled:false`. Added transition-only,
secret-safe credits-probe diagnostics (`4911d63`); the first production probe
returned HTTP 2xx with a JSON `balance` **string**, which the old numeric-only
parser rejected. Added bounded response-shape diagnostics (`ff9f957`) and a
strict decimal-string balance parser (`9162040`). Each change passed focused
tests and typecheck; the Vercel deployments built and reached READY. The final
production deployment `dpl_DVwpF91bAKLGryVtCtGTGgB8N58W` is aliased to
`https://orbsie.com`; its read-only trial probe logs `nonpositive_balance` and
still returns `enabled:false`. No free or paid model inference ran. Free prompts
require a positive Gateway balance or another authorized funded provider key;
no credit purchase or credential replacement was made. `/v1/credits` remains
undocumented in the inspected official Vercel AI Gateway docs, so this check
must continue to be treated as an availability signal, not proof that a
positive balance guarantees a generation request will succeed.

Sep 27 the OpenRouter markerless callback fix, cancellation draft recovery,
orphan-query cleanup, and blocked-storage message are deployed on production
`https://orbsie.com` as Vercel deployment `dpl_DDSc8qGDaLtC8sLHeZdfQfcTgGKn`
(READY). The local production build passed. Three synthetic Chromium suites
against the promoted production alias passed: OAuth success restored the prompt
and exchanged exactly once, success/cancellation preserved a saved world and
selection with zero cancellation exchanges, and blocked-storage/reload races
scrubbed callbacks without extra exchanges. These suites intercepted OpenRouter
and made zero live provider/model calls. The owner's prior real OAuth consent
returned a markerless code; manually adding the missing marker allowed the
single live code exchange, showed “OpenRouter connected,” selected Balanced
Luna, and restored `princess in a castle`. That live flow preceded this release;
a fresh unmodified live OAuth redirect and OAuth-key inference remain unverified.
The production free trial endpoint still reports `enabled:false`.

Sep 27 OpenRouter OAuth accepts OpenRouter's observed markerless root return
when the same tab still has its pending PKCE transaction. Callback origin,
path, state, and single code-or-error response are validated; the transaction
is consumed once, callback parameters are stripped before exchange, and a
state-matched prompt draft is restored for both success and cancellation.
Markerful callbacks remain supported. Bare `?state=` or `?code=` navigation is
ignored, while a full markerless callback without a pending transaction is
scrubbed without opening a provider error. If pending-transaction storage is
blocked for a markerless callback, the URL is scrubbed and the storage message
appears without exchange. Focused OAuth/draft tests (26), typecheck, and source
formatting pass. Synthetic Chromium success/cancellation checks pass for both
prompt-only and saved-world/selection recovery; bare, orphaned, and blocked-
storage query checks also pass. No provider/model calls were made. Deployed
browser verification remains for root integration.

Sep 27 retry of signed-out Android Chrome validation for OpenRouter project
`d33a530a-1cd8-4943-a7ae-28d11538ad87` revision 9 stopped before Android or
Chrome became available. The separate `droidlm_api35_play_midrange` emulator
exited with status 139 during normal startup after gfxstream initialization and
repeated libunwind bad-FDE diagnostics; ADB remained empty. No workaround or
retry was attempted. Cookie and consent state could not be checked, and no
public page was loaded. This is an emulator startup block, not a publication
result. Evidence: `docs/evidence/android-openrouter-clean-publication-20260927/`.

Sep 27 signed-out Android Chrome validation for OpenRouter project
`d33a530a-1cd8-4943-a7ae-28d11538ad87` revision 9 stopped before navigation.
The existing Android Chrome profile had one cookie for `orbsie.com` and none
for the pinned Vercel origin; Playwright could not create an isolated browser
context, and the Chrome incognito path surfaced a sync-consent screen. The
profile was left intact. No public page, asset, or provider/auth endpoint was
requested; rendered assets, screenshot, and touch response remain unverified
on Android. This is an environment block, not a failed publication result.
Evidence: `docs/evidence/android-openrouter-continuous-publication-20260927/`.

Sep 27 one fresh local-only OpenRouter `openai/gpt-6-luna` creation and
selected-object material edit passed on the loopback production build with low
reasoning, default tier, 4,096 output tokens per call, and exactly two HTTP 200
generation requests (no retry/fallback). Cloud save/reopen, local recovery,
export, and standalone playback passed at revision 9 for project
`d33a530a-1cd8-4943-a7ae-28d11538ad87`. The authenticated production app
published that same cloud revision to the existing Vercel Orb project; the
deployment reached READY at
`https://orb-e1fab578a6fcded5a5e7-r7kfjhhxi-grappeggias-projects.vercel.app`.
Signed-out `https://orbsie.com/o/d33a530a-1cd8-4943-a7ae-28d11538ad87` returned
the exact revision-9 public snapshot and a ready playable canvas with zero
editor/provider requests or page errors. The OpenRouter key remained local.
The initial run guard refused before inference because the server defaulted to
10,000 tokens; restarting with the authorized 4,096 cap made no model call,
then the single bounded provider run passed. Sanitized evidence (report,
preflight, conversation-free project snapshot, publication report, and signed-
out screenshot; source ZIP omitted) is in
`docs/evidence/provider-e2e/openrouter-continuous-publication-20260927/`.

Sep27 one live `orbsie.com` publication of the pinned OpenRouter GPT-6 Luna
revision-42 export passed from a fresh test account. The harness cloned the
source to Orb `pub-free-75a021f2-969d-4a61-8e6a-dbc4a51eeb20`, saved and
published revision 1, verified its signed-out page/browser/snapshot plus exact
referenced catalog asset and license bytes, then changed only `crystal-1`'s
material and saved/published revision 2 to the same Vercel project
`prj_BC1Us91OLtO3hSxwxeeLIfFMKG1W`. The first release remained served while
revision 2 built; final deployment
`https://orb-6d7c4d2b7a0130aecdf4-en8sbxfen-grappeggias-projects.vercel.app`
was READY and the stable `/o/{id}` sharing page linked to it. A separate
signed-out published-player traversal passed on desktop keyboard and 390×844
emulated mobile touch: portal contact before collecting did not win, score
reached 5, portal win appeared, and restart reset score to 0. The browser made
zero inference, external, or mutating requests and recorded no page errors.
This proves publication and gameplay for the saved artifact, not a fresh
provider run through publication or physical-device play. Evidence:
`docs/evidence/publication-flagship-openrouter-gpt6-20260927/`.

Sep 27 the exported-artifact publication harness now accepts a missing
generated-model manifest only when the project references no generated models;
referenced generated models still require valid manifest provenance. The
optional revision-2 republish can target an explicit entity ID and color while
the existing `crystal-accept` / `#ff8f6b` default remains intact. Prepare-only
passed for the pinned OpenRouter GPT-6 Luna ZIP (SHA-256
`7630cb95236386713f84c5fc40559273e37fec18b204ea242c6c8ba8f595978a`, revision
42, 14 entities): no generated uploads, two planned cloud saves, and the
`crystal-1` material change from `#56eaff` to `#ff8f6b`. Focused publication
tests (34) and typecheck pass; no model calls were made.
That prepare-only checkpoint preceded the live publication pass above.

Sep27 Android flagship replay rerun supersedes the partial replay note below.
The exact pinned OpenRouter GPT-6 Luna `world.zip` (SHA-256
`7630cb95236386713f84c5fc40559273e37fec18b204ea242c6c8ba8f595978a`) passed
once on the Android 15/API 35 `droidlm_api35_midrange` emulator with Chrome
124.0.6367.219, forced Canvas2D, and the ZIP's archived runtime served
byte-for-byte unchanged. The touch replay recorded bounce contacts and movement
on all three platforms, collected all five crystals, and won through the portal
at score 5. Tapping “Play again” returned to playing at score 0; the harness
confirmed a fresh gameplay observation newer than the win observation and an
advanced reset lifecycle. Provider calls, external requests, request failures,
and page errors were zero. WebGL and physical-device behavior remain untested.
Evidence: `docs/evidence/android-openrouter-flagship-20260927/fresh-android-api35-touch-replay/`.

Sep27 production alias `https://orbsie.com` was updated to deployment
`DwtS2YspB6NrtzbstLzmQz1UctnA` (source `a1008eb`). A fresh read-only
`/api/trial` response is `{enabled:false,remaining:0,limit:3}`, consistent with
the free provider being unavailable. In the owner's restored Chrome session,
the failed draft `princess in a castle` remains in the prompt field, the old
connection dialog says the free provider could not complete the request, and
the refreshed entry point offers `Connect provider`. The pasted
`sudo python3 .../accelerate-4tb-peer.py --run` line is not an Orbsie error and
does not appear in this repository; the owner was asked for its exact screen
location. Chrome also has a signed-in ChatGPT Pro tab. Clicking Orbsie's
`Connect ChatGPT` reached OpenAI's account-selection and then `Sign in to Codex
with ChatGPT` consent for the owner's account; authorization is awaiting the
owner's specific confirmation, so subscription generation is not yet verified.

Sep27 free trial availability now checks `GET /v1/credits` with only the
configured `AI_GATEWAY_API_KEY_FREE` before `/api/trial` advertises prompts and
before `/api/generate` model preflight or quota admission. Only a successful
response with a finite positive numeric `balance` admits free use. The
server-side check times out at 2.5s and uses 10s per-process cache/single-flight
coalescing; unreadable, zero, negative, and network-failed results fail closed
with `FREE_PROVIDER_UNAVAILABLE`. The existing HTTP402 refund remains as a
race/insufficient-budget fallback. Focused synthetic checks (19 tests),
typecheck, and production build pass; no live model calls. The credits endpoint
and response shape are undocumented, and this balance may not reflect a
key-specific or model-specific budget, so a positive result cannot prevent all
upstream HTTP402 responses.

Sep 25 one fresh loopback OpenRouter flagship run on clean source `21f24cd7ead590579eedccad6dd8e19250c301c1` passed creation (revision 30), keyboard gameplay (five crystals, score 5, portal win, restart), a selected-tree-to-mushroom edit (revision 35; ID `tree-a` remained stable and its label became “Giant Pink Mushroom”), the seven-crystal goal edit (revision 41 and a 7/7 win), undo (revision 42, restoring 5/5), export, and standalone keyboard playback (5/5, score 5, win, restart to score 0). It used `openai/gpt-6-luna`, low reasoning/default tier, local-only credentials, 4,096 output-token cap, and exactly three generation requests (all HTTP 200); quota was 37% before the run, with no retry/fallback, cloud recovery, external requests, or publication. The top-level strict journey acceptance remains `incomplete` only for signed-out publication artifacts and published-win restart, which were not requested. Visual review remains pending. The saved label result supports same-entity identity editing, but this harness report does not preserve a raw command trace to prove the exact wire command. Sanitized report, scene-only screenshots, project snapshots, and export are in `docs/evidence/provider-e2e/openrouter-flagship-set-label-live-20260925/`.

Sep 25 the model command protocol now includes a strict `set_label` update for existing entities with a nonblank label bounded by the entity's 100-character limit. Applying it changes only the label, preserving the stable entity ID, geometry, transforms, behavior, asset policy, game references, and unrelated scene state; store scene updates and client command diagnostics include it. The authoring prompt reserves this command for identity changes and keeps labels unchanged for material- or shape-only edits. Focused protocol, strict-wire, prompt, and diagnostic tests and typecheck pass; no provider calls.

Sep 25 one fresh OpenRouter flagship run on `d600afc87bded70837b2e9a423ee3289382b82e2` passed loopback/model/cap preflights; quota was 37%. It used `openai/gpt-6-luna`, low reasoning/default tier, local-only key scope, 4,096 output cap, and a three-request maximum. Two HTTP 200 generation requests ran without observed retries or fallback: creation at revision 29 (29 commands), then a mushroom edit at revision 32. Creation gameplay passed the keyboard gates with three bounce-platform traversals, five collections, score 5, portal win, and restart to playing with score 0/reset 1. The edit stopped on supported-mushroom semantic evidence: the selected-target assertion passed, but target geometry changed from `tree` to `custom` without supported mushroom kind/label/catalog tag, despite a pink form in the scene crop. The run is failed/incomplete; no platform edit, undo, export, standalone, or publication phase was reached. Sanitized evidence: `docs/evidence/provider-e2e/openrouter-flagship-d600afc-live-20260925/`.

Sep 25 generation guidance now turns a requested portal completion objective into a ready entity with `behavior.type: portal` and an explicit reachable `set_game` collision rule whose win respects any requested collection-progress target. It clarifies that arch geometry or a portal label alone is decorative, while preserving open-ended and explicit no-win requests. This addresses the failed f11ef40 creation evidence; prompt test and typecheck pass, with no provider calls.

Sep 25, fresh OpenRouter flagship run on reviewed source `f11ef40188c5fc9cbd136b9a876a0d1771035c28` passed loopback origin/model/cap preflights using an isolated production build at `127.0.0.1:3051` with the remote database, accounts, and publishing disabled. Quota was 37% before the attempt. The exact `openai/gpt-6-luna` model ran low reasoning/default tier, local-only key scope, 4,096 output cap and three-request maximum; one generation request returned HTTP 200 and saved the creation at revision 28, with no retry/fallback. Keyboard movement was observed while the stream remained open. Story validation then stopped with `Story creation must contain one portal (0 !== 1)`: the saved scene has a ready arch entity named `portal`, but its behavior is `static`; the validator requires one ready entity with `behavior.type: portal` and therefore found zero. No platform traversal/contact, collections, score, portal win, reset, edit, undo, export, or standalone phase was reached. Cloud recovery and publication were disabled. Evidence is in `docs/evidence/provider-e2e/openrouter-flagship-f11ef40-live-20260925/`; the retained scene snapshot removes both conversation messages and normalizes the title, while the screenshot retains only the rendered scene plus the pre-key model-selection view. The original failure/intermediate screenshots containing chat text were omitted/cropped. This is a failed fresh acceptance attempt; no later-phase pass is claimed.

Sep 25 the story validator now accepts a bounce platform with exactly one valid, nondegenerate `move_path` writer activated either at `start` or by an unconditional timer firing within five seconds. It rejects conditional, unsupported, invalid or conflicting paths; timer/path bounds match the runtime limits. The slowdown-edit validator uses the same active-path definition, while keyboard contact, bounce, and movement gates remain unchanged. The exact sanitized rev28 scene (project `1d946bbc-8164-4ccd-9aec-0c8ee3545b8f`, SHA-256 `c2e7a482…cd005dd7`) was served byte-for-byte with two catalog assets verified and no scene mutation. One loopback Chromium keyboard replay using the checked-in player passed: all three bounce platforms satisfied authoritative bounce-contact and >=0.05 m movement gates, all five crystals were collected, the portal won at score 5, and restart returned to playing with score 0/reset 1. Provider/cloud calls, external requests, page/console errors, and request failures were zero. The original report omitted exact platform frame counts and maximum-displacement values; it now records only the gate-proven booleans and marks those exact metrics unavailable. The replay reporter now serializes those bounded metrics for future runs; no second traversal was made. This is a local replay of saved sanitized content, not provider acceptance. Focused timer/slowdown tests and typecheck pass. Evidence: `docs/evidence/provider-e2e/openrouter-flagship-revision28-timer-platform-replay-20260925/`.

Sep 25 one fresh OpenRouter flagship attempt on source `33b72896a27e4975c97d4f63b8867799bfaeb581` used `openai/gpt-6-luna`, low reasoning, default service tier, local-only key scope, 4,096 output cap, and a three-call maximum. Quota was 38% before the run. The isolated production build and loopback origin/model/cap preflights passed. Exactly one generation request returned HTTP 200 with no retry or fallback; cloud recovery and publication were disabled. Creation reached revision 28, then the harness acceptance validator stopped with `Story creation must contain three moving platforms (0 !== 3)`. The saved project has three ready platform geometry entities with bounce behavior, and three nondegenerate `move_path` actions in one condition-free repeating timer rule (`seconds: 4`); the validator counts bounce platforms as moving only with a condition-free `start` path, so it classified zero. This is a validator classification, not evidence the platforms are absent. No gameplay, edit, undo, export, standalone, or publication phase ran; contacts, pickups, score, win, and reset were not measured. The flagship journey remains incomplete, with no pass claimed. Sanitized report and scene evidence are in `docs/evidence/provider-e2e/openrouter-flagship-live-33b7289-20260925/`; its saved project has two conversation messages removed and the prompt-derived title normalized (original SHA-256 `5f17a3a0…1f993ab9`, sanitized SHA-256 `c2e7a482…cd005dd7`). The retained connection screenshot shows the selected model and empty key placeholder; the failure screenshot is cropped to the scene, and the prompt-bearing screenshots are omitted. No API key or raw provider text is retained.

Sep 25 the fresh gameplay driver now keeps the steering stop radius plus a
0.12 m observation buffer inside the platform footprint, and approaches from
low stable non-route ground until within 2.5 m of the safe landing aim before
jumping; 2.5 m leaves about 0.33 m against the ideal 2.83 m travel for the
observed 0.49 m rise (runtime movement/jump/gravity 4/6/15). The pinned
c245b8e report showed the recovery crossing 0.011 m beyond
platform one's front edge and the first jump starting 3.69 m from its center.
No physics, scene, contact criteria, or platform geometry changed.
All 29 focused gameplay tests and typecheck pass. One loopback-only Chromium
keyboard replay of the exact provider-origin revision29 project passed from
the checked-in player runtime: project ID `860b8fd5-d30b-4021-9c12-62b7ab2539f5`,
source and served project hash `d478be5d…747985`, no mutation, two verified
catalog assets, runtime hash `53d7cc3d…9479eb`. The driver observed contact,
bounce, and motion on all three platforms, collected all five crystals,
contacted the portal, won with score 5, then reset to playing with score 0
(reset counter 1). Provider/cloud calls, external requests, page/console errors,
and request failures were zero. This is a local replay of saved provider-origin
content, not a fresh provider acceptance run. Evidence:
`docs/evidence/provider-e2e/openrouter-flagship-live-c245b8e-driver-replay-20260925/`.

Sep 25 one fresh OpenRouter flagship attempt used exact `openai/gpt-6-luna`
with low reasoning/default tier, 4096 output cap, three-call budget, and a
local-only key. The isolated build and loopback origin/model/cap preflights
passed on source `b73564aa`; quota was 38% before the run. The harness made one
generation request (HTTP 200), with no retry, fallback, publication, or cloud
recovery. Creation reached revision 29, then failed fresh gameplay with
`Fresh gameplay could not recover reachable support moving-platform-1 before
retrying moving-platform-2.` Moving-platform-1 recorded one grounded and one
bounce contact frame; platforms 2 and 3 recorded none. No collectibles were
collected, score stayed 0, and there was no win, loss, or reset. Edit/undo/
export did not run. The read-only OpenRouter model catalog preflight found the
exact model; browser telemetry recorded zero blocked external requests.
Sanitized report, scene-only screenshot, and saved project (chat messages
removed) are in
`docs/evidence/provider-e2e/openrouter-flagship-live-nearside-20260925/`.

Sep 25 the fresh gameplay driver now steers toward the nearest point inside a
0.12 m inset of an unparented built-in platform footprint, recomputing from the
live platform position throughout approach and after jump release. Yaw-only
rotation is handled in local X/Z coordinates; nested, pitched, or unsupported
geometry keeps the existing center aim. Contact counters remain the only
landing evidence. Focused gameplay tests pass (27) and typecheck passes.

One loopback-only keyboard replay used the pinned revision29 scene with its
existing clone-only bounce-1 anchor/path lowering (source hash
`a7b89641…05903b47`, served document hash `ee19cde6…d7e4ed3`) and the checked-in
runtime (`53d7cc3d…9479eb`). The target preflights and both local assets passed.
The driver recorded one grounded and one bounce contact on bounce-1, then
failed on bounce-2: the descending crossing bracket was at player Z=-1.676 to
-1.830 while the platform center was Z=-3 (near footprint edge=-2.175); both
samples were outside and contact counters stayed zero. Bounce-3 and collection
were not reached; no pickups, score, win, or reset occurred. Provider, cloud,
and external requests, browser errors, and request failures were zero. This is
a modified-scene diagnostic, not provider acceptance; no setup failure occurred.
Report and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-revision29-nearside-landing-replay-20260925/`.

Sep 25 the fresh gameplay driver now prioritizes collectibles at or above the
last live platform anchor height, then sorts by full 3D distance with original
order as the deterministic tie-break. This preserves high pickups while bounce
height is available without relying on target IDs or horizontal world
direction. One loopback keyboard replay of the path-aware rev29 clone was
inconclusive for this ordering: bounce-1 and bounce-2 each recorded one
grounded and one bounce frame, but bounce-3 recorded none, so the driver never
entered collection; the attempted collectible order is empty. The report keeps
the generic `fresh-gameplay-traversal-incomplete` code, with platform counters
localizing the failure to bounce-3. Score remained 0, with no win or reset. No
provider/cloud/external requests or browser errors occurred. This is not
provider acceptance. Evidence and driver source hashes:
`docs/evidence/provider-e2e/openrouter-flagship-revision29-bounce1-anchor-path-collectible-priority-replay-20260925/`.

Sep 25 generation guidance now asks that a moving platform's entity position
match the first world-space `move_path` point, with both updated together when
changing its start. It also asks collect rules to pair objective-variable
increments with positive `add_score` when HUD collection progress or score is
intended; an explicit no-scoring request takes precedence. The pinned revision29
source had bounce-1's anchor and all three path Y values at 0.7; its clone-only
anchor+path diagnostic observed contacts on all three platforms, collected four
crystals, but left score at 0 because collect rules only incremented `crystals`.
No runtime semantics or validators changed. Evidence:
`docs/evidence/provider-e2e/openrouter-flagship-revision29-bounce1-anchor-path-diagnostic-20260925/`.

Sep 25 one loopback-only Chromium keyboard replay of the pinned revision29
scene used `--clearance-path-diagnostic`, a clone-only mutation that changed
`bounce-1.position[1]` and all three Y values in its sole `move_path` from 0.7
to 0.4. The provider-origin source hash remains
`a7b89641…05903b47`; the served clone hash is
`ee19cde6…d7e4ed3`, and the report lists each changed JSON path. Runtime
telemetry observed bounce-1 at Y=0.4. All three platforms recorded one
grounded and one bounce contact frame; the route collected four of five
crystals, score remained 0, and there was no portal win or reset. The bounded
traversal therefore failed; this diagnostic does not establish provider
acceptance. Provider, cloud, and external requests, page/console errors, and
request failures were zero. Report and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-revision29-bounce1-anchor-path-diagnostic-20260925/`.

Sep 25 one loopback-only bounce-one clearance diagnostic (`--revision29
--clearance-diagnostic`) used the pinned revision29 project
(`a7b89641…05903b47`) and an in-memory clone changing only
`bounce-1.position[1]` from 0.7 to 0.4. The source hash stayed unchanged; the
served `/project.json` hash was `c495bfac…7b036ad`. Chromium loaded revision29
in WebGL and recorded 0.64 m of keyboard movement, but no bounce-one contact
across three attempts; score stayed 0, with no win or reset. The highest player
center was 1.480 m. The unchanged `move_path` starts at `[0,0.7,0]` and all its
Y points are 0.7; runtime telemetry likewise observed the platform at Y=0.7.
Thus the path overrode the anchor-only diagnostic, which did not test the
lowered support plane; route versus driver uncertainty remains. Provider,
cloud, and external requests, page errors, console errors, and request failures
were zero. Report and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-revision29-bounce1-clearance-diagnostic-20260925/`.
The path-overrides-anchor interpretation was added from captured telemetry and
the saved move_path after the run; the browser was not rerun.

Sep 25 bounded platform-clearance advisory: the server derives one direct
ground-jump estimate to the nearest ready, root-level, unrotated built-in
traversal platform (`bounce` or `move`), excluding static ground/island
support. It compares authored base positions and estimates vertical clearance
only; horizontal motion, steering, and actual contact are not modeled. It
reuses the gameplay contact surface and physics constants; missing or
unsupported transforms and vertical platform motion return a skipped,
inconclusive result. The saved revision29 scene selects `bounce-1`, with an
ideal apex of 1.62 m, landing center 1.64 m, and signed clearance -0.02 m.
This is only a vertical advisory: it neither rejects nor mutates a scene, and
review instructions require checking alternate supports and routes. The same
bounded observation is included in API and hosted review inputs, and generation
guidance asks for a 0.2 m direct-jump margin. For the default ground-center
Y=0.42 and scaleY=1, the safe landing-center limit is 1.42 m and the platform
anchor limit is y<=0.48 m. The player source snapshot and runtime bundle were
regenerated with `scripts/build-player.mjs`; a second run produced identical
hashes with esbuild 0.28.2 (`runtime.js` 53d7cc3d…, `source.json`
863e3ae4…). The previous source snapshot contained a different
`src/lib/gameplay.ts`; the broad runtime diff is reproducible minifier
identifier renumbering after that source change, not toolchain drift.
Simulation thresholds remain unchanged. Five focused suites pass (90 tests)
and typecheck passes. No provider/model call ran.

Sep 25 OpenRouter GPT-6 Luna flagship live attempt on clean source
`13921945204565298c9385ed748776a15c8f8144`: origin, exact-model, and 4,096
cap preflights passed; reasoning was low, tier default, key scope local-only,
generation budget three, and cloud/publication disabled. Exactly one generation
request returned HTTP 200 and completed normally. Creation passed at revision
29 with 13 ready entities (five collectibles, three bounce platforms, one
portal, four static objects), eight game rules, and three movement paths. The
immediate creation-gameplay gate then failed on bounce-three after 62
observations: score, contacts, and collections remained zero; no win or reset
occurred. No edit, undo, export, standalone, cloud, or publication phase ran;
there was no retry or fallback. The sanitized report, project, and screenshots
are in `docs/evidence/provider-e2e/openrouter-flagship-gpt6-luna-live-20260925-recheck/`.
The saved project has chat messages stripped while keeping its scene, game,
entities, and revision; its SHA-256 is
`a7b8964167a6df97e1154124be5eb4f02a5ce8669ed6a0d048a8ae7405903b47`.

The saved project's player spawn is `[0,0,5]`. Bounce-platform centers/scales
are bounce-one `[0,0.7,0]` / `[1.5,1,1.5]`, bounce-two `[0,1.5,-3]` /
`[1.5,1,1.5]`, and bounce-three `[0,2.3,-6]` / `[1.5,1,1.5]`; their paths
keep Y/Z fixed and use X waypoints `[0,1,0]`, `[0,-1,0]`, and `[0,1,0]`.
`storyPlatforms()` sorts by X then Z ascending,
so this equal-X layout made the harness try bounce-three first, then bounce-two,
then bounce-one, despite the spawn being nearest bounce-one. Telemetry records
three bounce-three attempts, all with zero grounded/bounce contacts; their apex
Y values were 1.428, 1.428, and 1.476 while the platform center was Y=2.3.
From the spawn Z=5, the platforms are respectively 5 m, 8 m, and 11 m away on
the horizontal Z axis.
The surface-crossing pair is null, so no exact crossing position is claimed.
That run exposed a driver target-order mismatch; bounce-one/two traversal and a
full create/edit journey were untested. It did not establish a physics cause.

Sep 25 offline route-order repair: `storyPlatforms()` now walks from the saved
game spawn to the nearest remaining platform, then repeats from each selected
platform; exact distance ties use stable entity IDs. It has no world-axis
assumption. A focused regression over the saved revision29 project, an edited
and undo snapshot, and a rotated scene with reversed platform IDs confirms the
same middle-platform identity (`bounce-2` in the original scene). Syntax,
focused test, typecheck, and diff checks pass.

One loopback-only keyboard replay used that exact revision29 project
(`a7b89641…05903b47`) and the checked-in player runtime (`d70d5d1f…df967619`);
the production validator selected bounce-1, bounce-2, bounce-3. The local
project/runtime/asset preflights passed; browser readiness matched project and
revision, with no external requests, page errors, console errors, request
failures, provider calls, or cloud calls. Traversal still failed on bounce-1
after three jump attempts and 62 observations, with no platform/bounce contact,
collection, score, win, or reset. The third apex was `(0.709, 1.476, 0.007)`;
the moving platform was `(0.485, 0.700, 0)`. The player was inside the estimated
X/Z footprint, but its center stayed 0.164 m below the estimated platform-top
center height (1.640 m); contact counters remained zero and no surface crossing
was recorded. This supports a vertical-clearance shortfall in this bounded
traversal, not proof that every approach is unreachable. Bounce-2/3 and all
objectives remain untested. The initial local asset-count preflight failure
(revision29 has two references, not the revision31 fixture's three) is kept
separately from gameplay in `pre-browser-setup-failure.json`. Report,
diagnostic, and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-revision29-route-replay-20260925/`.
The source physics constants provide a tighter bound: `src/lib/gameplay.ts`
sets ground center 0.42, jump speed 6, gravity 15, and player half-height 0.42.
The ideal rise is 1.20 m, so the ideal center apex is 1.62 m; the procedural
platform top rule puts bounce-1's landing center at 0.7 + 0.52 + 0.42 = 1.64 m.
That makes a direct ground jump 0.02 m short even at the ideal apex. This is a
source-grounded reachability inference, not contact evidence; the actual replay
apex was 1.476 m with contact counters still zero.

Sep 25 stream-budget prevention: generation prompts now explicitly reserve the
final model-authored command for `commit_revision` and prioritize a minimal
complete scene over optional decoration when output space is tight. Server
semantics remain unchanged: clean EOF after a normal `stop` without the model's
commit still fails as `clean-eof-without-commit`; no commit is synthesized and
no retry is started. Focused tests assert both the prompt instruction and the
structured clean-stop failure. This is prospective prevention only; no live
model call ran, and it does not establish that the earlier provider stream
would have followed the instruction. See the sanitized one-call failure at
`docs/evidence/provider-e2e/openrouter-flagship-gpt6-luna-live-20260925/`.

Sep 25 fresh OpenRouter GPT-6 Luna flagship attempt on source commit
`cb0e3d44ea9f40038b4820bac5d6031f7138f36d`: the isolated loopback server,
matching-origin probe, 4,096-token cap, and exact `openai/gpt-6-luna` catalog
preflight passed. The standard-tier harness was bounded to three calls but
stopped on its first creation request: HTTP 200 returned
`INVALID_SCENE_PROTOCOL` (operation 30, finish reason `stop`), the seed was
observed, and zero operations were committed. The UI reported that the model
stopped before finishing the scene update. No retry or fallback occurred, and
gameplay, edits, undo, export, standalone playback, cloud recovery, and
publication did not run. No project artifact was created. Sanitized report and
three credential-free screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-gpt6-luna-live-20260925/`.
The initial Turbopack symlink-root startup failure happened before preflights
and consumed no provider/model call; it is separately recorded as
`setup-failure.json`, not gameplay evidence.

Sep 25 portal-arrival replay: the fresh gameplay driver now treats portal
proximity as a settle point and continues steering toward its center until the
existing authoritative predicate sees portal contact, a win, and every expected
score ID; the 240-step bound and collectible behavior are unchanged. A focused
predicate test rejects near/no-contact and accepts contact with the full score;
syntax, that test, and typecheck pass. One loopback standalone replay of the
same saved revision 31 and checked-in runtime passed: it recorded portal contact,
all five crystals (score 5), `won`, then Restart returned to `playing` at score 0
with reset 1. Provider/cloud/external requests, page errors, console errors, and
request failures were zero. Evidence and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-portal-arrival-20260925/`.

Sep 25 looped-path replay: `move_path` with `loop:true` now spends the same
duration across each listed segment plus a virtual last-to-first segment when
the path is open; explicitly closed and non-looping paths keep their prior
timing. Focused game-program/runtime integration tests (19) and typecheck pass,
and the checked-in player bundle/source were rebuilt. One exact loopback replay
of saved project revision 31 (project SHA `b6bfb722…1e09`) used player runtime
SHA `d70d5d1f…7619`, with zero provider/cloud/external requests or page, console,
and request errors. Authoritative platform and bounce counters each incremented
on bounce-one, bounce-two, and bounce-three. At bounce-three contact (8,131 ms),
player center was `(-0.533, 2.100, -3.561)` and platform center
`(-0.580, 1.550, -3.600)`; counters changed 0→1. The estimated crossing-pair
field was null because the contact sample landed exactly at the estimated top
plane. All five crystals were collected (score 5); the run remained `playing`,
with no portal win or reset, so the traversal report remains failed and makes
no full-game pass claim. Evidence and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-loop-closure-20260925/`.

Sep 25 surface-crossing replay: one bounded keyboard traversal of saved project
revision 31 now recorded a compact pair bracketing bounce-three's estimated
top plane (y=2.10). At 8,222 ms the player was `(0.661, 2.206, -3.576)` and
the platform `(-0.592, 1.550, -3.600)`; at 8,266 ms the player was
`(0.507, 1.982, -3.621)` and the platform `(-0.580, 1.550, -3.600)`. Both
frames were outside the estimated X footprint (half-width 0.6325) but inside
its Z footprint; platform and bounce contact counters stayed 0 across the
pair. This brackets the crossing but does not claim an exact interpolated
contact position or authoritative collision; the run remains failed with only
crystal-five collected. No external/provider/cloud requests or page/console/
request errors occurred. Sanitized pair and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-surface-crossing-20260925/`.

Sep 25 expanded-sample replay: fresh loopback traversal of the same saved
revision-31 OpenRouter project, with per-attempt jump telemetry now retaining
the first four plus latest eight frames (12 maximum). WebGL loaded and all
local runtime/project/model requests returned 200; provider/cloud/external
requests and page/console/request errors were zero. Bounce-three still had no
contact or bounce. Its apex was `(0.591, 3.110, -2.640)` at 8,170 ms. The first
retained descending sample was at 9,491 ms: player `(-0.366, 1.485, -3.615)`,
platform `(-0.370, 1.550, -3.600)`. The estimated player-center landing plane is
y=2.10, so this frame was already 0.615 below it; the exact crossing position
falls in the gap between retained frames. Score remained 1 (crystal-five), with
no portal win or reset; the report stays failed and does not establish whether
the route or driver caused the miss. Evidence:
`docs/evidence/provider-e2e/openrouter-flagship-current-runtime-samples-20260925/`.

Sep 25 exact saved OpenRouter creation replay: pinned revision 31
(`b6bfb722…1e09`) against checked-in player runtime (`runtime.js`
`4767933f…1179`) in a loopback-only static page. The first setup response
incorrectly served `/` as a download; that failure and blank screenshot are
preserved separately and are not gameplay evidence. After `/` and `/runtime.js`
content-type preflights passed, one real keyboard traversal loaded the exact
project in WebGL with no external/provider/cloud requests, page errors, or
missing assets. The player moved 0.64 m, collected crystal-five (score 1), and
recorded contact/bounce on bounce-one and bounce-two. Bounce-three moved 0.98 m
but recorded no grounded/bounce frames or contact; no portal win or reset was
observed. The run remains failed and leaves authored-route versus driver
uncertainty unresolved. Sanitized telemetry and screenshots:
`docs/evidence/provider-e2e/openrouter-flagship-current-runtime-replay-20260925/`.

Sep 25 fresh OpenRouter GPT-6 Luna flagship browser attempt: source commit
`47ea2e68e3da565504838eb6526df8ded915d6fc` was served from an isolated
loopback Next dev server at `127.0.0.1:3057` with the 4,096-token cap and
publishing/accounts disabled. The exact-model, origin and cap preflights passed.
One provider request completed with HTTP 200 and committed the island creation
(31 operations); no retry or fallback occurred. Fresh gameplay registered
movement during generation, but the bounded run could not contact moving
platform `bounce-three`. It stopped before the mushroom and seven-crystal edits,
undo, export or standalone playback. Publication/cloud were not requested. The
optimized build compiled but stopped at existing TypeScript errors in
`tests/android-adb-reverse.test.ts`; the live attempt used the current-source
dev server. Sanitized mode-0600 evidence is in
`docs/evidence/provider-e2e/openrouter-flagship-current-20260925/`.

Sep 25 failure-reporting repair: fresh creation, goal-7 and undo traversal
exceptions now mark both the gameplay phase and flagship story failed, retaining
bounded allowlisted evidence bound to the attempted project revision, including
the last three sanitized platform-jump attempts. Initial capture kept at most
eight samples each; it now keeps the first four plus latest eight (12 maximum).
The top-level sanitized error remains intact. A deterministic focused test
covers failure status, revision binding, nested evidence bounds and omission of
provider text; the historical OpenRouter report above remains unchanged. No
model call ran.

Sep 25 OpenRouter Android publication check: the exact URL pinned by
`docs/evidence/provider-artifact-publication-openrouter-current-20260925/report.json`
passed one signed-out Android 15/API 35 midrange AVD Chrome touch run in
automatic renderer mode. WebGL2 was available and reported SwiftShader; the
active visible game view used its successful 2D context and `.software-world`
path, selected automatically without blocking WebGL. Right scored 7, Restart
reset, Forward won, and Left lost after Restart. Screenshots visibly show the
scene and both end states. The request log has zero generation/external
requests; provider calls, cookies, page errors, and console errors were zero.
No login, terms, or Chrome privacy choice was accepted. This is emulator
evidence, not physical-device certification. See
`docs/evidence/android-openrouter-publication/current-runtime-20260925/`.

Sep 25 OpenRouter-origin current-runtime publication: one live isolated
publication of the retained `openai/gpt-5.6-luna` input-game ZIP passed. The
production save/readback, two generated-model uploads, Vercel deployment,
public project/model/runtime hash checks, and signed-out desktop keyboard plus
portrait/landscape touch-emulated score, win, loss, and Restart checks passed
with zero provider, external, or page-error requests. Screenshots were visually
reviewed; this simple input-game fixture is functional evidence, not the
flagship visual-quality bar. The source ZIP is older provider-origin data, so
this does not prove fresh GPT-6 OpenRouter generation or physical Android play.
Evidence: `docs/evidence/provider-artifact-publication-openrouter-current-20260925/`.

Sep 25 provider artifact publication handoff: `verify-provider-artifact-publication.mjs`
now selects either the pinned Gateway or OpenRouter input-game ZIP through
`ORBSIE_PUBLICATION_SOURCE` (Gateway default). ZIP, project JSON, and canonical
project/model digests are pinned per source; source identity is carried through
reports and private credential metadata. The OpenRouter source preserves the
same two entities and three input rules, with only its schema-valid omitted
optional rotations and mushroom tint allowed. Offline preflights and five
focused checks pass for both presets, tampered ZIPs, wrong-source selection,
and the legacy Gateway API. The retained OpenRouter ZIP came from
`openai/gpt-5.6-luna`; it is provider-origin evidence, not a fresh GPT-6
create/edit or complete provider E2E. No live publication, account creation,
or model call was run; current-runtime publication remains for Astra.

Sep 25 standalone flagship gameplay handoff: the provider harness now binds
standalone traversal to the exported project's exact ID and undo revision and
records input, contacts/collections, portal win, runtime hash and UI reset in
`report.standaloneGameplay`. The deterministic current-runtime ZIP fixture keeps
the revision-41 project/assets from the older Gateway archive but replaces its
runtime and worker bundles with checked-in `public/player` assets; the source ZIP
is unchanged and is not treated as current. Real keyboard movement/jump reached
the page with zero external/editor/provider requests, but the bounded route could
not contact `platform-1`; the report remains failed/incomplete, with no claimed
collection, win or restart. Evidence:
`docs/evidence/provider-e2e/standalone-current-runtime-gameplay-fixture/`.
The fixture does not establish fresh live-provider publication gameplay.

Sep 25 Android published-player touch follow-up: the same immutable OpenRouter
Vercel URL loaded directly in Chrome 124 on the Android 15/API 35 midrange AVD.
The score and controls appeared, but the game canvas stayed visually blank
through a right hold and Jump tap; Score remained 0. Restart produced no visible
change, so its reset effect is unverified. No in-game compatibility switch was
visible. Combined touch, score increase and portal win/loss were not verified.
The emulator log reported its host OpenGL backend as SwiftShader/software after
a GPU warning; the published page's canvas context type was not established, so
the blank canvas is not attributed to an Orbsie renderer path.
The same URL showed a visible scene in the earlier ADB smoke, so this blank
capture is not a deterministic product failure. `b34dad2` was the checkout at
the earlier test, not verified provenance of the immutable published artifact.
This was not a fresh current-runtime publication. No login, consent, terms
acceptance or model call occurred. See
`docs/evidence/android-published-touch-20260925/`.

Sep 25 fresh Android distance diagnosis: a 120-entity readiness-only run passed
at 100 m, while two 120-entity runs at 5000 m lost the page before
`fixture.ready()`. Diagnostic 1-entity runs varied by boot: at 5000 m the page
reached `fixture.ready()` before closing during its first state sample; at 100 m
navigation aborted before DOMContentLoaded. ActivityManager and retained process
exit records identify Chrome sandbox child exits, including one marked
`ISOLATED NOT NEEDED`; none proves that a child exit caused the page closure or
that OOM occurred. The different failure stages across distances make a
distance-only root cause unproven. No travel cycle or frame/heap acceptance was
obtained, and normal 120/160 acceptance is unchanged. See
`docs/evidence/android-growing-world-runtime/diagnostic-distance-comparison-20260925.md`
and the linked per-run reports.
Gateway credits read-only GET still returned HTTP 200 and balance
`-0.00456495`; no paid Gateway inference ran. Computer use currently reports
zero browser surfaces, so signed-in ChatGPT acceptance remains unavailable.

Sep 25 Android browser recovery: Chrome 124 on the existing Android 15
midrange emulator loaded the signed-out published OpenRouter Orb after a second
URL intent; the first showed Chrome Enhanced ad privacy onboarding, with no
consent choice selected. ADB screenshots show the playable portrait screen,
right-control movement, Restart returning the player to start, and controls
visible in landscape. Score, win/loss, jump, simultaneous touch, renderer and
performance were not checked. Evidence:
`docs/evidence/android-adb-openrouter-public-20260925/`.

After the initial existing-AVD static-control run hit an occupied ADB reverse
port, `7bb8407` added bounded collision-only retries (3 focused tests passed;
Astra reviewed the diff). On the same existing emulator, the next static HTML
control run passed CDP, HTTP 200, DOMContentLoaded, screenshot and cleanup.
A subsequent 40-entity/100 m SoftwareWorld readiness diagnostic also passed
with zero WebGL context attempts. This changes the prior fresh-AVD failure
interpretation: the browser can load the fixture in a warmed session, but the
cause of the fresh-session child deaths remains unknown. Neither run establishes
120/160-entity traversal, frame-time or memory acceptance. Evidence:
`docs/evidence/android-growing-world-runtime/static-control-2026-09-25T06-01-57-966Z/`,
`docs/evidence/android-growing-world-runtime/static-control-2026-09-25T06-09-40-851Z/`,
`docs/evidence/android-growing-world-runtime/40-entity-distance-100-readiness-2026-09-25T06-11-08-575Z/`.

Sep 25 Android 16 alternate-emulator control attempt: the existing static
control harness was run once on `droidlm_api36_latest` (Android 16, Chrome 133,
emulator memory capped at 3 GiB). The owned AVD booted, but Chrome's DevTools
`/json/version` endpoint did not become ready within 30 seconds. CDP attachment,
page creation and navigation never occurred; filtered logcat had zero Chrome
failure lines, and Chrome main/sandbox processes remained present. The worker's
earlier control-failure template incorrectly claimed endpoint readiness; Astra
corrected that conditional for future runs and retained the original wording
in the report's `reviewCorrection` field. This alternate emulator also yields
no application or growing-world acceptance. Node syntax, Prettier, JSON and
diff checks passed; owned ADB mappings/emulator were removed. Evidence:
`docs/evidence/android-growing-world-runtime/static-control-2026-09-25T05-52-01-470Z/`.

Sep 25 Android static-control diagnostic: source/evidence `9ea2ac5` adds a
separate no-bundle, no-renderer static HTML mode to the same owned AVD/ADB/CDP
harness. One fresh Android 15/Chrome 124 run reached Chrome's `/json/version`
endpoint, but Playwright `connectOverCDP` timed out after the WebSocket
connected. No page object or navigation was created (zero control attempts).
Filtered logcat had zero Chrome failure lines and main/sandbox processes were
still listed; the cause of CDP attachment timeout is unknown. This run cannot
establish whether plain HTML navigation works, and does not prove an app
regression or explain earlier fixture child deaths. Astra reviewed the diff and
report; syntax/format/diff/JSON checks passed, no retry occurred, and owned
emulator/ADB resources were removed. Evidence:
`docs/evidence/android-growing-world-runtime/static-control-2026-09-25T05-43-30-085Z/`.

Sep 25 Android growing-world low-count diagnosis: `aa00c71` adds a
diagnostic-only 1..119 entity count to the Android SoftwareWorld harness;
normal 120/160 acceptance fixtures are unchanged. Fresh owned Android 15 /
Chrome 124 runs at 100 m both lost the page before scene readiness. The
one-entity run aborted navigation before DOMContentLoaded and its filtered
logcat showed two sandboxed Chrome child deaths. The 40-entity run loaded the
page and unchanged 4,395,147-byte bundle, then lost the page during readiness;
filtered logcat showed one sandboxed child death. Chrome's main process
remained. This weakens an entity-count-only explanation but does not identify
the crash cause or prove OOM. No travel, frame, heap or readiness acceptance
was obtained. Astra reviewed the diff and reports; syntax/format/diff and
report-consistency checks passed. Owned emulator/ADB mappings were removed;
`adb devices -l` is empty. Evidence:
`docs/evidence/android-growing-world-runtime/diagnostic-count-comparison-20260925.md`
and its two linked reports.

Sep 24 ChatGPT connection feasibility recheck: official OpenAI documentation
now describes Sign in with ChatGPT for participating partners, but the identity
flow shares only name/email/profile picture; additional access requires separate
permission. It does not document Orbsie partner registration or subscription
inference entitlement. Codex workload identity federation is beta for managed
ChatGPT workspaces, not a consumer browser OAuth callback. The browser-only
OAuth/subscription requirement remains open; no login or inference was attempted.
See `docs/ai-connection-priority.md` for source links. The current computer-use
inventory exposes no browser tabs, and read-only Gateway credit remains
negative (`-0.00456495`), so those live acceptance runs did not start.

Sep 25 WebGL navigation fixture closure: source/evidence `fcb1f84` uses a
stationary platform at the same 12 km saved group/entity position for a
focused production WebGL SwiftShader run. The original animated crystal
made pixel-centroid overlay checks invalid: WebGL bobs and spins crystals in
edit mode. Astra checked the static screenshot, calibrated its mint/ground
pixel signature offline, and reviewed the final report. Zoom buttons
(600→480→600%), pan (70 px marker movement), wheel (600→453%), heading
reset (28°→0° with zoom retained), and both chat/control overlay drags (0 px
shift) passed. The selected entity ID and group/entity positions remained
exact; there were zero provider calls, page/console errors, external origins
or unexpected API paths. The direct `north_reset` state test passed 20/20 in
its focused suite, establishing target/distance preservation; browser
screenshots alone do not directly expose world target. Earlier partial runs
are retained as diagnostic evidence. This closes the desktop WebGL fixture
navigation checks, not native-GPU, physical multi-touch or full unbounded
world acceptance. Evidence: `docs/evidence/world-navigation-browser/`.

Sep 25 mobile navigation overlay release: source `9dafeea` confines the
compatibility advisory and saved-state toast to a left column in portrait and
places the short-landscape navigation controls in a left rail with notices
above the chat sheet. A deterministic no-model-call production-build fixture
passed non-overlap, viewport bounds, dismissibility, saved entity/selection and
zero unexpected request/error checks at 390×844, 390×640 and 844×390. Vercel
deployment `dpl_4kJ822fSm7AbChCFg3BhZ1tx7BnQ` is Ready and aliased to
`https://orbsie.com/`; the same three checks passed against the served site
after release. Evidence: `docs/evidence/mobile-navigation-overlays/`. This is
Chromium touch emulation on the Canvas2D path, not physical mobile or native
GPU certification. The published player was outside the CSS selectors.

Sep 25 production navigation fixture: source/evidence `03929eb` exercises a
12 km grouped marker through deterministic intercepted generation with zero
provider calls. Desktop Canvas2D passed zoom buttons, mouse pan/wheel, compass
north reset preserving zoom/location, overlay isolation, and stable saved
selection/position. Mobile-sized Canvas2D passed touch drag, CDP pinch,
overlay isolation and saved-state checks. WebGL SwiftShader passed zoom
buttons, pan and wheel; its marker signature fell below the harness's
100-pixel post-wheel threshold, so later WebGL compass/overlay assertions
were not reached. Astra inspected the retained screenshots and found mobile
advisory/toast overlap with navigation; the later release above corrects it.
Evidence: `docs/evidence/world-navigation-browser/`. This is partial browser
acceptance, not physical multi-touch, provider or full unbounded-world
validation.

Sep 25 Android growing-world diagnostic: source/evidence `aa2530c` adds a
reproducible Android 15/API 35 midrange-emulator Chrome 124 SoftwareWorld
fixture harness with owned ADB/CDP/emulator cleanup, touch-travel and
frame/heap collection when the page reaches readiness. Four bounded attempts
all failed before scene readiness: 160 entities at 5,000 m, 120 at 5,000 m,
120 at 100 m, and 120 at 100 m with CDP Performance enabled only after
readiness. The instrumented 120-entity baselines loaded the 4.39 MB fixture
before Chrome closed the tab; the last attempt closed during navigation. One
filtered ActivityManager log
confirms a Chrome sandboxed child process died while Chrome's main process
remained. It does not establish why it died or prove OOM. No travel cycles,
screenshots, frame percentiles or heap samples were collected, so Android
growing-world acceptance remains open. All attempts used zero model calls and
external requests; syntax, Prettier and diff checks pass; owned ADB mappings
and emulator were removed. Evidence:
`docs/evidence/android-growing-world-runtime/`. This is separate from prior
passing Android published-game checks and does not establish an app-wide
mobile regression.

Sep 25 growing-world browser measurement: source/evidence `08a7b10` adds an
opt-in 160-entity stress fixture and a repeatable six-cycle home-to-outer
travel/reentry probe. All cycles held 48 full formations and 112 proxies,
kept the selected distant entity resident, and returned with no active
formation replay. Settled WebGL counts were 184 geometries, 5 textures and 7
programs at home in every cycle (180/5/7 at the outer cluster). Chromium 153
on SwiftShader measured 708 animation intervals: p50 16.7 ms, p95 50 ms, p99
66.6 ms. CDP heap samples are retained but fluctuate with garbage collection;
they do not establish a stable memory ceiling. The direct SoftwareWorld path
was ready at both locations. Astra reviewed the report and screenshots and
confirmed the synthetic objects are tiny colored primitives, so this is
resource-bounded traversal evidence, not representative high-detail modeling,
native-GPU/physical-mobile performance, or full growing-world acceptance.
There were zero model calls, external requests and page/console errors. Node
syntax, Prettier and diff checks passed. Evidence is in
`docs/evidence/growing-world-runtime/`.

Sep 25 browser procedural isolation: source `b0d5d48` adds a production-editor
fixture with four intercepted `/api/generate` responses and no model calls.
It created a valid QuickJS/Manifold object, seeded a random synthetic canary in
ephemeral same-origin storage, then ran hostile source that probed host APIs,
storage and network. The source reached the worker, made zero external
HTTP/WebSocket requests and changed neither the saved entity nor revision.
An infinite loop produced a fresh bounded failure in 2,638 ms and its worker
was terminated before a valid targeted recovery edit. Source, geometry and
stable entity ID survived reload without re-evaluating procedural code.
The reviewer caught and corrected an earlier stale-toast false positive; only
the final passing report is retained in
`docs/evidence/browser-procedural-isolation/`. Node syntax, Prettier and diff
checks pass. Existing worker and editor evidence covers byte/memory/mesh limits,
cancellation and geometry rejection. This closes the current browser modeling
isolation contract gate, not a full security audit, live-provider run or
physical-device test. The prior local Next server had stale chunk references;
production served the fixture instead. Gateway credit still reads
`-0.00456495`, so no Gateway inference was started, and computer-use browser
inventory remains empty.

Sep 25 desktop standalone compatibility notice: source `c369062` positions
the dismissible Canvas2D advisory 48 px above the viewport bottom, retaining
the portrait/landscape touch overrides and fatal renderer guidance. A local
standalone retest of the saved 12 km export showed the object unobscured and a
9 px measured gap above the footer at 1280×900. The optimized build passed;
production deployment `https://orbsie-28si08bmh-grappeggias-projects.vercel.app`
is Ready and aliased to `https://orbsie.com/`, whose served player CSS SHA-256
matches local `b937627d2f7032caa4d33f93e71274a69e75c6aa11859c2d1f0f3bd6eccccc8e`.
No model calls ran. Evidence:
`docs/evidence/standalone-graphics-advisory-20260925/`. This is not a fresh
publication or physical-device acceptance run.

Sep 25 production far-world fixture acceptance: the current `https://orbsie.com/`
editor accepted deterministic intercepted commands to create a group and
marker at X=12,000 m, then a selected geometry edit preserving ID and world
position. WebGL/SwiftShader and forced Canvas2D both passed initial automatic
framing, zoom-away/manual Frame, editor Play visibility, local reload, exact
ZIP project persistence, and independent standalone playback with distant
content visible. No provider or external requests, page errors or unexpected
API requests occurred. Astra reviewed the report and renderer screenshots;
the desktop standalone Canvas2D compatibility notice touches/overlaps the
small distant platform. Evidence:
`docs/evidence/far-world-browser/production-current-20260925/`. This is a
fixture with intercepted generation, not live provider authoring, sustained
long-distance traversal, physical mobile, or growing-world performance.

Sep 25 provider SSE EOF resilience: source `0af88e2` processes a complete
trailing provider `data:` line when the stream closes without a final newline.
A valid structured finish marker can now release its deferred commit. Regression
tests prove that malformed trailing JSON and a provider reader error still
withhold the commit and show failure; the generation/envelope suites pass 34/34,
and the optimized build passes. Deployed Ready at
`https://orbsie-9bvf04hwi-grappeggias-projects.vercel.app`, aliased to
`https://orbsie.com/`; read-only root/config/GET-generate smoke passed and
served standalone player JS still matches the committed hash. No model call ran.
This addresses one deterministic clean-EOF case, not the full recurring
interruption issue or live-provider interruption acceptance. Gateway credit
remained `-0.00456495` on a read-only check at 02:27 UTC.

Sep 25 portrait play framing release: source `a6295cf` makes the temporary
play-camera minimum scale with viewport aspect in both WebGL and Canvas2D,
including WebGL residency selection, while preserving authored navigation.
The compatibility graphics notice moves above touch controls instead of
covering the scene. The optimized build, 41 focused navigation/software tests,
and local portrait/landscape touch fixture passed. Production deployment
`https://orbsie-nglpuf7ix-grappeggias-projects.vercel.app` was aliased to
`https://orbsie.com/`; served player JS/CSS exactly match local hashes
`4767933f3f96337cfd7cdb0673918ce0fbc653b2ed64cfe79742e8765d5f1179`
and `2753ee819e34f3b5a51bd1a12f2f9086ea54f82d9cb407bae09152b62bef238c`.
An initial fresh publication reached Ready but correctly failed the runtime
byte check because production still served the prior version. After the
release, a second fresh no-model-call publication passed exact runtime,
snapshot and generated-model hashes plus signed-out desktop/portrait/landscape
gameplay at
`https://orb-1ac45d0e2e7da2db7f45-ms8v1d285-grappeggias-projects.vercel.app`.
The same public deployment passed Android 15 emulator Chrome touch score 7,
restart, win and loss with forced Canvas2D, zero cookies, generation/external
requests or page errors. Astra inspected ready and scored screenshots: the
tree and mushroom are fully in frame and the notice no longer covers them.
Evidence: `docs/evidence/player-touch-layout/portrait-framing-20260925/`,
`docs/evidence/provider-artifact-publication-framing-20260925/` (failed
version gate),
`docs/evidence/provider-artifact-publication-framing-corrected-20260925/`,
and `docs/evidence/android-gateway-publication/portrait-framing-20260925/`.
This does not establish model-authored visual delight or physical-device
performance. No live model call ran.

Sep 25 exact-publication Android acceptance: `scripts/verify-android-gateway-publication.mjs`
loaded the immutable Gateway-authored deployment below on an Android 15
midrange-profile emulator (Chrome 124, 412×786 CSS viewport), forced Canvas2D
compatibility rendering, and passed real touch score 7, restart, win and loss.
It observed zero cookies, provider/generation/external requests or page errors;
one WebGL initialization error was expected from the forced fallback. Astra
reviewed the report and screenshots in
`docs/evidence/android-gateway-publication/current-runtime-20260925/`.
Portrait framing clips the left tree, and the compatibility notice obscures
part of the scene. Functional emulator acceptance passed; visual mobile polish
and physical-device acceptance remain open.

Sep 25 current-runtime production publication: a no-model-call run of
`scripts/verify-provider-artifact-publication.mjs` copied the saved
Gateway-authored revision-9 world into a new isolated account/project,
uploaded its two exact generated GLBs, and published a new per-Orb Vercel
deployment `dpl_H96YU3pFSRdVLxJRhHz7u7eNysr6` at
`https://orb-847864082049ad60fd35-b4hptmcr5-grappeggias-projects.vercel.app`.
The saved/public project snapshots and generated-manifest hashes match; served
player JS/CSS match current local SHA-256
`25cc0d9d1d704b731e525968100544d2008d00e51192e0b82eb52b27af87e8bb`
and `76bb712dc7a4e36f80b1668357b07ecc2a379c31d1444b6c5445e839bb6c1026`.
Signed-out desktop keyboard, portrait touch and landscape touch passed score
7, restart, win and loss with zero cookies, generation requests, external
requests or page errors. Astra reviewed report and mobile screenshots.
Evidence: `docs/evidence/provider-artifact-publication-current-20260925/`.
This closes current-runtime baked-publication acceptance for an existing
Gateway-authored artifact, not new Gateway inference or physical mobile.

Sep 25 current OpenRouter input-game acceptance: the first bounded local
browser run returned HTTP 403 before reaching OpenRouter because the browser
origin differed from `BETTER_AUTH_URL`. Astra traced this to `checkOrigin`;
the valid key and Luna catalog entry were independently confirmed by read-only
provider endpoints. Source `scripts/provider-browser-e2e.mjs` now sends an
invalid-body, no-model-call origin preflight and requires HTTP 400 before
connecting a public API-key/free provider. A corrected local run with exact
server/browser/auth origins passed one Luna creation and one Luna edit at the
4,096-token cap, both HTTP 200, with no retry or fallback. It created two
refined generated objects and a three-rule input game; selection, targeted
material edit, game rules, local reload, ZIP export and signed-out standalone
keyboard gameplay passed. Astra visually reviewed the retained image: the
tree and mushroom are simple shapes, so this is functional, not delightful
model-quality acceptance. No cloud save or publication was requested. Sanitized
evidence: `docs/evidence/provider-e2e/openrouter-current-20260925/` and
`docs/evidence/provider-e2e/openrouter-origin-corrected-20260925/`. The two
focused harness suites pass 12/12, Node syntax and diff checks pass. Gateway
credit remains negative and ChatGPT owner authorization is not connected.

Sep 25 owner-visible ChatGPT challenge: after the owner permitted displaying
the URL and code, production created a fresh isolated guest session and issued
one official OpenAI device challenge. Its URL and one-time code were shown in
chat; read-only status stayed pending/disconnected until expiry, then
idle/disconnected. Cancellation returned HTTP 200 and the private mode-0600
local test-session file was removed. No ChatGPT inference ran. Browser control
inventory remained empty. A fresh challenge is needed when the owner is ready
to complete it within the ten-minute window.

Sep 25 production release: source/evidence through `114e13c` deployed Ready
as `dpl_H73dfGFRGszuuy9LFMVdymEvU4vc`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-gkg6k3qvn-grappeggias-projects.vercel.app`).
Read-only root, robots, sitemap and config returned HTTP 200; both review-start
GET routes returned expected 405. Config reports `authoringReview:false`,
`chatgptHosted:true`, `chatgptGeneration:true`, accounts and publishing true.
Deployed player runtime and source exactly match committed bytes (SHA-256
`25cc0d9d1d704b731e525968100544d2008d00e51192e0b82eb52b27af87e8bb`
and `db1e21001e710a7241fa67748d12d9eb36293211f6e5c01b0cdf3ca83ff900d1`).
The release carries disabled review-recovery code; it is not live-provider or
production-enabled review acceptance.

Sep 25 signed-in review reload recovery: source `de4dece` restores and
validates the authoritative cloud snapshot before a paid review-only start;
source `457a2ba` also permits an existing local-only draft to create its first
cloud row and an exact remote snapshot to resume without an unnecessary
journal lookup. The refreshed player artifacts are in `87f04ba`. Astra
reviewed both corrections. The optimized build and deterministic browser
review matrix passed, including guest reload/reopen/resume, signed-in reload
and correction journaling, stale-cloud rejection before another model request,
WebGL/Canvas2D, mobile bounds and Play preservation. A separate focused run
passed local-only draft and exact-snapshot resume. Evidence:
`docs/evidence/authoring-review/review-reload-cloud-integration-20260925/`
and `docs/evidence/authoring-review/review-signed-in-baseline-regressions-20260925/`.
The fixture made zero live model calls. Production review remains disabled;
live provider and owner-session acceptance remain open.

Sep 25 interrupted-review reload recovery: source `00160c7` persists a
versioned, key-free continuation record bound to the exact saved local scene
and the ledger's 15-minute window. A guest browser fixture passed failed
review → reload → reopen saved world → explicit review-only resume. Focused
store tests, TypeScript and an optimized build passed. Astra review found that
an originally selected object can legitimately be removed by generation;
source `2d5aabd` retains its bounded ID in the persisted request, and 31
focused tests pass. The signed-in reload fixture exposed a separate gap:
after local recovery the cloud baseline revision/token is null, so a resumed
correction PUT lacks the expected base and fails. Do not claim signed-in
reload recovery until the authoritative cloud baseline is restored and
verified before another model call. No live provider call ran.

Sep 25 Gateway credit preflight: a read-only GET to the test key's official
credits endpoint returned HTTP 200 and balance `-0.00456495`; no model calls
were made. Paid Gateway acceptance remains on hold until the balance is
positive. Sanitized evidence:
`docs/evidence/gateway-credit-check-20260925/report.json`.

Sep 24 review-resume release: source through `19c825d` deployed Ready as
`dpl_45mnfJ6qPud2mnPkbTBAosUEyfN7`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-bspsrutaq-grappeggias-projects.vercel.app`).
Read-only root, robots and sitemap returned HTTP 200; the public and hosted
review-start routes returned expected GET 405. `/api/config` reports
`authoringReview:false`, `chatgptHosted:true`, `chatgptGeneration:true`.
Deployed player `runtime.js` and `source.json` exactly match the committed
bytes (SHA-256 `9d0bf6f2e5c443677002335a71f582ed3eea71ad6536cd4be48d4b5aabc8b7bf`
and `d462222e679a34e160fed4d903adc866eed3ca87dec6c1bc7c0a5e26da9c77fc`).
No live provider call or production-enabled review acceptance ran. The local
optimized build and full deterministic browser matrix passed before deploy.

Sep 24 explicit interrupted-review UI integration: sources `e38f09f` and
`5fc62eb` add **Resume review** beside the existing **Continue improving**
draft action. The former uses the saved failed run, original provider/model
binding, and the store's review-only path; it never resends `/api/generate` or
duplicates the user prompt. Free fallback resumes with its original free
connection even when an unconfigured provider remains in the selector, and
its balance is refreshed after an attempt. The control shows the relevant
provider cost and signed-in corrections reuse the existing cloud journal.
Astra reviewed both diffs. The full deterministic browser review-loop matrix
passed against the optimized production build, including WebGL and Canvas2D
success cases, partial/final review, two corrections, failed-review drafting,
explicit resume, lost-start-response retry, cloud conflict, and a signed-in
resumed correction segment. The resume fixture kept one create request, one
user prompt, stable entity IDs, saved revision and Play; the signed-in segment
recorded a cloud snapshot and ordered correction run. Desktop and 390x844
screenshots passed visual review, with no unexpected external requests.
Evidence: `docs/evidence/authoring-review/review-resume-integration-20260924/`.
TypeScript, Prettier, diff checks and optimized build pass; regenerated player
artifacts are in `8e4381f`. This is deterministic browser evidence, not a
live provider acceptance or production-enabled review release. A lost model
review response still has an unknown outcome and no automatic replay.

Sep 24 second owner-visible ChatGPT device challenge: after the owner said the
code and URL could be shown here, a new official device code and URL were
posted in chat. Read-only Orbsie status remained pending/disconnected until
its ten-minute expiry, then idle/disconnected. The challenge was cancelled
(HTTP 200) and its mode-0600 local test-session file removed. No ChatGPT
inference ran. Wait for a fresh owner `ready` message before issuing another
time-limited challenge. Computer use again reported no available browser
surface.

Sep 24 review-start response recovery: source `7343d1f` makes an explicit
retry of a lost `/review/start` response reuse the previously issued,
untouched review-only child when its identity, provider/model/effort, request
fingerprint, saved revision/digest, live phase, and all three review slots
match. The unique parent-child index still prevents a second free claim; a
free retry reports the current balance, including zero. A consumed, terminal,
expired, or mismatched child remains a safe conflict. Astra reviewed the diff;
31 admission tests and 13 PostgreSQL ledger tests, TypeScript, Prettier and
diff checks pass. This does not retry a lost model review response or prove a
live-provider recovery. The editor still needs an explicit resume control and
browser validation.

Sep 24 explicit review recovery client core: source `51bf796` adds a
review-only request builder and store action. The saved failure now retains a
prior run ID and original request/provider/model/effort/selection/browser
modeling binding without saving an API key. An explicit store call captures the
saved revision before admission, starts a new review run, and shares the normal
verdict/correction sequence without replaying initial generation or duplicating
the user prompt. It preserves the local committed scene and optional cloud
correction journal. Astra reviewed the diff and corrected a post-admission
capability-change cost leak in `45e3dff`: the resumed review now uses the
catalog's actual image support, falling back to structural scope when needed.
The focused store/connection suites pass (35 tests before the follow-up;
30 store tests after), TypeScript and Prettier pass. The editor action was
subsequently added above. Lost start/review responses initially had unknown
admission outcome; no hidden retry occurs. A repeated explicit start is now
idempotent under the conditions above. Source `1f0936c` adds the same
allowlisted admitted-failure marker to hosted ChatGPT review responses as the
public route, without exposing raw provider errors or credentials. Six hosted
route tests, TypeScript and Prettier pass. No browser E2E or provider call has
exercised this path.

Sep 24 owner-visible ChatGPT device challenge: a fresh guest Orbsie session
issued the official OpenAI device URL and one-time code, which were shown to
the owner in chat. The ten-minute challenge expired without a grant; read-only
status returned idle/disconnected, cancellation returned HTTP 200, and the
mode-0600 private session file was removed. No ChatGPT inference ran. Wait for
an owner `ready` message before issuing another time-limited code.

Sep 24 review-only continuation ledger: source `ed6d908` adds a fresh
`completed` review run bound to an existing scene revision/digest, with three
review slots and an atomic one-unit claim for free-provider use. The existing
failed run remains terminal. Astra reviewed the diff; the PostgreSQL ledger
file passed 11/11, TypeScript and Prettier passed. Source `467588e` adds an
admission helper that checks the prior failed run's identity, request
fingerprint and last completed scene before issuance. Source `1c3b0b2` adds a
nullable recovery-parent column and unique index, so concurrent duplicate
requests roll back the second free-trial claim and return a safe conflict.
PostgreSQL ledger tests pass 13/13, admission tests 13/13, TypeScript and
Prettier pass; the SQL migration is idempotent in its local test. The route
and editor action remain open, and no provider call or browser E2E was made.
The additive schema was applied to the production database, and a read-only
check confirmed the column and unique index exist. Production review remains
disabled.
Source `ec03302` adds the public free/OpenRouter/Gateway review-only start
endpoint. It checks origin, feature flag, bounded request, model catalog and
the failed-run admission before returning a new run ID and image capability;
it does not call a model. Astra reviewed the route diff; 12 focused route tests,
TypeScript and Prettier pass. The route test mocks admission, while the real
ledger/admission suites above cover the underlying database path. Source
`d871b67` adds the hosted ChatGPT start route: it requires an existing guest
or account session, checks the hosted connection/model catalog and effort
before admission, and returns a run ID without inference. Astra reviewed its
diff and aligned the focused fixture with GPT-6 Luna in `e79127e`; six route
tests, TypeScript and Prettier pass. The client action and browser E2E remain
open.

Sep 24 interrupted-review continuation: source `1dd8d55` distinguishes an
actual failed review request from earlier capture/preflight failures. When the
current committed revision remains saved and writable, the parent chat offers
**Continue improving**, which drafts a follow-up grounded in the original
request without sending it. Stop, stale project/revision, failed save, and
non-review failures do not offer the action. Astra reviewed the diff and
synthetic HTTP 502 browser fixture at desktop and 390×844: revision 3 and
entity IDs survived, only create and review requests occurred, drafting made
zero extra calls, and Undo hid the stale action. The control is visible without
horizontal overflow; the fixture lantern is not quality evidence. Eighteen
focused tests, TypeScript, syntax/diff checks and optimized build pass. Evidence:
`docs/evidence/authoring-review/interrupted-review-20260924/`. No live model
call ran. Source `6dad43f` deployed Ready as
`dpl_J2YEefFxk4TiqCRFs3mZD8LM9Gd3` at `https://orbsie.com/` (immutable
`https://orbsie-omzjp668p-grappeggias-projects.vercel.app`). Root and config
returned HTTP 200; deployed player runtime and source exactly match local
artifacts. Config keeps `authoringReview:false` and `chatgptHosted:true`, so
the live public path does not yet exercise this review UI. This is an explicit
new generation continuation, not replay or resume of the terminal review
ledger phase. Backend review-only continuation and live provider recovery remain
open. Build refreshed the checked-in standalone player artifacts.

Sep 24 ChatGPT owner-code attempt: a fresh production guest session issued a
device challenge through `/api/provider-session` and `/api/chatgpt/start`,
without Orbsie email signup. The URL and code were shown to the owner, but the
challenge expired without authorization. Read-only status returned idle and
disconnected; cancellation returned HTTP 200 and the mode-0600 private test
session file was removed. No ChatGPT inference ran. The user's own browser
session was not changed. The read-only Gateway test-key balance remained
`-0.00456495`, so no paid Gateway inference ran. Computer use still reports
zero browser surfaces, and no physical Android device is attached.

Sep 24 review failure diagnosis: source `bd70b48` adds an allowlisted
`X-Orbsie-Review-Failure-Kind` response header only after a review was admitted
and failed or cancelled. The bounded OpenRouter acceptance harness records only
recognized values on failed review responses; it does not retain provider bodies,
raw errors, or credentials. Astra reviewed the route/harness diff and reran the
two focused suites (30 tests), TypeScript, and diff whitespace checks; all pass.
The optimized production build passed, and source `df6adc6` deployed Ready as
`dpl_7pz9TTmfsT41UXBBfKymL8sE9wtg` at `https://orbsie.com/` (immutable
`https://orbsie-db4g4ck5e-grappeggias-projects.vercel.app`). Read-only root,
robots, sitemap, config, player runtime and source returned HTTP 200; both
player files exactly match the checked-in bytes. Config still reports
`authoringReview:false` and `chatgptHosted:true`. No live model call exercised
the new header, so the previous HTTP 502 still has an unknown underlying cause.
The authoring ledger marks an admitted
failed review run terminal, clearing its phase token. Recovery therefore needs
an explicit, budgeted continuation bound to the saved revision; automatic replay
would risk duplicate paid inference. The previously saved revision 21 survived.
The owner-offered ChatGPT code could not be issued through the local acceptance
session because it is signed out, and computer use currently reports no browser
surfaces. The owner can initiate the connection from their signed-in Orbsie tab.

Sep 24 failed-review framing release: source `0fa9b2c` retains the first
automatic content-frame attempt after a new world settles with a recoverable
generation/review error or recovery notice, provided ready committed bounds
exist and the user has not navigated or entered Play. Empty failures,
later same-project edits and project switches keep their existing guards.
Astra reviewed the diff and the deterministic real-World browser fixture:
landing → new empty build → ready approximately 2 m procedural tree → settled
review-error state moves the camera from 100% to 589% and shows the fixture
tree clearly. The tiny saved-project baseline remains. Six focused tests,
TypeScript, optimized build, browser fixture, syntax/format/diff checks pass;
fixture has zero provider/API/external requests or browser errors. Evidence:
`docs/evidence/initial-project-framing-failure-20260924/`. This fixture
does not simulate a provider HTTP 502 or prove legibility for arbitrary
generated geometry. Built player artifacts are committed at `5659a1f`.
Source `d5e09b2` deployed Ready as `dpl_EC7n2ccYjDZTCbFb8toPskR2cKKJ`,
aliased to `https://orbsie.com/` (immutable
`https://orbsie-1zedh0xsz-grappeggias-projects.vercel.app`). Production root,
config, player runtime and source returned HTTP 200; runtime/source SHA-256
match checked-in artifacts. `/api/config` keeps `authoringReview:false` and
`chatgptHosted:true`. No live model call occurred for this release.

Sep 24 OpenRouter feedback-continuity live attempt: one isolated production
build with a disposable PostgreSQL database ran three of four allowed
`openai/gpt-6-luna` calls, all default tier, server-capped at 4,096 output
tokens, with no retries. Create committed revision 13; the initial visual
review returned `revise` and bound correction revision 21. The follow-up
review request carried nonempty prior-findings feedback, proving the new
client/server path was exercised, but returned HTTP 502 classified as
`provider-error` / `host-unavailable`; no final review ran. Astra inspected
private revision-bound screenshots and rejects the current shape: four blue
fruit are visible after correction but remain rounded ornaments with weak
caps/branch attachment, and the full view frames the tree very small. The
saved scene survived the failed review. This run is **failed/incomplete**, not
visual acceptance; the exact upstream 502 cause is unknown. Sanitized report:
`docs/evidence/authoring-review/openrouter-feedback-current-20260924/`.
No additional live retry was made.

Sep 24 review-feedback production release: source `f6d72bd` deployed Ready as
`dpl_4RfSmSTpLqtQxSP19obg49pJ1d3B`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-alef910en-grappeggias-projects.vercel.app`).
Read-only root, robots, sitemap, config, player runtime and source requests
returned HTTP 200. Production player runtime/source SHA-256 hashes match the
checked-in built artifacts exactly; `/api/config` still reports
`authoringReview:false` and `chatgptHosted:true`. No provider call or full
authoring-quality acceptance ran as part of this deployment. The existing
browser-control inventory still reports zero visible browsers.

Sep 24 review-feedback continuity: source `3150a08` sends no feedback for the
initial scene review, then carries up to three sanitized findings from the
immediately preceding review into each next correction/final review. The
server treats that field as untrusted evidence, verifies it against the
current revision-bound scene/image, and distinguishes an initial from a
follow-up correction pass. Astra review removed two remaining static
"first review" instructions and corrected the touch-verifier test's
implicit-any type in `56fcbfc`. The combined 57 focused tests, full
TypeScript check, Prettier, diff check and optimized production build pass.
This is a local protocol/context improvement, not live-provider visual
acceptance; authoring review remains disabled in production pending a bounded
quality run that converges on a recognizable result.

Sep 24 flagship touch frame observer: source `b513820` adds a bounded
2,048-frame browser telemetry ring for the read-only published-platform
verifier. It correlates player and three moving-platform poses within each
rendered frame, rejects gaps/object loss, and applies the existing strict
saved-ZIP source-contact gate to adjacent frames. Astra review found that its
initial takeoff marker preceded Jump dispatch; source `ec0f840` now begins
post-takeoff ground proof only after adjacent frames show upward launch from
the initial ground band. Thirteen focused tests, syntax, formatting and diff
checks pass; Astra reran the 13 tests. One immutable-publication CDP-touch
probe made zero model, external or mutating requests, but stopped before Jump
with `uncorrelated-or-missing-frame-objects`. Its recorded verifier hash is
pre-fix, so it neither diagnoses gameplay nor live-validates the corrected
observer. Evidence: `docs/evidence/publication-flagship-openrouter/platforms-sequential-touch-frame-sampling/`.
The mobile touch three-platform route remains open; a future diagnostic run
must first establish a complete correlated frame and retain the no-ground
proof without relaxing contact tolerance.

Sep 24 OpenRouter visual review after palette guidance: source `dd630de` used
four capped `openai/gpt-6-luna` calls in an isolated production build: initial
create and three revision-bound image reviews, all HTTP 200 and no retries.
The model returned `revise` at the final call limit; outcome is
**bounded-incomplete**. Astra inspected the private screenshots and rejects the
result: only three of four blue fruit remain visually distinct, their rounded
silhouettes read as generic blobs instead of pointed strawberries, and the
large green caps/stems lack convincing branch attachment. This improves on the
earlier false `accept` by honestly reporting incomplete work, but it does not
close visual quality. Authoring review remains disabled in production. The
sanitized trace is `docs/evidence/authoring-review/openrouter-palette-current-20260924/`.
One own-origin `net::ERR_ABORTED` was recorded during review without a page or
console error; its effect is not established by this trace. Gateway's latest
read-only credit check remains negative, and no ChatGPT inference ran.

Sep 24 provider-readiness recheck at 20:49 UTC: the local OpenRouter key's
read-only status request returned HTTP 200, so a bounded Luna quality run is
recorded above after the catalog-palette guidance change. The Gateway test key's
read-only credit endpoint still returned HTTP 200 with balance `-0.00456495`;
no Gateway inference ran. Hosted ChatGPT's pinned App Server 0.153.4 and the
installed 0.156.1 both generate `TurnStartParams` without a per-turn token cap;
the official turn-start and configuration references likewise expose no hard
4,096-output-token field. Existing 180-second/512-KiB application bounds are
not token or billing bounds. Read-only schema evidence:
`docs/evidence/chatgpt-output-cap-audit-20260924/`. The owner has been asked
which bound governs a future hosted Luna test; no ChatGPT inference ran. A new
device code still awaits the owner's ready signal after five prior expirations.

Sep 24 published-player initial camera release: source `f8ff99d` starts the
standalone player at the existing 12-unit comfortable play minimum instead of
the editor's 24-unit default. The explicit prop is used only by the published
player; editor navigation, user zoom, saved projects and gameplay positions are
unchanged. Astra reviewed the Luna diff and corrected an evidence mismatch:
the initial screenshot came from an older ZIP. A same-ZIP comparison using the
current catalog mixed export at 1280×720 and 390×844 shows both tree and crystal
larger and uncropped, with ready pages and no browser errors. Evidence:
`docs/evidence/standalone-initial-camera-20260924/`. Targeted navigation tests
(18), TypeScript, Prettier, diff check and optimized build passed. Source
`f8ff99d` deployed Ready as `dpl_457wh7ZngJYaawrKwyfkW8HT16B9`, aliased
to `https://orbsie.com/` (immutable
`https://orbsie-h0y0goq6a-grappeggias-projects.vercel.app`). Production root,
player runtime and source returned HTTP 200 with exact checked-in player hashes.
The exact production frontend passed the catalog browser fixture, including all
11 asset loads, mixed export and standalone playback with zero real model calls,
external requests or page errors:
`docs/evidence/standalone-camera-production-20260924/`. The two-object initial
legibility gap is improved; broad model-authored visual quality, live-provider
and physical-device acceptance remain open.

Sep 24 eleven-asset catalog release: source `b5cfd63` fixes the cold-scene
cache race by keeping prepared geometry protected until every pending consumer
has acquired or abandoned its lease. Astra reviewed the worker diff, tightened
the concurrent-consumer hold, and verified 11 targeted tests, Prettier,
typecheck/optimized build, and the complete browser fixture. The pre-fix
diagnostic and post-fix local artifacts are in
`docs/evidence/catalog-worker-assetquest-20260924/`: all 11 worker decodes and
loads pass, the mixed scene renders and exports, direct/rebuilt standalone
playback works, and new-only asset reuse is rejected with zero model calls,
external requests, or page errors. Source `b5cfd63` deployed Ready as
`dpl_5o8L1QdSiftYKbNduMPLTgFBuCPL`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-12kmnbr4f-grappeggias-projects.vercel.app`).
Production root, robots, sitemap, config, mushroom GLB, player runtime and
source all returned HTTP 200; the public mushroom GLB SHA-256 matches the
checked-in manifest. The exact production frontend passed the same synthetic
browser fixture, including all 11 models and standalone playback, with zero
real model calls or page errors; evidence:
`docs/evidence/catalog-worker-assetquest-production-20260924/`. This is not
live-provider or physical-device acceptance. The small exported two-object
fixture remains visually distant in the play camera; that legibility gap and
the broader prompt.md scope remain open.

Sep 24 textured catalog admission in integration: source `8beb1a0` admits a
reviewed Asset Quest Fly Agaric Basic self-contained GLB and exact bundled CC0
license as the 11th catalog asset. The official author page lists CC0; source
archive, original FBX/TGA, derivative GLB, license, and active-bounds hashes
are recorded in the manifest. The plain verifier passed 11 assets, 11 bounds
and two sources; 11 focused tests, typecheck and local optimized build passed.
A synthetic mixed create/export/standalone run loaded this exact mushroom and
exported exact GLB/license bytes with zero model or external requests:
`docs/evidence/catalog-assetquest-admission/`. This is not live-provider proof.
The first full 11-asset cold scene exposed a cache lease race: all worker
decodes succeeded, but the final entry displayed a load error after cache
trimming. The release note above records the subsequent fix and acceptance.
The standalone snapshot also renders this
small two-object world at a distant play-camera scale, a separate visual
legibility gap. Avoid treating functional playback as finished visual quality.

Sep 24 owner code follow-up: a fresh production ChatGPT device challenge was
shown to the owner with the official URL. Its status remained pending until
expiry and then returned idle/disconnected; cancellation returned HTTP 200 and
the mode-0600 private browser state was removed. No ChatGPT inference ran.
Sanitized evidence omits the code:
`docs/evidence/production-hosted-chatgpt/owner-code-followup-20260924-5/`.
The next code should only be issued when the owner is ready to enter it within
the ten-minute window. The required live model output-token cap is still
unenforceable through the installed App Server protocol.

Sep 24 free-prompt copy: `89dacdc` changes the three positive-allowance labels
to use singular “free prompt” when one remains, preserving the same allowance
and connection behavior. Astra reviewed the bounded Luna diff; TypeScript,
Prettier and diff whitespace checks passed. Source `1b4fcbb` deployed Ready as
`dpl_3vBBmF2VwTtfaKYCryCp73Agj9gY`, aliased to `https://orbsie.com/`.
At a 390×844 production browser viewport with one prompt remaining, the
Connections dialog showed “Use 1 free prompt,” with no incorrect plural,
overflow, browser errors, unexpected requests or model calls. Evidence:
`docs/evidence/free-prompt-copy-production-20260924/`.

Sep 24 saved-world framing release: source `78ddac4` deployed Ready as
`dpl_6eAVyVuC5pQ16dcgRNnu5EY9UKvi`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-ospjd3n0r-grappeggias-projects.vercel.app`).
The exact production frontend opened an isolated saved one-asset tree project
and framed it at 600% with the asset loaded, no overflow, no browser errors,
zero provider calls and no external or mutating requests. Root, robots,
sitemap and config returned HTTP 200. This is a saved-project framing check,
not a full generated-asset or provider E2E. Evidence:
`docs/evidence/saved-world-framing-production-20260924/`.

Sep 24 saved-world initial framing: opening a populated project under a new
project ID now frames committed content once through the existing navigation
command. Same-project edits/undo, play, manual navigation, errors, generation
recovery and empty/unbounded scenes retain their prior safeguards. Astra
reviewed the Luna diff and the local source-bundled browser fixture: a small
saved subject changed from the default 100% camera to 600% framing, with zero
provider calls, external requests or browser errors. The fixture proves camera
repositioning, not the quality of generated geometry. Twenty-five related
navigation tests and the optimized build pass. Evidence:
`docs/evidence/initial-project-framing/`. The release above deployed it.

Sep 24 touch-launch ordering probe: the public flagship CDP driver now sends
Jump before directional touch input when launching from a moving platform, so
the direction cannot walk the player off a narrow edge before Jump is
dispatched. A targeted ordering test and the full 10-test verifier suite pass.
The single authorized read-only replay confirmed Jump activation but missed
platform 1 at a different moving-platform phase, before it could test the
platform-2 edge hypothesis. Its trace and video are retained at
`docs/evidence/publication-flagship-openrouter/platforms-sequential-touch-jump-first/`.
There were zero model, external or mutating requests. The full touch route and
the platform-2 cause remain unverified; this is not physical-device evidence.

Sep 24 published OpenRouter flagship touch diagnosis: a bounded read-only CDP
touch replay found that the platform verifier used today's catalog bounds for
an older exported/published snapshot. The saved ZIP's embedded manifest is now
the source of contact geometry; the verifier records its SHA-256 and source.
Nine targeted verifier tests pass, including a captured-trace regression that
distinguishes true contact Y 1.440625 from the mismatched 1.428125. The
corrected public run landed on platform 1 and recorded nine carry samples,
then failed platform 2 after a direction-plus-Jump touch sequence. It made zero
model, external or mutating requests. The full touch route remains open; the
published runtime hash differs from the saved ZIP runtime hash. Evidence:
`docs/evidence/publication-flagship-openrouter/platforms-sequential-touch-current/`
and `platforms-sequential-touch-snapshot-metadata/`. Astra review found the
player only 0.036 m from the platform's moving edge before the second jump,
while the prior verifier pressed Right before Jump with roughly 95 ms between
its pre-jump sample and combined-input log; at 4 m/s, support could be lost in
about 9 ms. The probe above did not reach that same platform-2 condition, so
this remains a hypothesis, not a proven gameplay-runtime defect.

Sep 24 ChatGPT sign-in tab release: source `beeeda5` deployed Ready as
`dpl_DRbtSyAhxcDTqyBYBkqqYYBEJSmC`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-e6buf2pu1-grappeggias-projects.vercel.app`).
The exact production frontend passed intercepted signed-out direct-click
testing: one official OpenAI sign-in tab opened and the synthetic code remained
visible. A separate programmatic-start case opened no tab. Both tests blocked
external navigation and made zero real model calls. Root, robots, sitemap and
config returned HTTP 200. Evidence:
`docs/evidence/chatgpt-open-tab-production-20260924/`. This is synthetic UI
acceptance, not a successful owner authorization or ChatGPT inference test.

Sep 24 ChatGPT sign-in follow-up: the owner offered to use a code and URL, so
production issued one fresh OpenAI device challenge and displayed it in chat.
Authenticated status stayed pending/disconnected through expiry, then became
idle/disconnected. The challenge was cancelled and the mode-0600 private
browser state removed; zero ChatGPT model calls ran. Sanitized evidence:
`docs/evidence/production-hosted-chatgpt/owner-code-followup-20260924-4/`.
The installed Codex app-server `TurnStartParams` schema has no per-turn output
token ceiling, so the owner-mandated 4,096-token live-test cap still prevents
ChatGPT inference acceptance. A bounded Luna UI change now opens the official
device sign-in page on direct Connect/Retry/Reconnect clicks while preserving
the visible code and fallback link; programmatic starts do not open a tab.
Astra reviewed the diff and the worker's fixture result: 18 connection tests,
five hosted-UI fixture scenarios, typecheck, formatting and syntax passed.
The optimized production build also passed. The release above deployed it.

Sep 24 free-provider recovery release: source `afb2fd3` deployed Ready as
`dpl_AeXC9mJ8aFxCChi8oKvtun8MbfLg`, aliased to `https://orbsie.com/`
(immutable `https://orbsie-9nawgxeph-grappeggias-projects.vercel.app`).
Read-only root/robots/sitemap/config/trial checks all returned HTTP 200.
The exact production frontend passed the intercepted HTTP 402 browser journey
on desktop and mobile: original prompt retained, provider settings visible,
unusable free CTA hidden, no horizontal overflow or browser/network errors,
and zero real model calls or external requests. Astra reviewed the production
mobile screenshot. Evidence:
`docs/evidence/production-release-20260924-free-ux/` and
`docs/evidence/free-unavailable-browser-production-20260924/`. Upstream
funding/credit remains unresolved, so real free generation and live Gateway
refund were not retested. The repository-wide Vitest run after the release
passed 1,789 tests with 27 skipped. A read-only Gateway test-key credits GET
returned HTTP 200 with balance `-0.00456495`; this credential does not expose
the server-funded free key's exact balance. No paid inference ran.

Sep 24 signed-out free-provider 402 recovery: `FREE_PROVIDER_UNAVAILABLE` now
survives the server-to-store path, preserves the rejected prompt and opens
provider settings directly without Orbsie email/password login. The settings
modal suppresses the unusable "Use free prompts" CTA while that failure is
active. Astra reviewed the Luna diff and visually inspected desktop/mobile
screenshots from an intercepted, isolated optimized build at 1440×900 and
390×844. Both passed prompt preservation, connection controls, no overflow,
one intercepted 402, zero live model/external/unexpected API calls and zero
page/network errors. Twenty-four focused tests, typecheck and optimized build
pass. Source commits `e18aa17` and `beae2d5`; evidence:
`docs/evidence/free-unavailable-browser-20260924/`. The release above deployed
this UI change.

The latest owner-visible ChatGPT device challenge also expired without a
grant before 18:40 UTC. Authenticated status became idle/disconnected, the
challenge was cancelled, and the mode-0600 private state file was removed.
Zero ChatGPT model calls ran. Sanitized evidence:
`docs/evidence/production-hosted-chatgpt/owner-code-followup-20260924-3/`.
Official
[Codex App Server documentation](https://learn.chatgpt.com/docs/app-server)
currently describes the managed browser OAuth callback as a `localhost`
callback served by app-server and separately documents device-code sign-in.
The documentation does not establish a supported arbitrary HTTPS callback to
`orbsie.com`; treat direct-return subscription OAuth as unverified, not as
implemented or categorically impossible.

Sep 24 free-prompt refund release: source `95f074a` built and deployed Ready
as `dpl_4ktCbEy1YRGqAa49hG2Ep4EMS2fw`, aliased to `https://orbsie.com/`
(immutable URL
`https://orbsie-popxkbfvb-grappeggias-projects.vercel.app`). Read-only
checks of `/`, robots, sitemap, config and trial all returned HTTP 200. No
production model call ran after the release because the prior free edit had
returned a billing HTTP 402. Evidence:
`docs/evidence/production-release-20260924-free-refund/report.json`. The
refund is therefore validated in focused route and real isolated PostgreSQL
tests, but its live 402 path remains unconfirmed; provider funding remains a
separate blocker for free generation.

Sep 24 free-prompt 402 accounting fix: after the live second prompt was
rejected by Gateway, `POST /api/generate` now transactionally refunds a
successfully claimed legacy free prompt only when the upstream provider
returns HTTP 402 before streaming. The response keeps the user-safe error and
reports the restored remaining count. Other provider failures and the separate
authoring-review admission path do not use this refund. Astra reviewed the
Luna diff, ran 22 focused route tests, typecheck, formatting and diff checks,
and ran both trial-database tests against an isolated PostgreSQL 16 container;
all passed. The container was removed. Commit `da3b54b`; the release above
deployed it but did not restore funding for free generation.

Sep 24 second owner-visible ChatGPT follow-up: after the owner offered to use
a shown URL/code, a fresh isolated production session received a real OpenAI
device challenge. The code was displayed in chat, but the final read after its
expiry was HTTP 200, idle/disconnected. The session was cancelled, its private
state file removed, and zero ChatGPT model calls ran. Sanitized evidence omits
the code: `docs/evidence/production-hosted-chatgpt/owner-code-followup-20260924-2/`.
Wait for the owner to be ready before issuing another timed challenge.

Sep 24 WebKit mobile smoke: Playwright 1.63/WebKit 26.6 touch emulation at
390×844 and DPR 3 passed signed-out editor landing, WebGL2-ready rendering,
and the current standalone player ZIP with score 7, restart, win, and loss.
The observed pages had no viewport overflow, external/model/write requests,
or page/network errors. Astra reviewed the harness and editor/score/win
screenshots. The player used hashes of the current checked-in runtime and
workers. The editor's isolated optimized build came from `2a39aad`; subsequent
commits before the smoke changed documentation only. An older local server at
`:3001` served four static assets as HTTP 500; its failed attempt is retained
separately, and the clean isolated build passed. Evidence and replay harness:
`docs/evidence/webkit-mobile-smoke-20260924/` and
`scripts/verify-webkit-mobile-smoke.mjs`. This is browser emulation, not
physical iOS Safari or a physical-device performance result.

Sep 24 production free-prompt check: a fresh isolated visitor made two
`openai/gpt-6-luna` requests through the server-funded Gateway path. The first
returned `reserve_entity`, `set_geometry`, and `commit_revision` and applied
cleanly. The second, a material edit, returned HTTP 402 after 371 ms with
"Free generation is temporarily unavailable"; no retry or third model call
ran. The trial counter fell from two remaining to one on that rejected call.
The earlier Sep 8 passing report remains at `docs/evidence/free-trial.json`;
the new failed report is at `docs/evidence/free-trial-20260924.json`. This is
a current production billing/availability blocker for free prompts, not a
recipe or client-transport failure. The read-only test-key credit check still
shows a negative balance, but it is a separate credential and does not prove
the funded free key's exact balance. Do not rerun until funding or configuration
changes; investigate the consumed prompt on an upstream 402.

Sep 24 sitemap release: source `a85004c` built on Vercel as Ready deployment
`dpl_5UUfXcttXjS4eqSC6evg2ku2riZC` and was aliased to
`https://orbsie.com/` (immutable deployment
`https://orbsie-c9brzis86-grappeggias-projects.vercel.app`). Read-only live
checks returned root/robots/sitemap HTTP 200; the sitemap includes home and
ten promoted public Orbs. A sample public share page returned HTTP 200 with
indexable robots, canonical URL and title in the Googlebot HTML head. Public
config still reports hosted ChatGPT enabled and authoring review disabled.
Zero model calls ran. Evidence:
`docs/evidence/production-release-20260924-sitemap/`. This verifies crawler
markup and discovery surfaces, not actual search-engine indexing or provider
generation quality. GitHub browser control still exposed no surface, so local
commits have not been pushed through the owner's required Chrome workflow.

Sep 24 hosted ChatGPT owner-code follow-up: an isolated anonymous production
session received a fresh OpenAI device challenge and the URL/code were shown
to the owner. Status remained disconnected and the challenge ended idle without
a grant; the session was cancelled and its local private state removed. No
ChatGPT model call ran. Sanitized evidence omits the code:
`docs/evidence/production-hosted-chatgpt/owner-code-followup-20260924/`.
Do not start another timed challenge until the owner is available to complete
it. The requested direct-return subscription OAuth remains unverified.

Sep 24 published-Orb crawlability and Android renderer distinction: promoted
public `/o/{id}` pages now permit indexing, and the dynamic sitemap lists
only rows with both a public URL and a promoted revision, never private drafts
or pending releases. Eight targeted SEO/share-page tests, typecheck and the
Next optimized build pass; `/sitemap.xml` is dynamic. Source commit `8f1abf9`.
The current
Android 15 emulator replay with WebGL requests allowed passed real touch score
7/restart/win/loss at 412×786, but the only WebGL2 context was the capability
probe backed by Android Emulator SwiftShader. Orbsie's existing policy selected
Canvas2D, so Android WebGL and native GPU performance are **not** accepted.
The player hashes match the current checked-in artifacts; there were zero model
calls, unexpected network requests or page errors. Astra inspected the winning
screenshot and the worker diff. Evidence:
`docs/evidence/android-webgl-current-artifact-20260924/`.

Sep 24 late-stream fence rendered acceptance: the real-editor intercepted
stream fixture now holds a provisional old edit open, uses the visible Stop
control, commits a newer explicit edit, then releases the old material change
and `commit_revision`. The newer saved project remained revision 17 with the
same selected tree, unrelated entity, IndexedDB draft/library and undo history;
the stopped run retained `client-abort`, the newer run retained `completed`,
and no automatic third request occurred. The existing active-run fence passed
without a product-code change. The combined fixture passed 16 intercepted
requests with zero model calls, blocked origins, unexpected API calls or page
errors. Targeted journal tests (10), Node syntax, Prettier and diff checks
passed. Sanitized evidence: `docs/evidence/stream-resilience-late-run-20260924/`.
This is a local rendered race check, not live-provider or cloud-journal
interruption acceptance.

Sep 24 post-segment Android current-artifact acceptance: the Android 15
`droidlm_api35_midrange` emulator Chrome replayed an existing signed-out
published ZIP with the four current checked-in player files replacing the
older runtime. Exact SHA-256 hashes in the report match the current runtime,
CSS, generated-geometry worker and asset-geometry worker. With WebGL forced
unavailable, Canvas2D loaded at 412×786 without overflow; real touch input
scored 7, restarted, won and lost. Provider calls, generation requests,
external requests, unexpected local requests, failed responses and page errors
were all zero. Astra reviewed the Luna diff/report and the scored/win images.
The worker removed its ADB mapping and stopped the emulator. Evidence:
`docs/evidence/android-current-artifact-20260924-post-segment/`. This does not
certify physical Android, Android WebGL, editor login, or model-authored
generation on the device. The historical Android report remains intact.

Sep 24 stream-recovery case expansion: the real-editor intercepted-response
fixture now covers provider-error, provider `length`/output-limit, and
mid-record EOF after a provisional operation, in addition to its prior clean
EOF, rejected body read, invalid commit and split UTF-8 cases. The new cases
assert exact bounded terminal class and toast, unchanged saved baseline,
visible Try again/Use last working, no automatic retry, and an explicit retry
preserving stable IDs and the unrelated entity. The output-limit record now
matches the server's `TRUNCATED_SCENE_STREAM` diagnostic; its retry forwards
that safe code. One Android-sized 390×844 toast check passed with both controls
within the viewport and no horizontal overflow. Prompt text is omitted from
the report and masked in four restored full-page desktop/phone screenshots.
Astra reviewed the Luna diff, the output-limit toast crop and Android edit
image. The fixture passed 14 intercepted requests, zero live calls, zero
blocked external requests, zero unexpected API calls and zero page errors;
Node syntax, Prettier, diff, privacy and type checks passed. Evidence:
`docs/evidence/stream-resilience-recovery-cases-20260924/`. This is
deterministic client recovery evidence, not actual cross-provider interruption
or proof that production stream failures have decreased. Current production
logs sampled during this turn contained no relevant generation request and
could not establish a failure cause.

Sep 24 combined fresh-gameplay fixture isolation: after a WebGL-pass and
Canvas2D Undo movement failure, diagnostics showed a roughly 3.8-second gap
in both RAF and the page heartbeat while Canvas2D drawing stayed below 26 ms.
A separate software-only run passed the full five→seven→Undo five journey,
so no deterministic product-renderer defect was established. The fixture now
launches and closes a separate Chromium process for each renderer, preserving
its real-input, fresh-observation, movement, contact and report assertions.
An isolated production build and combined WebGL/Canvas2D run then passed all
three gameplay phases, including grounded platform contacts, bounce, wins and
resets; zero provider/model calls ran. Node syntax, Prettier and diff checks
passed. Temporary browser evidence was removed after worker verification.
One passing isolated run does not rule out future host-wide scheduling pauses.

Sep 24 owner-visible ChatGPT device challenge: production created an isolated
anonymous Orbsie acceptance session and returned a real OpenAI device URL/code.
The code was shown to the owner, but the challenge expired without a grant;
the final authenticated status was HTTP 200, idle/disconnected. The temporary
session state was removed, no code or credential was retained in evidence,
and no ChatGPT model call ran. Evidence:
`docs/evidence/production-hosted-chatgpt/owner-code-20260924/report.json`.
Wait until the owner is ready before starting another ten-minute challenge.
A same-day Gateway credits GET still returned HTTP 200 with balance
`-0.0033684`; paid Gateway inference remains on hold.

Sep 24 production release after focused capture and segment integration:
the full Vitest suite passed (1,783 passed, 27 skipped) and the optimized
Next.js build passed at source `d11058b`. Vercel deployment
`dpl_Gtz4xyNC4LN2m9XjXSH6XswFoUVA` reached Ready and was aliased to
`https://orbsie.com/` (immutable URL
`https://orbsie-5vff13kr0-grappeggias-projects.vercel.app`). The signed-out
read-only release smoke passed: root HTTP 200, protected generation-runs
HTTP 401, visible landing canvas/composer, no page errors/non-GET/external
requests, and exact SHA-256 matches for the shipped player runtime and five
geometry-worker artifacts. Astra inspected the landing screenshot. Public
`/api/config` reports accounts, publishing, hosted ChatGPT and generation
enabled, with `authoringReview:false`; robots and sitemap return HTTP 200.
Evidence: `docs/evidence/production-release-20260924-focused-segment/`.
This is release health, not live OpenRouter/Gateway/ChatGPT provider E2E or
visual-quality acceptance. Regular Chrome remains unavailable to computer
use, so the local commits have not been pushed to GitHub through the owner's
required browser workflow. Gateway credit remains last observed negative;
ChatGPT still needs a real owner grant; the current
[App Server turn documentation](https://learn.chatgpt.com/docs/app-server#turns)
does not document an enforceable 4,096-output-token field for the approved test.

Sep 24 catalog palette guidance: the ten model-facing Kenney summaries now
describe their actual authored GLB material colors; notably the default tree,
pine and bush use teal foliage rather than conventional forest green. The
generation prompt states that entity.color does not recolor catalog materials
and should select procedural/custom geometry when a catalog palette or form
conflicts with the request. Review guidance now judges catalog palette and
contrast as well as silhouette. Astra reviewed the Luna diff against each
checked-in GLB material factor; 66 focused catalog/generation/review tests,
typecheck, Prettier and diff checks pass. This is a no-provider prompt/catalog
change, not a live quality acceptance. Do not rerun paid inference solely for
this wording; the Sep 24 live false accept remains the quality baseline.

Sep 24 focused-capture-plus-segment live OpenRouter acceptance: the isolated
production build and disposable PostgreSQL migration passed; the malformed
JSON origin preflight returned HTTP 400 with no inference. One authorized
four-call `openai/gpt-6-luna` default-tier run at 4,096 output tokens/call,
without retries, returned HTTP 200 for all calls. Create saved revision 9;
reviews revised 9→13 and 13→17; final review bound to revision 17 returned
`accept`. Every review had camera-view observations and an exact captured PNG.
Reload recovered revision 17 without browser key storage. Sanitized evidence:
`docs/evidence/authoring-review/openrouter-focused-segment-20260924/`.
The harness passed, but Astra inspected all exact review PNGs, bounded
findings and the final scene before removing private evidence and rejected
visual quality: only three oversized blue berries surround a cyan canopy,
with stems not visibly connected to its branches. The model's `accept` is a
false positive. The structural report counted zero segment parts, so this
run does not prove live adoption of the new primitive. One own-origin
`net::ERR_ABORTED` request was observed, without page/console errors or
blocked external origins. The isolated server, database, build worktree and
temporary credentials were removed. Keep production authoring-review off.
Next: improve actual subject/support construction and review calibration;
do not repeat a paid run merely to chase an `accept` verdict.

Sep 24 procedural support segments: `geometry.parts` accepts a bounded
`segment` with local `from`/`to`, radius and color, so models can join visible
stems, branches and other supports by endpoint instead of Euler rotation.
Segments reject less than 0.001m length and nonpositive/out-of-range radius;
legacy parts remain valid. Generation and review guidance points the model to
actual contact locations. Astra reviewed the Luna diff and tightened the
near-zero guard. Forty-six focused geometry/strict-schema/review tests,
typecheck, formatting and the production build pass. A zero-provider browser
fixture passed in WebGL and forced Canvas2D with endpoint stems in a fruit
tree, including revision-bound initial/replacement captures and no unexpected
external requests. Astra inspected both initial images and saw all three
stems. Evidence: `docs/evidence/scene-review-segment-20260924/`. The software
fixture logs the expected WebGL-context failure before fallback; no other
page/console error occurred. This proves rendering, not live model use of
segments or final quality. Next meaningful milestone is one bounded Luna-only
live quality run with the focused review image and new support primitive;
inspect its exact private images/findings before deleting them.

Sep 24 focused scene-review capture: the review PNG now frames the projected
union of committed entity world bounds when a crop offers meaningful zoom.
Unknown bounds, unstable/eye-crossing projections, offscreen-only scenes, and
marginal crops retain the full game-canvas capture. Both WebGL and Canvas2D use
their current camera matrices; WebGL removes its render-local origin from
world bounds. The existing one-PNG, 128 KiB and rendered-revision contract
remains. Astra reviewed the Luna diff and ran a fresh production build plus
the zero-provider WebGL/Canvas2D browser fixture. Both renderers passed with
visible blue fruit and exact revision/readiness bindings. The images are much
more legible: WebGL initial blue fruit pixels increased from 3,563 in the
previous full-frame fixture to 8,105; Canvas2D initial increased from 383 to
4,518. Astra inspected the four actual captures. Evidence:
`docs/evidence/scene-review-focused-capture-20260924/`. The first fixture
attempt accidentally targeted unrelated H3 Studio on port 3040; it made no
Orbsie or provider call and its failed evidence was discarded before the
isolated production run. One remaining quality risk is that close framing
alone cannot make the model attach fruit stems or choose the right silhouette.
Do not run another paid quality test until the next substantive modeling
change; production authoring-review remains off.

Sep 24 camera-aware OpenRouter quality run: a fresh isolated production build,
Postgres migration, and exact-origin malformed-JSON HTTP 400 preflight passed.
Exactly four `openai/gpt-6-luna` default-tier calls, each capped at 4,096 output
tokens with no retry, returned HTTP 200. Creation saved revision 13; two
visual+structural reviews corrected it to revisions 24 and 30; the final review
of revision 30 still returned `revise`, so acceptance remains bounded-incomplete.
Each review request had the expected camera-view observations and exact PNG
captured privately; reload recovered revision 30 without persisting the key.
Sanitized evidence: `docs/evidence/authoring-review/openrouter-camera-aware-20260924/`.
Astra inspected all three exact review images and the final close-up before
deleting private evidence. The review images show the entire tree very small
(roughly 100 pixels tall in a 768×533 frame), making detail judgments hard;
the close-up confirms five blue berries with caps but floating/disconnected
stems, weak branch attachment, and fruit profiles that are too symmetric. The
model's camera-aware corrections improved visible count but did not resolve
these core defects. One own-origin generation request reported
`net::ERR_ABORTED`; there were no page/console errors or blocked external
requests. The isolated server, database and credentials were removed. Keep
production authoring-review off. Next: improve review framing to make the
subject legible while preserving scene context, then address attachment and
silhouette quality before spending on another live quality run.

Sep 24 exact review-input evidence: the opt-in live OpenRouter verifier now
writes each permitted review request's validated PNG into fixed-name mode-0600
files in its mode-0700 private directory, never in the repository. Its public
report retains only dimensions, decoded byte count, SHA-256 and write status;
unavailable/invalid inputs add no image text. The call cap and retry gate are
unchanged. Review-call summaries also record whether camera-view observations
were present, so the next live run can confirm that the new feedback reached
the route. Astra reviewed the Luna diff; 19 focused tests, typecheck, syntax,
formatting and diff checks pass. A direct Node 22 invocation wrote and removed
a private 1×1 PNG successfully. No provider call ran for this change. This
will allow the next live reviewer verdict to be compared against the exact
scene PNG it saw; private files must be removed after Astra inspects them.

Sep 24 camera-aware scene review: the renderer capture now optionally records
the camera's world-space position and forward direction with the exact rendered
revision. WebGL adds the render-local origin; Canvas2D uses its world camera.
The client forwards only this bounded numeric view, and the server validates
finite position, normalized direction and the existing project/revision
binding. Reviewer guidance now moves hidden or tiny details toward the actual
camera-facing support surface, keeps attachment contact, and avoids enlarging
the support as a shortcut. Legacy captures still work. Astra reviewed the
Luna diff and tightened surface-contact wording; 43 focused tests, typecheck,
formatting, syntax, and diff checks pass. A fresh isolated production build and
zero-provider revision-bound browser fixture passed in WebGL and forced
Canvas2D. Both renderer captures reported a normalized camera view facing the
fixture scene; fruit remained visible, revisions/readiness stayed bound, and
no unexpected external request occurred. Evidence:
`docs/evidence/scene-review-camera-view-20260924/`. The temporary server and
worktree were removed. A live camera-aware quality recheck remains pending.

Sep 24 higher-detail OpenRouter quality run: an isolated production build,
database migration, and exact-origin malformed-JSON HTTP 400 preflight passed.
The single bounded run made four `openai/gpt-6-luna` default-tier calls at
4,096 output tokens/call, no retry, all HTTP 200. Creation saved revision 13;
two visual+structural reviews corrected to revisions 20 and 27; final review
of 27 returned `revise`, so acceptance remains bounded-incomplete. Reload
recovered revision 27 without storing the key. Sanitized report:
`docs/evidence/authoring-review/openrouter-higher-detail-20260924/`. The
private findings and scene image were retained until Astra inspected them,
then removed. The dominant defect is now concrete: a very large brown canopy
occludes nearly all five blue berries; their caps, stems, tapered shapes and
branch connections are unreadable. Earlier reviews also found the subject too
small and moved/scaled it, but visibility remained poor; the final reviewer
additionally claimed top cropping, which the separately captured page image
did not obviously support. The browser recorded one `net::ERR_ABORTED`
generation request, no page/console errors, and no blocked external requests.
The test server, database and private credential files were removed. Keep
production authoring-review off. Next: provide camera-facing placement evidence
to review and target occluded details directly before another paid quality run.

Sep 24 review-image detail: the scene capture now tries a 768-pixel maximum
edge before its existing 512/384/256/192/128 fallback ladder, preserving the
single PNG API, aspect ratio, no-upscale behavior, and 128 KiB encoded limit.
The earlier procedural-fruit fixture's WebGL 512×360 image was only 44.7 KiB,
so it had unused room for detail; the software image was 94.1 KiB and may
need the prior fallback. Astra reviewed the narrow Luna diff; nine focused
capture tests, typecheck, formatting, and diff checks pass. A fresh isolated
production build and zero-provider browser fixture passed in WebGL and forced
Canvas2D. WebGL initial/replacement captures were 768×540 at 81.9/72.3 KiB;
Canvas2D initial fell back to 512×360 at 94.1 KiB, then replacement used
768×540 at 61.9 KiB. All retained visible blue fruit, exact revision/readiness
bindings, and no unexpected external requests. Astra inspected the scene PNGs;
the initial Canvas2D framing still renders the tree small. The fixture now
waits for the final rendered replacement revision instead of attempting an
intermediate revision. Evidence:
`docs/evidence/scene-review-capture-high-detail-20260924/`. This does not
prove live model quality or a completed authoring review.

Sep 24 authoring-review diagnostics: the four-call quality run's sanitized
report retained verdicts and revisions but lost the reviewer's defect text,
while its private scene image was removed before Astra inspection. The live
OpenRouter verifier now records bounded issue counts and own-origin failure
categories in its sanitized report. When private evidence is requested, it
writes a fixed-name, mode-0600 findings file outside the repository with only
bounded review issue summaries; summaries resembling credentials or links are
omitted. Future workers must keep private findings and the scene-only image
until Astra reviews them, then remove them. Sixteen focused tests, typecheck,
syntax, formatting, and diff checks pass; no provider or full E2E call ran.
The quality cause is still unproven, and the production authoring-review flag
stays off. A future live run should be tied to a substantive quality-loop
change, not diagnostics alone.

Sep 24 four-call live OpenRouter quality check: the first isolated setup attempt
stopped at exact-origin preflight because a backgrounded `next start` died with
its launcher shell; zero model calls ran. With a foreground server and verified
malformed-JSON HTTP 400 preflight, the single corrected test made exactly four
`openai/gpt-6-luna` default-tier calls, each capped at 4,096 output tokens and
without retries. All four returned HTTP 200: creation saved revision 17, two
visual+structural reviews corrected to revisions 24 and 30, and a final
revision-bound review returned `revise` with no calls left. Reload recovered
revision 30; no key appeared in browser storage. Sanitized evidence:
`docs/evidence/authoring-review/openrouter-four-call-quality-20260924/` (failed
zero-call setup) and `openrouter-four-call-quality-corrected-20260924/`
(bounded-incomplete). The worker reported five pointed blue fruit with green
caps and stems but subtle branch attachment; its private screenshot was removed
during cleanup before Astra could inspect it, so independent visual acceptance
is not established. One browser request failure lacks a classified cause; there
were no page/console errors or blocked external requests. Isolated resources
were removed. Keep the production authoring-review flag off; diagnose quality
feedback and preserve private images long enough for Astra review on the next
meaningful live run. Gateway credit remains negative, and ChatGPT live grant
remains unverified.

Sep 24 combined Canvas2D/coarse-pointer acceptance: one fresh production-server
run passed while the generation stream remained open and player movement
advanced 1.0664 units. The same browser then completed five collectibles,
portal win/reset at revision 22; seven collectibles, win/reset at revision 31;
and UI Undo back to five collectibles, win/reset at revision 32. The 844×390
coarse-pointer landscape checks passed with the chat sheet both closed and
open, no page overflow, and an accessible Edit hit target when open. Astra
inspected the report and desktop/phone screenshots. Evidence:
`docs/evidence/fresh-gameplay-software-coarse-20260924-rerun/`. Zero provider
calls; the temporary 3041 production server was stopped. The prior Undo stop
was intermittent and its root cause remains unisolated; this single green run
does not prove it cannot recur. Physical-device mobile acceptance is separate.

Sep 24 Android exported-wall acceptance: the `droidlm_api35_midrange` Android
15 emulator's Chrome 124 opened the freshly exported deterministic wall ZIP
through a read-only local server. With WebGL deliberately unavailable, the
actual Canvas2D player rendered the wall and touch controls at 412×786 without
viewport overflow. Holding the wall-directed Back touch reached a fresh wall
contact, scored 11, and left the player center at z=6.724 before the wall face
at z=6.944; the rear collectible stayed uncollected. No model, generation, or
external request ran. Astra inspected both screenshots and the bounded report;
syntax, formatting, and cleanup checks pass. Evidence:
`docs/evidence/android-solid-wall/`. Chrome's first cold CDP attachments were
unstable before the app loaded; the verifier waits for a stable initial tab and
reuses it. The final run passed and stopped the emulator/ADB mappings. This is
emulator software-renderer evidence, not physical-device or Android WebGL
acceptance.

Sep 24 solid-wall browser acceptance: the committed opt-in wall behavior now
passes one deterministic production-build fixture in the real editor. WebGL
keyboard and forced-software touch each blocked a ready wall, fired its
collision rule, and slid alongside it; visual-only static walls remained
traversable. The downloaded ZIP retained the ready solid wall and rule. Its
standalone player ran without external requests and kept the player at z=6.724
in front of the wall face at z=6.944 under held input, with wall contact and
score 11. The fixture made zero provider calls and recorded only the two
expected WebGL initialization errors from deliberately forcing software mode.
Astra reviewed the script, report, and WebGL/software/standalone screenshots;
syntax, formatting, and diff checks pass. Evidence:
`docs/evidence/solid-wall-browser/`. This is headless Chromium, not physical
Android or live model-authored wall acceptance.

Sep 24 bounded solid-wall milestone: Luna added an opt-in `solid` entity
behavior. Shared gameplay now blocks horizontal traversal using committed
geometry bounds transformed into world space, slides along walls, allows
vertical clearance, and emits wall contact IDs for game rules. Seed/coarse,
unready, and unbounded entities do not block. Astra reviewed the diff and
generation guidance, which limits physical-wall claims to bounded box-like
objects while leaving islands/cliffs visual. The focused gameplay, protocol,
and prompt tests (72 total), typecheck, diff check, and production build pass.
The prebuild regenerated the tracked standalone-player bundle and source
snapshot. This is local source-level evidence, not a live generated-world,
browser-wall, exported-playback, or physical Android acceptance result.
Gateway credit remains negative; computer-use Chrome remains unavailable, so
neither paid Gateway nor signed-in ChatGPT acceptance ran. Next: deterministic
browser wall traversal in both renderers and exported playback, then the
remaining provider/mobile gates when their prerequisites are available.

Sep 24 Canvas2D diagnostic completion: a clean `dd74a9e` production-build
coarse-pointer full fixture passed generation movement; five, seven, and Undo
back to five collectibles; win/reset for each; and landscape closed/open
bounds. It then timed out on the fixture's 5-second stable-frame gate for the
landing composer. The page stayed visible with a running renderer and no
runtime error, but headless SwiftShader had a 2.15-second RAF gap; the failure
screenshot showed the composer in bounds. Only the landing/reopened fixture
checks now allow 12 seconds for two stable RAF frames, with the same strict
viewport/overflow assertions. A production-build coarse-pointer layout-only
replay passed landing, reload, and reopened layout. Evidence:
`docs/evidence/fresh-gameplay-software-coarse-diagnostic-dd74a9e-20260924/`
and `fresh-gameplay-software-coarse-layout-settle12s-dd74a9e-20260924/`.
These runs are deterministic and headless; no live provider or physical-device
acceptance is implied. A single combined all-green report remains open.

Sep 24 combined Canvas2D/touch fixture follow-up: a production-build run
passed movement and all three gameplay phases, then failed only at the final
saved-world reopen check. The screenshot showed the composer in bounds; the
fixture was selecting between landing/workspace composers ambiguously. It now
selects the active main-mode composer and waits for a stable visible box. A
coarse-pointer layout-only replay passed desktop, portrait, landscape closed
and open, landing, reload, and reopened workspace. A subsequent combined run
passed movement, five collectibles, and seven collectibles, but stopped during
Undo gameplay before layout. The wrapper had discarded the underlying error
and masked the current phase's traversal with the earlier five-item result.
The harness now retains a bounded redacted failure summary and prefers the
failing phase's traversal; this correction has only syntax/format validation
so far. Evidence is under
`docs/evidence/fresh-gameplay-software-coarse-combined-20260924/`,
`fresh-gameplay-software-coarse-layout-reopen-20260924/`, and
`fresh-gameplay-software-coarse-combined-final-20260924/`. A single full
combined passing report and the cause of the intermittent Undo stop remain
open; no live provider calls were made.

Sep 24 fresh-gameplay renderer and mobile-fixture milestone: Astra reviewed
Luna's bounded freshness fix. A 50 ms JavaScript heartbeat stayed responsive
while headless SwiftShader delayed requestAnimationFrame by up to 2.7 seconds;
the deterministic gameplay observer now waits at most three seconds and still
requires a strictly newer observation. Focused tests cover delivery after one
second and rejection of stale frames. WebGL and Canvas2D fixture gameplay both
completed five collectibles, a seven-collectible edit, and Undo back to five,
each with win/reset. The subsequent Canvas2D workspace check initially failed
because Undo returned to Edit; it now explicitly enters Play. The landscape
fixture then confused a fine-pointer desktop viewport with mobile CSS and, in
coarse-pointer mode, treated the intentionally collapsed chat sheet as an open
panel. The corrected touch layout fixture checks the reachable closed handle,
opens the sheet, verifies the composer fits at 844×390 without page overflow,
and tests Edit. Its production-build layout-only run passed; no product CSS
change or provider call was needed. Evidence is under
`docs/evidence/fresh-gameplay-software-*20260924/`, especially the passing
`fresh-gameplay-software-webgl-regression-20260924` and
`fresh-gameplay-software-coarse-pointer-layout-20260924` reports. A combined
full Canvas2D gameplay-plus-touch-layout run and physical Android performance
remain open. Fine-pointer 844×390 short-window overflow is separately known;
the fixture now labels its coarse-only landscape check as skipped there.

Sep 24 production ChatGPT connection attempt: an isolated anonymous Orbsie
session on `https://orbsie.com/` received one real OpenAI device challenge,
but 183 status polls saw no grant before its ten-minute expiry. The attempt
was cancelled; a subsequent authenticated status read showed
idle/disconnected with no pending challenge. The expired private browser state
was removed. Zero ChatGPT model calls ran. The owner's signed-in Chrome still
was not exposed through computer use. A new read-only production browser
verifier checks exact-origin, mode-0600 session state, connection persistence
and local draft recovery while blocking all inference and writes. Its four
focused tests, typecheck, syntax and formatting checks pass. A live
disconnected-session run reached the app cleanly with no blocked API requests,
external requests or browser errors, then reported
`connection-not-established` before inference. Evidence:
`docs/evidence/production-hosted-chatgpt/`. The current Codex App Server
protocol exposes no provider-enforced 4,096-output-token field, so the
owner's live-test cap cannot yet be attested for hosted ChatGPT calls; the
verifier fails closed. This interim device flow also does not fulfill the
requested direct-return OAuth requirement.

Sep 24 Gateway read-only credit recheck: HTTP 200 still reported a balance of
`-0.0033684`. No Gateway inference ran. Keep the paid Gateway acceptance on
hold until this key has positive credit.

Sep 24 live-acceptance harness handoff: the OpenRouter browser harness now
recognizes the two-correction/final-verdict sequence, preserves the prior
three-call default, and requires both a four-call limit setting and an
explicit approval setting before allowing a fourth call. It checks the Luna
model, 4,096 output-token cap, default tier, no browser-visible retry,
decreasing review slots, exact revision/evidence chain, and reload recovery.
Astra reviewed the Luna diff and corrected final-review partial-verdict
validation so a nonmutating `revise` result is not rejected. All 13 focused
tests, typecheck, syntax, and formatting checks pass. No live model call was
made; the owner has been asked separately to approve one bounded four-call
OpenRouter quality run. Production feature flag remains off. Gateway credit
remains negative, and computer-use exposes no signed-in Chrome surface for
ChatGPT acceptance.

Sep 24 signed-in recovery milestone: production-build deterministic browser
fixture passed a four-request authoring review with three independent cloud
journal segments, chained snapshot tokens, and reload/recovery of final revision 8. The conflict path still stopped before a correction segment. Astra reviewed
the script diff and phone screenshot. Evidence:
`docs/evidence/authoring-review/signed-in-three-segment-20260924/`. Zero live
model calls; provider quality acceptance and production feature enablement
remain open.

Sep 24 external acceptance check: Vercel AI Gateway credit remained
`-0.0033684` on a single read-only authenticated request (HTTP 200; zero model
calls). Evidence: `docs/evidence/gateway-credit-check-20260924/report.json`.
Gateway live inference remains withheld until credit is positive. Browser
computer-use inventory still exposed no app or browser surface, so the owner's
existing signed-in Chrome could not be used for live ChatGPT acceptance.

Sep 24 real PostgreSQL admission check: a synthetic free-provider run completed
creation, admitted two correction reviews at remaining budgets two and one,
then admitted a final verdict at zero. Exact revised scene bindings and replay
rejection were exercised against temporary PostgreSQL 16; all three route/DB
tests passed with no model calls. The isolated database was removed.

Sep 24 four-call local integration: the browser loop now supports two bounded
correction-bearing reviews, each with a saved finding, independent cloud journal
segment, fresh canvas evidence, and exact scene binding check, followed by a
verdict-only final review. It stops on a nondecreasing second-review budget and
keeps the last committed scene. The 50 focused tests and typecheck pass. The
deterministic real-editor browser fixture passed WebGL and software paths,
including the new four-request software path: revisions 3 → 6 → 8, three
distinct rendered image digests, saved final state, desktop/phone screenshots,
and zero live model calls. Evidence:
`docs/evidence/authoring-review/four-call-browser-20260924/`. Astra inspected
both new screenshots. Production feature flag remains off. Next: production
build and full integration review, then a separately authorized bounded live
quality run before enabling the flag; Gateway still needs positive credit and
ChatGPT still needs a verified account grant.

Sep 24 bounded second-review implementation in progress: parser commit
`291bd90` accepts a remaining budget of two; ledger/migration commit `8f2cd9b`
issues three review slots for new runs, permits two correction-bearing reviews,
then one final verdict, and fences each by run, identity, exact revision/digest,
token, and expiry. Astra reviewed the diff, reran 15 targeted tests, and tested
the migration on both fresh and legacy PostgreSQL 16 schemas, including an
existing completed row, new default, widened constraint, and idempotent rerun.
The browser loop and four-call deterministic fixture are the current handoff.
Production feature flag remains off. This does not supersede the live
OpenRouter three-call authorization; a paid four-call run is not authorized.

Sep 24 post-form OpenRouter quality acceptance: one isolated local browser run
against `bb6ec50` used exactly three `openai/gpt-6-luna` default-tier calls
at 4,096 output tokens, all HTTP 200 without retries. Create saved revision
13, review corrected to revision 24, and final visual/structural review still
returned `revise`: bounded-incomplete. Revision 24 survived reload; no key was
stored in the browser. The aggregate report shows five lathe, five cone, and
five cylinder parts. Astra inspected the private image: all five blue fruit
are visible and taper toward a point, improving on prior round/occluded
results, but a convincing leafy calyx and visible branch attachment are still
missing. Evidence:
`docs/evidence/authoring-review/openrouter-blue-strawberry-form-20260924/`.
The isolated server/database were removed. Repeated three-call runs now show
that prompt guidance improves one defect at a time but the first-review-only
correction loop cannot finish the remaining defect; investigate a bounded
second correction/review phase with explicit cost and revision guards before
enabling production authoring review. Do not repeat the same paid test with
only another wording tweak.

Sep 24 post-visibility OpenRouter quality acceptance: one fresh isolated local
browser run against `bc3ee65` made exactly three `openai/gpt-6-luna`
default-tier calls at 4,096 output tokens, all HTTP 200 with no retries.
Create reached revision 13, first review corrected to revision 19, and final
visual/structural review still returned `revise`; outcome bounded-incomplete.
Revision 19 survived reload, no key was stored in browser storage, and there
were no page/console errors. Sanitized shape counts show five lathe, five cone,
and five cylinder parts. Astra inspected the private final image: all five
blue fruit are now visible with green caps/stems, an improvement over the
occluded previous run, but they look round rather than strawberry-shaped and
some appear detached. Evidence:
`docs/evidence/authoring-review/openrouter-blue-strawberry-visibility-20260924/`.
The isolated server and database were removed. Production authoring review
remains off; do not treat visibility improvement as full visual acceptance.

Sep 24 handoff after the latest quality diagnosis: commit `bc3ee65` adjusts
creation/review guidance to keep plural attached details recognizable from the
starting play view. It specifically tells the first review to move existing
obscured instances toward the visible side instead of shrinking them into
invisibility. The 45 focused prompt/review tests and formatting checks pass.
This latest wording has **not** had a new live provider run or deployment;
avoid claiming it fixed quality. The prior bounded run below proved that
lathe use was already working while visibility remained poor. Next meaningful
acceptance is one bounded live visual review after improving visibility
feedback/correction, followed by the production feature-flag decision. A
read-only Vercel AI Gateway credit request returned HTTP 200 and the same
negative balance `-0.0033684`, with zero model calls; paid Gateway inference
remains withheld. Computer-use still exposes no owner Chrome browser surface,
and live ChatGPT account grant remains unverified. The owner was asked to
complete a fresh ChatGPT connection in their own Orbsie browser and report
the resulting state.

Sep 24 post-proportion OpenRouter quality acceptance: an isolated local app
with fresh PostgreSQL used exactly three `openai/gpt-6-luna` default-tier calls
at 4,096 output tokens, without retries. Create, review, and final review all
returned HTTP 200. Initial revision 13 was corrected to revision 19; final
review still said `revise`, so acceptance is bounded-incomplete. Revision 19
survived reload and no key was stored in the browser. The new aggregate
telemetry confirms five lathe parts among 25 custom parts and shows their
declared scale-factor bins all moved from `halfToOne` to `belowHalf` at first
review. Astra inspected the private final image: most blue fruit is obscured
behind the canopy, with only a tiny visible fruit. Shape selection works;
placement, visibility, and one-pass correction quality remain open. Evidence:
`docs/evidence/authoring-review/openrouter-blue-strawberry-proportion-20260924/`.
The isolated server and database were removed; no live publication occurred.

Sep 24 proportion guidance and live telemetry: creation and visual review now
explicitly compare attached details to their supporting object and tell the
first review to resize or reshape disproportionate forms. The 45 related
focused tests and local production build passed. Astra reviewed and committed
Luna's sanitized live-harness shape/scale histograms; six targeted tests,
syntax, formatting, and diff checks passed. The telemetry is capped aggregate
evidence only, not actual world-space mesh dimensions.

Sep 24 ChatGPT failure-feedback release: Vercel deployed source commit
`115830b` to `https://orbsie.com/` (deployment
`https://orbsie-k5pb3tvfo-grappeggias-projects.vercel.app`). The read-only
production smoke passed: root 200, protected generation route 401, matching
player/worker hashes, visible browser canvas, no page errors or writes. Astra
inspected the landing screenshot. A production synthetic failed-completion
browser scenario also passed and exercised its retry action with two mocked
starts and zero external requests. Evidence:
`docs/evidence/production-release-20260924-chatgpt-feedback/`. This is not a
live ChatGPT grant or generation acceptance.

Sep 24 ChatGPT failure feedback: the failed device-login completion now carries
only a bounded, allowlisted failure category through the local session and
public route. The connection dialog shows a visible retry action and specific
guidance when the host reports disabled device-code sign-in; unrecognized raw
host errors stay private. Astra reviewed the Luna diff and browser fixture.
The 61 focused tests and production build passed. All 13 synthetic connection
scenarios passed in a local production browser run, including signed-out
anonymous connection, failed completion/retry, stale connection, mobile, and
logout paths; Astra inspected the failure screenshot. Evidence:
`docs/evidence/chatgpt-failure-feedback-20260924/`. This verifies failure
handling only. The prior live device attempt failed before a grant, and the
actual host failure reason remains unknown; no ChatGPT inference acceptance
has occurred.

Sep 24 lathe release promotion: Vercel deployment
`https://orbsie-7263rj9n6-grappeggias-projects.vercel.app` built and was
aliased to `https://orbsie.com/`. Read-only desktop release smoke passed with
root200, protected route401, no browser errors or writes, and deployed player
and geometry-worker hashes matching the local build. Astra inspected the
desktop landing screenshot. Android 15 emulator Chrome visual check also
passed on production: software renderer ready, 19,693 sampled visible planet
pixels, no page errors, blocked requests or horizontal overflow. Astra
inspected that screenshot. Evidence:
`docs/evidence/production-release-20260924-lathe/` and
`docs/evidence/android-production-landing-20260924/lathe-release/`. These
smokes do not establish live model quality, physical-device gameplay or fresh
publication acceptance.

Sep 24 ChatGPT local grant retry: with a separate ephemeral PostgreSQL
database, local optimized app and private browser session, anonymous provider
session creation and `/api/chatgpt/start` returned HTTP 200. A fresh OpenAI
device URL/code was shown to the owner. Before its stated expiry, host status
changed from pending/disconnected to failed/disconnected; the route exposed no
failure reason. No grant or ChatGPT inference occurred. The attempt was
cancelled (HTTP 200), and the local server, database, watcher, temporary env
file and private browser state were removed. Do not reuse that code. Further
work needs to diagnose the early host failure or start a fresh coordinated
challenge; the prior attempt does not prove direct subscription OAuth.

Sep 24 post-lathe OpenRouter quality acceptance: one fresh isolated local run
used exactly three Luna default-tier calls at 4,096 output tokens, with no
retries. Create, review, and final review all returned HTTP 200. Review bound
revision 11 to 17; final review of revision 17 still said revise, so outcome
is bounded-incomplete. Five ready entities had 20 custom parts, including four
blue. Reload recovered revision 17. Astra inspected the private scene capture:
two oversized smooth blue forms hang below a tree-like green form, without a
clear strawberry silhouette or small details. The shape histogram was not
captured, so actual lathe use is unknown. This is a model composition/scale
quality failure despite the working geometry capability. Evidence:
`docs/evidence/authoring-review/openrouter-blue-strawberry-lathe-20260924/`.

Sep 24 bounded lathe geometry integrated: custom parts can now carry a
finite, bounded [radius,height] profile revolved around Y. Existing part
shapes remain supported, and the schema rejects profiles on them. Generation
and first/final review guidance now emphasizes distinctive silhouettes over
color alone, and describes when to use a colored lathe part. Astra reviewed the
Luna diff; 74 focused tests, typecheck, formatting, and optimized production
build passed. The synthetic revision-bound capture passed in WebGL and forced
software rendering with tapered blue fruit still visible after an unrelated
catalog replacement; Astra inspected both renderers. No live model calls.
Evidence: `docs/evidence/scene-review-capture-lathe-20260924/`. The capture
shows stylized pointed blue fruit, but live model selection and detailed
strawberry quality remain to be validated with a new bounded provider run.

Sep 24 OpenRouter blue-strawberry structure acceptance: one isolated local
authoring-review run used exactly three Luna default-tier calls at 4,096 output
tokens each, all HTTP 200 with no retries. The initial saved revision 9 had
four ready entities and 12 custom parts (six blue); review revised to revision
13 with 21 parts (12 blue), recovered after reload. Final visual+structural
review still said revise; outcome bounded-incomplete. Astra inspected the
private scene capture: blue fruit is present but spherical, reading as
blueberries rather than strawberries. A generic colored lathe part is being
implemented to give the authoring model a useful tapered silhouette. Sanitized
evidence: `docs/evidence/authoring-review/openrouter-blue-strawberry-structure-20260924/`.
No key or private screenshot is in the repo.

Sep 24 Android production landscape landing check: on Android 15 emulator
Chrome at 866x308 landscape, the software renderer reached ready and the
planet/composer remained visible and within the viewport, without horizontal
overflow, page errors or blocked requests. Astra inspected the screenshot.
Evidence: `docs/evidence/android-production-landing-20260924/landscape/`.
This is landing-only emulator evidence, not full landscape or physical-device
gameplay acceptance.

Sep 24 existing-publication mobile check: an older signed-out published Orb
loads its controls but has a blank world on Android Emulator SwiftShader; its
immutable artifact predates the fix. The same public project/index data served
locally with the current committed player runtime rendered the island and
controls through compatibility graphics, ready with no page errors/blocked
requests/overflow. Astra inspected both screenshots. Evidence:
`docs/evidence/android-published-replay-20260924/`. Fresh publication of the
fixed runtime remains unverified pending the publication approval; old
artifacts would need a separately authorized republish/migration to improve.
The current standalone player also passed the Android 15 touch/gameplay
fixture with software rendering enforced: score reached 7, restart, win and
loss paths passed, no cookies or external/model requests, and test resources
were removed. Evidence: `docs/evidence/android-current-artifact/` (rerun at
2026-09-24T09:36Z). This is emulator evidence, not a physical-device gate.

Sep 24 Android fallback production promotion: local and Vercel optimized
builds passed, and deployment
`https://orbsie-r62i23137-grappeggias-projects.vercel.app` was aliased to
`https://orbsie.com/`. The Android 15 emulator Chrome visual verifier passed
against production: software renderer ready, 19,688 sampled planet pixels,
no page errors, blocked requests or horizontal overflow. Astra inspected the
live screenshot; the planet is visible. Desktop read-only release smoke also
passed and Astra inspected its WebGL landing; deployed player and geometry
worker hashes match the local build. Evidence:
`docs/evidence/android-production-landing-20260924/production-after-fix/`
and `docs/evidence/production-release-20260924-android-fallback/`. This
closes the emulator landing defect, not the physical-device/mobile E2E gate.

Sep 24 ChatGPT local challenge: `POST /api/provider-session` and
`POST /api/chatgpt/start` both succeeded under a matching local auth origin.
The fresh device URL/code was shown to the owner, but no authorization
completed during the 180-second browser watch. No generation call was made.
A fresh device challenge is needed only when the owner is ready to authorize
promptly; the old code must not be reused.

Sep 24 Android renderer correction, local acceptance: a known Android Emulator
Google SwiftShader WebGL2 renderer now routes to the existing Canvas2D scene
before R3F mounts. This avoids a browser page error and preserves WebGL for
other renderer names. The Android 15 emulator visual verifier passed against
the local app: software renderer ready, 19,692 planet pixels in the sampled
region, no page errors, blocked requests or horizontal overflow. Astra
inspected the screenshot; the planet is clear behind the composer. A desktop
SwiftShader browser still selected WebGL and reached ready with no page errors.
Focused detection tests and typecheck passed. The visual verifier correctly
failed production before the fix with zero planet pixels. Production build,
deployment and repeat Android production check remain pending. Evidence:
`docs/evidence/android-production-landing-20260924/local-after-fix/`.

Sep 24 live-review observability: the bounded OpenRouter authoring-review
verifier now records stage, geometry-kind, procedural-part, and coarse color
counts for the initial and final saved revisions. The report excludes raw
colors, labels, prompts, object IDs and positions; counts are capped at the
scene schema limits. Astra reviewed the Luna diff; six focused tests,
typecheck, syntax, formatting and diff checks passed. No model calls were
made. A fresh bounded OpenRouter run is still needed to distinguish absent
fruit geometry from geometry that renders too small or out of view.

Sep 24 Android production landing diagnostic: Android 15 emulator Chrome
renders the production composer but the WebGL planet is absent even after
20 seconds. The page reports graphics ready, produces draw calls, and the
WebGL framebuffer contains planet color, but Android's displayed canvas is
blank. The same browser visibly renders the planet when forced onto Orbsie's
Canvas2D fallback. The WebGL renderer identifies as Android Emulator Google
SwiftShader. The original DOM-only smoke report was a false pass; visual
mobile acceptance remains open while a specific fallback fix is tested.
Evidence: `docs/evidence/android-production-landing-20260924/`.

Sep 24 procedural-parts production promotion: after the shared geometry fix,
full Vitest passed 1,717 tests (26 skipped) and the local/Vercel production
builds passed. Commit `8651a9c` refreshed the standalone player bundle. The
Vercel deployment at
`https://orbsie-80yqr4yev-grappeggias-projects.vercel.app` was aliased to
`https://orbsie.com/`. Signed-out read-only smoke passed: landing canvas and
composer visible, root200, protected endpoint401, no browser errors/writes or
external requests; deployed player and geometry worker hashes matched the
local build. The screenshot was visually inspected. `/api/config` still says
`authoringReview:false`, with hosted ChatGPT and generation enabled. Evidence:
`docs/evidence/production-release-20260924-procedural-parts/`. The live domain
serves the renderer fix, but no new provider-backed scene or public game was
created by this smoke.

Sep 24 rendered procedural-part acceptance: the zero-provider revision-bound
scene-capture fixture now builds a procedural `tree` with three blue fruit
parts and checks actual PNG pixels in both WebGL and forced Canvas2D before
and after an unrelated object's catalog replacement. It passed with no model
calls or external requests; both renderers kept the fruits visible. Astra
inspected all four scene captures: WebGL shows distinct blue spheres on the
front canopy; Canvas2D also shows them, though its initial framing makes the
tree small (224 blue pixels versus 932 in WebGL at 512px capture width).
Software catalog readiness reports only catalog assets, so the fixture now
asserts that renderer-specific contract. Evidence:
`docs/evidence/scene-review-capture-procedural-parts-20260924/`. Syntax,
formatting, and diff checks passed. This proves the fixed rendering path, but
the previous live OpenRouter project was removed; it does not establish whether
the model supplied `parts` in that run. Next: capture private scene structure
and an object-focused review view during one bounded live test; inspect whether
requested details are absent, tiny, or occluded before changing the loop.

Sep 24 procedural attachment fix: the scene schema had allowed `parts` on
built-in procedural kinds, but the shared geometry builder silently rendered
parts only when `kind:custom`. Built-in bases now retain their geometry and
append optional parts once, so a tree can carry colored fruit or other
requested details in the same object. The shared builder is used by WebGL,
Canvas2D and standalone playback. The generator guidance now exposes this
capability to the model. Astra reviewed the diff and adjusted the test fruit
position to touch the canopy; 29 focused geometry/prompt tests, typecheck,
formatting and diff checks passed. This is a concrete rendering-contract fix,
but the earlier live scene was not retained, so it does **not** prove that
ignored `parts` caused that run's missing blue fruit or that a fresh model run
will now be delightful. Next: zero-provider rendered WebGL/Canvas2D fixture for
built-in parts, then a bounded fresh provider quality test at a milestone.

Sep 24 production promotion: the accumulated branch through `e039b21` passed
the full Vitest suite (1,715 passed, 26 skipped) and an isolated production
build. Vercel production deployment at
`https://orbsie-n30t1nvrg-grappeggias-projects.vercel.app` completed and was
aliased to `https://orbsie.com/`. A signed-out, read-only production browser
smoke passed: landing canvas/composer visible, root 200, protected
generation-runs endpoint 401, no page errors, writes, or external requests.
The deployed player runtime and all geometry worker bytes match the current
local build; the landing screenshot was inspected. `/api/config` reports
accounts/publishing and hosted ChatGPT enabled, with `authoringReview:false`.
Evidence: `docs/evidence/production-release-20260924-review-off/`. This is
release health, not live ChatGPT/Gateway or new-publication acceptance. The
local build refreshed tracked player runtime/source snapshots because the
software renderer diagnostics changed; those generated files are committed
with this checkpoint and match the deployed runtime bytes.

Sep 24 OpenRouter live review after exact-origin preflight: isolated production
build and migrated DB passed; zero-inference malformed-JSON preflight returned
HTTP 400. One fresh `openai/gpt-6-luna` default-tier run used exactly three
calls at a 4,096-output-token cap, all HTTP 200 with no retry. Visual+structural
review revised initial revision 11 to revision 17; final review inspected
revision 17 with the same binding digest and returned `revise`. Revision 17
survived reload, the key was absent from browser storage, and no external
requests were blocked. The private scene-only capture was inspected and
removed: a rounded green canopy and brown trunk were visible, but no blue
strawberries were discernible at play scale. Thus the new prompt guidance has
**not** achieved subject-feature quality acceptance. Evidence:
`docs/evidence/authoring-review/openrouter-blue-strawberry-origin-preflight-20260924/`.
Next: collect bounded scene-structure/visibility evidence and improve the
correction loop or modeling recipe, not another prompt-only tweak. Production
authoring review remains disabled pending acceptance. The run's first build
caught a test-only TypeScript mock error; Astra corrected it (`0ee1129`), then
typecheck, focused tests, and the isolated production build passed. No further
live retry was made.

Sep 24 live-review origin preflight: before the browser can submit a model
request, the focused OpenRouter harness now sends malformed JSON from the exact
configured loopback Origin to `/api/generate` and requires the route's parser
HTTP 400. It never sends a key or prompt, cannot reach inference, does not
enter the three-call ledger, and rejects mismatched/rejected origins explicitly.
The preflight response body is not recorded. Astra reviewed the bounded change;
three focused tests, syntax, formatting, and diff checks passed. This is a
harness fix, not a successful rerun. Next: verify loopback `BETTER_AUTH_URL`
matches `ORBSIE_TEST_URL`, then run a fresh bounded OpenRouter quality test.

Sep 24 OpenRouter quality rerun after guidance change: isolated production
build/migration and model catalog preflight passed, but the browser's first
create request returned HTTP 403 before any scene revision. The harness
observed one create-route request and no review/final-review calls or retry;
upstream inference/billing is unverified. The sanitized diagnostic said
`transport-error`/unknown, not a classified provider rejection. A separate
read-only OpenRouter `/api/v1/key` request returned 200 for the local key. In
source, the route's `checkOrigin` throws an HTTP 403 before provider setup when
`Origin` differs from `BETTER_AUTH_URL`, while an upstream provider 403 becomes
a `GenerationProviderError`; therefore a loopback origin mismatch is the
leading **inference**, not yet proven. Evidence:
`docs/evidence/authoring-review/openrouter-blue-strawberry-rerun-20260924/`.
Next: add a zero-inference origin preflight to the harness, verify the local
app origin is configured consistently, and only then schedule a new bounded
live quality test. The prompt change has no fresh visual acceptance evidence.

Sep 24 blue-strawberry quality follow-up: generation and review guidance now
prioritizes defining silhouette, relative scale, visible attachment/support,
and unobscured requested features. When a catalog piece cannot express a
defining feature, the model should add custom/procedural geometry while
retaining suitable catalog pieces. The first review prioritizes root geometry
and visibility corrections; final review requires remaining core defects to
be reported rather than accepted. Astra reviewed the bounded diff; 45 focused
tests, typecheck, formatting, and diff checks passed. This is prompt guidance,
not a demonstrated quality fix. Next: one fresh bounded OpenRouter
create/review/final-review run, at most three Luna calls with 4,096 output
tokens each and no retry; inspect scene quality and revision persistence.

Sep 24 fresh OpenRouter blue-strawberry review: an isolated production app and
migrated database ran exactly three live `openai/gpt-6-luna` calls at default
service tier and 4,096 output tokens each. Initial creation saved revision 13;
visual+structural review revised it to revision 20, then final review examined
revision 20 with the same binding digest and returned `revise`. The quality
outcome is **bounded-incomplete**. A private scene-only capture showed a simple
aqua conical tree with blue fruit and green tops, so the recent subject-detail
prompt guidance has not established delightful output. The harness recorded
`failed` because an old fixed activity-text assertion rejected the new
remaining-issue message before reload verification. The browser local snapshot
contained revision 20, but reload persistence was not checked. Astra corrected
the harness to recognize the fixed partial-review prefix as a boolean without
recording the model's issue text; syntax, formatting and diff checks passed.
Sanitized evidence: `docs/evidence/authoring-review/openrouter-blue-strawberry-20260924/`.
No retry was made. Next: improve the generator/correction design using this
quality failure, then run a fresh bounded live review; do not claim acceptance
from this run.

Sep 24 Canvas2D fresh-gameplay stall diagnosis: two valid isolated software
fixture runs reproduced `no-fresh-observation` during the creation-phase first
platform approach. An opt-in component snapshot showed a mounted, visible,
focused page, active Play state, scheduled RAF and no renderer exception; the
second run measured a 1,133 ms RAF scheduling gap while the preceding frame
took 7.4 ms and its slowest draw took 24.6 ms. A separate 538 ms browser long
task occurred earlier and does not explain the final gap. Source and fixture
now expose bounded, opt-in boundary diagnostics; no timeout or gameplay change
was made because the scheduling cause remains unknown. Evidence:
`docs/evidence/fresh-gameplay-software-stall-diagnostic-20260924/`. Focused
software/gameplay tests passed 39/39, along with typecheck, syntax, and diff
checks. No provider calls ran. Next: capture browser scheduler/tracing evidence
or test the same lane on a different browser/device before changing the
freshness policy. Canvas2D seven/Undo gameplay is still unaccepted.

Sep 24 second local ChatGPT grant attempt: the owner offered to receive the
URL/code in chat, and a fresh isolated local production app, in-memory
PostgreSQL database, private Orbsie browser session, and Vercel-hosted runtime
issued one real OpenAI challenge. The verification URL/code were sent promptly,
but the challenge expired without Orbsie observing a grant. The two-call
Luna-only create/edit harness did not run and there were **zero model calls**.
The pending host was cancelled (HTTP 200), local app/database stopped, private
browser state removed, and ports 3159/35432 cleared. No code remains active.
The owner can request a new code when ready to approve it within ten minutes;
direct Orbsie HTTPS subscription OAuth remains unproven.

Sep 24 fresh flagship gameplay depth: the browser runner now resolves targets
from each saved revision and, for fresh worlds, requires real input traversal,
collection, portal win and reset after the seven-crystal edit and again after
UI Undo restores five crystals. Checkpoint-resume mode remains explicitly
structural-only. The deterministic zero-provider WebGL fixture completed all
three phases on one project (revisions 22, 31, 32; scores 5, 7, 5), and a
separate five-crystal run passed with the original platform spacing. The full
fixture used a shorter B-to-C gap and still required moving/bounce platform
contacts. Canvas2D failed during the creation-phase platform-B approach with
`no-fresh-observation`; its seven/Undo lanes were **not run**. Evidence:
`docs/evidence/fresh-flagship-gameplay-five-seven-undo-20260924/report.json`.
Astra removed formatting-only diff churn, preserved the seeded-mode HUD/Play
transition, reviewed the final change, and verified 82 focused tests,
typecheck, syntax, and `git diff --check`. No provider calls ran. Next: diagnose
the software observation stall, then run the fresh live story at a bounded
provider milestone; do not describe Canvas2D or live provider gameplay as
accepted yet.

Sep 24 fresh ChatGPT grant attempt after the continuation change: an isolated
Docker PostgreSQL database, local production app, and private browser session
issued a real OpenAI device-code challenge. The URL/code were shown to the
owner in chat, but the challenge expired without a grant. No ChatGPT inference
ran. The local two-call Luna/standard-tier harness passed its no-model
preflight only. The isolated ChatGPT host logout returned HTTP 200, the Vercel
Sandbox list shows the project hosts stopped, the local app/database were
stopped, and the temporary private environment/browser-state files removed.
No fresh code remains active. Browser computer use still listed no Chrome
surfaces. A new challenge requires a coordinated owner action and separate
live acceptance run; direct-return subscription OAuth remains unproven.

Sep 24 partial-review continuation: final `revise` results now put a concrete,
bounded finding into the parent conversation, save it when message capacity
allows, and offer an explicit button that drafts a follow-up prompt without
starting another model call. The action is tied to the saved project revision
and clears on a new run or project/revision change. The earlier review finding
is also saved before a correction journal segment begins. A production-browser
fixture caught two integration issues: a forming mesh settled just after the
five-second capture deadline, and generic suggestion CSS hid the follow-up
button. Review capture now waits up to ten seconds and the action has its own
visible desktop/phone styling. Focused store tests passed 12/12, typecheck and
production build passed. The deterministic production-browser review fixture
passed WebGL, software, partial-final-review, and signed-in journal scenarios
with zero live model calls; the 390px phone screenshot was inspected. Evidence:
`docs/evidence/authoring-review/partial-continuation-r3-20260924/`.
This does not establish live provider quality or physical Android performance.

Sep 24 hosted ChatGPT local acceptance preparation: with an isolated local
PostgreSQL database and production build, the browser created a transparent
private Orbsie session and obtained a real OpenAI device-code challenge. The
owner was given the verification URL/code in the live conversation. The code
expired without a completed grant; **no ChatGPT model call** occurred. The
isolated Vercel Sandbox host was explicitly deleted, local Next server and
database stopped, and temporary database credentials removed. Computer-use
still enumerated no Chrome browser surfaces. Luna prepared a two-call,
Luna-only, opt-in local hosted create/edit browser acceptance harness
(`30b1a46`); Astra reviewed its route guard and removed raw browser/console
message persistence. Syntax, formatting, opt-in refusal, and no-model preflight
passed. It has not run end to end and needs a fresh user-approved device grant
and private browser storage state. This interim code flow does not satisfy the
direct Orbsie HTTPS subscription OAuth requirement.

Sep 24 visual-quality follow-up: Astra reviewed Luna's small generation-guidance
change (`84740ff`) to prioritize a subject's defining silhouette, attached
forms, proportions, and requested colors at play-camera scale. Focused prompt
tests passed 20/20 and typecheck passed. This was prompted by the live blue
strawberry-tree scene's simplistic blue spherical crown and pink faceted
mushroom; it is a prompt-level improvement only and has **not** yet been
validated with a fresh provider call or shown to resolve the final `revise`
verdict.

Sep 24 follow-up OpenRouter review: a new three-call isolated browser run
completed without HTTP error after adding allowlisted review failure kinds
(`d2ae11c`; targeted tests 10/10, typecheck and production build passed).
The first visual+structural review corrected revision 14 to revision 16; the
final review checked that exact corrected revision and returned `revise`, so
acceptance remains **bounded-incomplete**. Revision 16 survived reload, the
provider key was absent from browser storage, and no external browser request
was allowed. The private screenshot was visually inspected; the shapes are
simple and the model identified a remaining issue. Sanitized report:
`docs/evidence/authoring-review/openrouter-live-3call-diagnostic-20260924/`.
The earlier 502 did not reproduce, so its exact cause remains unknown. The
old private scene capture included composited UI despite being called a canvas
screenshot; the harness now temporarily hides overlays and a no-model-call
browser check confirmed a scene-only image and restored composer. Do not use
the older private screenshot as privacy-isolated canvas evidence.

Sep 24 live OpenRouter authoring review: a new bounded three-call harness
(`0eeb1de`) ran against an isolated local production app/database with
`openai/gpt-6-luna`, standard processing and a 4,096-output-token ceiling.
Generation committed revision 15; the first visual+structural review requested
a correction and bound revision 17. The browser sent a final review for that
exact project/revision/run, but the route returned HTTP 502 after 6.7 seconds.
There were exactly three live calls and no retry. This is a failed/incomplete
acceptance, not an accept verdict. The sanitized report is in
`docs/evidence/authoring-review/openrouter-live-3call-20260924/`. Existing
terminal logs do not distinguish provider rejection from malformed response or
semantic validation; a bounded diagnostic improvement is in progress. The
failure path did not verify revision-17 reload persistence. The harness now
captures sanitized post-failure scene evidence on future runs (`bcba3ea`).

Sep 24 Android current-artifact acceptance: `scripts/verify-android-current-artifact.mjs`
repacked the pinned Gateway-generated revision-9 ZIP with the current local
runtime/CSS and both geometry workers, served it on loopback through ADB reverse,
and drove actual Android 15 emulator Chrome by CDP with WebGL forced unavailable.
The standalone game reached Canvas2D readiness with both generated objects
visible; touch Right scored 7, Restart reset, Forward won, Restart reset, and
Left lost. There were zero provider/generation/external requests, failed
responses, unexpected page errors, cookies, or viewport overflows. Four
screenshots were inspected; the simple software silhouettes and large optional
graphics advice are visible but do not obscure the score or controls. Report
and screenshots: `docs/evidence/android-current-artifact/`. This proves a
repacked **local** artifact on an emulator, not a newly published current-runtime
URL or physical-device quality. A read-only Sep 24 Gateway credit check again
returned -0.0033684, so paid Gateway inference remains withheld. Current
OpenAI App Server docs still show a localhost browser callback or a code-based
device flow; the requested direct Orbsie HTTPS subscription OAuth grant remains
unverified (see `docs/chatgpt-subscription-oauth-feasibility-20260922.md`).

Sep 24 fresh provider-artifact publication acceptance prepared: the saved
Gateway-generated revision-9 ZIP is pinned by canonical digest and its two
generated GLB hashes. `scripts/verify-provider-artifact-publication.mjs`
passes offline preflight and gates production execution behind
`ORBSIE_LIVE_E2E=1`, an exact `https://orbsie.com` origin, and an explicit
evidence directory. A live run will create one private test account, upload
the saved models, cloud-save the copied game under a fresh project ID,
publish it, and verify exact snapshot/runtime/model/manifest bytes plus
signed-out desktop and touch gameplay. `scripts/verify-android-gateway-publication.mjs`
is ready to check the resulting URL in Android 15 emulator Chrome with the
software renderer. The old published runtime failed this emulator preflight;
that result is not a test of the current runtime. No live publication has yet
run: account creation and public publication approval is pending. Browser
computer-use still exposes no Chrome surfaces, Gateway credit remains below
zero, and OpenRouter's two-call review run remains bounded-incomplete.

Sep 23 production promotion: Vercel production deployment
`dpl_7rrUPQyL4DE8RLTZw2WKWaQaxY5n` built Ready from the camera-framing
release and was promoted to `https://orbsie.com/`. Domain inspection resolves
to that deployment. The signed-out read-only browser smoke passed: landing
canvas and composer visible, root200, generation-runs unauthorized401, no page
errors, non-GET requests or external requests. Player runtime and five
geometry-worker hashes match local build bytes. `/api/config` retains
`chatgptHosted:true`, `chatgptGeneration:true`, accounts/publishing true and
`authoringReview:false`. Evidence:
`docs/evidence/production-release-20260923-auto-frame/`. No live model call,
signed-in ChatGPT consent or fresh publication was part of this release check.

Sep 23 initial-world camera integration: `dd9bc59` auto-frames committed
bounds once after a new landing-page build succeeds, using the shared
WebGL/software navigation command. Manual navigation, project changes,
playing, errors/recovery and later edits cancel or bypass that candidate.
The far-world deterministic browser journey passed in both Chromium
SwiftShader and forced Canvas2D: an object at 12 km appeared automatically
(5,591 and 48,849 centered teal pixels), then a manual zoom-out and Frame
restored it. Targeted edit, Play, reload, ZIP export and independent standalone
playback also passed in each lane with zero provider/external calls. Focused
navigation tests 21/21, typecheck and production build passed. Evidence:
`docs/evidence/far-world-browser/auto-frame-20260923-r2/`. The first harness
attempt used a disallowed `127.0.0.1` dev origin and stopped before canvas;
the passing rerun used `localhost`. Evidence reports pre-commit HEAD `5316714`;
the tested diff was committed unchanged as `dd9bc59`. Visual camera movement
can snap if a build completes after descent; smooth interpolation and review-
capture framing remain open. The change is now deployed as noted above.

Sep 23 second live OpenRouter authoring-review milestone: an isolated local
production server and fresh PostgreSQL database ran `openai/gpt-6-luna` with
standard processing, a 4,096-output-token ceiling, and exactly two permitted
calls. The first call committed project revision 18. A real revision-bound
visual-plus-structural review requested a correction; the browser applied it
and persisted revision 20. The third final-review request was blocked before
the server by the two-call guard. Reload recovered revision 20, the key was
not persisted in browser storage, and no external browser requests were made.
The run is explicitly bounded-incomplete, not a verified accept verdict.
Sanitized report: `docs/evidence/authoring-review/openrouter-live-accept-20260924/`.
The isolated test server and database were stopped after evidence capture.
A fresh Gateway read-only credits check still returned -0.0033684, so Gateway
inference remains withheld. Official OpenAI App Server docs rechecked this
turn still document a localhost browser callback and a device-code URL plus
code, with no proven hosted Orbsie subscription OAuth callback.

Sep 23 bounded software-landing performance probe: Luna measured five Canvas
gradient constructions and 16 color-stop calls per frame on the forced-software
Android 15 emulator at 412-by-786 CSS pixels. A temporary cache produced a
zero-difference frozen-frame image, but six-second frame-interval median
remained 33.4 ms and p95 varied from 66.8 to 83.3 ms. Callback median only
shifted from 0.8 to 0.7 ms. Astra accepted the no-change conclusion rather
than shipping an optimization without a reliable frame-time gain. The 21
targeted software-world tests passed; no new source or deployment resulted.

Sep 23 production release: local commit `0a28ae0` passed `npm run build`,
then Vercel deployment `dpl_2K6W21xkePP1Egkv9brNrbBEZFc4` built Ready in the
production environment and was promoted to `https://orbsie.com/`. Vercel
inspection resolves the domain to that deployment; the served player CSS SHA-256
matches the local build. A signed-out 390-by-844 production Chromium smoke with
WebGL deliberately disabled rendered the software planet and prompt composer,
with HTTP 200, zero generation requests, and only the expected failed-WebGL
initialization error. Evidence: `docs/evidence/production-release-20260923/`.
The same signed-out fallback also loaded in actual Android 15 emulator Chrome at
412-by-786 CSS pixels with a painted planet, prompt composer, and zero
generation requests; it remains emulator evidence, not physical-device proof.
A signed-out production mobile Connections check showed ChatGPT, OpenRouter,
Vercel AI Gateway and the three Quality/Balanced/Budget presets without an
Orbsie password. It did not start provider consent or inference.
This does not establish live provider create/edit, physical-device performance,
or publication acceptance. Production `/api/config` still reports
`authoringReview:false`; the three-call visual inspect/correct loop is not yet
enabled for users.

Sep 23 Android standalone current-player check: a previous real OpenRouter
world ZIP was locally repackaged with the current player build and loaded in
Android 15 midrange-emulator Chrome with WebGL forced unavailable. A 700 ms
Forward touch moved the player 2.79 world units; after release, movement
settled to zero within the following 500 ms. Jump raised the player 0.65
units. The software renderer stayed playable and made zero external requests.
The expected Three.js WebGL-context error appeared once during fallback.
The screenshot exposed compatibility advice overlapping the title and score.
The rebuilt player CSS now places the advice below the score in portrait and
above the controls in short landscape viewports, where the redundant footer
is hidden. Android DOM rectangles and screenshots show no overlap with the
header, score or controls in both orientations. The current-player touch
layout script passed portrait/landscape gameplay and synthetic safe-area
checks after this change. Evidence:
`docs/evidence/android-current-standalone-20260923/`. This is a local runtime
repackage, not a fresh provider export, public deployment, or physical-device
acceptance.

Sep 23 compact landscape advice: on short coarse-pointer landing viewports,
the compatibility-graphics banner now sits below the prompt composer and the
duplicate software-renderer status is hidden. The Android 15 emulator Chrome
production build at 866-by-308 CSS pixels showed the banner, composer and
topbar with no rectangle overlap; the gap below the composer was 4.95px.
Screenshot: `docs/evidence/android-software-landing-20260923/landing-android15-landscape-guidance-fixed.png`.
The fix does not address the emulator's WebGL compositor fault or prove a
physical phone's layout.

Sep 23 Android software-renderer resolution: phone-sized portrait and
landscape canvases now cap their 2D backing DPR at 1; larger canvases retain
the prior cap of 2. A local Android 15 emulator production-build check
observed a six-second settled median frame interval drop from ~50 ms to
~33.4 ms in both orientations with the planet still visible. The 95th
percentile remained ~83 ms in portrait and fell from ~100 ms to ~83 ms in
landscape, so frame pacing is still uneven. Evidence and both screenshots:
`docs/evidence/android-software-landing-20260923/`. The 866-by-308 landscape
capture exposed a separate overlap between graphics guidance and the composer;
the compact-landscape fix above resolved it. These measurements do not prove
physical-phone performance or automatic recovery from the emulator compositor
fault.

Sep 23 graphics failure acceptance: repaired the deterministic production-
browser script for the current parent-thread authoring activity messages and
added a direct software-canvas planet pixel check. The local production run
passed fallback visibility, fatal guidance, explicit retry/recovery, trial
preflight, active-generation cancellation and normal readiness with two
synthetic generation requests, zero live model calls, zero external requests
and zero unexpected page errors. Report:
`docs/evidence/webgl-failure-acceptance-20260923-r3/report.json`. A read-only
Vercel AI Gateway model-list request returned HTTP 200 with `openai/gpt-6-luna`
listed; that does not verify account credit or paid inference. Computer use
still enumerates no Chrome browser surfaces. The latest ChatGPT device
challenge expired without a grant.

Sep 23 software landing visual fix: the forced-WebGL-failure renderer now
draws a prominent planet, stars and dark sky during landing/descent rather
than a cream backdrop with a faint ellipse. The older workspace/play draw
path remains separate. Astra reviewed the Luna diff, corrected an initial
overpaint and reduced cached planet texture preparation to 256² samples.
`tests/software-world.test.ts` passed 21/21, typecheck and production build
passed, and an Android 15 emulator Chrome screenshot of the production build
confirmed the visible software planet at a 412-by-786 CSS viewport. See
`docs/evidence/android-software-landing-20260923/`. Physical Android, native
WebGL compositing and gameplay performance remain unverified.

Sep 23 Android graphics diagnosis: the current production build shows the
landing planet in desktop Chromium at the same 412-by-786 mobile viewport,
but Android 15 emulator Chrome shows only the page background and controls.
The emulator reports WebGL2 ready, issues thousands of draw calls with no
shader/link/GL errors, and `readPixels` finds planet-colored pixels in the
framebuffer. A separate minimal WebGL2 page cleared a canvas to red and read
back red `[255,0,0,255]`, yet the emulator screenshot remained blue (the CSS
page background) after settling. This isolates the observed blank screen to
that emulator's WebGL canvas compositing path; it does not establish a product
scene regression or physical Android behavior. Do not use this emulator's
WebGL screenshots as visual acceptance until its graphics backend is fixed or
replaced. The Orbsie software renderer remains available but was not a visual
match in this check. A fresh ChatGPT device challenge is pending owner grant;
do not record the one-time code here.

Sep 23 live authoring-review acceptance reached the first real review route on
an isolated local Postgres database and production build. The new
`scripts/verify-live-authoring-review.mjs` gates exact OpenRouter GPT-6 Luna,
default processing, a server/client 4,096-output-token ceiling and two total
live calls, blocks external browser traffic, and writes only allowlisted
sanitized evidence. A no-key browser preflight passed with zero model calls.
The first credentialed attempt failed before provider inference because the
local server inherited `VERCEL=1` from `.env.production.local` and therefore
expected a trusted Vercel forwarded-IP header; the server was restarted with
`VERCEL=0`. The corrected run made exactly two Luna calls: initial generation
committed revision 7, and a revision-bound visual+structural review returned a
targeted revise verdict. The browser applied the correction through revision
10, saved it, and recovered the same project/revision after reload. The third
final-review request was blocked before the server by the owner-approved
OpenRouter two-call cap; full review acceptance, Undo, gameplay, export and
publication are not established. Reports:
`docs/evidence/authoring-review/openrouter-live-create-20260923/` and
`openrouter-live-create-20260923-r2/`. Sanitized server events confirm distinct
request IDs and the review's admitted/revised terminal outcome. The direct
PostgreSQL review suite passed 14/14 after changing one stale GPT-5.6 fixture
to GPT-6 Luna (`050ca01`). Gateway still lacks credit. The fresh ChatGPT device
code expired without a grant, and browser computer use currently exposes no
Chrome tabs. Await owner guidance before raising the OpenRouter per-run cap.

Sep 23 far-world play start and camera accepted locally: an optional bounded
`game.spawn` supplies an explicit world-space player start for authored games;
legacy authored games without it keep the origin start. Rule-free worlds with
only distant ready content now start near the nearest resolved object, choosing
stable IDs on ties and preserving the origin when nearby or unresolved content
exists. WebGL and software Canvas share the same start on first Play entry,
project switch and reset. A temporary minimum Play camera distance keeps a
previously framed 600% editor view from clipping the world, without changing
the saved editor view. The standalone player was rebuilt. Astra reviewed and
returned empty-program, first-Play and multi-cluster gaps for correction.
`npm run build`, worker targeted tests/typecheck and the final deterministic
browser journey passed. Evidence:
`docs/evidence/far-world-browser/standalone-spawn-20260923-final/` (WebGL and
software Play/standalone visibility, edit/reload/ZIP, zero provider/external
requests); `standalone-origin-gap-20260923/` and
`standalone-spawn-20260923-r3/` retain the two observed pre-fix failures.
This does not prove live provider generation, authored far-game traversal,
physical mobile performance or fresh public deployment.

Sep 23 far-world deterministic browser acceptance: `scripts/verify-far-world-persistence.mjs`
ran against the local production build with fixture-intercepted generation in
Chromium SwiftShader WebGL and forced software Canvas. Each lane created a group
and entity at 12 km, framed the object with visible pixel evidence, edited its
geometry while preserving ID and coordinates, reloaded the local project,
exported a ZIP, and opened the same snapshot in an isolated standalone server
and browser context. Both passed with two fixture requests, zero model calls,
external requests or page errors. Evidence:
`docs/evidence/far-world-browser/acceptance-20260923-r6/`. Astra reviewed the
worker's first pass, required direct visibility assertions, calibrated them
against the actual WebGL and software screenshots, and reran the final script.
The published player starts at the origin, so this does not demonstrate a
playable 12 km traversal. Native GPU, growing-world memory/frame-time,
physical mobile and live provider far-world acceptance remain open. A fresh
read-only Gateway credit check still returned -0.0033684; no inference was run.
The owner-shared ChatGPT device code expired without a grant.

Sep 23 OpenRouter browser OAuth diagnosis: `Connect with OpenRouter` from
the local app navigated to OpenRouter's documented PKCE authorization route
with a localhost callback and S256 challenge. In the accessible Chrome profile,
OpenRouter's sign-in page showed “This action couldn't be completed” before
credentials were entered; a separate direct visit to its sign-in URL showed
the same message. The local PKCE and draft unit tests passed (12 tests).
The actual account grant/callback is therefore unverified; the prior API-key
live create/edit path is a separate passed milestone. No credentials or terms
were submitted during this diagnosis.

Sep 23 release visibility: the accessible GitHub Chrome tab is signed out and
shows remote `main` at `422e03b` (Sep 10). Local `main` is 617 commits ahead of
`origin/main` before this handoff. Current local features are therefore not
represented by that GitHub page; browser-based GitHub push/review and a fresh
deployment remain outstanding. A new ChatGPT device challenge was issued in a
separate local tab and its temporary code/official URL shared with the owner for
owner-entered consent; no grant or inference has been observed yet.

Sep 23 Android emulator touch-hold fix: the current OpenRouter standalone ZIP
loaded in Android 15 Chrome via loopback and displayed its movement controls.
A 700 ms hold moved the world but opened Chrome's text-selection toolbar on
the arrow. `src/player/player.css` and editor `src/app/globals.css` now suppress
selection/callout on touch buttons; the rebuilt player CSS candidate moved
without the toolbar on the same emulator. The old ZIP remained immutable.
`scripts/verify-player-touch-layout.mjs` passed portrait/landscape and
synthetic safe-area checks. Before/after screenshots are in
`docs/evidence/android-touch-hold-20260923/`. This is an emulator/CSS
candidate check, not a fresh export/publication or physical-device pass.

Sep 23 current-build OpenRouter live acceptance (`openrouter-post-residency`):
an isolated local production server with exact origin and 4,096-token ceiling
ran the standard two-call browser journey on `openai/gpt-6-luna`, low/default.
Both `/api/generate` calls returned HTTP 200; creation, selected material edit,
local recovery, export and standalone playback passed with no fallback,
external request or generation-budget violation. The harness checkout was
clean at `c1e8621`; the application source commit remained unrecorded in the
report, so this is not remotely attested deployment evidence. The captured
world has a structurally present island/tree/crystal but a small, sparse visual
composition. It does not satisfy delightful-asset, full flagship gameplay,
publication, or physical-mobile acceptance. Sanitized artifacts and the
exact-two-call report are in
`docs/evidence/provider-e2e/openrouter-post-residency/`. The isolated server
was stopped. During setup, a worker accidentally included the local test key
in a private tool result; it is absent from committed artifacts and was not
repeated. Owner should rotate that key when convenient.

Sep 23 renderer residency browser fixture accepted locally after Astra review:
`scripts/verify-formation-residency.mjs` drives an isolated 120-entity scene
through the actual WebGL World and software Canvas renderer. Chromium
SwiftShader observed 48 full formations/72 proxies after framing, after a
distant pan, and on reentry; offscreen selection retained one full formation.
The software path painted proxy markers at home, distant, and reentry and kept
its rendered revision settled. Desktop and 390×844 viewport screenshots and
bounded resource snapshots are in
`docs/evidence/formation-residency-browser/`. Astra tightened the harness so
unavailable WebGL, a missing capped state, page/console errors, or stale
software review state cannot report a pass. The rerun passed with zero model
calls or external requests, and TypeScript, syntax, and formatting checks pass.
These are SwiftShader/viewport observations, not native GPU, physical mobile,
or growing-world frame-time certification.

Sep 23 browser access and ChatGPT acceptance handoff: the owner's Chrome
extension surface is available again. A local production build is running at
`http://localhost:3001` with an explicit process-only
`BETTER_AUTH_URL=http://localhost:3001` override; `.env.production.local`
otherwise sets the public origin, so private-session POSTs from localhost are
correctly rejected. The browser created a private Orbsie session and received
a real ChatGPT device challenge. The existing Chrome profile recognized the
owner's ChatGPT account. The challenge expired without submission; final
authorization awaits browser-control confirmation for a new hosted Codex CLI
grant, then a fresh code must be issued. No ChatGPT inference or credential
export has occurred. The challenge/code is intentionally omitted from this
checkpoint. WebGL2 failed to initialize
in this Chrome profile, and the software Canvas fallback rendered. Local
browser integration, real ChatGPT create/edit, and representative GPU/mobile
acceptance remain open. The separate deterministic residency fixture was
completed and reviewed as noted above.

Sep 23 two-renderer formation residency integration accepted locally:
WebGL (`261f8c4`) and software Canvas (`a0e862a`) now cap completed ready
full visual resources through the shared policy while keeping cheap,
selectable proxies at resolved world bounds. Non-ready, pending replacements,
unknown-placement entities and current authoritative gameplay remain intact;
Canvas releases only owned clones and retains a proxy during lease reentry.
The worker's 44 focused Canvas tests, TypeScript, formatting and diff checks
passed; Astra reviewed the completed diff and fixed review/culling/per-face
issues during handoff. Integrated suite: 199 passed/6 skipped files, 1,693
passed/26 skipped tests. Next production build/TypeScript passed, standalone
player regenerated. These are deterministic checks: no browser memory/frame
times, Android/iOS physical-device checks, live provider create/edit, or fresh
signed-out publication acceptance has been established. Coarse proxy visuals
need design and mobile evaluation before release.

Sep 23 WebGL ready-formation residency accepted locally (`261f8c4`): after a
ready recipe has completed, Scene keeps at most the policy's 48 full visual
resources near/visible/selected and renders other completed entities as cheap
selectable world-space proxies. Unknown placement, forming, and new-recipe
objects stay on the full Formation path. Proxy selection promotes full detail;
same-recipe reentry uses completion hydration. Astra reviewed the worker diff
and corrected scene-review readiness for offscreen, collected, and game-hidden
proxies so they cannot strand a review. The worker's 36 targeted tests and
root's 23 focused tests, TypeScript, Prettier, and diff checks passed.
Integrated full suite, standalone player rebuild, browser visuals, memory,
frame time, and mobile acceptance remain open. Coarse boxes are only a proxy
approximation. Next slice: software renderer parity
(`docs/software-formation-residency-task.md`).

Sep 23 visual lease/gameplay authority accepted locally (`57ef4f4`): WebGL
tracks the recipe actually committed by each Formation rather than global
asset readiness, and both renderers keep metadata-backed ready collisions and
collection when a visual lease is absent. Pending targeted replacements use
the last displayed recipe until commit; generated jobs without bounds remain
provisional. Project-scoped display records and objective identity checks
prevent cross-project/stale-recipe leaks. Astra reviewed the diff, requested
per-entity and project-switch regressions, and accepted the corrections. Full
suite: 198 passed/6 skipped files, 1,676 passed/26 skipped tests; production
build/TypeScript passed and standalone player regenerated. Browser gameplay
and residency measurements remain open. Next bounded slice: a lightweight,
selectable ready-object proxy before Scene can evict full Formation resources.

Sep 23 completed-formation hydration accepted locally (`84f7479`): Scene
records only a ready, successfully loaded formation that actually reaches
progress 1; a same-recipe remount can show its final mesh without replaying
seed particles. Astra review caught a stale-resource race and required each
resource to carry its recipe identity before completion or review readiness
can advance. Records clear on project/entity/recipe change. Twelve targeted
tests, TypeScript, formatting and diff checks passed. No resource is evicted
yet; browser visuals remain unchecked. The current bounded worker slice
decouples committed collision metadata from visual lease readiness in both
renderers (`docs/visual-lease-gameplay-authority-task.md`).

Sep 23 pure ready-formation residency policy accepted locally (`85e7016`):
deterministic selection defaults to at most 48 full ready resources within a
256-unit focus radius plus 64-unit retention hysteresis, prioritizes selected
and visible IDs, and reports placeholders/reasons for other ready entities.
Non-ready formations remain outside the heavy-ready budget. Six focused tests,
TypeScript, formatting and diff checks passed; the selector is not wired to
renderers yet. The current bounded worker task preserves completed formation
presentation across an intentional same-recipe remount. Placeholder rendering,
asset lease release, collision readiness and scene-review integration remain
separate. Browser/mobile memory measurements remain open.

Sep 23 gameplay draw-culling parity accepted locally: software (`2ae0145`)
and WebGL (`9f45a28`) now skip offscreen rendering/picking using current
effective transforms and the player-follow camera while keeping complete
gameplay simulation and mounted formation state. The WebGL frustum updates
after the Player frame and before Formation callbacks, using renderer-local
camera and mesh matrices after origin rebasing. Forming, selected, unknown
and portal bounds remain conservative. Astra reviewed both diffs. Full
suite: 195 passed/6 skipped files, 1,657 passed/26 skipped tests; Next
production build/TypeScript passed and standalone player was regenerated
(`1c7eeed`). Browser draw-count/frame-time and mobile acceptance remain
unmeasured. Resource eviction is the next bounded requirement; visual asset
readiness currently influences collision fallback, so preserve game authority
while bounding memory (`docs/distant-formation-resource-task.md`). A pure
resident-ready selection policy is the current worker slice; renderer hooks,
placeholders, formation hydration and collision readiness are separate
integration steps.

Sep 23 software gameplay draw culling accepted locally (`2ae0145`): the
fallback renderer uses cached geometry-local bounds transformed by the
current runtime/game matrix and the player-follow camera frustum to skip
offscreen drawing and visual picks. Unknown or invalid bounds stay visible;
full simulation/contacts remain untouched. A game-program teleport becomes
visible without a project revision. Astra reviewed the diff; worker reported
14 focused tests, TypeScript, formatting and diff checks. Integrated build,
browser performance and visual behavior have not yet been checked for this
slice. WebGL gameplay draw culling is the current bounded worker task.

Sep 23 WebGL render-origin integration accepted locally (`c15f0ca`): settled
world content, player and terrain share a parent shifted by a stable quantized
origin, and the camera uses the matching local pose. Planet and transition
remain at zero until settled. Astra review fixed a light-coordinate mismatch:
the key light and target remain in the local visible frame rather than moving
another million units. Projection tests simulate Float32 positions at the
origin, 10km and both coordinate limits, including rebase continuity. Full
suite: 195 passed/6 skipped files, 1,651 passed/26 skipped tests; Next
production build/TypeScript passed and standalone player was regenerated
(`9870bcb`). Actual GPU shadow precision, browser visuals, Android frame
times and memory are unmeasured. Gameplay draw culling and distant formation
resource eviction remain open before release. Software gameplay draw culling is
the current bounded worker slice (`docs/gameplay-draw-culling-task.md`): skip
only rendering/picking work using effective current transforms; simulation
and contacts remain authoritative.

Sep 23 render-origin core accepted locally (`9374254`): a 1,024-unit
quantized origin with a 768-unit rebase threshold keeps camera-relative
positions small and avoids oscillation at cell midpoints. World/local and
camera-pose conversions reject invalid input without mutating authoritative
coordinates. Astra review found and corrected a midpoint thrash in the first
threshold. Five focused tests, TypeScript, formatting and diff checks passed.
`Math.fround` inspection showed a 0.1-unit offset at 1,000,000 world units
becoming 0.125, motivating the repair; this is not a GPU measurement.
WebGL scene integration is the current bounded worker task. Software Canvas
uses CPU double-precision projection and is not changed by this helper.

Sep 23 player-follow parity accepted locally: WebGL (`a74fef3`) and software
(`8f9ff03`) cameras now derive a temporary play view from the authoritative
player position while retaining saved editor heading/zoom. Both terrain
selections recenter on world-aligned 64m cells and conservative 4m height
buckets; software far clipping follows its active view. Stopping play returns
to the editor view, and map controls are hidden during play. Astra reviewed
both diffs. Full suite: 193 passed/6 skipped files, 1,642 passed/26 skipped
tests; Next production build/TypeScript passed and standalone player assets
were regenerated (`02194e3`). Browser visual, Android performance, precision
near coordinate limits, gameplay draw culling, memory eviction, provider E2E,
and deployment remain open. The next bounded rendering contract is in
`docs/gameplay-draw-culling-task.md`; resource and origin contracts are in the
adjacent task docs.

Sep 23 WebGL gameplay-follow slice accepted locally (`a74fef3`): a pure
temporary play navigation follows the authoritative player position while
retaining the saved editor heading/zoom. The WebGL camera uses the Player's
frame-priority -1 position without per-frame project writes, terrain refreshes
on world-aligned cell/height bucket changes, the far plane follows the active
view, and editor map controls are hidden during play. Astra reviewed the diff
and hid the disabled control cluster entirely; worker reported 29 targeted
tests, TypeScript, formatting and diff checks. This slice has not yet had the
integrated build or browser visual check. Software play-view parity is the
current bounded worker task; precision and resource eviction contracts are
recorded in `docs/render-origin-precision-task.md` and
`docs/distant-formation-resource-task.md`.

Sep 23 integrated render milestone accepted locally: WebGL settled-editing
formations are now frustum filtered without remounting (`2ebb664`), and the
software renderer clips entity polygons to the camera frustum before
projection (`f55f4d5`). Astra reviewed both diffs and focused tests. The
standalone player was rebuilt (`fed178c`). Full suite: 193 passed/6 skipped
files, 1,638 passed/26 skipped tests; Next production build and TypeScript
passed. No browser visual/mobile acceptance or deployment occurred. A bounded
player-follow contract is recorded in `docs/gameplay-camera-follow-task.md`;
that is the next slice. Geometry/asset memory eviction, distant-coordinate
precision, published playback and live provider acceptance remain open.

Sep 23 software visibility adapter accepted locally (`831afbc`): settled
editing caches world AABBs by project identity/revision and a visible-ID set by
camera/navigation/viewport, skipping offscreen `drawEntity` work. Gameplay
and transition paths remain uncullled because dynamic overrides must not
disappear. Picks and selected/portal markers now require finite centers inside
the viewport and camera depth range. Worker reported 14 targeted tests,
TypeScript, formatting and diff checks; Astra reviewed the cache and selection
gates. Software entity triangles still need near-plane clipping, and browser
visual behavior is unverified. WebGL draw culling is the current slice.

Sep 23 shared visibility core accepted locally (`9208cfd`): reusable keyed
world AABBs now include ready, coarse and seed entities through nested group
transforms, expand legacy moving entities by their root-space amplitude, and
retain unknown bounds as visible. A Three perspective-frustum selector keeps
invalid-bound entities rather than dropping authored content. Ready-only
frame-content behavior remains unchanged. Worker reported 22 targeted tests,
TypeScript, formatting and diff checks pass; Astra reviewed the far-coordinate
and motion semantics. The software editing-only draw/pick adapter is the
current slice; gameplay paths remain uncullable until dynamic overrides can
be included. WebGL adapter, precision and player follow remain open.

Sep 23 software open-ground slice accepted locally (`75bcec2`): after the
settled transition, the Canvas 2D renderer fills the view with the project's
ground color and clips its bounded world-aligned tile projections against the
camera frustum, preserving the landing gradient/ellipse. Root review removed
tile-by-tile tint seams and an unnecessary gradient allocation during editing;
software far clipping now follows the WebGL ground footprint. Focused tests
cover near-plane and offscreen tile projection. An unrelated but required
integration fix accepts finite distant structural review bounds near the new
world coordinates (`29806af`). Full suite: 190 passed/6 skipped files,
1,624 passed/26 skipped tests; production build/TypeScript pass and standalone
player was regenerated (`7d86397`). The fallback ground is intentionally a
flat solid color; its appearance variation and visual/mobile measurement are
still open. Entity culling, picking precision and gameplay camera follow are
next. This remains local, not deployed.

Sep 23 WebGL open-ground slice accepted locally (`b63b674`): the planet
descent keeps its small circular patch, then hides cylinder, water, pebbles
and contact shadows as a bounded 7×7 world-aligned tile neighborhood becomes
visible at flat y=0. Tile keys preserve overlapping geometry and root review
added explicit disposal for evicted geometry props after checking installed
R3F behavior. Camera far clipping covers the selected ground footprint. A
valid below-ground camera target now returns bounded selection rather than
throwing (`6522ea6`, 9 focused tests). Integrated suite: 190 passed/6 skipped
files, 1,621 passed/26 skipped tests; Next production build/TypeScript passed,
and independent player artifacts were regenerated (`a8b6d35`). No browser
visual seam or precision acceptance was possible here. Software ground and
entity culling are still open; do not deploy this partial renderer parity.

Sep 23 terrain chunk-selection core accepted locally (`435a158`): signed
world-aligned 64m base keys, power-of-two LOD, a bounded 7×7 selection sized
for the shared 43-degree/30-degree camera footprint including focus height,
and deterministic world-coordinate appearance at flat y=0. Root reviewed
negative-boundary, seam, revisit, 10km, coordinate-limit and max-zoom cases;
8 focused tests, TypeScript, formatting and diff checks passed. This is pure
selection, not rendered terrain. WebGL ground integration is the current
bounded task; software ground, visibility, precision and mobile measurements
follow. The disabled OrbitControls path was removed (`087a275`) after shared
gesture migration; TypeScript and formatting passed.

Sep 23 software gesture adapter accepted locally (`723ee55`): both renderers
now use the World-owned navigation controller/state, so fallback retains the
target, heading and zoom. Software pointer starts use current projected picks
to preserve entity selection; recognized drags/pinches suppress selection on
pointer-up. The software canvas scopes touch action and wheel handling to its
surface, and cancels gestures on blur/visibility/resize/unmount. Root reviewed
the diff. Integrated suite: 189 passed/6 skipped files, 1,612 passed/26
skipped tests; Next production build/TypeScript passed. Standalone player
artifacts were regenerated (`dcf1563`). Browser-level pointer timing, mobile
layout/gestures, and WebGL-to-software visual parity remain unverified because
the available browser control blocks Orbsie. This is still local and not
deployed. Next: ground/chunking, culling and precision slices, then real
browser/mobile and provider acceptance.

Sep 23 WebGL gesture adapter accepted locally (`32a0f18`): scene-surface
background drag pans, secondary drag rotates, wheel and touch pinch zoom;
entity-hit starts keep object interaction, and recognized navigation suppresses
selection clicks. Raycast picks the nearest visible relevant surface, touch
action is scoped to the scene canvas, and cancellation/resize/fallback reset
gesture state. Root review fixed a stale pointer-less click fallback and rapid
rotation reading an old React prop by using the live navigation state. Worker
reported 30 targeted tests, TypeScript, Prettier and diff checks pass. Pointer
timing remains untested in a browser. Software gesture input is the next task;
this is not deployable yet.

Sep 23 pure navigation gestures accepted locally (`2c9c1c3`): a renderer-neutral
controller emits pan, rotate, pinch and wheel commands from normalized pointer
inputs, tracks click suppression by pointer, defers object-hit starts, and
cleans up cancellation/blur/reset. Nine focused tests, TypeScript, formatting
and diff check passed. Astra reviewed the emitted coordinates against the
shared 30-degree camera elevation and heading contract. The WebGL adapter is
the current bounded worker task; software input integration and browser/mobile
acceptance follow. The contract assumes adapters supply CSS-pixel positions,
normalize wheel deltas, and exclude overlays/game controls.

Sep 23 empty-world frame-content correction: framing with no committed bounds
returns the default 24m camera distance at the origin, including on narrow
screens, instead of an arbitrary 20m workspace that pushed the camera far
away. The 15 focused navigation tests and formatting check pass (`9c801e9`).
Shared drag, pinch and wheel gestures remain in progress; no visual acceptance
or deployment is claimed.

Sep 23 shared navigation buttons accepted locally: one World-wrapper control
cluster serves WebGL, software fallback, editor and independent player. It
offers zoom in/out, a heading compass/north reset preserving target and zoom,
and frame content from committed ready-entity bounds. Bounds use actual local
geometry or checked-in catalog/generated metadata and nested world transforms;
tests cover distant groups, catalog assets and generated models. Root review
reset button readiness at WebGL fallback and removed an unnecessary landscape
chat-sheet resize. Full suite 188 passed/6 skipped files, 1,602 passed/26
skipped tests; production build/TypeScript and formatting pass, with regenerated
standalone player files. This remains local: mouse/wheel/touch gestures and
mobile/WebGL/software visual acceptance are not done, nor is streamed terrain.

Sep 22 navigation camera adapters accepted locally: the `World` wrapper owns
one project-scoped navigation state across WebGL-to-software fallback; both
renderers project the same target/heading/distance after the planet entrance
settles, reset on project change, and extend the far clip plane with distance.
Root review corrected transition start and end look targets to avoid visible
orientation jumps. The bundled independent player was regenerated from the
same sources. Full suite 188 passed/6 skipped files, 1,599 passed/26 skipped
tests; production build/TypeScript and formatting pass. This is not deployable
yet: OrbitControls are disabled until the shared buttons and pointer/trackpad
gestures replace them. Streamed terrain, precision and visual acceptance also
remain open.

Sep 22 shared-navigation core accepted locally: immutable commands now cover
world-space pan, zoom, clockwise heading from north (-Z), north reset retaining
target/distance, and frame-content from committed world-space bounds. Frame
distance accounts for portrait versus landscape aspect and vertical FOV. Root
reviewed the Luna diff and requested the viewport correction; 8 focused tests,
TypeScript and formatting pass. No renderer/UI adapter or gesture acceptance is
claimed. The next bounded slice is to wire this state into the shared `World`
wrapper and both renderers without crossing gameplay or object picking.

Sep 22 unbounded-world phase 1 accepted locally: entity/group position and
transform commands now allow finite ±1,000,000m coordinates, while local
geometry/scale/rotation limits remain bounded; gameplay no longer clamps the
player to radius 8.4, and the authoring prompt no longer assumes a mandatory
island. Tests cover far scene operations, v1 serialization, movement and
game-program interaction. Root reviewed the Luna diff. A full suite exposed a
pre-existing ChatGPT route-test mock omission introduced by the credential
recovery change; the two mocks now export the host idle lifetime (`a76ad27`).
Full suite 187 passed/6 skipped files, 1,586 passed/26 skipped tests;
production build/TypeScript, formatting and diff checks passed. This phase is
local only: fixed-island rendering, shared camera navigation, observation
bounds and chunked terrain/precision still need implementation and integrated
acceptance before deployment. The navigation contract is
`docs/unbounded-navigation-task.md`.

Sep 22 official OpenAI docs recheck: the documented App Server browser login
still sends its callback to localhost; the hosted success-page option does not
document a replacement HTTPS callback. External-token mode assumes the host
already owns authorization, and plugin OAuth runs in the reverse direction.
No public source established Orbsie's client registration or subscription
inference entitlement. Evidence and exact links:
`docs/chatgpt-subscription-oauth-feasibility-20260922.md`. Direct-return
subscription OAuth stays open as a provider dependency; the deployed device
code remains interim. Read-only Gateway credit recheck returned HTTP 200 with
balance -0.0033684 and no model call; paid Gateway E2E remains unavailable.

Sep 22 follow-up local acceptance: a process can die after reserving
`pending:<epoch>` and before binding a ChatGPT host. The vault now permits
explicit restart only after the placeholder is at least 11 minutes old (the
10-minute claim lifetime plus one-minute margin), with no current owner host
or remembered connection, using a database-time exact epoch/placeholder
comparison. A real PostgreSQL/service regression covers fresh and claimed
attempts, remembered credentials, restart and old-epoch callback refusal.
Worker 23 focused unit tests and two PostgreSQL cases passed; root reviewed
the diff and production build/TypeScript/format checks passed. Commit `faf6c48`
was deployed as `dpl_Bs1Sgzyuyc6i39mcVFW4uQMfnHF8`; Vercel CLI reported
Ready and the `orbsie.com` alias. No live model call or browser acceptance.

Sep 22 expired ChatGPT challenge repair accepted locally: a real PostgreSQL
reproduction confirmed that status hid the expired host while its bound owner
intent caused `/api/chatgpt/start` to return 409. The service now checks host
state and replaces only the exact expired intent under the owner epoch fence;
live pending logins, remembered connections, late callbacks and Disconnect
remain protected. Genuine live conflicts receive a safe status-check action.
The synthetic browser fixture shows expired → restart → new code with zero
provider requests (`docs/evidence/chatgpt-expired-challenge-recovery-20260922/`).
Root reviewed the diff and screenshots; full suite 187 passed/6 skipped files,
1,579 passed/25 skipped tests, production build/TypeScript, formatting and
diff checks passed. `next-env.d.ts` regenerated by the worker's dev server and
returned to its original tracked contents during the production build. Commit
`d2f5468` deployed to Vercel production `dpl_43oGviYEL27i59V2scKEF9s6s8Sk`;
CLI inspection reported Ready and the `orbsie.com` alias. ChatGPT consent,
model discovery and inference remain open because browser control's URL policy
rejected the Orbsie tab. No fresh device code or live model call occurred.

Sep 22 Android Chrome layout check: the live `orbsie.com` home page and
Connections dialog rendered in portrait and landscape on the Android 15
midrange emulator, using its software graphics renderer. ChatGPT and other
connection controls were reachable by scrolling. Evidence and exact limits:
`docs/evidence/android-chrome-20260922/` (commit `6a4925f`). No prompt,
provider connection, live model call, gameplay, or physical-device performance
was tested. Regular Chrome was subsequently launched with the owner's profile,
but computer use rejected binding the Orbsie tab under its browser URL policy;
the rejection explicitly forbids browser-surface workarounds. Browser-based
ChatGPT consent and signed-in acceptance remain unavailable in this session.

Sep 22 stream recovery accepted locally: unfinished initial/edit operations
remain visible while streaming but roll back to the last committed scene on
clean EOF, invalid output, read loss or Stop. Saved local state, Undo/Redo,
selection and gameplay state use that same baseline; a cloud journal's
provisional checkpoint remains available only through explicit recovery.
Provider, parser, transport, deadline, output-limit and completion-record
failures now have bounded terminal classifications and safe browser copy. The
API and hosted ChatGPT adapters withhold commit until durable completion.
Root reviewed the final worker diff, the rendered desktop/390×844 recovery
fixture (`docs/evidence/stream-resilience-20260922/`), diagnostic replay,
full suite (1,575 pass, 24 skip) and production build. No live model calls or
deployment; cross-provider live recovery acceptance remains open. Next bounded
implementation: `docs/chatgpt-expired-challenge-recovery-task.md`.

Sep 22 signed-in Chrome ChatGPT acceptance attempt: the owner approved the
current device-code grant, but the earlier challenge had expired and a fresh
`/api/chatgpt/start` returned HTTP 409 before issuing a new code. The browser
and software renderer are functional; no new consent or model call occurred.
An orphaned pending owner intent is a specific hypothesis, not yet proven by
the status-only production log. Reproduce and repair the expired-challenge
recovery with a Luna worker before retrying the consent. Direct redirect-based
OAuth is a separate requirement and remains unverified.

Sep 22 browser-access repair: regular Chrome was not running. The installed
ChatGPT extension in the Default profile connected after Chrome was opened on
the desktop. Computer use now exposes Chrome, and a fresh ChatGPT tab shows the
owner's signed-in Pro account. Use that browser for subsequent ChatGPT acceptance;
no live model calls were made during this check. Recheck the browser surface at
test time, since process/session availability can change.

Sep 22 browser review loop accepted locally: the editor now carries an explicit
review opt-in, saves the initial revision, captures revision-bound renderer
feedback, applies at most one targeted correction under a fresh cloud journal
segment, and publishes a final verdict. The root reviewed the worker diff and
the production-build WebGL/software desktop/phone fixture. Signed-in synthetic
cloud success and a conflicting latest-token refusal both pass, including
reload/recovery of the completed second segment. Evidence:
`docs/evidence/authoring-review-loop-20260922/`. Full unit suite: 1,570 pass,
24 pre-existing skips; production Next build and TypeScript pass. No live model
calls, deployment, or real provider review acceptance yet. The next bounded
implementation handoff is stream resilience; live authoring-review acceptance
still needs OpenRouter, funded Gateway, and the now-visible signed-in ChatGPT
browser.

Sep 22 default-model migration: Astra remains Quality; GPT-6 Luna replaces
GPT-5.6 Luna for app Balanced, hosted Balanced/Budget, free prompts, future
Luna worker configuration, and current live-test harness defaults. Budget for
API providers remains GLM-5.3-Flash. Provider model pages list the new ID;
local tests and production build pass, but no GPT-6 inference has run yet.

Sep 23 next independent handoff: `docs/stream-resilience-acceptance-task.md`
pins the unchecked stream-resilience requirement to actual provider/route/client
failure boundaries. The existing clean-EOF toast implies connection loss without
evidence; synthetic fixtures do not yet prove interrupted-run save/undo recovery
or the cause of frequent production failures. Implement after browser review
integration with one Luna worker, then gather live provider evidence when access
and Gateway credits permit. No stream-resilience completion claim yet.
`docs/authoring-live-review-acceptance-task.md` defines the subsequent live gate:
the older provider harness alone does not prove review calls, and the five-call
Gateway cap requires separate create/edit tests when each may use three calls.
Unbounded-world audit now identifies the shared ±100 protocol vector and
island-only model instructions in addition to player/camera/terrain limits;
`docs/unbounded-world-task.md` separates world coordinates, shared navigation,
chunked rendering and integrated acceptance into sequential Luna handoffs.

Sep 22 integration seam: `2b601cd` exposes `authoringReview` from server
configuration and preserves hosted opt-in; `ee97d7a` adds the API model's
admitted image-input header. Browser review request/response contracts are
`02d689b` and `bdf82a3`; shared structural feedback is `bf46488`. Private
ChatGPT review transport `e468f32` is accepted after root review: real
backend→handler→managed-runtime HTTP fixture proves accept, stale epoch and
abort/late reply; root 52 focused tests, typecheck, host bundle build and
format pass. Hosted web orchestration `d8b1504` is now accepted: credential
lease/status preflight precedes ledger admission, private results are bounded
and replayed independently, and seal/save/clear plus an exact-token failure
fence precede the public result. Root 56 focused tests, whole-tree typecheck,
format/diff checks, host bundle and production Next build passed. The real
durable→private HTTP→managed handler fixture includes accept, binding/epoch
tamper and held-work abort with mocked RPC/vault/admission. No live calls.

Sep 22 root browser handoff: `4c0c513` adds
`assertAppliedAuthoringReviewBinding` for the browser to recompute the authored
scene digest after correction; its focused test and format check pass. Browser
task `docs/authoring-browser-review-task.md` now requires this guard, re-derives
correction asset policy from the reviewed project, and pins the review opt-in
at submission. It also requires a fresh cloud journal segment for corrections:
the initial `commit_revision` closes the first journal. The browser review loop
is now integrated as described above. Feature remains off and undeployed; do
not claim live-provider E2E until its separate gate is accepted.

Updated 2026-09-22. Full goal remains **all prompt.md, E2E validated with
OpenRouter, Vercel AI Gateway and ChatGPT**. Not complete. Previous detailed
acceptance history: checkpoint-history/2026-09-13-before-durable-release.md and
checkpoint-history/2026-09-13-before-client-diagnostics-release.md.

## Execution

Astra low/default owns contracts, every diff review, integration and acceptance.
One Luna xhigh/default worker, no nested agents, Fast off. Hosted initial authority
handoff accepted after root review of final source, actual private HTTP wire
mutations, safe writer errors and non-cooperative late completion. Worker affected
five-suite61passed, HTTP/backend36passed; final private HTTP22passed and final
whole-tree typecheck passed. Root private-host bundle build and node syntax check
passed. Evidence authoring-hosted-authority-20260914. Private completion records
are negotiated before inference, consumed only after clean private EOF and stripped
from public output. Cancel fences completion; post-scene credential seal failure
stays separate. No live calls/deployment or complete browser review-loop claim.
Reviewer executor accepted after three focused handoffs and root final prompt
correction. Worker23targeted tests/typecheck passed; root final6targeted tests passed
(17 omitted by name filter), whole-tree typecheck and diff check passed. Actual
QuickJS expression evaluation and browser-style operation/provenance binding match
the server correction result. Evidence scene-review-execution-20260914. Both API
providers and hosted generator adapter return validated correction batches; exact
selection, configured format, API output cap, clean completion, image scope,
semantic all-or-none application and cancellation tested. Hosted generator is mocked;
not actual private-hop/browser/live E2E. No public review endpoint enabled/deployed.
Next is public review admission + managed hosted review operation + browser loop
under docs/agentic-review-loop-task.md, including its recorded review-ledger late
COMMIT cancellation gaps and diagnostics. Do not repeat finished investigation.

USAGE RESUMED: authoritative quota 31%used/69%remaining on 2026-09-22.
The owner's below20% stop rule remains active. Goal returned to active after
prior blocked audit. Review-phase ledger fence accepted locally: signal-aware
bounded admission/completion, retained exact private token through COMMIT
acknowledgement, independent cancellation cleanup and stale-token isolation.
Worker and root confirmed 21/21 ledger tests on real PostgreSQL15 and whole-tree
typecheck. No model calls. Root committed public/hosted review handoff contracts
54173bb and 18181a2. Public review coordinator/route for free, OpenRouter and
Gateway is accepted locally: shared signed identity/fingerprint, exact scene
binding admission, catalog/image preflight, one-call executor, failure cleanup,
typed review diagnostics and fixed low reasoning for recommended API models.
Root final 47 focused tests passed on real PostgreSQL, with typecheck and format
checks. It remains feature-flagged off and is not browser E2E. Next single Luna
task is the managed hosted private review transport in
docs/authoring-hosted-review-task.md; browser task follows in
docs/authoring-browser-review-task.md. Root committed the earlier
review-route/browser contract ef8e773. Initial/editor
review still not wired or deployed; current E2E objective remains incomplete.
Gateway credit read 2026-09-22 HTTP200 still -0.0033684 with zero model calls;
evidence docs/evidence/gateway-credit-check-20260922. Owner asked asynchronously
for funded test key/credits, no key requested in chat. CUA browser inventory on
2026-09-22 exposed no browsers/apps; owner signed-in Chrome is not yet selectable
in this session. Preserve owner request to use existing signed-in browser and
computer use for GitHub. These external blockers do not stop local integration.
Sep 23 read-only credit recheck remains HTTP200 -0.0033684, zero model calls
(`docs/evidence/gateway-credit-check-20260923/report.json`); current CUA
inventory still has no browser or app surface. Do not run paid Gateway
inference until credit is positive.

Initial API task finished. Root
accepted final API initial issuance/completion/failure wiring after three focused
review fixes. Retained initial token fences abort during COMMIT acknowledgement;
review admission atomically replaces it. Pool acquisition and local DB lock/query
waits are bounded, late acquired clients released. Free opt-in charges one prompt
and reserves three global units atomically; linked API has no email/free-charge
gate. Existing one-call path preserved. ORBSIE_AUTHORING_REVIEW=1 plus request
opt-in required; production not enabled, no public review endpoint/browser loop.
Root seven integration checks passed (no skips), including actual PG durable
commit held before acknowledgement -> cancellation -> failed -> review denied,
production route/parser malformed output and scrubbed writer rejection. Worker
54route/ledger compatibility checks,6PG ledger checks, final6pool acquisition checks
and typecheck/format passed. Evidence authoring-initial-integration-20260914.
No live calls, production migration/deployment or browser E2E in this handoff.
After hosted authority: reviewer execution and browser integration under
docs/agentic-review-loop-task.md. Full goal intact. Root separate accepted-source
production build2d02761 passed in/tmp/orbsie-authoring-initial-build-20260914.
Desktop/phone synthetic diagnostics regression passed, root viewed screenshots;
raw parser toast wording remains a recorded recovery UX gap. Evidence
authoring-initial-build-20260914. Build5290/fixture66708 exit0; server15549 stopped130.
This excludes active worker WIP; no deployment, live calls or physical-device claim.
Synthetic PG15 container orbsie-authoring-route-20260914 stopped and auto-removed
after acceptance; only synthetic test data. Initial integration commit3a97e3f.
New clean-context spawn failed host thread limit; reuse existing worker.
Ledger5cedb2e accepted after root fixes/review and actual PostgreSQL5/5 plus legacy
trial2/2 tests (zero skips). Worker unit/reset/trial14passed/1DBskip and typecheck
passed. Evidence authoring-ledger-postgres-20260913. Internal storage only; no
production migration/deployment or public review wiring yet. Temporary PostgreSQL
container stopped after acceptance; auto-removes, synthetic data only.
Shared typed scene-review result interface39a5bce: six targeted tests and typecheck
pass. Not wired to models/browser. Lifecycle/procedural-binding source review
9f8e7dd and next task6eddec8. Logging and SEO remain deployed and accepted.
Root owns release evidence, checkpoint, deployment and integration review.
Private completion-record schemaaf2213e is now wired through the authenticated
host transport in43113e8; schema13focused tests preceded the integration evidence
above. Initial/hosted contracts9d819f6 are accepted locally. Production enablement
waits for the complete bounded review loop.
Binding accepted after root regressions: production server/browser procedural
digests match, trailing NDJSON commit->command->commit fails without completion,
and pending-hook cancellation fails once and consumes late results. Shared
abort-aware lifecycle controller; ordinary Manifold recipes retained, source hashes
and stale provenance checked, failure-only hooks cannot turn failed or cancelled state into completion.
Worker broad targeted pass54tests before final two fixes; final focused30tests,
typecheck/format/diffcheck passed. Root reviewed all final changes and independent
production-path probes. Evidence scene-binding-review-20260914; rejected baseline
scene-binding-review-baseline-20260913 retained. No browser/live-provider E2E claim.
Important next integration constraint: callback AbortSignal alone cannot cancel a
DB transaction. Carry cancellation through lock/commit and inspect settled ledger
state; failure cleanup needs independent bounded headroom. Contract appended to
docs/agentic-review-loop-task.md. Do not enable public multi-call yet.
Root added flagshipJourneyAcceptance to every provider report/CLI:12focused
contract tests and2follow-on tests pass; two historical partial reports correctly
remain incomplete. Evidence flagship-journey-gate-20260913. Actual seven/undo/
standalone/publication traversal producers remain required. Whole-tree
typecheck passed with the first binding handoff; its behavioral review failed.

Quota last31%used/69%remaining: stop workers/live calls below20%. Read
/home/marcos/.cache/orbsie/read-codex-quota.py; stop workers/livecalls below20%.
Goal token accounting is not subscription quota. Live model tests Luna only;
end-user model choice unrestricted. API4096 output/call, Gatewaymax5/test,
flagship3calls, no blind retries. Hosted180s/512KiB are runtime/output bounds.
Never echo credentials. Use completion notifications, avoid status-only turns.

Browser availability rechecked Sep14: CUA getState still reports
CUA_REPL_ENABLED_SURFACES required. Registered Chrome DevTools list_pages works,
but existing ChatGPT page3 snapshot shows Log in/Sign up and OpenRouter page2 is
on sign-in. No new login flow, cookie access or raw CDP; owner signed-in profile
still unavailable. Do not treat the reachable signed-out profile as owner E2E.

## Production and accepted release

Production https://orbsie.com ->
https://orbsie-m7loroa8a-grappeggias-projects.vercel.app, source **4a9d2d6**.
Isolated checkout /tmp/orbsie-durable-release-20260913 at4a9d2d6. Local and Vercel
builds passed; deploy69452 terminal0, alias confirmed. Public/server build IDs
set4a9d2d6. Live crawler checks passed, including an existing shared world with
its own canonical URL and noindex metadata. Built desktop/phone diagnostic
regression passed. Evidence seo-live-20260913, seo-production-build-20260913 and
seo-main-flow-regression-20260913. Localserver90973 stopped. Zero model calls.
Prior logging b518e68 actual runtime log correlation and download/startup fixtures
remain accepted; startup480782d evidence in chatgpt-durable-deployment-20260913.
Release generated next-env/player runtime/source dirty; preserve before advancing.
Previous ecaacaf generated outputs stashed safely. Old checkout
/tmp/orbsie-chatgpt-release-4eb9ce8 and stashes preserved.

CLI /home/marcos/.local/bin/vercel, scope grappeggias-projects, projectorbsie;
project metadata copied into release .vercel/project.json. Credentials configured.
Protected production env at /home/marcos/.cache/orbsie/durable-login-production/
production.env0600 (parent0700). Do not print or copy into browser/test reports.
Vault base and additive intent production schema already migrated/verified.

Durable foundations and integration now deployed: encrypted owner-bound cache,
exclusive lease/epoch fencing, isolated authfile import/seal, owner-lock admitted
initialization, initial-login intent distinct from legacy migration, atomic revoke
and owner-host snapshot, status/models/generate reconstruction, rotated-cache save,
independent bounded cancel/finalize cleanup. Actual pinnedCodex0.153.4 empty-runtime
privateHTTP tests passed; real PostgreSQL races/abort/rollback passed separately.
Root corrected authority/deadline/release-before-stop gaps; detailed evidence in
archive. Actual provider refresh/restart/renewal still unproven.

Startup480782d: versioned provider+tier only in localStorage, guarded config/session/
status/catalog restoration, exact remembered tier, inline Retry/Reconnect, manual
change wins, explicit Disconnect clears, no free submission while restoring.
24focused tests/typecheck passed. Root corrected literal JSONnull BetterAuth
missing-cookie handling (confirmed library and actual production response).
Root browser fixture requires exactly1 synthetic Budget/Luna-low request AND final
assistant reply; reload/disconnect/config+session+status retry/malformed session/
delayed config/manual switch pass. Dev evidence chatgpt-startup-restore-20260913;
production-build evidence chatgpt-startup-production-build-20260913, commit81ef1bd.
Earlier run5 falsely claimed prompt success with0requests; rejected, not acceptance.
Earlier apparent session hang was StrictMode fixture failure; outages now recover
explicitly instead of depending on number of dev-mode startup requests.

Quiet activityecaacaf: intermediate messages coalesced at2seconds, first/terminal
immediate, stale timers cleared, geometry/input unthrottled;11focused tests.
Built desktop1440x1000/phone390x844 flat-message fixture passed, root viewed phone;
evidence quiet-chat-browser-20260913. Direct Quality/Balanced/Budget dropdown and
flat chat already deployed. Capture/creativeprompt/capability/image transport and
40minute bounded privatehost lifetime included; actual image/quality/provider proof
remains separate. No full inspect/correct loop yet.

## Remaining implementation and acceptance (preserve full prompt scope)

1. Logging/export/replay implemented and deployed (see below). Actual recurring
   interruption diagnosis and provider recovery acceptance remain. Clean EOF
   without commit alone does not establish network failure. Optional further
   private-host/control-route lifecycle logs remain a following extension.
   Contract resilience-activity-seo-task.md.
2. Actual agentic inspect/correct/finalverify loop: agentic-review-loop-task.md.
   Atomic anonymous/auth run ledger, reserve3callunits, max2reviews, same provider/
   model/effort, revision-bound image/typedverdict, oneundo/runcontroller, honest
   structural-only feedback if images unsupported. No hidden fourth call/retry.
3. Real owner ChatGPT create/edit/recovery/>10min renewal/reload/export/publish;
   actual image ingestion; OpenRouter OAuth callback distinct from APIkey success.
4. Gateway last ae3a478 Luna4096 returned seed then INVALID_SCENE_JSON op2,
   issues[]/finishReason:null. generation-framing-debug-task.md requires bounded
   private response capture/replay and sanitized regression; no blind retry.
5. Fresh3call flagship EACHprovider: playable duringgeneration, bounce5winreset,
   mushroomedit, slowplatform+2=>7winreset, Undo5winreset, reload/export and fresh
   signedout publication winrestart. provider-live-gameplay-task.md. Old immutable
   artifacts use old runtime; do not mutate them to manufacture acceptance.
6. SEO accepted on deployed4a9d2d6: homepage-only sitemap, crawler metadata and
   server-rendered text; shared worlds have own canonical and noindex. Future
   opt-in world discovery requires an explicit consent contract.
7. Unbounded world/navigation, both renderers/mobile/save/publication: contract
   unbounded-world-task.md. Current radial8.4 clamp/camera constraints unresolved.
8. Code-free browser-only ChatGPT OAuth remains feasibility requirement. Official
   docs still show localhost callback; external tokens require host-owned auth.
   No proven Orbsie HTTPS client/subscription entitlement yet. Device-code flow
   is interim, not completion. ai-connection-priority.md. No cookie copying.
9. Licensed asset collection/mixed-new-only/performance and browser-only modeling;
   10KenneyCC0/procedural evidence partial. No user Blender installation/connection.
10. Recent midrange physical Android+iOS Safari fullflows/perf, all freebudget/
    cancellation/isolation/UX checks, every remaining prompt.md item, GitHubpush.

## Access and resources

Owner requires existing signed-in Chrome. The Chrome extension surface became
available on Sep 23 and the owner profile now presents its existing ChatGPT
account on the official device page. No raw CDP or cookie copying. The local
device challenge expired without submission; a fresh one can be issued after
the authorization decision noted above.
GitHub operations via computer use; push pending.

Android emulator API35/Chrome124/2cores3GiB/SwiftShader preflight and saved Gateway
world replay passed (7score/win/reset/loss/restart), root viewed6screenshots;
android-player-replay-20260913. Not new generation/currentpublication/physicalperf.
Emulator removed/stopped; ADB physical devices absent on lastcheck. Terms consent
for specific USJuly30,2026 Google terms granted, noaccount/reportingoff. Shared
3040/3096 servers left untouched. Synthetic Postgres container stopped/removed.

Sep27 exact OpenRouter flagship ZIP Android replay (SHA256
7630cb95236386713f84c5fc40559273e37fec18b204ea242c6c8ba8f595978a) served the
archived runtime unchanged on API35/Chrome124. Readiness, Canvas2D fallback,
viewport, three moving-platform bounce contacts, five crystal collections, and
score5 portal win passed. Play again visibly returned to score0, but the single
run failed before fresh post-restart frame state was confirmed; report code
mislabels this as an incomplete collectible objective. Wrapper now waits for a
new frame; this fix was not rerun, so acceptance remains partial. Zero provider
or external requests; emulator evidence only, with WebGL untested. See
`docs/evidence/android-openrouter-flagship-20260925/retry-exported-zip-20260927/`.

OpenRouter .env.openrouter.local0600; Gateway private
/home/marcos/.cache/orbsie/provider-tests/gateway.env0600. No secret in reports.
Root local servers10522 terminal0 and98456 terminal130 intentionally stopped.
Production browser synthetic fixture47567 passed/terminal0: exactly1 synthetic
Budget request+reply and all recovery cases. Evidence chatgpt-startup-live-fixture-
20260913; root viewed phone screenshot. No provider calls. No root processes remain.

Gateway funding recheck: GET /v1/credits returned200 with balance-0.0033684 again
on2026-09-14T07:57Z (local Sep14); no model calls or billing changes. New evidence
gateway-credit-check-20260914; previous Sep13 evidence retained. Existing owner
funding question remains pending. Do not retry inference until positive credits or
owner funding confirmation. Evidence gateway-credit-check-20260913.

Gateway diagnostic update: one instrumented request using isolated deployed480782d
returned HTTP402 positive-credit-balance required (includingBYOK), no sceneoutput,
no retry. Owner async question pending to replenish account. This blocks Gateway
live acceptance only, not other implementation. Evidence gateway-framing-capture-
20260913; original runner_failed report preserved with corrected provider_rejected
classification in acceptance.json. Original malformed-output failure not reproduced.
Private exact257byte response at /home/marcos/.cache/orbsie/provider-tests/
framing-20260913/response.sse0600; parent0700. Tool9976cc9 adds bounded exactSSE
capture and nonblocking limit cancellation;10focused tests pass. No root processes.

## Accepted reproducible diagnostics

Server dba95bc: fresh request UUID and validated client-run header, JSON-line
phase/terminal counters/timings/build metadata, provider/schema/EOF/deadline/cancel
classification, credential cleanup independent of scene success. Rolling private
transport keeps body unchanged, optional headers compatible with old480782d host.
Worker85targeted tests+root8privateHTTP integration tests pass; actual Vercel logs
verified for both routes. Never expose global server history or arbitrary errors.

Client b518e68: 20entries/64KiB max, strict projection/no prompts/output/credentials/
URLs/unverified model IDs, stage/revision/typecounts/quality/renderer/finish info,
partial in-progress snapshots, authoritative clear epoch and terminal guards.
Download in recovery and all connection states; reload persistence and reset.
Storage denial tolerated. Direct NEXT_PUBLIC_ORBSIE_BUILD_ID compiled/verified.
Replay CLI executes production observer/protocol and client store fixtures.
Final worker22tests/3files+typecheck, replay2suites, build-ID helper8tests pass.
Root built and live-site browser fixtures pass desktop1440/phone390 EOF/parser,
IDs/build ID/privacy/reload/reset, no overflow/pageerrors. Startup regression
requires1synthetic Budget/Luna request+reply and recovery checks. Zero live model
calls; not physical-device/provider acceptance. See docs/generation-logging.md.
Evidence client-diagnostics-production-build-20260913, client-diagnostics-startup-
regression-20260913 and client-diagnostics-live-fixture-20260913.
