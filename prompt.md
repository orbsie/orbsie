# Build Orbsie

## Current owner scope — 2026-12-13

Owner update 2026-12-14: implement the full [catalog quality plan](docs/catalog-quality-plan-20261214.md). After being told Codex was at 19% and asked whether to override the below-20% worker/test stop rule, the owner instructed “continue.” This authorizes continuing implementation, Codex workers and validation below that threshold for this catalog project. It does not replenish the exhausted eight-call live-provider validation allowance, authorize purchases, or change provider billing.

Latest explicit validation authorization: up to **eight fresh Astra-low direct OpenAI calls**, six creations and two follow-ups, each capped at **16,384 output tokens**, with **zero retries, review calls or automatic continuations**. This is a separate finite allowance after the two historical calls below. Reserve each request in the persistent live-validation ledger before sending; failed attempts consume their slot. Use an isolated capped deployment and preserve the production 65,536-token default with compaction. See [live validation procedure](docs/game-delight-live-validation.md) and [current checkpoint](docs/development-checkpoint.md) for consumed slots and evidence. This authorization does not remove the Codex capacity stop rule.

Latest accepted funding direction: use the **direct OpenAI API**, funded by the owner's activated Pro subscriber API-credit benefit. This supersedes the earlier OpenRouter-only and subscription-OAuth directions below. The owner explicitly authorized storing their supplied service-account key as sensitive production `OPENAI_API_KEY` in Vercel and switching server-funded Astra to `FREE_GENERATION_PROVIDER=openai`, native model `gpt-6-astra`, low reasoning, regular service tier. The latest owner request raises the generation default and maximum to 65,536 output tokens, preserving lower operator caps, compaction and separate review budgets. Keep existing saved worlds and explicit user connections working; do not silently fall back between providers. The old ChatGPT hosted connector stays disabled. Do not expose credentials or send them to development agents. Model access has been checked without inference; the consumed live-test allowance remains unchanged. Subscriber credits are API organization balance, not additional ChatGPT message allowance. Billing activation is reported by the owner; the app cannot infer credit grants from a valid API key.

OpenRouter is the only AI connector for the current release, including sponsored generation. Remove ChatGPT and Vercel AI Gateway from the available connection and generation paths. Defer their integration and acceptance gates; this supersedes conflicting provider requirements below. Preserve existing saved worlds, editable assets, account/cloud storage, publishing, and offline exports. ChatGPT cleanup/revocation may remain available for old connections. The owner authorized implementing [one-shot authoring and follow-up](docs/one-shot-authoring-plan.md), sustained iteration and E2E game testing. Follow [implementation status](docs/one-shot-authoring-status.md); existing live-test spending and quota limits remain in force.

The latest owner update selects **Astra low** (`openai/gpt-6-astra`, reasoning `low`) as the default for sponsored generation and new OpenRouter connections. Preserve users' explicit saved model choices. The owner also requested a [ChatGPT subscription integration plan](docs/openai-subscription-plan-20261213.md); this is planning only and does not re-enable the connector. For this milestone the owner explicitly authorized the **one remaining live-test call with Astra low**, at most 4,096 output tokens and zero automatic retries, review calls or continuations. The first DeepSeek call reached its output limit without a usable scene; keep that failed attempt in the evidence. This exception supersedes the older DeepSeek-only rule for the remaining call and does not authorize more spending.

The owner subsequently requested a **32,768-token default generation budget**. Apply this to standard, sponsored, Extended and campaign generation while preserving explicit lower credential/operator caps. Review judging retains its separate 4,096 default/8,192 maximum. This raises the product budget; it does not replenish the consumed live-test allowance. The active app still uses OpenRouter billing, and the OpenAI subscription connector remains disabled. The owner also requested the model-to-full-game clarification failure fix and a parallel [detailed games plan](docs/detailed-games-plan-20261213.md).

Latest owner direction: replace Astra's funding route with the owner's OpenAI subscription through a supported browser connection. This supersedes the planning-only deferral above. Registration and the approved browser inference grant are still external dependencies; do not re-enable the retired hosted connector or claim subscription billing before verification. See [owner registration packet](docs/openai-subscription-registration.md). Keep the 32,768-token product default and bounded compaction work; the subscription preview rejects `max_output_tokens`, so its enforceable output control remains to be established. No further paid live validation is authorized by a product-default change.

At an initial generation output limit, compact the accepted working scene and resume within the same build, at most twice. Claim capacity before each additional request; review-bound runs use their existing reservation and retain a final review slot. Preserve Stop and an overall deadline. If capacity runs out, offer an explicit resumable pause from the last safe checkpoint instead of falsely marking an unfinished game complete.

- Provider connection must not require a separate Orbsie email/password login. ChatGPT authorization, OpenRouter OAuth, and Vercel AI Gateway key connection must be reachable directly from a signed-out browser while preserving the draft. Establish any required secure browser session transparently; do not equate that session with verified provider identity. Orbsie email/password signup is optional. Verify fresh-browser connection, cancellation/failure, session isolation, refresh, and optional later account linking without credential exposure or data loss.

- Owner capacity rule: stop all subagents and running tests if a reliable Codex usage-limit signal shows less than 20% of the Codex allowance remaining, or the owner reports that threshold. Read quota through local Codex App Server account/rateLimits/read (local helper: `/home/marcos/.cache/orbsie/read-codex-quota.py`); use 100 minus usedPercent for the codex bucket. Recheck the live value instead of relying on a recorded percentage. An unbounded goal token budget is not quota evidence.

## Owner updates — 2026-09-07

- Remove user-facing demo mode. Every creation uses available free prompts or the linked API/account; otherwise preserve the prompt and ask for sign-in or a provider connection. Deterministic fixtures are test infrastructure only. This overrides earlier demo-mode requirements below.
- Commit and push coherent reviewed changes frequently throughout implementation.

- Keep Apache 2.0.
- Use GPT-6 Astra with low reasoning for the lead and GPT-6.2 Sol with high reasoning for delegated Codex work. Use regular processing with Fast mode off. The current team size and roles are defined in the execution plan below.
- Use the owner's Google Cloud project `orbsie` for private object storage and Neon PostgreSQL for relational data.
- Present Quality, Balanced, and Budget creation modes with provider-verified model recommendations. The chat model trigger opens these three choices directly in an anchored dropdown, without a settings dialog or confirmation. Keep connection management separate and put the full compatible model catalog under Advanced. Preserve drafts and support keyboard and mobile touch selection.
- Center the prompt over the globe, remove Island/Garden selectors, use the exact placeholder "What experience to build?", and support microphone dictation.
- All live model-backed tests must use DeepSeek only. This test-only authorization does not change development agent roles or the models available to end users. Verify the selected model ID before the run and fail if it is unavailable. Deterministic unit and browser fixture checks make no model calls.
- Initial delivery is approximately 30 minutes of implementation, with frequent GitHub pushes and deployment to the Orbsie Vercel app.
- The entrance planet should occupy roughly 80% of the viewport. Use a dark, space-like background.
- Remove approximately 80% of visible text and interface clutter. Focus on the planet and essential creation controls; omit landing branding, early-access labels, marketing headings and taglines.


## Development execution and quality plan

