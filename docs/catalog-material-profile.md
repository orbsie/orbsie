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
