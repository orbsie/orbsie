# Catalog-backed scene generation

Orbsie supports `geometry: { kind: "asset", assetId, detail, tint? }` alongside procedural geometry. The model-facing schema describes the shape of an ID. Runtime validation still requires membership in the reviewed catalog. The catalog contains 123 CC0 GLBs from Kenney, Asset Quest, and KayKit. Their bundled licenses and provenance are in `assets/catalog/`.

Generation searches a reusable lexical index over the model names, tags, and use cases. Provider context includes up to 12 assets. It prioritizes the selected asset and can retain up to two other models from the scene when space remains. The metadata includes the authored palette and placement bounds. When the request or selected object requires original geometry, the shortlist is empty and the runtime independently enforces that policy. Server observations record shortlist count and lookup time without recording the query or retrieved IDs.

The API relay, local ChatGPT companion and browser store independently derive and enforce the request's asset policy. Selected original-model requests apply to the selected stable entity; unselected original-model requests conservatively apply to the creation request. Entities generated under that constraint retain `assetPolicy: "new-only"` across later edits. The server does not trust a model-supplied policy downgrade. Natural-language policy detection currently handles the supported English phrases; broader multilingual and ambiguous mixed-scope intent handling remains to be validated.

Catalog meshes load asynchronously through a bounded cache and are merged into vertex-colored geometry with source transforms. The renderer clones shared geometry before applying formation attributes or an explicit material tint. Pending replacements retain the previous usable shape and collider. New pending assets do not participate in gameplay. Platform and bridge support uses transformed catalog bounds. The browser admits at most three catalog fetch-and-decode jobs at once across loaders, with a single active decoder worker. Larger scenes wait before fetching the remaining GLBs. Cancellation removes waiting loads before they fetch and terminates active decoding. A worker startup failure is reported to the editor. Returned typed arrays reconstruct the render geometry. Responsiveness under heavy geometry remains an open measured acceptance gate.

ZIP exports and published worlds include referenced GLBs, exact license bytes, and `used-assets.json`, verified against recorded hashes. The standalone player reads the per-world records before opening a catalog-backed scene. Its worker receives the referenced record and verifies the model bytes before decoding. Worlds built entirely from generated or procedural geometry open without a catalog request.

The standalone player and its asset worker build without the editor's catalog. A ZIP includes only the source metadata and license files for the models it references. Rebuilding the ZIP source uses the same per-world records. Publication manifest v4 verifies the model bytes, licenses, and provenance together with both geometry workers. Historical v1–v3 publications remain supported.

The editor starts with an empty playback registry. It requests exact approved descriptors from `/api/catalog/playback` before validating a saved world, shared link, imported ZIP, or new catalog geometry command. It reuses descriptors for the current browser session and supplies them to the catalog-free geometry worker. A fresh procedural-only world needs no playback request. Export provenance is available from `/api/catalog/provenance`. Static GLB exports and offscreen model views request attribution metadata. ZIP exports also request the original license bytes and verify their hashes before including them. The complete source registry is available to server-side retrieval and publication.

The existing private Google Cloud Storage buckets hold the new hexagon pack. A registered cloud model uses `/models/catalog/<SHA-256>.glb` in the editor and offline artifacts. The server looks up approved paths, reads the matching content-addressed object through read-only workload identity, and verifies its size and digest before caching a successful response. Publication and the provenance endpoint use the same server file resolver for cloud and checked-in files.

`node scripts/verify-asset-browser.mjs` uses deterministic model commands and real asset fetch/decode/render/export. It checks mixed content, preserved export records and rejection of forbidden catalog reuse. Its report explicitly records zero model calls. Live provider evidence is separate under `docs/evidence/provider-e2e/`; procedural-only provider results do not prove mixed catalog generation.

The current product direction is browser-only modeling through the Orbsie SDK and local geometry workers. Users must not install or connect a Blender companion. Earlier companion experiments are historical evidence, not a release dependency. Catalog admission, license-preserving runtime/export integration and measured responsiveness remain separate acceptance gates; a checked-in collection and successful fixture workflow alone do not complete them.