1. The project manager leads the six-agent team and owns the backlog, architecture, shared interfaces, acceptance, integration, and production releases. Assign each ticket an owner, a reproduction or opportunity, owned paths, dependencies, and a measurable acceptance check.
2. The product manager uses Orbsie in Chromium to baseline games, worlds, and editable objects. Capture prompts, artifact or request IDs, expected and observed results, time to a usable result where measured, follow-up success, and play or export evidence. Run fresh prompts alongside repeatable fixtures at milestones.
3. Run up to four `gpt-6.2-sol` engineering agents in parallel, one ticket and worktree each. Start with generation and recovery, 3D modeling and materials, gameplay and export, and editor and progress. Use fresh contexts and give agents the source and acceptance criteria for their tickets. Keep delegation with the lead. Each engineer reports changed files, targeted results, and unresolved risks.
4. Use completion notifications to drive follow-up. Avoid status-only polling and automatic continuation chatter. When explicit tool waiting is necessary, wait at most 60 seconds per blocking call and do not start a new turn solely to recheck unchanged state.
5. The lead reviews each diff and its effect on shared interfaces. Reproduce fixes against the integrated app and promote the release after the required checks. The product manager retests the latest build while the next tickets are in flight.
6. Run targeted checks per change and broader browser tests at integration and release. Distinguish fixture evidence from live model quality. Establish the first baseline across six journeys, fix the four highest-impact reproduced blockers, and record before-and-after results. Continue until the full roadmap's acceptance checks pass.
   - Authorized live validation uses DeepSeek through the existing OpenRouter connection. Routine runs use up to two calls. Bounded review acceptance may use a third call to judge a correction. Use at most 4,096 output tokens per call and zero automatic retries. Preserve narrower credential-specific caps. Extended user builds are bounded to ten model calls and fifteen minutes.

7. Keep regular processing for development agents (`service_tier = "default"`) and Fast mode off. User model choices follow the provider and application capabilities.
8. Repository configuration cannot disable host-level automatic goal continuation, change subscription accounting, or guarantee a 2x saving. Treat those as external settings and only report observed implementation outcomes.

You are the implementation agent for Orbsie. Act as a product-minded full-stack engineer and a skilled interactive 3D designer. Build the product described below, verify it in a real browser, and leave a working, reviewable implementation. Do not stop after producing another plan.

This is the complete project brief. You do not need the originating conversation.

## 1. Product, ownership, and delivery scope

- Product name: **Orbsie**. The owner has purchased **orbsie.com** and owns the GitHub organization **https://github.com/orbsie**. The intended platform production URL is **https://orbsie.com**; connect it to the platform's Vercel project using verified account/domain configuration when access is available.
- Build an Apache-2.0-licensed, open-source web application hosted on Vercel. Inspect the supplied repository and its instructions first. If starting from an empty workspace, use `orbsie` as the application/repository name; the intended repository is `orbsie/orbsie`, but do not assume it already exists.
- Audience: nontechnical people. Think of the accessibility of Lovable applied to small 3D games and interactive scenes. Users create, revise, play, and share their **Orbs**.
- The defining feature is an incremental, responsive creation experience: objects arrive as glowing spheres and visibly evolve into their final shapes while the scene remains usable.
- Each Orb is an independent project. The planet and parcel metaphor gives each creator a place to make something. For the initial release, parcels are a visual metaphor for independent projects, not a shared multiplayer simulation or a land marketplace.
- Deliver a **polished, working vertical slice with basic accounts**: prompt → streamed creation → playable preview → object-specific revision → saving → publishing → opening the public game. This resolves an ambiguous final scope answer in favor of a complete core experience.
- Build toward a small beta, but put visual quality and responsiveness ahead of a large feature inventory. Full social feeds, billing, collaboration, multiplayer, and marketplaces are later work.
- Make routine implementation decisions yourself and record meaningful assumptions. Use available authorized access for GitHub/Vercel operations. Preserve existing repositories, projects, and DNS configuration. If external credentials or configuration are missing, finish the local implementation and document exactly what remains unverified; do not claim a deployment or integration succeeded without evidence.

## 2. Nonnegotiable experience

The application should feel like bringing a tiny living world into existence.

1. The initial screen is dominated by a slowly rotating, glowing planet.
2. A floating prompt composer sits over the planet. It is the obvious way to begin.
3. Submitting a prompt starts generation and a continuous visual transition at the same time.
4. The composer drifts to the left and becomes the chat/history panel. Preserve the actual prompt, focus, and conversational continuity.
5. The planet rotates to reveal a chosen parcel, and the camera moves toward that location.
6. As the camera approaches, the parcel resolves into a locally flat, usable game area. The user should feel they landed on the planet, not switched to an unrelated page.
7. New objects appear at their intended locations as glowing orbs, then progressively change silhouette, material, and detail until they become the requested objects.
8. The user can play and request further changes while creation continues. Completed parts of the scene stay responsive.
9. Clicking an object highlights it and allows an instruction such as “make this taller,” “turn this into a mushroom,” or “make this platform move.”
10. Publishing creates a real, independently accessible game URL.

A generic chat interface beside a blank canvas, a loading spinner followed by a finished scene, or an animation applied only after the whole game is generated does not satisfy this brief.

## 3. Visual direction and language

Bright, alive, and cosmic. Use sunlit turquoise oceans, lush greens, soft atmospheric blue, warm highlights, and restrained lilac or coral accents. The surrounding space can be softly celestial, but the overall experience must not feel like a dark developer dashboard.

Give the planet real depth: atmosphere, soft cloud movement, rim light, gentle rotation, and hints of land and life. Prefer an art-directed stylized planet over a photorealistic Earth. Keep bloom selective so typography and controls remain crisp.

Use rounded, confident typography, generous spacing, and a floating, lightly translucent composer with strong contrast. Avoid a dense navigation bar and a conventional marketing hero full of feature cards. The planet is the product entrance.

Suggested starting copy:

- Heading: **A little world, made by you.**
- Composer placeholder: **What would you like to bring to life?**
- Action: **Create an Orb**
- Example prompts: **A tiny island treasure hunt**, **A bouncy space playground**, **A garden that responds to music**.

These are editable product copy, not rigid requirements. In user-facing controls say “Orb,” “Create,” “Play,” “Change this,” “Publish,” and “Share.” Keep scene graphs, patches, JSON, deployments, and compiler output in developer diagnostics. Provider names and credentials belong in connection settings, where users need them.

## 4. Planet-to-parcel transition

Use a persistent renderer and scene lifecycle. Keep the canvas mounted through the landing, descent, editing, and play states. Drive camera movement and UI movement from one coordinated transition controller.

- Anchor the parcel to a stable point and tangent basis on the planet. Orient the planet toward that point before descent, decelerating rotation as the workspace becomes active.
- Blend from globe scale to a detailed local patch with matching colors, lighting, horizon, and terrain. A flat local coordinate system is appropriate for physics and editing. Use geometry blending, level of detail, atmospheric occlusion, and camera framing to conceal the scale change smoothly.
- Do not simulate planetary gravity or continue rotating the playable ground underneath the player.
- Start generation immediately; do not wait for the camera animation or a complete game plan.
- Let the prompt move left over approximately 0.7–1.0 seconds and the initial descent take approximately 3–5 seconds. Treat these as tunable art direction. Do not artificially hold ready content behind a timer.
- The chat panel should settle around 320–380 px wide on desktop; the scene occupies the rest. Maintain comfortable framing as the viewport changes.
- Provide a small “Back to planet” control. Existing Orbs should reopen directly in their workspace, with a short optional arrival transition rather than repeating the full introduction.
- On small screens, use a collapsible bottom chat sheet so play remains practical. Respect reduced-motion preferences and provide a clear unsupported-WebGL fallback.
- If WebGL initialization fails, automatically use a playable Canvas 2D software renderer in both the editor and published game. Render the actual persistent scene and incremental updates; preserve editing, keyboard/touch controls, physics, moving platforms, collectibles, portals, scoring, win/loss and reset through the shared gameplay runtime. This is not a demo or static placeholder. Graphics-acceleration instructions are optional advice, never a requirement to play when the fallback works. Do not claim acceleration is disabled from WebGL failure alone. Block generation only if neither renderer can initialize, and preserve drafts, provider connections and committed worlds during recovery.

