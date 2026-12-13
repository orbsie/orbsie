# OpenRouter-only authoring and GA plan

Proposed 2026-12-13 and subsequently authorized for implementation by the owner. The source, deterministic acceptance and outstanding release gates are tracked in [implementation status](one-shot-authoring-status.md). Acceptance targets below are not observed quality rates.

## Product contract and scope

One prompt should produce a coherent, usable game or editable model, with ordinary creative details filled in automatically. A follow-up should reliably change the requested behavior or part while retaining everything else. One-shot means **one user instruction**, not one model response. Orbsie may plan, build, render, test, and repair within an explicit budget. Ask a question only when an ambiguity materially changes the result; otherwise show a short, editable interpretation and proceed.

OpenRouter is the sole AI connection for this release, through OAuth or a tab-memory API key; sponsored prompts also use OpenRouter. ChatGPT subscription integration and Vercel AI Gateway are deferred, including their previous launch gates. Historical provider-authored worlds, baked models, exports, and conversations remain usable. Provider removal does not remove Orbsie accounts, cloud saving, publishing, or Vercel hosting.

The initial quality envelope is single-player browser games and stylized or hard-surface editable 3D assets: platformers, puzzle adventures, physics challenges, simple combat/survival, small management loops, props, machinery, modular buildings, and organic scenes. Multiplayer, AAA-scale worlds, arbitrary downloaded code, CAD manufacturing certification, and general character rigging are not implicit promises. Identify unsupported requests honestly and offer a useful bounded interpretation.

## Build on the existing implementation

Reuse the browser geometry workers and Manifold recipes, parametric assemblies, material slots, asset catalog and provenance, QuickJS game programs, Rapier physics, game modules, grid/level compilation, campaign checkpoints/resume, render-origin rebasing, revision history, cloud journals, review ledger, and independent ZIP player.

Relevant starting points:

- `src/lib/authoring-plan.ts`: validated dependency steps and requirements already exist. Requirements mostly describe ready entities, gameplay, or visual prose; gameplay proof is optional.
- `src/lib/authoring-checkpoint-policy.ts`: visual requirements are excluded from checkpoint completion. The plan needs stronger proof semantics, not another parallel planner.
- `src/lib/server/generation.ts` and `src/lib/server/scene-review-execution.ts`: generation context, tools, structured replies, and visual review already exist. Capability checks and scoped repairs need stronger coverage.
- `src/lib/store.ts`: staged generation, review, rollback, follow-ups, and final gameplay checks exist. Unify their terminal success criteria and persist unfinished obligations.
- `src/lib/asset-policy.ts`: catalog/new-geometry constraints are not a general selected-object write boundary. Add semantic edit scope and dependency validation.
- `src/lib/modeling-building-blocks.ts`, `parametric-assembly*.ts`, `game-modules.ts`, and `game-program.ts`: reusable foundations should become a composable authoring vocabulary, not fixed demo outputs.

## Intended build sequence

1. **Interpret:** produce a compact saved design contract: purpose, style, scale, named parts or game systems, controls, objectives, constraints, and explicit success criteria.
2. **Plan:** create dependency-ordered tasks with stable IDs, expected outputs, complexity limits, and acceptance checks. Distinguish mandatory functionality from optional polish.
3. **Build a usable core:** terrain/layout, player/camera, essential collision and game loop, or a model's principal silhouette and assembly. Let the user inspect/play early while refinements continue.
4. **Add detail:** reusable mechanics, geometry recipes, materials, effects, sound where supported, interaction feedback, and authored instructions. Retrieve only the relevant examples and API/schema slices.
5. **Verify:** run schema, reference, geometry, collision, state-machine, and behavioral checks; render revision-bound views; play the actual runtime using inputs. Review the original request, not merely whether the scene loaded.
6. **Repair:** apply the smallest patch to failing dependencies, re-run affected checks, and retain the last valid revision. Never award success by changing the requested goal or bypassing the player route.
7. **Finish:** show what works, any unmet requirements, and useful follow-ups. Save the design, editable recipes, proof results, and continuation state. Only verified results receive a completion claim.

## Ordered work packages