Historical Astra-low/default local-companion ChatGPT validation covered both mixed generation (one catalog model plus one procedural model) and explicit from-scratch generation (two custom procedural models, both persisted as new-only, zero catalog references). Both pass scoped editing, reload and standalone export. Reports are `docs/evidence/provider-e2e/chatgpt-mixed/report.json` and `docs/evidence/provider-e2e/chatgpt-local.json`. These small runs are historical functional evidence, not hosted ChatGPT acceptance or a controlled performance comparison. Current live tests use Luna only; the restriction does not limit end-user model choices.

The worker integration passed real browser decoding in the editor, direct ZIP playback, and playback after rebuilding the exported source and Vite output. The full ten-model catalog also loads without rejected jobs. Screenshots were reviewed, and the mixed-scene test waits for visible tree pixels instead of assuming decode completion means formation has finished. Evidence: `docs/evidence/catalog-worker-browser/`. These are fixture authoring commands with real asset decoding; no new provider inference or performance claim is implied. Build and full tests passed (406 passed, six optional checks skipped).

Historical source `7f76c36` release evidence confirms exact player and worker hashes and a working landing page; see `docs/evidence/catalog-worker-release/`. Consult `docs/development-checkpoint.md` for the current deployment; this historical check does not verify current production assets.

A controlled local three-mode fixture now measures procedural-only, catalog-only and mixed rendering with fixed scene inputs and fresh browser contexts. Actual GLB response bytes and worker decoding are verified. See [catalog comparison evidence](evidence/catalog-comparison/README.md). This establishes reproducible measurements, not a catalog speed improvement: inference is excluded, geometry differs, and the mixed catalog update exceeded 100 ms on SwiftShader. Hardware performance and the full live-provider comparison remain open.

## Plan for 10,000 approved models

Make the collection searchable from Orbsie and keep model files, previews, and rights records out of the generation context. Count distinct approved geometries or usable assemblies. Alternate formats, resolutions, recolors, and animation clips belong to the same model record. Track category coverage, style compatibility, and models that work together at a common scale.

| Primary category | Target |
| --- | ---: |
| Architecture, room modules, and infrastructure | 2,000 |
| Terrain, plants, and natural formations | 1,600 |
| Furniture, interiors, and everyday objects | 1,600 |
| Tools, machinery, and industrial components | 1,200 |
| Vehicles and transport infrastructure | 1,000 |
| Characters, creatures, and compatible rigs | 1,000 |
| Food, collectibles, and tabletop props | 800 |
| Abstract, educational, and science-fiction objects | 800 |
| **Total** | **10,000** |

### Discover and acquire

