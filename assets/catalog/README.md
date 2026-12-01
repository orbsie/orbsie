# Orbsie curated 3D asset catalog

This catalog contains a small, reviewed set of self-contained GLB models for nature, structures, and platform scenes. The first source is Kenney's original [Nature Kit](https://kenney.nl/assets/nature-kit), downloaded from its official asset page on 2026-09-07. The official page marks the kit as [Creative Commons CC0](https://creativecommons.org/publicdomain/zero/1.0/); the exact license shipped inside the archive is preserved at [`licenses/kenney-nature-kit-License.txt`](licenses/kenney-nature-kit-License.txt). The catalog also includes the Fly Agaric Basic mushroom from Asset Quest's [Low Poly Mushroom Kit](https://opengameart.org/content/low-poly-mushroom-kit), whose author page lists CC0. Its exact bundled license is preserved at [`licenses/assetquest-low-poly-mushroom-License.txt`](licenses/assetquest-low-poly-mushroom-License.txt).

The machine-readable contract is [`manifest.json`](manifest.json). Every entry has a stable catalog ID, a local public path, source archive entry, archive hash, per-file SHA-256, structural GLB review, material/texture counts, bounds, and scale/normalization notes. The original archives (10.5 MB for Nature Kit and 54.8 MB for the mushroom kit) are deliberately not checked in: `manifest.json` records their source URLs and SHA-256 hashes. For the mushroom derivative it also records the original FBX and TGA entry hashes, so its provenance does not depend on a third-party download.

The bundled baseline contains 123 records. There are 96 checked-in models totaling 3.81 MB and 27 stored in Google Cloud Storage totaling 1.45 MB. The ten Kenney models rendered in the [Nature Kit contact sheet](preview/kenney-nature-kit-contact-sheet.png). The Asset Quest Fly Agaric Basic was reviewed in front and rear play-camera previews and admitted as a self-contained GLB with its source texture embedded as a 512×512 PNG. Its transformed bounds are centered on X/Z, grounded at Y=0, and normalized to one meter high. The manifest records each asset's source units and collider recommendation.

The [KayKit Space Base Bits](https://github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0) and [City Builder Bits](https://github.com/KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0) additions are 23 models each. They use the exact mesh buffers and transforms from the source, with their shared color atlases resized to 256×256 and embedded for offline playback. The reviewed records in [`admissions/`](admissions/) pin the publisher revision, bundle and license hashes, and specific model filenames. The manifest preserves hashes for the original JSON, mesh buffer, and atlas per model.

The [KayKit Dungeon Remastered pack](https://github.com/KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0/tree/b0ca9bd96a8072ab36a3a5464f00ed1e06a16d07) adds 39 modular pieces and interior props. Its record pins the original embedded GLBs and license from the creator archive. Each derivative retains the source geometry and scene transforms and resizes the embedded PNG to at most 256×256. Passage and stair models carry visual-only collision recommendations, so a level can place game colliders around the usable openings and steps.

The [KayKit Medieval Hexagon Pack](https://github.com/KayKit-Game-Assets/KayKit-Medieval-Hexagon-Pack-1.0/tree/84fa4e91af6a88989be7c99e0891cede11f2ca38) contributes 27 terrain tiles, buildings, and props to the baseline and 16 models through independent infrastructure and landmark releases. The approved derivatives and exact runtime license bytes are stored in Orbsie's private buckets under content hashes. The catalog keeps the source archive hashes and a copy of the license for review. Exports package the same bytes for offline use.

The independent interiors and kitchens releases contribute 25 [KayKit Furniture Bits](https://github.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0/tree/96d5930a8dbdb363409bbc2d3341718b00e17c9c) models and 94 [Kenney Food Kit](https://kenney.nl/assets/food-kit) models. They retain the source meshes, UVs, and transforms, with the reviewed source atlas embedded. The Kenney archive is available from the publisher's [free download flow on itch.io](https://kenney-assets.itch.io/food-kit/purchase). The staging record pins its archive and original CC0 license hashes.

The realistic props collection includes eight Poly Haven models in the original profile and 73 in the compact profile. It covers classroom furniture, workshop tools, outdoor props, terrain, plants, food, accessibility and medical props, sports equipment, and scientific and maritime objects. Each record in [`admissions/poly-haven/`](admissions/poly-haven/) pins the publisher's glTF version and a reproducible archive of its mesh, textures, and acquisition metadata. Exports include the exact model and CC0 legal text. [Poly Haven asset license](https://polyhaven.com/license)

Four Kenney releases add 62 modular building parts, 40 conveyor and factory parts, 39 road vehicles and parts, and 40 watercraft and harbor props. The approved GLBs preserve source meshes and transforms and embed the publisher’s color atlases at up to 256 pixels per edge. Doorway frames, stairs, conveyor guides, and water race gates are visual-only candidates so their openings can stay clear when users add gameplay colliders. Vehicle motion and machinery behavior come from the authored game. [Building Kit](https://kenney-assets.itch.io/building-kit) · [Conveyor Kit](https://kenney-assets.itch.io/conveyor-kit) · [Car Kit](https://kenney-assets.itch.io/car-kit) · [Watercraft Kit](https://kenney-assets.itch.io/watercraft-kit)

The texture-free City Kit models retain the publisher’s original GLB bytes. Road tiles, barrier overlays, driveways, and open fence layouts are visual-only so an authored game can place colliders and driveable surfaces separately. The barrier overlays match specific road tiles and have no road surface of their own. [Roads](https://kenney-assets.itch.io/city-kit-roads) · [Suburban](https://kenney-assets.itch.io/city-kit-suburban)

The Quaternius Modular Sci-Fi MegaKit Standard cohort includes 42 deck, rail, wall, trim, and cargo models. The original free archive uses shared 2K trim textures. The admission record pins a `textureRoot` in that archive and the stager embeds a compact three-map set in each GLB while preserving mesh data, UVs, transforms, material values, and exact source member hashes. [Publisher source and CC0 license](https://quaternius.com/packs/modularscifimegakit.html)

To stage another reviewed CC0 pack, save its publisher archive locally and fill out a record. Use [`admissions/kaykit-space-base.json`](admissions/kaykit-space-base.json) for glTF files with sibling BINs and a shared PNG atlas, [`admissions/kaykit-dungeon.json`](admissions/kaykit-dungeon.json) for GLBs with one embedded atlas, or [`admissions/kenney-food.json`](admissions/kenney-food.json) for GLBs with a pinned external PNG. The last profile can remove a redundant default UV selector while preserving geometry and actual UV coordinates. Run the staging tool from the repository root with an unused output directory.

Use `format: "color-glb"` for opaque, front-sided GLBs with no textures or external resources. The stager verifies them with the existing catalog inspector and copies the exact file on success. The City Kit archives list `KHR_materials_unlit` without assigning the extension to any material, so their materials render with lighting.

```sh
node scripts/stage-catalog-pack.mjs assets/catalog/admissions/kaykit-space-base.json /path/to/kaykit-space-base-6dfbcac9.zip /tmp/orbsie-model-review
```

The output contains the canonical manifest additions, GLBs, and license bytes for review. Compare staged IDs, paths, and hashes with the bundled baseline and approved release history. Build the player and run `verify-catalog-admission-browser.mjs` against that build to obtain contact sheets and verify that the actual browser worker decodes each staged asset. Standalone worlds get the relevant model records from their own `used-assets.json` file. Source and license records travel with the referenced models in exports.

Poly Haven source acquisition runs offline from the product and validates the publisher's file sizes and checksums. Restore a reviewed source archive with `fetch-catalog-poly-haven.py`, then pass the printed archive path to the realistic GLB stager. The default profile embeds base-color, normal, and packed metallic-roughness PNGs at up to 512 pixels per edge. Set `"textureProfile": "compact"` in the admission record to encode opaque base color as baseline JPEG at up to 512 pixels and keep normal and packed metallic-roughness maps as lossless RGB PNGs at up to 256 pixels. Use `ORBSIE_CATALOG_REVIEW_ANGLES=1` with the browser verifier to review three-quarter, front, and rear views. [Poly Haven API](https://polyhaven.com/our-api)

```sh
python3 scripts/fetch-catalog-poly-haven.py /path/to/source-cache assets/catalog/admissions/poly-haven/cross-pein-hammer.json
node scripts/stage-catalog-pbr.mjs assets/catalog/admissions/poly-haven/cross-pein-hammer.json /path/to/source-cache/poly-haven-cross-pein-hammer-d9079c7c.zip /tmp/orbsie-hammer-review
```

For acquisition, run `python3 scripts/fetch-catalog-poly-haven.py --prepare PLAN.json DIRECTORY` with a `downloadedAt` date and up to 60 candidate records. Each candidate gives `assetId`, `label`, `summary`, `tags`, and `collision`. The command emits a JSON line per candidate, writes exact source archives and staging records under the output directory, and can resume from verified pairs. Prepared candidates still need technical, visual, and duplicate review before promotion.

A reviewed record with `storage: "gcs"` writes objects under `objects/catalog/v1/` in the staging directory. After visual and technical review, use the upload command to seed the existing bucket and read back every file against its checksum. The command conditions every upload on the object name being absent. It verifies existing copies on retry. Publish catalog metadata after all objects pass readback.

The upload and verify commands accept up to 24 staged directories. Append additional directories after the bucket argument. Each staged copy is checked locally, and shared model and license digests are verified against storage once per batch.

```sh
node scripts/publish-catalog-objects.mjs /tmp/orbsie-model-review gs://orbsie-assets-dev
node scripts/publish-catalog-objects.mjs /tmp/orbsie-model-review gs://orbsie-assets-prod
ORBSIE_CATALOG_OBJECTS_DIR=/tmp/orbsie-model-review/objects node scripts/verify-catalog-assets.mjs
```

Promote reviewed metadata after confirming the files in the target bucket. A command can include up to 24 staged directories in one release. Use `status` to record the prior release checksum. Snapshots are write-once and the active pointer uses a generation precondition to prevent concurrent updates from silently overwriting each other. To roll back search, pass the checksum of a previous release. Saved worlds continue to resolve approved models omitted from the selected search set. Use the development bucket before repeating the verified operation in production.

```sh
node scripts/catalog-release.mjs status gs://orbsie-assets-dev
node scripts/catalog-release.mjs promote gs://orbsie-assets-dev 2026-12-01.example /tmp/orbsie-model-review
node scripts/catalog-release.mjs rollback gs://orbsie-assets-dev 2026-12-01.rollback "$previous_sha256"
```

Catalog policy for integration:

- Catalog assets and generated/procedural geometry are both valid choices. Use an asset only when its tags and bounds fit the request; otherwise generate a new form.
- An explicit request for a new/original model sets `assetPolicy` to `new-only` for that object and follow-up edits. A catalog ID must not be selected or silently substituted in that scope.
- Mixed scenes are expected. Keep asset-backed entities and generated entities under the same stable entity/revision system.
- Runtime and export code resolve approved IDs from the baseline or the verified release registry. They reject unknown IDs and arbitrary remote URLs.
- Public exports should copy the referenced GLB and this license/provenance record into the export bundle.

Run `node scripts/verify-catalog-assets.mjs` after moving or updating a model. It checks safe local paths, exact file hashes, the preserved license hash, GLB headers, and the catalog byte budget.