| ID | Work and owned area | Acceptance |
| --- | --- | --- |
| P0 | OpenRouter-only connection and release scope. UI, API policy, free-provider configuration, startup preferences, build scripts, docs. | No ChatGPT/Gateway choices or new requests; direct retired-provider API calls rejected before inference; free path cannot fall back to Gateway; OpenRouter OAuth cancellation/return preserves draft; historical worlds still open. |
| P1 | Establish the benchmark and capture current failures. Evaluation scripts and sanitized evidence only. | Fixed prompts, held-out variants, expected requirements, artifacts, exact source/model/endpoint, timing, token/cost usage, and all failures recorded. Rank work by observed user impact. |
| P2 | Durable design contract and acceptance graph. Extend `authoring-plan.ts`, protocol, project persistence, and run ledger. | Every mandatory requirement has a machine-checkable witness or explicit human visual criterion. Graph rejects missing/cyclic dependencies; contract survives save/reload/export; optional polish cannot hide a broken core. |
| P3 | Reliable bounded build executor. Generation, store, review ledger, workers. | Each stage has a typed result and idempotent commit. Core precedes polish. Stop, lost response, worker failure, reload, and budget exhaustion preserve the last good world. No hidden replay after an unknown model outcome. |
| P4 | Richer game composition. Game modules/programs, controllers, physics, campaigns. | At least four distinct game families demonstrate complete loops, readable controls, win/loss, replay, difficulty tuning, and independent export. Behavioral proof covers requested mechanics rather than only reaching a portal. |
| P5 | Editable model craftsmanship. Browser recipes, assemblies, material/geometry inspection. | Parametric dimensions, semantic parts and anchors, valid joins/clearance, deliberate silhouettes, consistent material scale, appropriate collision/LOD. Exact bake and editable source survive reload and export. |
| P6 | Reliable follow-up transactions. Context selection, edit scope, store/history, cloud journals. | Target resolution and write set are validated before mutation. Untouched entities retain IDs and content hashes. Dependent systems update together or rollback. Ten sequential edits, undo/redo, reload, and export preserve intent and playability. |
| P7 | Evidence-led visual and gameplay repair. Review execution, screenshots, verification workers. | Revision-bound multi-view inspection plus actual player-input tests; stale evidence rejected. At most the allowed repairs, then honest partial result. Tests independently define success instead of accepting model-authored assertions as proof. |
| P8 | Responsiveness and cost control. Context packing, caching, geometry scheduling, instrumentation. | Measured cold/warm first-usable times, frame/input latency, memory retention, call/token/cost distribution. No budget overrun; Stop remains reachable. Representative laptop and physical phone pass. |
| P9 | GA acceptance and operations. Release scripts, production checks, runbooks. | Full OpenRouter creation→follow-up→reload→export→publish→signed-out win/restart on final candidate; real OAuth and failure recovery; physical devices; tested rollback, monitoring, backup/restore evidence, final ledger reconciliation. |

Dependencies: P0 and P1 first; P2 establishes shared contracts before P3/P6. P4 and P5 can progress independently against those contracts. P7 joins P3–P6. P8 starts with baseline instrumentation and closes after integration. P9 is the final freeze. Keep one bounded ticket per worker and separate worktrees; the lead owns shared schemas and integration.

## Game capability work

- Make an authoring-level game specification: core verb, resources, progression, hazards/enemies, interaction rules, camera, controls, win/loss, reset, and tutorial cues. Compile to existing tested modules and the sandboxed program runtime.
- Add or strengthen reusable behaviors only where benchmarks show gaps: patrol/chase/attack state machines, health/damage/invulnerability, pickup/inventory/key-door chains, switches/sequences, checkpoints, timed waves, moving platforms, economy/spawn loops, and multi-stage progression.
- Separate visible artwork, interaction bounds, and physics colliders. Validate spawn safety, traversal distances, reachable objectives, camera framing, moving-platform contact, and reset semantics.
- Use deterministic seeds and fixed-step simulation for reproducible verification; replay the same action trace in editor and exported player. Include failure paths and a second round, not just a first win.
- Keep generic modules composable with model-authored logic. Do not satisfy an unfamiliar prompt by substituting the same treasure hunt with different colors.

## Model capability work

- Persist named functional parts, dimensions, anchors, symmetry/repetition relationships, assembly constraints, and editable recipe parameters alongside baked meshes.
- Prefer procedural structure for shapes that must change later; use catalog assets when permitted and helpful. Explicitly-new requests must not quietly become stock assets.
- Extend modeling coverage by measured failures: profile/sweep/revolve, shell/thickness, bevels/fillets within supported limits, repeated cuts, joined branches, panel seams, wheels/hinges, and attachment clearances. Reuse existing operations before adding a new geometry kernel.
- Evaluate silhouette from several views, proportion, accidental intersections, unsupported/floating parts, self-intersection/degeneracy where measurable, material readability, and triangle/texture budgets. Treat watertightness as requirement-specific, not mandatory for every decorative mesh.
- Distinguish procedural animation/rigid assemblies from skinned characters. Add richer character workflows only as separately accepted scope.

Current capability limits matter: the campaign manifest supports a linear chain of two to six levels; rigid-body physics currently has box/sphere bodies and one hinge; parametric assemblies have a small template set and restrictions on customized part layouts. Expand these only against concrete benchmark cases, with save migration and offline parity. Add anti-bypass gameplay checks where applicable: no-input wins, wrong-order puzzle completion, collecting without proximity, and crossing a locked gate.

## Follow-up behavior

Resolve “this,” “the left door,” “make the second level harder,” and “keep the shape but change the material” using selection, named parts, conversation intent, and the current revision. If two targets remain equally plausible, ask one focused question.

Before execution, produce an internal edit contract with target IDs, authorized fields, invariants, dependent IDs, and expected checks. Server and client validate it. A color change must not rewrite geometry or rules; a dimension change may adjust attached parts and colliders; a difficulty change should preserve visual identity and campaign progress according to explicit policy. Never silently expand a selected-part edit into a whole-world replacement.

