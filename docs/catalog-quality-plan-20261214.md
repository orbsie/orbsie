# Catalog quality and reference plan

Proposal, not implementation. Audited 2026-12-14 against production catalog release `2026-12-01.realistic-props-c2`, SHA-256 `3810cfa3e6164f6935b31c2cba2501a04326fc737bdfd233d2251d64d41f7196`, and application source `c3f719dd`. Read-only inventory and source review; no tests or model calls were run for this audit. The historical Nature Kit contact sheet was visually inspected; this is not a fresh visual review of all 665 models.

## What exists

Production has 123 bundled and 542 supplemental searchable models: **665 approved records with distinct GLB hashes**, totaling 74,591,948 GLB bytes. Distinct hashes do not independently prove distinct silhouettes. There are 552 textured records and 123 records with at least three texture maps. Median triangle count is 176; the 90th percentile is 3,125 and maximum 20,174. All 665 report zero animation clips. Counts were computed from the bundled manifest and the active immutable production snapshot.

The collection includes Kenney food (94), roads (67), building parts (62), conveyor parts (40), watercraft (40), cars (39), suburban pieces (36), and nature (10); KayKit medieval hexagons (43), dungeon pieces (39), furniture (25), space base (23), and city pieces (23); Quaternius sci-fi modules (42); 81 Poly Haven props; and one Asset Quest mushroom. Counts are pack membership, not complete game themes or semantic category coverage.

Strengths worth preserving: pinned provenance and license bytes, immutable storage releases and rollback, measured scale/bounds, collision recommendations, controlled IDs, exact asset packaging in offline exports, and explicit original-only request handling. The existing [10,000-model proposal](catalog-integration.md) is a useful sourcing foundation, not an implemented catalog size.

## Why the current catalog is insufficient

1. **Astra cannot actively browse it.** Every normal generation gets at most 12 candidates from text retrieval. `generation.ts` restricts optional `search_assets`/`inspect_asset` tool turns to Gateway, NDJSON and additional eligibility checks. Current direct OpenAI Astra does not qualify. Tool inspection returns measurements and metadata, not model images or editable part structure.
2. **Detail is uneven.** Many assets intentionally serve as inexpensive low-poly modules. The median triangle count does not measure artistic quality, but the inspected starter sheet and admission profiles support a compact stylized baseline, not universal close-up fidelity. Most stylized admissions downsample atlases to 256px. Realistic compact profiles use up to 512px base color and 256px normal/roughness maps. The current admission cap is 2 MiB per GLB and 65,000 active triangle vertices.
3. **Characters cannot use their source animation.** Catalog admission explicitly rejects skins and animation clips. The geometry decoder merges static parts, rather than preserving a semantic articulated assembly. Downloading animated characters alone will not fix this.
4. **Behavior is not packaged with the model.** A lamp mesh does not provide a switch, controllable light, switch animation, named grip point, or a verified interaction. A doorway's collision recommendation is not a tested traversable doorway.
5. **Reference use is limited.** Selection currently means reusing a known model and its metadata. It does not provide a systematic visual reference library for creating original geometry, comparison renders, or style-compatible parts. Exact reuse, reference-only inspiration and editable assembly should be explicit choices.

## Delivery sequence

### 1. Make the existing catalog accessible and measurable

Add bounded catalog lookup to direct OpenAI Astra, including the sponsored path and its actual structured response format. Preserve the provider's remaining output budget, run deadline, cancellation, scene cursor and admission accounting across tool turns. Read-only searches must not consume another user prompt; additional inference turns must remain counted. Start with a maximum of three lookup rounds and an aggregate descriptor/image budget, configurable downward. A tool error should allow procedural fallback before geometry mutation; it must not restart the whole build or silently replay a paid turn.

Split the prompt into required asset roles and retrieve for each role. Combine exact keyword matches with semantic ranking, then filter by style, scale, rig/interaction capabilities and device cost. Return compact candidates; fetch details and previews on demand. Keep a stable catalog snapshot for each run. Distinguish no match from retrieval failure and preserve original-only requests.

Acceptance: fixture tests on the actual OpenAI request shape, cancellation and token compaction between lookup turns, exact old-scene playback, and at least 95% top-five recall on a human-labeled 200-role set. Use held-out roles and synonyms; report the initial baseline before tuning. Live model acceptance needs a separately agreed bounded allowance.

### 2. Turn records into useful references and editable assets

Introduce versioned family records with independently pinned render variants. Record measured dimensions, pivots, named parts, material slots, attachment sockets, collision proxies, supported animation clips, interaction capabilities, style tags, and preview images rendered from the admitted derivative. Distinguish verified measurements from descriptive tags.

Support explicit modes: **place this model**, **assemble/edit its parts**, and **use as visual reference for an original model**. Preserve the user's original-only constraint through follow-ups. Render self-produced front/rear/three-quarter previews and close-ups; return only a bounded selection to vision-capable generation/review. Expose a searchable model browser so users can inspect, pin, replace or reject a reference while preserving an object's transform and working behavior where compatible.

