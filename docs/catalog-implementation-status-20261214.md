# Catalog implementation and acceptance

The catalog implementation and twelve starter compositions are live in application source `cbee60f94a5f25a972860f3510e9bdc65418e37b` (`dpl_4eiN4chma93uPEpKusYFUuv5jNnH`, `https://orbsie.com`), and production catalog release `2026-12-14.catalog-quality-c3` (`0d2369982117ba5239b986cebb3cdac7e40cee8fc33f457b7c49c921d71677f5`, 1,530 total records) is active and hash-verified ([catalog-status.json](evidence/catalog-production-release-20261214/catalog-status.json), [catalog-public.json](evidence/catalog-production-release-20261214/catalog-public.json)). This document separates reusable implementation from generated-game quality and device acceptance.

## Implemented

- Direct OpenAI Astra can perform bounded catalog search, inspect exact measured models, and discover coherent scene kits before beginning its scene response. Lookup turns share the existing output, deadline and admission budget.
- Twelve typed starter compositions expose compact measured layouts through scene-kit lookup. All twelve resolve against the exact reviewed model records and fit within the 8KiB tool result budget. Explicit user constraints and original-model requests remain authoritative.
- The model browser provides exact-model placement, named-part edits and two actual rendered views for original-model reference. References are tied to the current project, revision, target and model hash. Original-only instructions remain authoritative.
- Source animation, clip transitions, checked attachment nodes and isolated part edits work in the editor and disconnected player. Transforming collision-critical parts is withheld until adjusted collision proxies exist; tint remains supported.
- Actual lights, persistent interaction templates, spherical traversal and radial placement support working interactive scenes. Character-route and shuttle templates implement authored two-point movement. They do not implement arbitrary free driving or a seated player avatar.
- Explicit cutout/emissive materials, pinned mobile/standard/hero texture families, conservative planar mesh simplification and repeated static WebGL instancing are integrated. Canvas2D retains compact rendering. Texture variants preserve geometry and do not count as extra models.

## Inventory and visual review

The development catalog has **1,530 model records, 1,528 distinct model groups under the geometry audit, and 135 animated records**. Two duplicate shapes were already in the baseline; none of the new ordinary cohorts duplicate the baseline or one another under the recorded audit. Moon Rock 01 adds one family with three texture variants. Fern 02 adds one explicitly described 36-triangle card derivative.

Independent close-up review accepted **50 of 62 candidates for stated focal roles**, including 17 animated models. This establishes local visual suitability, not a universal hero-detail tier or a blind preference result. The 12 starter compositions use 51 exact-pinned models and 145 placed entities. Independent visual review accepted their final desktop WebGL layouts.

- [Independent focal and kit review](catalog-kits-and-hero-review-20261214.md)
- [Fourth-wave inventory and duplicate reconciliation](catalog-wave-four-visual-review-20261214.md)
- [Surface and detail review](catalog-surface-detail-review-20261214.md)
- [Development release](evidence/catalog-quality-20261214/dev-release.json)
- [Starter composition review](catalog-starter-composition-review-20261214.md)

## Acceptance completed

The final optimized build and disconnected reconstruction of 229 source files passed. The integrated catalog, strict protocol, interaction, provider-shape and client tests passed 168 checks across 13 suites. The immutable-release CLI passed six checks, including missing variant, collision and transient-storage cases.

On the integrated build, browser fixtures passed part color/proportion edits at desktop and phone-sized viewports, scoped visual reference transport, and the storybook pilot in editor WebGL, disconnected WebGL touch and disconnected Canvas2D touch. The pilot exercised actual light switch pixels in both directions, animated hand attachment, radial traversal, restart from lit, save/reload and exact GLB/license export. It is a deterministic authored fixture, not a fresh model-generated Prince world.

- [Integrated storybook report](evidence/catalog-final-storybook-20261214/report.json)
- [Integrated part edit report](evidence/catalog-final-parts-20261214/report.json)
- [Integrated visual reference report](evidence/catalog-final-reference-20261214/report.json)

Repeated eligible trees and textured crates reduced measured GPU draws from eight to two per frame including shadows, retaining selection and batch-lead removal. The bounded planar fixture reduced 144 to 112 triangles across the measured passes. These results are fixture-specific, not frame-rate measurements on a physical phone.

The final starter batch passed 13 deterministic gameplay suites with 49 checks. Direct browser witnesses covered cave shutter movement/reset, visible workshop light changes in both directions, train/fish movement and reset, and maze collision, keyboard collection and restart. Cave traversal and every starter's independent ZIP, editor reload and physical-device performance remain separate acceptance work. Starter/tool integration passed 52 checks, type checking passed, and the bounded live-validation harness passed 10 offline fixtures with zero inference. [Starter report](evidence/catalog-scene-kit-starters-20261214/report.json), [bounded tool report](evidence/catalog-starter-tool-20261214/report.json)

## Open evidence and limits

The frozen expanded retrieval benchmark correctly returned all required accepted groups in the top five for **31 of 56 answerable description queries**. It has not met the proposed 95% target. Adding models also diluted some old rankings. Some description queries omit context needed to identify the labeled object; the original labels and measurements are retained without post-ranking relaxation. Scene-kit lookup is a separate composition aid, not evidence of a better score on that frozen metric. [Retrieval report](catalog-retrieval-expanded-20261214.md)

No new paid model calls were made in this implementation wave. The previously authorized eight-call allowance is exhausted. Fresh one-shot creation, isolated follow-ups, the held-out prompt set and blind preference comparison need a new bounded live-validation allowance. Physical-device frame rates, memory behavior and accessibility acceptance remain open. The roadmap's later 3,000/10,000-model targets are future inventory stages. No measured “100×” quality claim or GA certification follows from these fixtures.
