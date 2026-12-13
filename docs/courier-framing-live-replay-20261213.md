# Courier model framing

The live courier model remains small after its assets finish rendering. The unmodified standalone ZIP produced a 74 × 67 px display in a 1280 × 840 desktop viewport. The measurement and camera pose remained identical after three more seconds and after a wheel zoom gesture. The standalone view offered no framing control. A local editor fixture loaded the same saved scene and four bundled GLBs. Its initial 90 × 84 px display aligns with the 91 × 85 px live editor screenshot. The built-in **Frame content** control grew the display to 348 × 354 px. The closer view shows the same mesh, camera bearing, and authoring revision.

| View | Visible gold and purple pixels | Depth to model center | Projected display bounds |
| --- | --- | --- | --- |
| Standalone, all four models rendered | 74 × 67 px | 19.587 m | 99 × 81 px |
| Standalone after three seconds and wheel input | 74 × 67 px | 19.587 m | 99 × 81 px |
| Editor fixture, automatic frame | 90 × 84 px | 16 m | 124 × 104 px |
| Editor fixture after **Frame content** | 348 × 354 px | 4 m | 479 × 442 px |

The display is 1.36 × 0.98 × 1.36 m in world space. The pixel measurement isolates the gold courier and purple plinth in each screenshot. The projected bounds conservatively enclose the four generated models. Chromium ran WebGL at 1280 × 840. The test verified all four GLB hashes, waited for the renderer to mark all four assets ready at revision 11, and used the player's existing read-only capture probe for the camera pose. Both environments ran over loopback with zero external requests or page errors.

The saved scene uses the `showcase` composition. [Art direction](../src/lib/art-direction.ts) specifies 16 m for that preset. The editor's [automatic frame handler](../src/components/world.tsx) uses that preset distance as a minimum. Manual framing uses the [general 4 m minimum](../src/lib/world-navigation.ts), keeping the same bearing. The [standalone player](../src/player/main.tsx) loads this object in Play mode despite its saved object intent and absence of game rules. It follows the avatar at 16 m, which puts the display farther away. Play mode disables the framing controls and wheel navigation. A targeted fix can retain the showcase angle while fitting the bounds of small objects in the editor, and use a framed inspection view for explicit object exports.

Reproduce the measurements on source `2374c5b6` with the [courier framing script](../scripts/measure-live-courier-framing.mjs). Pass the original ZIP and a new evidence directory. The script writes five screenshots and the measured camera positions and pixel bounds.

- Scene ID `576d7bb6-371d-4e58-af6e-f9b1a7939420`
- Archive SHA-256 `3dac74ba82c9139587a3def42cf762f01d89b64c2f8581b649b80d3be4cb090f`
