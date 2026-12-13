# Game authoring fixture evidence

The fixture uses an original Lantern Lattice maze and separate canal ferry circuit. The saved designs, silhouettes, routes, and rules were authored for this evaluation. Chromium sends trusted keyboard and emulated touch input to an optimized local editor or extracted standalone player. The loopback stream uses fixed records. Inference calls and charges are zero, and there is no provider token measurement. The browser runs in headless software rendering on desktop Linux.

## December 13 baseline

The pinned source is `6e5fdfb05f13d86a5bf8950051fbf361c9d92579` and the optimized build ID is `57tR1l2EdWG3L3LnSr6Dh`. Chromium 153 used forced Canvas2D with a 1200×820 viewport. All request and project IDs are in the [baseline browser report](baseline-report.json).

| Fixed input or witness | Observed behavior |
| --- | --- |
| `build pacman in 3d` with a deliberately static stream | The editor reported generation complete after saving four static entities as an object. This is the false-success regression. [Frame](baseline-bare-static-response.png) |
| `model a maze-chase courier figurine, no gameplay` with the same static stream | Four ready entities formed an editable object. A scoped label change retained the figure's geometry digest and the other entities through undo, redo and reload. |
| `build pacman in 3d` with a complete synthetic core and held detail | The first placement was reported at 2,403 ms and the core accepted input at 3,263 ms. The player reached a score-three win at 9,455 ms while the stream was open. The core had nine ready entities, five solid colliders and eleven primitive parts. The measured key-to-observed-frame sample was 71 ms. [Core win](baseline-core-win-stream-open.png) |
| Detail, reload and archive | Play was enabled before the rules arrived. The active renderer advanced from revision 16 to 27 when detail arrived. The player retained score one during that change. Revision 28 had fourteen ready entities. Reload preserved the project and the keyboard run won and reset. The downloaded archive matched the revision's project with conversation omitted. [Restarted editor](baseline-desktop-restarted.png) |

The neutral run stayed at spawn with zero score for 1,016 ms while the watcher moved. The east wall held against keyboard movement, and entering the west passage caused a loss. These are single-run software measurements. Completion includes deliberate fixture waits and actual play.

The baseline runner reached the archive rebuild and then stopped at its original byte-identical JavaScript assertion. The source rebuild had run by that point. The updated harness records both byte hashes and tests the rebuilt player through actual input. The baseline contains no standalone replay evidence.

## Initial integration

Optimized source `508e90d5f091f1f1b07dce401c359056a63ce455`, build `zQO6SGvQJA3SMWsDrC_fJ`, correctly described the deliberately static reply to the bare request as a draft that still needed gameplay rules. The explicit figurine remained editable. The staged maze disabled Play before proof, reached a controllable core at 2,580 ms and won at 4,797 ms with detail withheld. Its active round stayed at revision 16 with score one as the kit advanced the saved project to revision 41. The old round could finish and the player explicitly switched to revision 42.

The archive exactly matched revision 42 with conversation omitted and contained five verified GLB hashes and two packed surface materials. Its downloaded player and the rebuilt runtime each won and restarted. Desktop Canvas2D, touch emulation and ANGLE SwiftShader reached the same score-three win. They displayed the reduced-motion victory cue with the sound control muted. The scene could be played while the phone camera cropped the outer sides of the maze. One-pass idle animation-frame p95 values were 33.4 ms for desktop Canvas2D, 16.7 ms for emulated phone Canvas2D and 100 ms for SwiftShader, with ninety intervals per sample and screenshots taken separately.

The initial run stopped when the desktop editor's conversation panel captured clicks intended for the mute control. The control was clickable in the standalone player. The integration report retains the failing browser step and the completed checks. [Integration browser report](integration-report.json)

A separate recovery pass on the same build stopped playing after the core while the fixture response was still open, then retried from a stream cut in the middle of a JSON record. Both kept revision 16 exactly through reload and explicitly resumed only the landmark step to revision 42, with the original game and entity identities intact. A continuation denied with a synthetic HTTP 429 retained the saved core and made zero further generation requests during the 500 ms observation window. [Recovery browser report](integration-recovery-report.json)

## Optimized candidate

The full browser run passed on `dbc43acf9312ad304bd5d1525fd3093926d84914`, build `QRtDz5SKjTS69veq9zwFL`. The editor made eleven requests to the fixture. There were zero paid model calls, unexpected API requests, external browser requests, or unexpected page errors. [Candidate report](candidate-report.json)

- The bare request’s static reply was saved as a draft with an explicit missing-gameplay status. The explicit figure stayed editable through a scoped label change, undo, redo and reload. [Candidate report](candidate-report.json)
- Play stayed disabled before gameplay proof. The editor identified the remaining landmark step while the core was available. The core accepted input at 3,124 ms and reached its first keyboard win at 9,535 ms with detail withheld. The neutral input witness stayed incomplete, the east shortcut was blocked and the watcher caused a loss. During detail, the in-progress round stayed at revision 16 with score one and could finish. An explicit switch selected revision 42. The core-win frame came from the same build's earlier run. [Core win](candidate-core-win-stream-open.png), [restarted editor](candidate-desktop-restarted.png)
- A separate compiled ferry circuit used three rules. The approach to the gate failed before collecting the pass. The same gate opened after collection, its caption appeared in reduced motion while muted, and restart restored the blocker. The repaired mute control accepted an ordinary pointer click. [Gate win and cue](candidate-gate-win-muted.png)
- Stop and a mid-record cutoff each restored revision 16 unchanged through reload, then resumed only the landmark step and finished at revision 42 without duplicate IDs. The simulated HTTP 429 kept revision 16 and made zero additional generation requests in 500 ms. The browser sent three diagnostic payloads of 683–887 bytes, including parser failures and the HTTP 429 quota failure. Each satisfied the app's strict incident schema and received a synthetic 202. The fixture retains typed summary fields only. [Candidate report](candidate-report.json)
- The 2,194,967-byte ZIP preserved the saved project with conversation omitted, all five baked GLB hashes and two surface packs. The downloaded player won and restarted with desktop keyboard input, emulated 390×844 touch and SwiftShader WebGL. Rebuilding the archive source with installed dependencies required zero network installs. The rebuilt keyboard run also won and restarted. The report records distinct bytes for the rebuilt runtime and generated-geometry worker. [Standalone WebGL](candidate-standalone-webgl-start.png), [touch view from the initial integration](integration-standalone-touch-start.png), [candidate report](candidate-report.json)

The candidate's 90-interval idle frame-scheduling p95 was 33.4 ms on desktop Canvas2D, 50 ms on emulated phone Canvas2D and 116.7 ms on SwiftShader. The in-build key-to-observed-frame sample was 122 ms. The standalone touch sample was 16 ms and SwiftShader was 48 ms. The desktop and rebuilt Canvas2D runs had 4.933 s and 3.557 s input samples in the run with intermittent screenshot timeouts. These figures describe this software test host and single-input probes. The runner records capture timeouts separately from gameplay checks. Physical devices, signed-out public replay, live model design quality and the independent visual quality bar remain open in this fixture.

Build the chosen source checkout with its existing dependencies. The runner starts a separate loopback process from that optimized build and writes evidence to a new directory.

```bash
ORBSIE_DELIGHT_BUILD_ROOT=/path/to/optimized/checkout \
  node scripts/verify-game-delight.mjs candidate /tmp/new-delight-evidence
```
