# Catalog detail families

An opaque static PBR catalog model can declare the
`orbsie.catalog-detail-family/v1` profile. Its canonical asset is the mobile
payload. The same record pins standard and hero payloads by exact asset ID,
content path, size, and SHA-256. Search and model totals use the canonical ID.
The extra payloads are private quality choices for that model.

The family also pins the geometry SHA-256. Admission and playback verify exact
accessor bytes, index topology, UVs, node transforms, and material settings.
The tier textures are verified by their individual GLB digests. The scene's
geometry, pivot, transform, and gameplay bounds remain tied to the canonical
asset as texture quality changes.

| Tier | Base color edge | Normal and packed map edge | Decoded texture ceiling |
| --- | ---: | ---: | ---: |
| Mobile | 512px | 512px | 3 MiB |
| Standard | 1,024px | 1,024px | 12 MiB |
| Hero | 2,048px | 1,024px | 22 MiB |

Every GLB stays within 2 MiB and the existing prepared-geometry budget. The
profile keeps opaque base, normal, and packed PBR maps. Geometry stays fixed
across the tiers, and legacy records use their existing admission validator.

The editor and standalone WebGL player begin with the mobile maps. They request
larger maps when the on-screen model stays above a projected coverage threshold.
Separate entry and exit thresholds avoid repeated swaps around a zoom boundary.
Device capability and a shared reservation budget bound upgrades. The budget
accounts for retained CPU pixels, GPU mipmaps, and decoded geometry, including
the outgoing and incoming tiers during a swap. Failed upgrades keep the
displayed tier. Canvas2D uses the compact maps.

World export retains all three exact GLBs and their shared source license.
A detail world can package up to 160 physical model files and 64 MiB of model
bytes. Exports verify each file before writing it to the bundle.

The staged Moon Rock 01 family uses the same native Poly Haven LOD0 mesh at
each resolution. Its 512px, 1,024px and 2,048px base maps have respective
decoded texture totals of 1.5 MiB, 6 MiB and 18 MiB. The staging script takes
the pinned official 2K archive. The browser verifier compares equal-camera
renders, exercises upgrade and downgrade, checks released textures, and opens
the exported ZIP with the software player in a local server.
