# December 14 catalog admission

The first cohort contains 165 static and 27 animated models approved for local release staging. They were compared against all 665 exact GLBs in the bundled and active production inventory. The active immutable snapshot was `2026-12-01.realistic-props-c2` with SHA-256 `3810cfa3e6164f6935b31c2cba2501a04326fc737bdfd233d2251d64d41f7196`. The source and outcome counts are in [source-inventory.json](source-inventory.json).

The browser reviewed 175 static candidates from woodland, nature, haunted ruins, diner, village and cave sets. Each model was decoded by the runtime worker at its exact admitted digest and rendered from three angles. Ten candidates were withheld, including an existing candle cluster from another pack and several close decorative variants. [Static decisions](visual-review.json)

The animated browser review covered 32 candidates. It used the runtime's articulation loader for the three static angles and two motion samples from each original locomotion clip. The review withheld four face and palette variants of the same round space suit and one close bear variant. The Forest archer has an attachment point at its source node named `arm-right`. Handheld items need an authored offset from that arm pivot. The cube fox exposes its tail and four rigid legs as editable parts sourced from named GLB nodes. [Animated decisions](visual-review-animation.json)

The browser report and screenshot digests are recorded in each visual review. [Approved file pins](approved-file-pins.json) binds the publisher archive, exact CC0 license bytes, each selected source member and each staged GLB. The models, source archives and screenshot files live in the external staging workspace. The stored asset notes describe re-encoding and clip selection. Status records distinguish compatibility from visual approval and publication. This cohort's recorded publication count is zero.

## Reproducing the local gate

1. Verify the exact active snapshot and cache the GLBs before shape screening. The baseline fetcher can reuse checked-in GLBs and verifies their manifest hashes. Public downloads are bounded and resumable.
2. Fetch the named Kenney packs through the free publisher download flow. Recreate a KayKit source archive with the pinned GitHub archive URL in its record.
3. Run the matching stager with `--candidate`, which writes candidate metadata and exact objects outside the worktree. The default staging command still supports existing reviewed records.
4. Run `catalog-admission-batch.mjs scan` for compatibility and duplicate counts. The scan compares derivative and original model pins, plus world-space triangle and vertex signatures normalized for origin and uniform scale. An operator still reviews close variants and models with different topology.
5. Render three angles with `ORBSIE_CATALOG_REVIEW_ANGLES=1` using the catalog admission browser verifier. The evidence server must serve the staged model bytes from their content-addressed paths. Animated candidates require motion samples from the admitted clip.
6. Record explicit decisions against the renderer's report and screenshot hashes. Run the `review` command with the same baseline and the approved evidence. Only this command writes releasable packs from candidate staging.

```sh
python3 scripts/fetch-catalog-baseline.py assets/catalog/manifest.json ACTIVE.json STAGING/baseline --local public
python3 scripts/fetch-catalog-kenney.py STAGING/sources mini-forest cube-pets
node scripts/stage-catalog-pack.mjs --candidate RECORD.json ARCHIVE.zip STAGING/candidates/PACK
ORBSIE_CATALOG_BASE_PUBLIC_DIR=STAGING/baseline node scripts/catalog-admission-batch.mjs scan assets/catalog/manifest.json ACTIVE.json STAGING/scan STAGING/candidates/PACK
ORBSIE_CATALOG_BASE_PUBLIC_DIR=STAGING/baseline node scripts/catalog-admission-batch.mjs review assets/catalog/manifest.json ACTIVE.json STAGING/approved DECISIONS.json EVIDENCE_DIRECTORY STAGING/candidates/PACK
```

`STAGING` above is a directory outside the repository. The reviewed source records contain only the approved selections. Rejected entries are retained in the decision ledgers and full staged candidate records.

## Supply and next checks

The 18 acquired stylized pack archives contain 1,602 model files. They yielded 1,499 static candidates after excluding known originals, animation and obvious named recolors. There are 1,284 distinct compatible static candidates after geometry screening. That pool can cover the remaining 643 models toward 1,500 if enough pass visual review. It does not establish the animated, hero or complete scene kit targets.

The model API inventory from Poly Haven contained 522 entries, with 81 already active. The sampled acquisition used the official API and an identifiable Orbsie user agent. The 12-candidate realistic pilot reconstructed two exact archives. The lunar boulder passed the current compact structural gate. The fern needs alpha-cutout support, and the other ten candidates need broader source texture acquisition and material profiles. [Asset license and website terms](https://polyhaven.com/license) · [API terms](https://github.com/Poly-Haven/Public-API/blob/master/ToS.md)

The Quaternius listings identify additional creatures and characters, and sampled downloads returned Google Drive's quota error. Nine skinned KayKit originals are pinned in local GitHub archives. The sampled compact derivatives hit scene resource or mixed-material limits. These sources contribute to acquisition research without increasing the approved count. Additional publisher supply and observed review yield are required before estimating the 3,000 and 10,000 milestones. [Quaternius Ultimate Monsters](https://quaternius.com/packs/ultimatemonsters.html) · [KayKit publisher repositories](https://github.com/KayKit-Game-Assets)