Implement explicit UI states such as landing, descending, building, editing, playing, and publishing. Build progress and camera progress are independent; a network delay must not freeze the interface.

### Unbounded implementation world and navigation — owner addition

When the user enters implementation mode (building/editing after the planet
arrival), remove the circular parcel constraint. The initial planet remains the
entrance, but the active workspace must extend freely in every horizontal
direction. This supersedes any fixed circular workspace boundary in earlier
parcel requirements; a larger hidden circle does not fulfill it.

- [ ] Remove radius-based authoring, camera and default gameplay restrictions.
  Objects can be generated, placed, selected and edited beyond the original
  parcel. Default terrain must extend or stream as needed without an artificial
  circular cliff. Explicitly authored islands, walls and game boundaries remain
  legitimate parts of a requested game.
- [ ] Add compact map-style navigation: visible zoom-in and zoom-out buttons,
  a compass showing the current heading, and a compass action that restores
  north-up orientation. Define north consistently in world coordinates across
  rendering, camera controls and saved projects. Resetting north preserves the
  current location and zoom. Provide a separate frame-world/return-to-content
  action so the user can recover after panning away.
- [ ] Support mouse/trackpad pan and zoom plus touch drag and pinch-to-zoom.
  Keep navigation distinct from object manipulation and gameplay controls;
  gestures on chat or controls must not move the world. Use accessible names,
  keyboard-operable buttons, comfortable mobile touch targets and reduced-motion
  behavior. Keep controls clear of the mobile chat sheet and player controls.
- [ ] Implement the unbounded experience through streamed/chunked terrain,
  visibility culling and appropriate coordinate-precision handling, rather than
  allocating infinite geometry. Preserve stable entity IDs and world positions
  through generation, navigation, save/reload, undo, export and publication.
  Runtime resource budgets remain enforced without imposing the old circular
  authoring boundary.
- [ ] Validate construction and editing well outside the former parcel, repeated
  long-distance navigation, zoom controls, compass heading and north reset,
  return-to-content, touch interaction and ongoing generation/gameplay. Cover
  both WebGL and software renderers, desktop and Android, persistence and
  independent published playback. Measure performance with a growing world;
  do not claim literal infinite memory, precision or rendering capacity.

## 5. Objects form from orbs

Create a reusable `OrbFormation` system. It is a core product component, not decorative polish added at the end.

An entity should have a stable ID and progress through states such as reserved → seed orb → coarse form → refined form → ready. A reservation appears when the model has actually identified an object and its placement. Refinements should arrive as separate validated operations when possible, so the user sees genuine incremental work.

- Spawn the seed at the intended position and approximate footprint. Use a subtle pulse and bounded growth rather than intrusive flashes.
- Morph the silhouette visibly. For compatible procedural meshes, use vertex correspondence or a deformation shader. For complex multipart shapes, use a deterministic GPU particle/surface bridge from a sphere into the target, followed by solidification. A simple opacity crossfade between two unrelated meshes is insufficient.
- Treat a semantic object, such as a tree, as one formation event even when it contains a trunk and several foliage meshes.
- Build and demonstrate at least three convincing formation families: an organic object, a hard-surface object, and a multipart structure. Trees, platforms, and a bridge or arch are good starting cases.
- Refinements should transform the current visible form toward the next form, rather than restarting the whole animation. Preserve location, scale intent, object identity, and selection.
- Existing-object edits should be equally satisfying: recolor smoothly, grow a tree, or transform a static platform into a moving one without recreating unrelated objects.
- Prepare geometry away from the main interaction loop; animate interpolation on the GPU or lightweight render-loop paths. Reuse resources and release obsolete geometry/materials.
- Aim for approximately 0.6–1.2 seconds for a typical shape transition, overlapping independent objects. Coalesce rapid refinements so visual animation does not become a backlog.
- Keep unfinished forms identifiable as previews. Apply gameplay/collider changes only at valid simulation boundaries; do not knock the player through the floor because a mesh is being replaced.
- Canceling or failing a generation should preserve completed changes and restore or remove unfinished previews coherently.

Do not imply that the model is streaming finished geometry when it is only streaming prose. The visible pipeline must be driven by actual object reservations, geometry recipes, and revisions. Deterministic replay of this pipeline is permitted only in test infrastructure, never as a user-facing generation mode.

## Curated 3D asset collection — owner addition

- Download and maintain a curated local collection of high-quality 3D models from verified original sources with permissive licenses allowing redistribution and commercial use. Preserve the exact license text, author attribution when required, original source URL, version/download date and integrity hash for every asset. License compatibility is an acceptance gate, not an assumption based on a search label.
- Favor visually consistent stylized assets suitable for Orbsie's aesthetic, with reviewed polygon counts, texture sizes, materials, origins, scale and colliders. Optimize and cache assets for responsive loading while retaining license/provenance alongside originals and distributed derivatives.
- Add a bounded, typed catalog and asset-reference path to the authoring protocol and standalone player. Models may choose catalog assets when they fit the request, and generate new procedural geometry for novel or customized content. Support a useful mix and alternate between prepared assets and new geometry where appropriate; never restrict a world to the catalog or force inappropriate substitutions.
- An explicit request for new/original models overrides the collection for the scope of that request. Carry this constraint in generation context and enforce it when validating operations, including follow-up turns. Do not silently select a catalog asset for an object that the user asked to generate anew.
- Keep genuine incremental reservations/formation for both paths. Load/decode heavy assets away from interaction-critical work; cache/preload only bounded useful assets. Preserve stable IDs, selection, gameplay and smooth revisions when moving between catalog and generated geometry.
- Public deployments and independent ZIP/source exports must include all referenced assets and their licenses/attribution, with no dependence on the editor or third-party download URLs. Unknown catalog IDs and arbitrary model-supplied remote URLs must be rejected.
- Verify catalog-only, mixed and explicitly-new workflows with real providers and deterministic regressions. Measure first usable content and interaction responsiveness against the procedural-only baseline; do not claim faster generation solely because a catalog exists.

Implementation order and acceptance gates:
1. Acquire a small coherent collection, review rendered previews and technical budgets, and verify original-source licenses and hashes before admitting assets to the catalog.
2. Add typed local asset references, asynchronous loading, shared formation/selection/collider behavior, and license-preserving export/publication packaging.
3. Add a request-scoped asset policy to generation and validation. Prefer a useful alternation of prepared and newly generated models across eligible objects, without a fixed quota that harms prompt fidelity. Explicit new/original requests take precedence over speed and reuse, including retries and follow-up edits; unrelated existing assets need not be replaced.
4. Test mixed scenes and rejection of catalog references in new-only scopes, then compare first usable content and input responsiveness against the same procedural-only requests. Ship the runtime integration only after standalone exports retain the referenced models and licenses and these checks pass.

Downloaded files alone do not complete this feature. Track acquisition, runtime integration, policy enforcement, export integrity and measured responsiveness as separate completion gates.