1. Inventory official creator packs from KayKit, Kenney, and individually verified Quaternius releases. Start with coherent sets for terrain, buildings, furniture and everyday objects. Use Poly Haven for realistic props and explicitly CC0 Smithsonian records for distinctive scientific and historical objects. Use Objaverse as a discovery index and follow each candidate back to its original rights record. Record inventoried, rights-approved, unique, compatible, and admitted counts by source and category. Use actual pilot yields to forecast supply and identify coverage gaps before committing to the full count. [KayKit](https://github.com/KayKit-Game-Assets) · [Kenney](https://kenney.nl/support) · [Quaternius example](https://quaternius.com/packs/ultimateanimatedanimals.html) · [Poly Haven API and terms](https://polyhaven.com/our-api) · [Smithsonian 3D API](https://3d-api.si.edu/api-docs/) · [Objaverse](https://objaverse.allenai.org/docs/objaverse-xl/)
2. Record the source page, asset ID, author, source version, original download URL, exact license evidence, archive and member hashes, and license obligations. Use CC0 for the first batches. Consider CC BY only after the runtime and exports reliably carry the required credits and modification notices. Hold unclear or conflicting records outside the available catalog.
3. Fetch approved sources in resumable, rate-limited offline jobs that verify pinned hashes. Store originals privately and separately from published derivatives. Process archives and converters in bounded, isolated workers. Repeated ingestion of the same source version should reuse verified output and produce the same asset IDs.
4. Deduplicate exact content by hash. Group likely duplicates by normalized topology, dimensions, and rendered silhouette. Keep variants in one record where interchangeable and retain pieces that serve different construction roles. Review borderline groups before promoting them.

### Normalize, inspect, and publish

1. Produce self-contained GLBs with measured meter-scale bounds, predictable pivots, renderer-compatible materials, and a mobile-size profile. Preserve the original palette and meaningful parts. Record named materials and attachment points where verified. Publish a preview and a collider recommendation for each asset. Pass visual-only passages, stairs and thin surfaces through separate collider review before advertising them for gameplay. Keep existing source files and measurements alongside the derivative provenance.
2. Render front, rear and three-quarter thumbnails. Check the exact derivative in the editor's geometry worker, independently validate dimensions and hash, and compare materials and silhouette with the source. Reject unsupported extensions and missing textures. Add a separate runtime profile and playback fixtures for skinned or animated GLBs before admitting them as usable animated models.
3. Put immutable derivatives and previews in Orbsie-controlled object storage with CDN delivery. Keep immutable catalog releases and promote a verified index snapshot only after every referenced derivative and license is available. Keep the previous snapshot for rollback and continue resolving revisions referenced by saved worlds. Route the editor's existing bounded descriptor lookup through the versioned catalog. Standalone and published worlds continue packaging their exact assets and attribution. [Vercel Blob immutable objects](https://vercel.com/docs/vercel-blob)

Use a write-once asset ID for each approved derivative, with a separate family ID for search and a new asset ID for a replacement. Begin with a shared server resolver that can read the existing local files and look up new derivatives by approved ID and verified hash. Use it for playback descriptors, provenance, and publication packaging. Deliver descriptors for newly referenced IDs before applying the corresponding operations in the editor. On load, fetch descriptors for the saved scene's distinct IDs before strict scene validation. Test old scenes, immediate first use, request races, and rollback to the last usable scene when an asset is unavailable.

Budget storage and transfer from the pilot's measured bytes per profile. An average 150 KiB GLB plus 50 KiB of previews would use about 2 GB for 10,000 models before originals, replication, or extra revisions. Meter downloaded bytes, cache misses, conversion time, license rejections, and rollback events by source and catalog release.

### Give DeepSeek a small, measured catalog surface

- Reuse the current lexical shortlist. Add facets for category, style, dimensions, part slots, collider suitability, and mobile cost. Match separately against the object roles in a prompt and rank compatible pack pieces together. Grade the lexical baseline first. Add semantic ranking where labeled queries show missed relevant models.
- Keep the initial prompt to at most 12 compact records and impose a provider-aware context budget even for text-only turns. Reserve space for the selected asset, authored scene and output, then drop lower-ranked candidates deterministically. Add bounded follow-up search and inspection operations where the provider adapter can support them within the run budget. Return stable IDs, dimensions, origin, suggested use, format capabilities, and attachment points. Give vision-capable adapters previews of the exact candidate when needed. Resolve placements through the existing typed asset reference. Orbsie resolves and verifies model bytes through approved IDs.
- Enforce original-geometry intent before retrieval and at scene validation. An agent can generate a custom door, use matching walls from a catalog, and inspect fitting clearances against the authored revision. Keep game behavior in the gameplay runtime and verify reachability and restart separately from mesh quality.

### Rollout and acceptance

| Milestone | Gate |
| --- | --- |
| 100 to 250 approved models | Repeatable acquisition from at least three publishers, useful results across several categories, exact provenance and offline playback. |
| 1,000 approved models | Versioned index and scoped editor delivery, repeatable promotion and rollback, production renderer tests for every supported format profile. |
| 3,000 approved models | Category and style coverage audit, deduplication sampling, desktop and mobile latency and memory verification, saved-scene and publication compatibility. |
| 10,000 approved models | Count only production-searchable, exportable records with verified rights. Verify successful lookup and old revision resolution and validate results against the labeled prompts and quality baseline. |

Set initial targets of at least 90% of labeled object queries finding an acceptable asset in the top 12, warm server search p95 below 50 ms, and model-bearing editor startup within 10% of the small-catalog baseline on the same device. Track top-12 recall and rank of the first acceptable match by category and style, including queries that should return no suitable match. Use paired catalog-enabled and procedural-only prompts for single objects, interiors, outdoor worlds and playable games. Record time to first usable content and first playable revision, total inference tokens, asset fit, visible substitution errors, worker failures, and publication export success. Compare quality and timing on the same model and prompt budget where the testing policy permits. Treat speedup as unverified until the paired runs show it.
