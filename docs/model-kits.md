# Editable model kits

A model kit places original landmarks and optional dressing in a single `build_model_kit` authoring record. The compiler expands it into ordinary entity reservations, browser Manifold recipes, contact anchors and named surface assignments. Each landmark or dressing piece becomes an independently editable entity. The project stores the expanded entities and their recipes, and the player uses the existing baked GLB and surface packages.

## Author a kit

```json
{
  "type": "build_model_kit",
  "kit": {
    "version": 1,
    "id": "lock",
    "style": "lantern-lock",
    "dressing": "normal",
    "landmarks": [
      { "id": "tower", "kind": "lockhouse", "position": [-2, 0.25, 0] },
      {
        "id": "arch",
        "kind": "spillway-arch",
        "position": [2, 0.25, 0],
        "turn": 1
      },
      { "id": "valve", "kind": "valve-beacon", "position": [2, 0.25, 2] }
    ],
    "dressingSites": [
      { "id": "post", "kind": "bollard", "position": [-2, 0.25, -2] },
      { "id": "marker", "kind": "tile-marker", "position": [2, 0.25, -2] }
    ],
    "protectedAreas": [
      { "center": [0, 0], "size": [1.5, 6], "clearance": 0.15 }
    ]
  }
}
```

The example places three landmarks and two dressing pieces outside a 1.5 m wide route. The Y coordinate is the floor's top surface. The shell, masonry feet and bases start at local Y = 0. Each object carries local floor contact anchors for later alignment. `turn` is optional and measures positive quarter turns around Y. Landmark `scale` defaults to 1 and supports 0.5–2. The recipe carries the scale so every meter of rendered geometry keeps the finish's authored texture density.

Use `lantern-lock` for slate, hammered copper and an amber lens. `sunbaked-relay` uses travertine, jade crackle glaze and a pale lens. Both styles use locally bundled surface packages with 0.65 m masonry repeats and 0.35 m trim repeats. The lens carries its color and smooth finish in the baked geometry.

| Kind            | Silhouette                                                           | Base envelope (W × H × D, meters) |
| --------------- | -------------------------------------------------------------------- | --------------------------------- |
| `lockhouse`     | Tapered tower with a stepped plinth, a glazed lens and a pointed cap | 1.12 × 2.65 × 1.12                |
| `spillway-arch` | Stepped twin feet, a cut-through opening and a tall keystone         | 1.92 × 1.72 × 0.64                |
| `valve-beacon`  | Open four-spoke handwheel on a flared plinth                         | 1.08 × 1.71 × 0.78                |
| `bollard`       | Low lipped mooring post                                              | 0.32 × 0.38 × 0.32                |
| `tile-marker`   | Shallow pointed inlay                                                | 0.38 × 0.036 × 0.40               |

The compiler checks the rotated and scaled envelopes against each optional protected rectangle and its clearance. Use the rectangles for routes, spawn areas, and around gameplay colliders. The check includes overhangs and treats each rectangle as extending vertically through the scene. Parts within the same kit must have 0.04 m separation along at least one axis. Place gameplay floors, barriers and triggers with the existing scene and game commands. Kits generate visual geometry with collision disabled.

Order dressing sites by priority. `normal` uses every site. `reduced` keeps the first site and every fourth site thereafter. Landmark and retained dressing IDs and recipes match across densities. A kit admits up to six landmarks, 12 dressing sites, 12 protected rectangles, 14 expanded objects, 104 recipe nodes and 68 expanded commands. Every part ID within a kit must be unique. The emitted scene IDs join the kit ID and the part ID, for example `lock-tower`. Use a distinct kit ID and check the emitted IDs against the current scene before adding another kit.

## Edit and verify

Use the expanded ID with a revision-checked `patch_model_recipe` or a named `set_surface` command. The lockhouse finish slots are `tower-masonry`, `lantern-lens`, and `spire-cap`. The arch uses `arch-masonry` and `keystone-inlay`. The valve uses `stand-masonry` and `metal-handwheel`. The bollard and marker use `bollard-finish` and `tile-finish`. For example, assign `satin-brass` to `lock-tower`'s `spire-cap` to change its appearance while retaining the baked mesh hash.

Run `npm test -- tests/model-kit.test.ts` to verify deterministic expansion, the canonical scene operations, both dressing densities, and input and clearance limits. The fixture uses real Manifold evaluation, GLB bake and decode, triangle contact rays, material slot resolution and meter-based UV projection for both styles. It lowers a revision-checked spire edit, rebakes it, and verifies the other entities' hashes. The same fixture changes a finish without replacing the edited spire's baked hash.

The workload fixture places five dressing pieces around the three landmarks. These are asset and material-span counts from baked, decoded geometry with captures disabled.

| Style and density       | Objects | Triangles | Material spans | GLB bytes | Surface package bytes |
| ----------------------- | ------: | --------: | -------------: | --------: | --------------------: |
| Lantern Lock, normal    |       8 |     1,796 |             12 |   139,304 |               378,021 |
| Lantern Lock, reduced   |       5 |     1,580 |              9 |   120,840 |               378,021 |
| Sunbaked Relay, normal  |       8 |     1,796 |             12 |   139,328 |               215,085 |
| Sunbaked Relay, reduced |       5 |     1,580 |              9 |   120,856 |               215,085 |

An isolated Three.js WebGL probe rendered the same fixture at 1280 × 800 in Chrome 159.0.8154.58 with SwiftShader. The probe used the project's Manifold evaluator, GLB decoder, meter-based UVs, and local surface maps. With captures disabled and after ten warmup frames, both styles drew 12 calls per frame in normal mode and 9 in reduced mode, with 1,796 and 1,580 triangles respectively. The renderer reported eight versus five geometries and 34 versus 25 texture handles. The two unique surfaces decode to 1,572,864 source pixel bytes in each mode. Across 30 sampled frames per mode, the 95th percentile animation-frame interval was 16.8 ms in normal mode and 16.7 ms in reduced mode. These measurements cover the isolated kit on a software GPU. Full-scene Play and device timings require separate measurement.
