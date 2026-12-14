# Catalog fourth static wave

The fourth wave retains **136 static models** after review. I examined 579 views across all 193 candidates, including native-resolution crops for the original 138 selections with disputed names or near-variant silhouettes. The evidence is in `.orbsie-catalog-20261214/staged/browser-review-193/` beside the repository. The browser report SHA-256 is `dd3a45f997f9331dafffb099d94ca9e9c16db515c238c265c4e1d07381deaa3f`.

I verified all 138 original selected GLBs against the report, manifest and actual file bytes. The original contact sheet for each pack matched its recorded SHA-256. The six staged archives and six license files matched source pins, as did the exact lengths and hashes of all 144 unique referenced archive members. All 138 selected textures decoded. The browser report records zero page errors or external requests. The final stage makes two membership changes and corrects labels on unchanged model bytes.

| Source                     | Viewed | Final retained | Coverage                                                                                                                                  |
| -------------------------- | -----: | -------------: | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Kenney City Kit Commercial |     27 |             12 | Low-rise offices, shop rows, narrow and ribbed towers, awning, canopy and café parasol. Repeated skyline and rooftop variations are held. |
| Kenney City Kit Industrial |     24 |             17 | Visible water tower, utility smokestack, cooling tower, storage, turbine, solar panels and several warehouse or plant silhouettes.        |
| Kenney Factory Kit         |     28 |             22 | Processing cabinet, arm, scanner arch, hopper shapes, safety props and railings in a shared blue and amber palette.                       |
| Kenney Holiday Kit         |     36 |             32 | Log-cabin modules, snow scenery, seasonal figures and decorations, lamps, and a small themed locomotive with matching cars.               |
| Kenney Survival Kit        |     41 |             33 | Open tent and cloth tent, campfire pieces, supplies, workbenches, deck and palisade parts.                                                |
| Kenney Train Kit           |     37 |             20 | Straight, bend, grade transition and damaged track pieces, freight, locomotives and two visually distinguishable tram bodies.             |

The factory junction `kenney.factory.catwalk-cross` was withheld after the native views showed disconnected amber pegs floating over a floor plate. The weathered `kenney.survival.floor-old` was withheld as a close variant of the plain plank floor. In the retained metadata, `kenney.winter.cabin-doorway-center` is a **Cabin doorway crosspiece**, and `kenney.winter.cabin-corner-bottom` is a **Cabin corner post**. `kenney.railroad.spline-track` is a **Straight rail pair**, `kenney.railroad.track-single` a **Single-sleeper track module**, and `kenney.railroad.railroad-straight-bend-large` a **Broad vertical railway bend**. The [native comparison crops](evidence/catalog-wave-four-20261214/README.md) show the relevant geometry.

The initial 138 dispositions are in `review-approved-static-wave-four/status.json`, SHA-256 `91324596d1d133e949b3c7856341f72c7a02b06ee1ba0c4b189aa9a2fcb08acb`. The revised 136 dispositions are in `review-approved-static-wave-four-v2/status.json`, SHA-256 `1a974e91d168c430f7cd8822fca29dba57bd357f63f3814f8f8c2eb6517ac1e5`.

## Aggregate reconciliation

I independently re-hashed all 1,530 GLBs in the initial combined selection, including all 665 baseline files. That selection had 1,530 unique GLB hashes, 865 unique staged triangle fingerprint keys, and 135 records with source animation. The combined audit groups two pairs of older models with matching triangle fingerprints: `kenney.conveyor.floor` and `kenney.conveyor.floor-large`, and `quaternius.scifi.short-wall-white-plate-2-corner-outer` and `quaternius.scifi.short-wall-white-plate-2-corner-inner`.

After the two wave-four holds, the audited selection has **1,528 model records, 1,526 distinct model groups by the audit's duplicate rule, and 135 animated records**. This is the staged selection in `combined-admission-audit.json`, SHA-256 `7561990cb30a400355f540a6501e947312834dea5391ad1f78401376915fe38f`. The separate Moon Rock family review is outside this counted snapshot. The contact views establish static visual and semantic suitability. Track connections, animated movement, gameplay, and physical-device limits require separate evidence.
