# Mobile playback and growing-world responsiveness

Both checks used local browser fixtures with zero provider calls and zero external browser requests.

## Emulated mobile playback

Playwright 1.63.0 WebKit engine 26.6 ran headless in WPE MiniBrowser 2.55.0 on Ubuntu 26.04.1. The 390×844 CSS-pixel viewport used DPR 3 and emulated touch. The browser exposed coarse pointer support and the touch event API, with a reported `maxTouchPoints` of zero. The signed-out editor rendered on optimized candidate build `uN_1_cbQuaZQRjplc2nDy`, built from `38e9030d` with pending integration changes. [WebKit report](mobile/report.json), [editor screenshot](mobile/editor-landing.png)

The local standalone fixture replayed archived project `4a5d7783-c7fd-44e0-bf19-864bab9f9b08` with the candidate runtime, stylesheet, and two geometry workers. All four SHA-256 digests matched the optimized server's files. Touch Right scored seven, restart returned to zero, Forward won, and Left lost after a second restart. The tested states stayed within the viewport. The successful run took 7.83 seconds wall time, including browser startup, editor smoke, player loading, and screenshots. [Runtime digests](mobile/runtime-hashes.txt), [ready](mobile/player-ready.png), [score](mobile/player-score-7.png), [win](mobile/player-won.png), [loss](mobile/player-lost.png)

Two launch attempts encountered missing host libraries. The passing attempt loaded Ubuntu's `libevent-2.1-7t64`, `libmanette-0.2-0`, and `libhidapi-hidraw0` packages extracted into a scratch directory alongside WebKit's bundled libraries. The result covers Playwright touch emulation and fixture playback. Physical iOS and Android remain open. [First launch](mobile/blocked-webkit-libevent.json), [second launch](mobile/blocked-webkit-hidapi.json)

## Growing-world responsiveness

The separate loopback benchmark bundled the shared renderer in production mode from workspace HEAD `e6197aca637b93f5beb808bd79892adcf06dc42d` with pending integration changes. Run `2026-12-13T20-16-36-247Z` used headless Chromium 153.0.8010.12, ANGLE SwiftShader WebGL 2, 1280×800 at DPR 1, and reduced motion. The AMD EPYC 9755 workstation exposed eight pinned logical CPUs to the browser on Linux 6.8.0-146-generic. [Runtime and raw measurements](swiftshader/report.json)

Six return trips between clusters 1,600 m apart retained 48 fully rendered entities and 112 proxies at every settled endpoint. Returning home replayed none of the completed formation animations. Outer endpoints retained 179 geometries, home endpoints retained 183, and all endpoints retained four textures and four programs. Direct Canvas2D also reached both settled endpoints. Warm and final home screenshots matched byte-for-byte. Forced-GC tab JavaScript heap moved from 22.45 to 23.52 MiB. [Warm home](swiftshader/webgl-warm-home.png), [final home](swiftshader/webgl-final-home-reentry.png), [Canvas2D outer cluster](swiftshader/software-outer-review-ready.png)

| Measurement | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Animation callback interval during travel | 636 | 50.0 ms | 116.7 ms |
| Trusted zoom click to rendered camera movement after settling | 12 | 53.1 ms | 108.8 ms |
| Validated transform to draw callback after settling | 12 | 48.4 ms | 79.4 ms |

The software-rendered sample exceeded the provisional 33 ms frame interval and 100 ms input-response targets. The frame sample includes browser automation. The latency boundaries are renderer callbacks and exclude display scanout. The harness measured warm travel and settled input with 56.93 seconds total wall time. Cold first-usable time, GPU memory, and representative laptop and phone responsiveness remain open.

Native-GPU Chromium 153 and system Chrome 159 both reached the warm-up route, then returned a null WebGL context version and unavailable renderer identity. The harness stopped both before collecting native performance samples. [Chromium native attempt](native/chromium.json), [Chrome native attempt](native/chrome.json)
