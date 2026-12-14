# Catalog cutout and emissive materials

The static `orbsie.catalog-surface/v1` profile adds glTF `MASK` materials and
emissive PNGs to the catalog. Admission records the measured cutout threshold
and emissive map presence alongside the GLB digest. The browser decoder checks
those fields against the verified GLB before decoding images. Existing opaque
records keep their current admission and playback rules.

A profiled mesh uses one shared material texture set. The cutout must be an
8-bit RGBA PNG with retained and discarded texels. An emissive map must be an
8-bit opaque RGB PNG with a nonzero emissive factor and at least one visibly
emitting texel. Both maps use nearest sampling, clamp-to-edge, and UVs in the
unit square. When combined, the two maps have matching dimensions. Alpha
blending and animated materials are outside this profile.

The source GLB stays within 2 MiB. A cutout or emissive map measures at most
128 pixels per side. Other profiled maps measure at most 512 pixels per side.
All decoded texture pixels together may occupy up to 4 MiB. Admission and
playback check the spatial partition against 384 source triangle vertices,
4,096 texel regions, and 12,000 prepared triangle vertices, as well as the
existing per-asset geometry byte limit. Both renderers draw the same prepared
cutout geometry. The software renderer uses its texel emission regions for
unlit color and keeps its existing approximate base-color lighting.

World export keeps the exact admitted GLB and source attribution. Static
model export reconstructs the prepared mesh with its cutout and emissive maps.

The browser fixture exercises a masked panel with a separate emissive stripe
and an object visible through the cutout. Pass an optional Fern 02 derivative
path to also render the six-frond LOD from the pinned Poly Haven diffuse and
alpha files. `stage-catalog-fern-surface.mjs` produces that derivative and its
source and license report from the pinned local inputs.

### Fern 02 admission

The Fern 02 cutout rosette uses six authored frond cards with three segments
each, totaling 36 triangles. A shared crop pairs Poly Haven's diffuse photo
with the publisher's separately delivered alpha map. The geometry, bounds, and
base pivot belong to this card assembly. The catalog marks it as visual-only
foliage.

The staged asset ID is `polyhaven.realistic.fern-02-cutout` and its source ID
is `poly-haven-fern-02-cutout-v1`. The reviewed GLB is 12,560 bytes with
SHA-256 `55d2c88173a5b2eba37d639a8f11b7a998185356aa8f3e3a3c38503c02141aca`.
The admission output includes the strict catalog manifest, content-addressed
GLB and CC0 license objects, and a reproducible archive of the exact inputs.
That archive keeps the original delivery archive unchanged alongside the
diffuse and separate alpha files and their provenance records. Its SHA-256 is
`b77c3d09fb5a187fdb4c160fcaf74c38e7d9bb90be92ec4cee4fe085ab6225ca`.

The GLB matches the editor WebGL and standalone Canvas2D review artifact
byte for byte. Both renders showed gaps between the fronds.
