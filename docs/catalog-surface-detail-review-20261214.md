# Moon Rock detail and Fern cutout review

## Moon Rock 01

Approve `polyhaven.realistic.moon-rock-01` as one static PBR model with three exact texture payloads. At the same camera and 1280 × 900 framing, the standard tier resolves finer pitting on the center and front-right face than the mobile tier. The hero tier looks nearly identical to standard at that framing. The browser report measures 6,636 changed pixels from mobile to standard and 108 from standard to hero. The 2K payload establishes a working optional upgrade with limited demonstrated visual benefit at the tested scale. [Mobile](evidence/catalog-surface-detail-20261214/moon-rock-close-mobile.png) · [Standard](evidence/catalog-surface-detail-20261214/moon-rock-close-standard.png) · [Hero](evidence/catalog-surface-detail-20261214/moon-rock-close-hero.png) · [Browser report](evidence/catalog-surface-detail-20261214/moon-rock-report.json)

| Tier     | Base map edge | GLB file size | Decoded textures |
| -------- | ------------: | ------------: | ---------------: |
| Mobile   |        512 px |     415,084 B |          1.5 MiB |
| Standard |      1,024 px |     922,532 B |            6 MiB |
| Hero     |      2,048 px |   1,084,252 B |           18 MiB |

Silhouette, material boundaries and the main rock crease stayed aligned in all three views. Independent ZIP verification found identical node, mesh and material metadata and identical index, position, normal and UV buffer bytes. I matched every embedded GLB with its staged digest, the bundled CC0 license, and all seven members of pinned 2K source archive `d5ba58cc3550c51894fa3ce9c3590f2efbc7857e806a85c4f02466c57ef4f7a9`. The browser report records upgrades, downgrade with release, and Canvas2D playback of the compact tier from the same export. It contains no physical-device performance measurements. [Detail family implementation](catalog-detail-families.md)

## Fern 02 cutout

Approve `polyhaven.realistic.fern-02-cutout` for low-detail foliage. The 12,560-byte GLB uses six authored three-segment frond cards with 36 triangles and a 0.42 alpha cutoff. Individual fronds and open gaps are visible in both renderers. The overlapping fronds become darker in the night fixture, and the thin silhouette reads best with some contrast behind it. The screenshots establish the masked foliage appearance at a short scene distance. [Editor WebGL](evidence/catalog-surface-detail-20261214/fern-editor-webgl.png) · [Standalone Canvas2D](evidence/catalog-surface-detail-20261214/fern-standalone-software.png) · [Browser report](evidence/catalog-surface-detail-20261214/fern-browser-report.json)

| Verified item             | SHA-256                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| Cutout GLB                | `55d2c88173a5b2eba37d639a8f11b7a998185356aa8f3e3a3c38503c02141aca` |
| Final input bundle        | `b77c3d09fb5a187fdb4c160fcaf74c38e7d9bb90be92ec4cee4fe085ab6225ca` |
| Original delivery archive | `bb2817973d32553185264e75960af3be7efb310a41699961b60fca45f41fca1c` |
| Diffuse source member     | `a828a6e7b4c01c826911e2eac4b3afc7457dab7b3b392a31c681ed88b7d50029` |
| Publisher alpha map       | `ea3c64284c7ebdeedf484d2d816eae92825ec526140c3bb83859ddc7a64001f9` |
| CC0 license text          | `a2010f343487d3f7618affe54f789f5487602331c0a8d03f49e9a7c547cf0499` |

I checked all five source files and the license in `staged/fern-02-cutout-admission-20261214/fern-02-cutout-inputs-v1.zip`. The diffuse bytes match the original archive member. The separately supplied alpha bytes match their pinned digest and the publisher's recorded MD5 and size. The final candidate's exact GLB is also in the reviewed offline fixture ZIP alongside the CC0 text and attribution to Rico Cilliers and Rob Tuytel. That fixture's simplified export provenance records artist and source page. The finalized catalog source bundle carries the complete archive and map lineage. [Material implementation](catalog-material-profile.md)