## 6. Incremental authoring architecture

Choose a persistent scene runtime with streamed, validated operations as the fast path. Do not regenerate a whole web application, run a server build, or reload the preview for each edit.

Use a versioned, typed intermediate representation containing:

- Scene/environment settings and a project seed.
- Entities with stable IDs, transforms, semantic labels, geometry recipes, materials, and optional physics.
- Composable game behavior: inputs, variables, conditions, triggers, actions, timers, movement paths, collisions, scoring, win/lose states, and reset behavior.
- Asset references with explicit ownership and dependencies.
- A revision history and the metadata needed to export the project independently.

This representation must support new combinations, shapes, and rules authored by the model. It must not merely select among a handful of canned games. Use parametric geometry, combinations of primitives, paths/extrusions, and reusable behaviors to produce varied stylized scenes quickly. Keep an extension boundary for custom scripts and imported/generated assets; the first release need not depend on a slow external text-to-3D service.

Implement a small set of model tools or framed commands, for example:

- `reserve_entity`: semantic object, placement, bounds, and stable ID.
- `set_geometry`: a coarse or refined validated recipe for an entity.
- `set_material`, `set_transform`, `set_behavior`, `set_environment`.
- `remove_entity`.
- `commit_revision`, plus a concise user-facing explanation of the change.

Translate provider output into a provider-neutral event envelope. Include protocol version, project ID, run ID, unique operation ID, sequence, and expected base revision. Validate both syntax and semantics before applying changes. Reject unknown entity references, nonfinite transforms, excessive geometry, and invalid behavior dependencies.

