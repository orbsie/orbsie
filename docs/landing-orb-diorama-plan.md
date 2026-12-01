# Landing orb dioramas

The current ten orbs already have sculpted terrain, filtered color and normal
maps, distinct landmarks, adaptive WebGL resolution, and 512/1,024 px portraits
from the same scenes. The next pass should make each orb read as a miniature
world with depth, scale, and a memorable event. In the current phone gallery,
some structures blend into the terrain. Stronger profiles, visible elevation
changes, and localized lighting and motion address that at the opening size.
[Current release evidence](development-checkpoint.md#sharper-landing-worlds-and-object-refinement-proposal) · [Desktop gallery](evidence/sunlit-orbs-20261130/final-desktop.webp) · [Phone gallery](evidence/sunlit-orbs-20261130/final-mobile.webp)

## Art direction

Start each theme with a composition sketch at the opening phone crop. Give it
one immediately recognizable landmark, terrain that supports its story, and
repeated details that make its scale apparent. Sculpt the silhouette and broad
forms into geometry. Use bevels and occlusion around doors, ledges, equipment,
and rock layers. Use filtered material maps for details like grain, ripples,
frost, and strata. Place contact shadows under visible landmarks and keep
daylight fill strong enough to read the main form above the composer.

| Theme | Landmark and terrain | Signature motion |
| --- | --- | --- |
| Fern archipelago | Tiered islands, a giant fern, and a root bridge over the inlet | A waterfall from the upper terrace to the sea |
| Deep-sea currents | Open trench, glass research dome, and caustics on rock shelves | A small submersible crossing the lit shelf |
| Neon circuitry | Beveled motherboard city, layered buildings, and curved elevated rail | A train and signal pulses following the rail |
| Ice fractures | Blue crevasse, warm research station, and tall ice walls | A cable car crossing the crevasse |
| Desert canyons | Stepped sandstone canyon, arch, and turquoise river | A boat drifting beneath the arch |
| Molten cracks | Lifted basalt blocks and a foundry above a narrow lava channel | A crane lowering a bright crucible |
| Lunar impact terrain | Crater-rim observatory, rover tracks, and long shadows | An observatory dish scanning the crater |
| Candy strata | Layered confection terraces, mint greenhouse, and peppermint wheel | The wheel turns slowly |
| Ringed gas giant | Deep storm eye, ring shadows, and a sunlit orbital station | The station crosses in front of the storm |
| Crystal geode | Open cutaway, nested rock shells, and tall deposits | A glint travels across selected crystal facets |

Start with Fern, Deep-sea, and Neon. They test opaque natural terrain,
transparent surfaces, and hard-surface lighting and moving objects. Review
them side by side with the current designs on desktop and on a phone before
authoring the remaining seven. Use the existing descent to reveal an extra
detail from another angle as the world opens. Give the reduced-motion version
a composed still view and an immediate transition.

## Delivery and verification

- Paint the selected theme from a lightweight shell or portrait on first load.
  Stream that theme's detail mesh and material atlas after first paint. Use
  instancing for repeated details, and reduce interior geometry and detail
  density at small screen sizes. Bake compatibility portraits from the same
  scene and opening camera, keeping the current responsive sizes. Preserve
  random selection and the globe-to-world transition.
- Start with per-theme transfer targets of 250–400 KB on mobile and
  500–700 KB on desktop, about 30 draw calls, at most 30,000 mobile or 60,000
  desktop visible triangles, and 8–12 MiB of decoded textures. Treat these as
  prototype budgets and verify them on physical devices. Load and release
  resources with the landing view so editor interactions stay responsive.
- Record first visible orb, first fully detailed frame, p95 frame time, and
  input response separately. Establish a cold-load baseline on current
  desktop, midrange Android, and iPhone hardware. Keep first visible orb and
  steady-state p95 within 10% of baseline on matching devices. Aim for p95
  below 20 ms on desktop and 33.3 ms on native midrange mobile, with input
  feedback within 100 ms. Existing phone results were measured in emulation.
  [Previous measurements](evidence/sunlit-orbs-20261130/timings.json)
- Check the ten themes at the opening desktop and phone crops in WebGL and
  Canvas2D. Leave at least 12 px between the hero silhouette and the composer.
  Cover rotation, the existing descent, Back to planet, keyboard access,
  reduced motion, and slow network. Run a blind comparison with a target of
  80% preference for the new treatment and theme recognition within two
  seconds at phone size.