Acceptance: a requested part recolor, proportion edit and compatible asset swap preserve unrelated objects and stable IDs; reference-only builds do not silently substitute a catalog model. Attribute sources and retain provenance for derived output where applicable.

### 3. Build the missing runtime profiles before bulk ingestion

Add articulated static assemblies first, followed by skinned characters, bounded clips, blend transitions, attachment sockets and animation events. Share behavior between editor, saved scene, published world and disconnected export. Add supported emissive maps and alpha-cutout foliage through explicit material profiles; evaluate transparent glass separately because it adds sorting and performance constraints.

Introduce mobile, standard and hero profiles selected by projected screen size and measured resource budgets. Proposed starting points are 512px mobile textures, 1K standard and 2K hero textures; these are candidates requiring device measurement, not universal defaults. Support mesh LODs, instancing and shared texture lifetimes before raising limits. Keep heavy hero geometry optional and stream compact placeholders first. Preserve old asset records and existing strict safety limits for their profile.

Acceptance: representative character locomotion, held lantern, opening door and lamp emission match across editor/export; reload retains states; cancellation and replacement release resources. Target 30fps on a named mid-range phone and 60fps on a named desktop for the fixed benchmark scenes, with measured GPU memory, download bytes and cold/warm load times. Do not claim these targets without hardware measurements.

### 4. Expand in coherent, reviewed collections

First milestone: 1,500 approved distinct models, at least 100 animated characters/creatures, 50 carefully reviewed hero assets, and 12 coherent scene kits. Next: 3,000 models and 30 scene kits. Long-term: the existing 10,000-model target after admission yields and retrieval quality justify it. Count recolors, texture resolutions and animation clips as variants, not extra models. Treat these as proposed targets, not confirmed source inventory.

Prioritize storybook planets and characters, forests and animals, cozy interiors, farms/villages, fantasy ruins, space exploration, city transport, machinery, underwater worlds and arcade pieces. Each kit needs protagonists, landmarks, supporting props, terrain, materials, lighting guidance and compatible interaction components. Fill gaps according to actual prompt demand and failed searches.

Reuse established ingestion for Kenney/KayKit/Quaternius and realistic props. Poly Haven publishes assets under CC0, but acquisition must follow its API terms rather than unrestricted website scraping ([license and service terms](https://polyhaven.com/license)). Quaternius offers a concrete pilot of 50 animated CC0 monsters ([publisher page](https://quaternius.com/packs/ultimatemonsters.html)); they still need compatibility and visual review. Commission original hero assets where suitable reusable supply is missing. No purchases, downloads or admissions are authorized by this proposal alone.

### 5. Package interactions and teach the agent to compose them

Create typed, editable prefabs: lamp with switch and emission state; door with hinge, clear passage and collision states; collectible with feedback; character with locomotion and interaction clips; vehicle with movement and seats; planet with surface anchors, local up direction and night lighting. Each prefab carries tested input/output behavior and an independent witness, not arbitrary downloaded scripts. Parameters should expose meaningful choices to the agent and user.

The authoring loop becomes: preserve explicit user constraints → choose art direction → identify roles → search/inspect → assemble a playable core → verify requested behavior → refine focal objects and scene dressing → review at actual gameplay camera distance. Start the core before decorative work, preserve good revisions, and keep all inference rounds within an explicit run budget. Follow-up edits should patch named parts and bindings without discarding working gameplay.

For the Little Prince example, the desired assembly is a detailed spherical planet, an articulated character, scarf and coat details, a hand attachment for the lantern, rose/garden dressing, and an observable switch/light interaction at night. Verify both clicks and the visible lighting response; a changing variable alone is insufficient. This proposal does not claim that the current runtime already supports all those capabilities.

## What “100x better” should mean

A literal 100-fold count increase would be 66,500 models. That is not a useful first acceptance target. The proposed improvement is a substantial increase in usable coverage, fidelity, animation, editability and reliable scene composition. Do not multiply unrelated metric gains and label the result measured “100x.”

Maintain 40 fixed prompts across games, worlds and isolated hero models, plus held-out prompts. Include the Prince/night switch, a complete maze game, forest exploration, a cozy working kitchen and a mechanical close-up. Compare old and new results blind with the same model, total token allowance, review budget and device. Proposed gates: at least 80% preference for the new result, 90% required-role coverage, 90% interaction acceptance and 95% isolated follow-up preservation, with no export/provenance regressions. Report failures and absolute baseline values. Automated geometry checks cannot certify delight; require human review of silhouette, materials, coherent art direction and motion.

Implement stages 1–2 first, then one end-to-end storybook pilot of stages 3–5. Expand only after the pilot passes play, edit, save/reload, mobile and offline export. No fresh model calls ran for this plan.
