# Night on the lantern planet

The deterministic storybook pilot passed in the source-built Orbsie editor and in two fresh browser contexts playing the editor's actual downloaded ZIP. It places the staged Forest archer on a walkable radius-3 planet at night, binds a magenta lantern to the archer's animated right arm, and uses a visible turquoise switch to control a separate post lamp. The pilot uses a procedural blue sphere, two stone witness tiles and a collectible rose. [Fixture](fixture-project.json) · [Machine-readable report](report.json) · [Verification script](../../../scripts/verify-storybook-catalog-pilot.mjs)

| Runtime                          | Switch input          | Receiver mean red level, off → on → off | Receiver mean red level, lit → after Restart | Attached lantern motion, pixels |
| -------------------------------- | --------------------- | --------------------------------------: | -------------------------------------------: | ------------------------------: |
| Editor WebGL at 960 × 720        | Mouse raycast         |                  82.33 → 216.64 → 82.33 |                               216.23 → 82.23 |                           14.14 |
| Standalone WebGL at 844 × 540    | Touch raycast         |                  82.33 → 216.69 → 82.33 |                               216.69 → 82.33 |                           25.52 |
| Standalone Canvas2D at 800 × 600 | Touch canvas hit test |                  86.76 → 144.24 → 86.76 |                               144.24 → 86.76 |                           20.51 |

The test fixed a region of the stone receiver from its visible marker before clicking. During exposure to the lamp it sampled that same region, with an adjacent night scene and a distant tile left in view. The no-input observations and distant tile were stable. Each loop covered both equators and both poles while the player remained grounded, counted the rose exactly once, then restored the spawn and original rose state on Restart. The lantern's observed world position moved with the animated arm and its visible centroid paused during document-visibility simulation, then resumed. [Editor lit](editor-restart-from-lit.png) · [Editor restarted](editor-restart-light-off.png) · [Southern hemisphere](editor-south.png) · [Visible attachment](editor-attachment-moving.png)

The editor saved the fixture locally, reloaded it from IndexedDB and retained prefab and attachment data. The export contained the staged Archer GLB, its license and provenance, and the same prefab, attachment and game program. Independent playback loaded the actual exported bytes from a static loopback origin. The export used one locally fulfilled catalog provenance request. The run made zero generation or external requests and recorded zero uncaught page errors. [Standalone WebGL lit](offline-touch-restart-from-lit.png) · [Standalone WebGL restarted](offline-touch-restart-light-off.png) · [Canvas2D lit](offline-software-restart-from-lit.png) · [Canvas2D restarted](offline-software-restart-light-off.png)

- Tested source revision `faa313692e4eec0cf850dac608e442409900e27b`
- ZIP SHA-256 `6fba368023cfa9dc6a786a92786ddaefe1a2215851830e69f9ac52f0ce7900c6`
- Archer GLB SHA-256 `5f6a75cbeb9360d98f1fdb785345b632ad767f45bebe8fdcdf28ee0349a5e4a2`
- License SHA-256 `0629109f3ab090d569835d035c5a1f90fc0b76727bec28b128a5b4c1d35dd8c2`

Run from the repository with the staged `kenney-mini-forest-animation-20261214/manifest-additions.json` and a new evidence directory. The manifest requires its adjacent `objects/catalog/v1` assets and licenses.

```sh
node scripts/verify-storybook-catalog-pilot.mjs STAGED_MANIFEST NEW_EVIDENCE_DIRECTORY
```

This run covers deterministic fixture integration, local save/reload, and independent playback in desktop Chromium with emulated touch and software fallback. Faceted ground shading is visible in the lit Canvas2D frame. Physical-device performance, live prompt quality, and the benchmark's scarf and light follow-up remain open.
