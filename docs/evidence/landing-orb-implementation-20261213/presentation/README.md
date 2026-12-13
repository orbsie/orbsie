# Landing orb presentation evidence

Ten targeted browser scenarios passed on the optimized v11 landing candidate tracked at `ec28c658`. Chromium 153 used ANGLE/Vulkan on the RTX 5080. Phone viewports emulated touch and display scaling. The route guard recorded zero generation or other HTTP write attempts. The pages reported zero exceptions. [Merged report](report.json) · [Initial report](initial-report.json)

The initial run passed seven cases. Targeted reruns corrected two harness assumptions. Canvas2D puts its theme marker on the canvas host. The fixture reopens through Your worlds after the first Resume. The merged report identifies both harness revisions and keeps the first observations from the other seven scenarios.

## Composition

The 320 × 568 Neon reactor, geode cavity and gas ring ends clear the composer. The geode's central amethyst cluster also reads above the composer at 390 × 844. At 390 × 844 both ring ends remain visible in WebGL and Canvas2D. The gas giant's sail satellite spans roughly 70 CSS px horizontally in the reduced-motion WebGL capture, and the foreground ring crosses below the storm eye. Canvas2D's corresponding left arc sits roughly 12 CSS px higher near the lower-left edge of the planet. [320 px Neon](small-neon-opening.png) · [320 px geode](small-geode-opening.png) · [320 px gas giant](small-rings-opening.png) · [390 px geode](workspace-cycles-opening.png) · [390 px gas giant in WebGL](live-motion-webgl-live-reduced.png) · [390 px gas giant in Canvas2D](live-motion-canvas2d-live-reduced.png)

At 568 × 320 the composer begins at y=141 CSS px and conceals the left ring end and lower crossing. The sail satellite reaches beyond the upper edge in that view and at 1440 × 900. The visible right arc preserves the ring cue in landscape. These clipping observations are open visual issues. [568 × 320 opening](landscape-rings-opening.png) · [1440 × 900 opening](wide-rings-opening.png) · [1080 × 760 geode](desktop-geode-opening.png)

## Motion, recovery and resources

The sampled normal-motion gas giant frames differed at all three samples. Live reduced motion stabilized the WebGL and Canvas2D pixel hashes. Returning Canvas2D to ordinary motion changed the sampled frame. An actual WebGL context loss preserved the selected theme. During Fern's saved-world descent the test triggered context loss when the composer reported motion, then opened the workspace and returned in Canvas2D. The Neon surface-map 404 kept the procedural globe, prompt focus, typing and text selection available. [Normal motion at 0 s](live-motion-webgl-normal-0ms.png) · [3 s](live-motion-webgl-normal-3000ms.png) · [8 s](live-motion-webgl-normal-8000ms.png) · [Recovered workspace](descent-context-loss-canvas2d-workspace.png) · [Return in progress](descent-context-loss-canvas2d-return.png) · [Neon texture failure](failed-texture-opening.png)

The geode reused the same canvas in five workspace returns. Counts held at eight retained art image nodes, 12 WebGL textures, 176 buffers, five framebuffers and seven programs in all five return samples. Post-GC JavaScript heap climbed from 17.05 MB on return one to 18.34 MB on return five, including approximately 0.48 MB from return three to five. The samples establish stable counted resources and leave heap growth unresolved.

| Sample | Draws p50 | Submitted triangles p50 | Encoded maps |
| --- | ---: | ---: | ---: |
| 1440 × 900 high gas giant | 11 | 79,912 | 309,664 B |
| 390 × 844 compact gas giant | 9 | 39,580 | 95,724 B |
| 390 × 844 compact geode | 8 | 21,290 | 277,908 B |
| 390 × 844 compact Fern | 8 | 37,076 | 120,392 B |
| 320 × 568 compact Neon | 10 | 21,372 | 230,958 B |

The compact gas portrait used 110,352 encoded bytes. The measured 60-frame samples had 16.7–16.8 ms p95 frame intervals after warm-up on this desktop GPU. Draw totals include observed core WebGL draw calls. The physical phone, matched cold/warm baseline, contrast audit and blind-review gates are pending.