Use complete validated tool-call arguments or complete framed records. Never execute or apply a half-parsed JSON fragment just because it arrived in a token stream. A provider adapter must declare whether its chosen model supports the necessary streaming/tool/schema capabilities; handle unsupported models clearly. OpenRouter documents model-dependent structured-output support and streaming. [Structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs), [streaming](https://openrouter.ai/docs/api_reference/streaming).

Small coherent transactions should become visible as soon as their dependencies are valid. A user turn can contain many committed increments. Keep pending visual reservations distinct from committed scene state. Use idempotency, ordering, and revision checks so retries cannot duplicate objects and stale runs cannot overwrite newer edits.

Preserve the last valid scene on errors. Store committed checkpoints and support reconnect/resume from a known sequence or regeneration from a checkpoint. Do not assume a model stream can resume at the provider level. Respect finite Vercel function lifetimes by bounding turns and checkpointing work; do not rely on in-memory background work surviving an HTTP request. [Vercel runtimes](https://vercel.com/docs/functions/runtimes).

## 7. Editing and playing

The principal tools are conversation and direct object selection, not a traditional game-engine editor.

- Clicking an editable object gives it a tasteful outline/halo and a small “Change this…” composer. Include an object chip in the conversation, such as `Tree`, with the stable entity ID retained internally.
- Send the selected entity, relevant neighboring objects, current revision, and the user's instruction as scoped context. Preserve surrounding layout and gameplay unless the user requests a broader change.
- Provide simple Play/Edit controls. Default camera/input behavior should make it easy to inspect while editing and actually play the game when requested. Text entry must not accidentally move the character.
- Allow play while generation continues. Preserve player position, score, timers, camera, and unrelated objects across compatible patches. Separate authored state from transient play-session state.
- When an edit inherently changes the rules or removes ground underneath the player, reconcile explicitly and safely; use a checkpoint or a small reset notice where a reset is unavoidable.
- Provide Undo/Redo or a simple revision history. Support stopping generation, retrying a failed change, and returning to the last working revision.
- Support follow-up prompts during a run. A simple explicit cancel-and-replan or queue policy is acceptable initially; prevent concurrent writers from corrupting the same revision.
- Include keyboard controls and touch controls for the initial playable demo. Public players should not need an Orbsie account or an AI key.

## 8. Suggested implementation stack

Use existing compatible project conventions where present. For a new repository, prefer:

- Next.js, TypeScript, React, and Vercel for the app and thin server routes.
- Three.js with React Three Fiber for the persistent scene; a small amount of custom GLSL for atmosphere and formation effects.
- Tailwind CSS plus Motion or an equivalent lightweight animation library for the composer and panel transitions.
- Zustand or an equivalent lightweight store, with transient per-frame state outside React rerenders.
- Zod for protocol and project validation.
- Vercel AI SDK where it simplifies provider adapters and tool streaming. Use the official/provider-maintained OpenRouter integration or a well-tested compatible transport.
- IndexedDB for local drafts, a replayable operation log, cached assets, and recovery after refresh.
- A managed Postgres database available through Vercel's ecosystem for accounts/project metadata and cloud checkpoints, and object storage for larger assets/thumbnails. Prefer a small Drizzle schema and a maintained auth library. Google sign-in is a reasonable nontechnical default.
- A browser physics engine such as Rapier only where needed by the gameplay. Lazy-load expensive components.
- Vitest for protocol/state logic and Playwright for end-to-end and visual verification.

Verify current official package compatibility before installing and commit a lockfile. Keep versions explicit. Prefer WebGL2 compatibility for the first release; WebGPU may enhance the experience but must not be the only working path.

Rendering, physics, geometry preparation, camera control, previews, thumbnails, most caching, and feasible export assembly belong on the client. Use workers for expensive geometry or behavior work. The server handles authentication, provider relaying, durable cloud data, and deployment control. Never expose secrets in order to move work to the browser.

### Browser-first local modeling — revised owner direction

The default authoring backend is a small Orbsie SDK over the existing Three.js scene and a worker-backed Manifold geometry kernel. Prototype Bitbybit's Manifold integration first, compare it with direct Manifold, and choose from measured integration complexity, loading cost, targeted-edit quality and responsiveness. Preserve the renderer, animation loop and incremental scene contract. A browser-contained Blender-WASM experiment may be evaluated as an optional advanced backend; it must not introduce a Blender connection, companion setup or installation.

The detailed implementation and acceptance plan is [browser-modeling-plan.md](docs/browser-modeling-plan.md). This revision supersedes the earlier requirement that client-side construction must go through a native Blender companion. Native packaging and companion work is archived, superseded for product delivery. Preserve its historical evidence and license obligations, and retain compatibility with already baked saved assets. It is not an outstanding product-delivery requirement.

- Run rendering, feasible physics and modeling on the user's device. The selected model may remain hosted and users can choose supported models. Live model-backed validation uses DeepSeek only.
- Persist versioned editable recipes as the authoring source of truth, with stable entity/component IDs, parameters, materials, behaviors and revisions. Meshes are derived assets. Normalize meters, Y-up, radians and centered primitives at the SDK boundary.
- Expose primitives, paths, extrusions, surfaces of revolution, bounded custom meshes, union/subtraction/intersection, grouping, mirroring, arrays, instancing, seeded variation and supported deformation. Support materials, transforms, parenting and targeted replacement. This is a general modeling language, not a fixed object catalog.
- Route model requests through capability discovery, early reservation, recipe application, entity patches, scene inspection and selected-view capture. Validate requests before worker execution and return compact IDs, revisions, bounds, mesh statistics and warnings instead of raw vertex dumps.
- Use structured recipes by default. For unusual procedural shapes, add a restricted QuickJS-WASM interpreter inside a worker with only approved geometry functions, CPU/memory/output budgets and cancellation. A worker alone is not a sandbox; do not evaluate generated JavaScript in an ordinary worker with network or storage access. Bound host geometry calls separately.
- Lazy-load Manifold after the initial planet and reservations render. Prototype only the needed Bitbybit APIs; do not adopt its example renderer or initialize every kernel. Transfer mesh buffers and dispose native/WASM allocations. Preserve the last valid object on failure or stale results.
- Keep authoring state, geometry workers, formation presentation and play-session state separate. Reserve early, show recognizable coarse forms, then atomically refine individual entities while camera, input, scoring and unrelated objects continue. Topology-changing edits use a presentation transition rather than arbitrary vertex interpolation.
- Preserve the licensed catalog/procedural mix; explicit requests for new models override catalog reuse. Explicit backend requests must succeed through that backend or report its unavailable capability honestly.
- Bake geometry, materials and behavior snapshots into standalone exports/publication. Public play must not require geometry kernels, an authoring interpreter, model credentials, an editor service or Blender unless the experience explicitly requires runtime regeneration.
- Evaluate Replicad/OpenCascade only as an optional precision backend for supported fillets/chamfers and CAD-like shapes; do not promise a universal bevel operation. Babylon Node Geometry is an alternative ecosystem, not a reason to replace Three.js. JSCAD/OpenSCAD-WASM remain optional asset-generation candidates.
- Evaluate HeyPuter Blender-WASM separately using Python mesh creation, required modifiers, export/extraction, targeted Three.js updates and repeated edits without restarting Blender. Verify actual build settings, browser isolation requirements, compatibility, memory and latency before making claims. Do not introduce or surface a native companion. Preserve GPL/dependency notices and corresponding source obligations for any retained or distributed Blender artifacts.
- Add a Python-facing `orbsie` API only if comparative tests justify it. Pyodide support does not establish `bpy` compatibility.

Implementation order: SDK/recipe contract → bounded Bitbybit-Manifold versus direct-Manifold prototype → worker/scene integration → real-provider targeted-edit acceptance and baked export/publication → restricted procedural interpreter → optional precision/Blender backends. Apply the delegation and validation rules in the development execution plan above.

Core release gates (all require evidence; none are closed by the plan change):

- [x] Browser-only new-model creation and targeted recipe edits work without installing Blender, Node or Python. Evidence: live OpenRouter revolve creation/radius edit (`docs/evidence/provider-e2e/browser-revolution-openrouter/`) and real-browser mesh/tube fixture editing/export (`docs/evidence/browser-mesh-worker/`, `docs/evidence/browser-tube-worker/`). This gate does not close the separate provider matrix below.
- [ ] Real OpenRouter and Vercel AI Gateway workflows reserve, construct, revise, recover and preserve the persistent playable scene. ChatGPT subscription connection is also a top-priority live workflow per the latest owner clarification. Fresh Luna create/edit, recovery, export and standalone play passed separately on OpenRouter, funded Gateway and production free mode. The OpenRouter flagship game passed live create/edit/goal change/Undo and gameplay; its retained export later passed a separate cloud/publication continuation. Signed-in synthetic browser coverage now passes safe cloud Save after local reload. A single uninterrupted flagship journey, Gateway flagship gameplay/publication, visual quality, physical-device mobile checks and browser-only ChatGPT subscription acceptance remain open. See `docs/development-checkpoint.md` for the exact evidence and limits.
- [x] Recipe undo/replay/reload and stale-result rejection preserve the last good object and unrelated play state. Evidence: queue job/revision checks (`src/lib/browser-modeling-queue.ts`), baseRevision enforcement (`src/lib/protocol.ts`), store tests for late/cancelled/cross-project builds and journal replay (`tests/browser-modeling-store.test.ts`, `tests/store-generation-journal.test.ts`), and exact-geometry undo/redo plus reload in `docs/evidence/browser-modeling-editor-deformation/` and `docs/evidence/browser-modeling-editor-variation/`.
- [x] Geometry budgets, cancellation, failures and procedural-code isolation are verified; credentials and editor storage are inaccessible to generated programs. The current browser path accepts bounded declarative recipes and runs procedural source only in a QuickJS context without host APIs or module loading (`src/lib/browser-procedural-evaluator.ts`). Worker limit, cancellation and recovery evidence is in `docs/evidence/browser-procedural-foundation-worker/`, with geometry rejection and last-good-object preservation in `docs/evidence/browser-procedural-editor/`. The actual production editor fixture in `docs/evidence/browser-procedural-isolation/` planted a synthetic same-origin storage canary, rejected hostile source and a timed-out loop without changing the committed object or making an external request, then completed a targeted edit and reload. This is contract and fixture acceptance, not a comprehensive security audit or live-provider run.
- [ ] Coarse/refined formation, camera, selection and typing remain usable during construction on representative hardware, with time-to-recognizable-object, frame-time percentiles, memory, revision success and token use measured.
- [x] Baked assets survive export and independent signed-out publication without authoring services or provider credentials. A fresh production account saved a copied Gateway-authored revision-9 world, uploaded its two exact generated GLBs, and published it to a new per-Orb Vercel project using the current player runtime. The public snapshot, GLBs and runtime hashes match; signed-out zero-cookie desktop, portrait-touch and landscape-touch score/win/loss/restart passed with no generation or external requests. Evidence: `docs/evidence/provider-artifact-publication-current-20260925/`. This verifies publication of an existing model-authored artifact, not a fresh Gateway inference or visual-quality acceptance. Historical publication and verifier evidence remains in `docs/evidence/publication-live/` and `docs/evidence/publication-verifier-local-20260913/`.
- [x] Selected kernels/worker assets are pinned, license-reviewed, locally hosted where appropriate, and retained with required notices. Evidence: exact version pins matching `BROWSER_MANIFOLD_KERNEL_VERSION` and a committed lockfile (`cfbe108`), locally hosted kernel/interpreter wasm with license texts and `manifold-provenance.json` in `public/modeling/`, and the deployed worker bytes matching the local build at `docs/evidence/publication-live/`.

Historical native experiments remain recorded in [local-blender-runtime.md](docs/local-blender-runtime.md) and [blender-packaging.md](docs/blender-packaging.md); their native acquisition/setup gates are superseded by the browser-only requirement. Any optional browser-WASM experiment must prove the Orbsie editing loop without external runtime connections or installation.

Organize code around clear modules: app shell, planet/transition, formation renderer, scene runtime, protocol/reducer, generation adapters, persistence, export, and publishing. The runtime and project schema must be reusable in standalone game exports.

Three.js supports geometry attributes and morph targets; manage geometry lifecycles carefully rather than mutating already-rendered morph data indiscriminately. [Three.js BufferGeometry](https://threejs.org/docs/pages/BufferGeometry.html).

## 9. AI connections

Implement these as separate provider connections behind the same generation contract:

1. **OpenRouter API key:** required working provider path.
2. **Vercel AI Gateway API key:** required working provider path. A Gateway key is distinct from a Vercel deployment token. Official Gateway documentation describes its authentication options and OpenAI-compatible endpoints. [Authentication](https://vercel.com/docs/ai-gateway/authentication-and-byok), [compatible API](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions).
3. **ChatGPT subscription through a supported Codex integration:** preferred experience, requiring an explicit feasibility spike.

For ChatGPT: official Codex App Server documentation includes managed ChatGPT login and integration-oriented account APIs, while Codex authentication documentation cautions against exposing Codex execution in public/untrusted environments. These sources do not, by themselves, establish a turnkey public, multitenant Orbsie integration. Evaluate current documented access, isolation, credential lifecycle, and hosting requirements. Do not treat subscription credentials as ordinary OpenAI API keys. Do not build authentication from copied cookies or undocumented endpoints. [Codex App Server](https://learn.chatgpt.com/docs/app-server), [Codex authentication](https://learn.chatgpt.com/docs/auth).

If a supported ChatGPT route can be demonstrated, implement it behind an adapter. If it requires a trusted local companion or a separately hosted isolated service, document that tradeoff rather than making it a hidden dependency of the Vercel app. If it cannot be verified in this environment, keep its adapter boundary and a documented integration plan, and ship the two working API-key paths. Do not render an enabled “Connect ChatGPT” control that cannot complete authentication.

Let users select a provider and a supported model in settings. The owner's original motivation included Astra's modeling capability: prefer it where the actual provider catalog offers a suitable version, but verify the real model ID and capabilities. Never invent IDs or silently substitute a provider/model with different billing.

Store credentials outside the project document. Keep keys out of prompts, generated code, browser bundles, localStorage, exported projects, and logs. Use an authenticated server relay; make remembered credentials opt-in and encrypted server-side. A session-only credential path is appropriate initially. Disconnect must revoke Orbsie's access to the stored credential.

Preserve the initial prompt if authentication or AI setup is needed. Visitors create using available free prompts or a linked provider/account; otherwise request connection or sign-in without discarding their prompt. Show useful connection, quota, and retry messages with the user's existing Orb preserved.

## 10. Independent projects and Vercel publishing

Interpret “each game is a subproject within Vercel” as **one Vercel Project per published Orb under the configured Orbsie team**, linked to the parent app in Orbsie's own database. Drafting and local previews must not require provisioning a Vercel project.

- Provision the game's Vercel project on first publish. Publish later revisions as deployments of that same project.
- Use stable IDs and persist project/deployment mappings. Serialize concurrent publish attempts per Orb and make retries idempotent. Avoid duplicate Vercel projects after timeouts.
- Default to static, client-rendered game output. Ship only a runtime, the committed scene/behavior snapshot, and required assets. Public games must run without Orbsie editor services or model credentials.
- Produce an independent source export with package metadata, pinned runtime dependencies, project data, assets, a README, and build/run scripts. Vendor the necessary runtime source or reference an actually published package; do not leave broken dependencies on unpublished workspace packages. Do not export only a URL back to the editor.
- Capture a specific committed revision for publication. Further editing must not change an in-flight artifact. Keep the previous public release working until the new deployment is ready.
- Use the Vercel deployment API or supported SDK, report queued/building/ready/error truthfully, persist progress, and reconnect to status after browser refresh.
- Return the actual deployment URL and verify public playback. Handle deployment protection explicitly so a “public” shared game can be opened in a signed-out browser.
- Use a stable Orbsie sharing page such as `/o/{slug}` for title, thumbnail, creator, and a link or isolated embed of the independent game. Add a lightweight “Make your own” action. A full discovery feed is outside the first delivery.
- Keep deployment credentials in the server only. Apply project ownership checks, reasonable configurable publish quotas, and clear handling of Vercel limits or rate limits.
- Keep the platform repository public/Apache-2.0. Do not automatically publish users' private drafts or credentials into that repository or create a public GitHub repository for every user project.

The API documents creating projects in a team scope and deploying files through Vercel. Verify the currently supported request shapes during implementation. [Create project](https://vercel.com/docs/rest-api/projects/create-a-new-project), [deployment workflow](https://vercel.com/docs/deployments).

## 11. Accounts, saving, and trust boundaries

Basic accounts and cloud saving are part of this delivery, but the first screen should remain an invitation to create. Permit a real locally saved draft before sign-in; request sign-in when cloud ownership or publishing is needed. Keep Orb content intact through that flow.

Store users, projects, chat messages with entity references, committed revisions, generation runs/checkpoints, assets, and publication mappings. Scope every read/write to its owner or explicit public visibility. Account identity is separate from the user's AI provider connection.

Keep a local durable copy of edits and reconcile with cloud revisions. Make a single active writer the initial collaboration model and handle another tab editing the same project without silent data loss.

Generated material is untrusted. For the first version, interpret a bounded, validated scene/behavior language in trusted runtime code. Do not `eval` model output in the authenticated application's origin. If adding arbitrary generated JavaScript, isolate it in a separate-origin sandbox with constrained messages/network capabilities and execution budgets; workers help responsiveness but are not sufficient isolation by themselves. The complete planet-to-parcel renderer must still persist if an isolated preview frame is used.

Bound geometry complexity, object counts, asset sizes, behavior steps, and recursive structures. Validate asset sources and prevent arbitrary server-side fetching. Public game origins must receive neither editor credentials nor broadly scoped authentication cookies. These controls protect the actual generated-content and publishing paths, not a separate administrative checklist.

## 12. First demonstration and acceptance story

Use this as the flagship scenario, with deterministic fixtures and real-model runs:

**Initial prompt:** “Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.”

The experience should unfold visibly:

1. The prompt becomes the first chat message as the camera descends onto a parcel.
2. Reserved trees, crystals, platforms, and the portal appear as seed orbs at sensible positions.
3. Those orbs develop into recognizable coarse objects and then their final stylized forms.
4. Basic movement works as soon as the ground and player are ready. Scoring, platforms, and the portal become functional as valid behaviors arrive.
5. The user collects crystals and can win/reset the game.
6. Clicking a tree and asking “Make this a giant pink mushroom” changes that object while preserving the rest of the world.
7. Asking “Make the middle platform slower and add two more crystals” changes targeted behavior and reconciles the collection goal appropriately.
8. Undo restores the previous committed change. Refresh recovers the saved project.
9. Publish produces a real URL; a signed-out visitor can play the same revision without an AI key.

Also demonstrate a different interactive scene, such as a garden whose flowers open when clicked, to prove the system is not hardcoded to the island game.

## 13. Performance and verification

Instrument the experience rather than claiming fixed model latency.

- Target input feedback within 100 ms and display a valid incoming scene update within roughly 100 ms of validation/worker completion under the representative test load.
- Target smooth 60 fps on a normal recent laptop, with adaptive quality and a usable 30 fps path on weaker devices. Record the device, scene complexity, frame-time distribution, and browser used; these are goals, not unmeasured promises.
- Measure prompt submission, first semantic entity reservation, first visible seed, first usable controls, first playable objective, generation completion, and publish readiness separately.
- Keep the camera and chat responsive during geometry preparation. Cap device pixel ratio, reuse or instance repeated objects, and avoid pushing animation state through React every frame.
- Validate cancellation, stream interruption, duplicate/out-of-order operations, stale revisions, invalid geometry, selected-object edits, undo, refresh recovery, and failed publication preserving the last public version.
- Test the core flow with fixture events, then test each implemented provider with real credentials when available. Clearly distinguish fixture coverage from live provider coverage.
- Verify generated content cannot access account/provider secrets or escape its execution contract.
- Verify the independent export builds and plays without the editor. Verify the published URL in a signed-out context when deployment credentials are available.
- Use actual browser interaction and visual inspection at desktop and mobile widths. Capture the landing, descent, a visible intermediate morph, editing, and public playback. Static endpoint screenshots alone cannot prove formation; provide a short recording when the available tooling supports it.

### Mobile release requirement — owner addition

The complete Orbsie experience, including every published game, must work reliably
on mobile. Mobile correctness is a release gate, not a desktop-layout adaptation.
The owner-selected Android target is a recent midrange phone, not a flagship.
Record the actual model and OS when physical-device testing is performed.

- [ ] Validate the complete create → connect AI account/API → generate → play →
  select/edit → stop/retry/recover → reload → export/share flow on iOS Safari and
  Android Chrome. Cover OpenRouter, Vercel AI Gateway and the browser ChatGPT
  connection; retain the distinction between fixture and live-provider evidence.
- [ ] Verify signed-out published gameplay on mobile: movement, simultaneous
  movement/jump or other game actions, collisions, objectives, win/loss and restart.
  Controls must be reachable, clearly labeled and usable without hover or a keyboard.
- [ ] Support narrow phones and tablets, portrait and landscape, safe-area insets,
  browser toolbar resizing and the on-screen keyboard. No clipped controls,
  overlapping dialogs, unintended horizontal scrolling or inaccessible composers.
- [ ] Touch input must not become stuck or accidentally move the player while
  typing/selecting. Handle multitouch, pointer cancellation, orientation changes,
  background/resume and interrupted connections without corrupting the world.
- [ ] Keep camera, touch controls and chat responsive during asset loading and
  geometry generation. Adapt rendering quality to device limits; measure input
  latency, frame-time percentiles and memory on representative recent and weaker
  phones against the performance targets above. Avoid crashes and lost progress
  during sustained play/edit sessions; provide clear recovery if resources run out.
- [ ] Complete actual-device iOS and Android E2E and visual checks for both editor
  and independent published player. Record device/OS/browser, scene, results and
  any reproducible failure. Desktop emulation and SwiftShader alone do not close
  this gate. Resolve release-blocking mobile defects before claiming completion.

## 14. Execution order and deliverables

Work in these milestones, keeping the application runnable at each stage:

1. **Experience prototype:** planet, composer, continuous descent, flat parcel, persistent renderer, and three convincing orb-to-object formations driven by fixture events. This establishes the visual standard early.
2. **Authoring runtime:** browser-first Orbsie SDK, editable geometry recipes, worker-backed Manifold prototype and integration, typed project format, incremental operations, scoped object selection, behaviors, physics/input, undo, local recovery, and the complete playable fixture.
3. **Real generation:** working OpenRouter and AI Gateway connections, streaming tool/event adapters, provider/model checks, checkpoints, cancellation, and real incremental revisions. Complete the early ChatGPT integration feasibility spike without blocking these paths.
4. **Ownership and publication:** basic accounts, cloud saving, independent project export, one Vercel Project per published Orb, deployment status, and public sharing.
5. **Finish and prove:** visual refinement, responsive/touch behavior, reduced motion, performance measurement, targeted tests, a second scene type, and deployment verification where access exists.

Deliver:

- Working source with an Apache 2.0 license, a lockfile, and a clear README.
- `.env.example` with placeholders only and setup instructions for the app auth provider, database/storage, credential encryption, Vercel team/deployment access, and optional AI test credentials. Distinguish deployment tokens from AI Gateway keys.
- A short architecture document explaining the scene/operation protocol, formation system, local/cloud responsibilities, standalone export, and publishing mapping.
- A concise ChatGPT integration decision note citing current official documentation and stating what was implemented or remains conditional.
- A test/verification report that separates deterministic fixture, live provider, account, export, and cloud deployment evidence.
- Screenshots and a short interaction recording where supported.
- A final handoff listing actual repository/preview/deployment URLs, how to run locally, measured limitations, and any specific missing external configuration.

The success criterion is simple: a nontechnical person describes a small experience, lands on their parcel, watches objects grow from orbs, plays while the world develops, changes an object by talking to it, and shares a real playable Orb.

## Top priority — AI account/API and ChatGPT subscription connection (latest owner update)

- [ ] Deliver a working connection to the owner’s ChatGPT subscription through a supported integration. Connecting an AI account or API is the highest priority, ahead of further modeling features. The connector is not currently live; existing local-companion experiments are not product availability.
- [ ] Validate supported authentication, credential lifecycle, isolation and deployment requirements; provide a usable connection flow before enabling it for users.
- [ ] Once live, validate browser-model creation, targeted editing, cancellation/recovery, play, reload, export and signed-out publication with an explicitly selected test model.

The latest owner clarification supersedes the backlog deferral: prioritize a working AI account/API connection, including the requested ChatGPT subscription. Keep OpenRouter and Vercel AI Gateway connection paths working while validating the supported subscription route.

Latest connection UX requirement: Connect → authorize/sign in → return connected. Terminal commands and pasted companion links do not fulfill this requirement. Implement the documented OpenRouter OAuth PKCE path; resolve supported ChatGPT subscription sign-in without implying that an ordinary hosted subscription OAuth client is already available.

Firm owner constraint: all AI connection workflows must work entirely in the browser, with no installation, local companion, terminal commands or pasted connection links. Existing local ChatGPT experiments do not satisfy the subscription connector requirement.

### Code-free ChatGPT subscription login — owner addition

Target experience: **Connect with ChatGPT → approve on OpenAI → return to Orbsie,
connected**. No device-code entry, installation, extension, local companion,
terminal command, or separate Orbsie email/password gate. Initial authorization
remains on OpenAI's page; subsequent credential refresh and normal session
restoration happen in the background. Existing device-code login is an interim
workflow and does not satisfy this additional acceptance requirement.

- [ ] **Verify feasibility before promising availability.** Establish a supported
  OpenAI OAuth client registration and HTTPS callback for Orbsie, subscription
  inference entitlement, refresh/revocation behavior, and permitted hosted usage.
  Record official documentation or provider confirmation and a working callback
  proof. Identity-only OpenAI login does not establish subscription inference
  access. The currently documented Codex browser flow uses a localhost callback;
  its hosted success-page option does not establish support for an Orbsie callback.
- [ ] **Implement browser authorization if supported.** Start a short-lived,
  single-use login attempt bound to the initiating secure Orbsie session, using
  OAuth state and PKCE as supported by the approved flow. Redirect to OpenAI for
  sign-in and consent, then return to the registered HTTPS callback. Reuse the
  user's existing OpenAI session when OpenAI permits it. Handle cancelled or
  expired attempts without losing the current world.
- [ ] **Complete the callback server-side.** Validate attempt/session binding,
  state and expiry; exchange the authorization code server-side and verify the
  provider identity. Establish or associate the Orbsie session without an email
  password gate. Prevent callback replay, account confusion and implicit merging
  of unrelated accounts. Apply the durable connection's Disconnect/intent fence
  so late callbacks cannot restore revoked access.
- [ ] **Persist and refresh securely.** Store provider credentials encrypted and
  owner-bound server-side, never in browser storage, URLs, logs, model context or
  projects. Restore across ordinary restarts, serialize refresh, preserve rotated
  credentials after interruption, and revoke access on Disconnect. Ask the user
  to reconnect when authorization actually becomes invalid.
- [ ] **Integrate the generation runtime.** Use the documented externally managed
  ChatGPT token interface only after verifying compatibility with credentials
  obtained through the approved OAuth flow. That interface is not itself an
  authorization flow or evidence of client-registration eligibility. Retain
  operation deadlines, credential leases, cancellation, and the visible
  Quality/Balanced/Budget selections.
- [ ] **Validate the complete workflow.** Test desktop and Android browser login,
  already-signed-in OpenAI sessions, cancelled approval, expired/replayed callback,
  reload, token expiry/refresh, interrupted generation, concurrent tabs, isolation,
  and Disconnect racing callback or refresh. Then verify live subscription-backed
  creation, targeted editing, play, recovery, reload, export and signed-out
  publication. Fixtures alone do not prove provider OAuth or subscription access.

If OpenAI does not support the required client/callback/entitlement arrangement,
record the concrete provider dependency and keep this requirement open. Do not
substitute automated device-code entry, copied browser cookies, a rewritten
localhost redirect, an API key, or a local installation and call the target met.
Preserve existing working provider paths while investigating; this addition does
not authorize removing the current connection flow before its replacement passes.

Documentation checked for this plan:
- [Codex authentication and remote login](https://learn.chatgpt.com/docs/auth#login-on-headless-devices)
- [App Server browser login](https://learn.chatgpt.com/docs/app-server#3-log-in-with-chatgpt-browser-flow)
- [Externally managed ChatGPT tokens](https://learn.chatgpt.com/docs/app-server#3c-log-in-with-externally-managed-chatgpt-tokens-chatgptauthtokens)

Latest modeling requirement: no Blender connection, companion setup, or installation may be required or surfaced. New geometry must execute with resources in the local browser through the browser modeling worker. Native Blender runtime/package work is superseded for product delivery; retain only compatibility with already baked saved assets.


## Visible authoring and self-review — owner update 2026-09-13

ChatGPT sign-in and prompts now work in the owner's existing browser. Preserve
that workflow. Generation must feel observable and iterative, not like a silent
single response.

- Display concise, high-level activity summaries as real events happen: planning
  the requested result, constructing named objects, waiting for browser geometry,
  inspecting the rendered scene, and correcting a specific observed issue. These
  are action/result summaries, never hidden chain-of-thought or fabricated
  thinking traces. Print each update as its own assistant message directly in the parent chat thread, in chronological order; do not nest an activity panel or history box inside the conversation. Announce only the latest update accessibly. Do not claim inspection before it actually occurs.
- Add an actual model-driven inspect-and-revise loop. After browser workers finish
  a candidate revision, return revision-bound scene/geometry feedback and a
  rendered view to a vision-capable selected model. The model must assess the
  result against the user's request and issue targeted corrections when needed.
  If visual inspection is unsupported, state the limited structural-check scope
  rather than presenting it as visual review.
- Keep the world playable during inspection and revisions. Preserve stable IDs,
  unrelated finished objects, selection and the last good revision. Display the
  observed reason for each correction and its progress in the same conversation.
- Bound the loop by cancellation, time, iteration count and the active provider's
  usage limits. Stop is available throughout; no unlimited automatic retries.
  Surface a clear partial result when the bound is reached, with an explicit
  user-driven continuation. Respect free-prompt accounting and show any extra
  provider usage involved in review.
- Validate a visible create → browser render → model inspect → targeted revise →
  final check journey. Cover a deliberately imperfect fixture requiring a real
  correction, no-change acceptance, cancellation, stale screenshot/revision,
  unsupported vision, provider failure and preserved gameplay. Then run bounded
  live DeepSeek acceptance wherever the provider supports the test model.
  Record fixture coverage and any remaining live acceptance gates separately.

## Durable ChatGPT connection — owner update 2026-09-13

Remember the authorized ChatGPT connection across normal browser/app restarts,
including restoration when the temporary execution host expires or is recreated.
Keep provider credentials encrypted server-side and isolated by authenticated owner;
never store them in browser storage or a project. Preserve refreshed credentials
without allowing stale hosts or concurrent saves to resurrect a disconnected
account. Explicit Disconnect removes durable access. Keep login email-free and
do not show ready from a remembered model preference alone. Diagnose mid-session
stream interruption separately from authentication expiry; preserve completed
objects and avoid hidden duplicate generation retries. Bounded host renewal must
not be cut short by an independent process timer. Acceptance requires actual
restart/restore/generation, disconnect, isolation and failure-recovery evidence.

## Stream resilience, quiet progress, and discoverability — owner update

- [ ] Investigate and reduce frequent streams ending before commit_revision. Record
  where termination occurs, distinguish transport loss, provider failure and invalid
  output, and validate recovery from actual interruption. Preserve committed objects,
  stable IDs, undo and saved state. Never fabricate a successful commit or blindly
  replay geometry/model calls. Recovery must remain bounded and visible.
- [ ] Recover an admitted scene-review failure from the last committed revision.
  A failed ledger run is terminal, so continuation needs a fresh, budgeted
  admission bound to that revision and an explicit user action; do not silently
  repeat an upstream call whose outcome may be unknown. Show the saved scene and
  the specific safe failure category while retaining a way to continue review.
  The response and live acceptance harness now carry an allowlisted failure kind,
  but a post-change live failure has not yet verified that diagnostic path. The
  editor offers both an explicit new-generation draft and a budgeted review-only
  ledger continuation after a saved review failure. The latter passes local
  deterministic browser checks, including reload/reopen, lost-start retry,
  signed-in correction journaling, stale-cloud rejection, an existing local-only
  draft, and an exact cloud snapshot. Live-provider and production-enabled
  acceptance remain open.
- [x] Display progress/activity chat updates no more often than once every two
  seconds. Coalesce bursts into a useful current summary, not a delayed backlog.
  Keep final results/errors and controls timely; do not throttle actual scene updates,
  input, rendering or provider processing. Prevent stale updates after stop/new run.
- [x] Make the public Orbsie site crawler-discoverable and SEO friendly: meaningful
  server-rendered public text and headings, canonical URL, accurate title/description,
  social sharing metadata, robots and sitemap. Index only intended public content;
  never expose private projects, credentials, account or provider callback pages.
  Verify returned HTML and crawler routes on the deployed public origin. Search
  indexing and ranking are external outcomes, not guaranteed by these changes.

Quiet progress acceptance: sourceecaacaf is included in deployed4a9d2d6. The
2-second coalescer and stale-run cancellation have targeted regression coverage;
the production-build desktop/phone fixture passed without provider calls. See
docs/evidence/quiet-chat-browser-20260913. Stream-recovery acceptance is separate.

SEO acceptance: deployed source4a9d2d6 passed live HTML, robots, sitemap, social
image and existing shared-world canonical/noindex checks. Desktop/phone main-flow
regression passed without model calls. See docs/evidence/seo-live-20260913.

## Reproducible diagnostics — owner update

- [x] Significantly improve structured logging across all provider generation paths
  and the client scene lifecycle. Correlate request/run IDs across browser, public
  route, hosted runtime and recovery. Record release, provider/model, phase timings,
  command counts/types, last committed revision, finish reason, cancellation/deadline
  source and bounded error codes. Distinguish HTTP success from scene success.
- [x] Provide a bounded diagnostic export and deterministic replay workflow that
  helps reproduce stream interruption, malformed output and stale scene updates.
  Keep credentials, authorization URLs/codes, cookies, raw prompts, provider output
  and private project content out of ordinary logs. Any richer reproduction artifact
  must have explicit content boundaries, redaction, retention and owner-controlled
  sharing. Test redaction and limits. Logs alone do not prove provider acceptance.

Diagnostics acceptance: server dba95bc/client b518e68 deployed; actual correlated
Vercel logs and desktop/phone synthetic browser downloads verified. Production-code
replay and targeted regressions pass. See docs/generation-logging.md and
docs/evidence/client-diagnostics-live-fixture-20260913. No live-provider generation
or physical-device acceptance is implied by these logging checks.