Persist compact design decisions and unresolved requirements, not an ever-growing transcript as the only memory. Send focused scene summaries, recipe slices, impacted rules, and revision-bound images. Include dependency neighbors when necessary. Preserve one meaningful Undo baseline per user instruction; late results from old requests cannot overwrite later edits.

Support queued follow-ups at safe commit boundaries, explicit branch/variant creation for large redesigns, compare-before-accept for destructive changes, and “continue the unfinished build” using saved obligations. Existing queued-edit and campaign-resume code is the starting point.

## OpenRouter model and budget policy

Keep Quality/Balanced/Budget and explicit Advanced selection. Determine tool, schema, vision, context, and output support from the current catalog and actual endpoint; do not infer capability from a model name. A model without vision gets clearly labeled structural review. Never silently switch to a more expensive model or misrepresent a text-only review as image inspection.

Use structured schemas or tools where the selected endpoint supports them; validate all results locally regardless. OpenRouter documents endpoint-dependent structured-output support and `require_parameters: true` for routing to compatible endpoints. Tool results and scene data remain untrusted inputs. Sources: [OpenRouter structured outputs](https://github.com/OpenRouterTeam/docs/blob/main/guides/features/structured-outputs.mdx), [model capability discovery](https://github.com/OpenRouterTeam/docs/blob/main/guides/overview/models.mdx), [image inputs](https://github.com/OpenRouterTeam/docs/blob/main/guides/overview/multimodal/image-understanding.mdx).

Reuse current standard sponsored accounting (initial generation plus up to three review slots) and the existing Extended ceiling (ten calls/fifteen minutes). Allocate those slots deliberately; do not add a separate planning call outside the ledger. Enforce per-run and shared quotas, show extra review usage, and stop with usable partial work. Background work remains explicitly opted in with short-lived encrypted authority.

Development validation still follows the narrower existing authorization: DeepSeek via OpenRouter, up to two routine calls or three for approved review acceptance, at most 4,096 output tokens per call, zero automatic retries, and any narrower credential cap. This plan does not authorize larger test spending. Extended-budget live experiments need separately authorized limits before execution.

## Benchmark and proposed release thresholds

Start with 24 fixed prompts: eight games (platformer, physics, puzzle, exploration, arena, survival, management, campaign), eight models (organic, hard-surface, repeated, hollow, articulated, modular, multi-material, precision-fit), and eight mixed/edge cases (catalog/new-only, long-distance, multi-object, complex constraints). Keep eight additional prompts held out from prompt/example tuning. Version every prompt and expected rubric before running it.

Each case has follow-ups covering appearance, dimensions, behavior, count/relationships, a pronoun/selection reference, and a constraint such as “leave everything else unchanged.” On a smaller representative set run ten sequential edits and full undo/reload/export. Include cancellation, truncation, stale response, lost commit acknowledgement, worker failure, and failed publication replacement.

Proposed thresholds to ratify after baseline (targets, not observed results):

- At least 90% of in-scope first-prompt cases satisfy all mandatory functional checks without another user instruction; report fixed and held-out results separately, by game/model family and budget mode. Retain failed attempts in the denominator.
- At least 95% of follow-ups achieve the requested change; 100% preserve declared out-of-scope invariants in deterministic regression cases. No critical data loss, credential leakage, or false completion claims.
- Human visual rubric median at least 4/5 for recognizability, composition/proportion, material readability, and requested style; no category below 3 for an accepted artifact. Use independent review and compare with the baseline, not only model self-grading.
- Editor and independent player agree on gameplay/reset and saved geometry. Every accepted release case reloads and exports successfully; every core GA journey publishes and plays signed out.
- Performance starting targets: p95 frame interval at most 33 ms on the selected laptop and 50 ms on midrange phone, p95 input-to-visible response at most 100 ms while building. Define fixture complexity and device/browser versions. Track median/p95 first usable and completion times; set numeric time-to-result targets from the first baseline instead of inventing a promise.
- Six repeated travel/reentry cycles reach a resource plateau; no monotonically retained entity/geometry/texture counts. Report GPU memory where measurable and heap separately. Count model calls, tokens, cost, timeouts, partial results, and recovery success.

A 32-prompt suite is a release benchmark, not a statistically established global success rate. Use repeated runs at approved milestones and expand diversity as evidence accumulates. Unit/fixture tests run routinely; paid model/device matrices run at meaningful integration milestones.

## GA closure and deferred work

The former B01/B02/B06 ChatGPT gates and Gateway portions of the provider matrix are deferred by the owner's scope change. OpenRouter OAuth, honest recovery, model quality, physical iOS/Android, representative performance, exact publication, real failed replacement continuity, and final release verification remain required.

Before launch, reconcile source commit, generated player/worker bytes, production config/schema, and evidence; verify no retired-provider route can run inference despite stale environment flags. Confirm error/latency/cost alerts, quota exhaustion behavior, account recovery/deletion procedures, backup restore, and rollback ownership using the existing infrastructure. These operational checks are verification work until an actual missing implementation is found.

The owner subsequently authorized implementation and E2E testing. Existing narrow DeepSeek test budgets still apply. Source implementation and deterministic evidence do not substitute for live quality, real OAuth, physical devices, or operational acceptance.
