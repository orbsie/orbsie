# Detail bench baseline (2026-12-15)

The yardstick every "less blobby" package is measured against: corpus A (13
recorded worlds plus the tidepool tea scene) and two synthetic fixtures,
rendered by a `next build` + `next start` of base commit 709e50ce on the RTX
5080 (ANGLE/Vulkan), in two viewports (desktop 1440x900 DPR 1; phone 390x844
DPR 2, touch, coarse pointer; the app renders phones at pixel ratio 1.5)
and seven cameras each. No model calls; the request guard recorded 0
violations.

- `baseline/metrics.json`: every metric per world, viewport and camera, the
  structural inspection (`src/lib/detail-inspection.ts`), tiers, coverage,
  route-guard summary and bundle sizes.
- `baseline/noise.json`: the same corpus captured twice; per-metric and
  per-image differences and the summary-median noise.
- `baseline/cameras.json`: the camera poses. Comparisons pin these poses.
- `baseline/images/` (WebP) and `baseline/heat/` (edge heat maps).
- `baseline/gallery.html`: every capture with its heat map and the noise table.

Compare a candidate (see `scripts/detail-bench/README.md`):

```sh
TMPDIR=/dev/shm node scripts/detail-bench.mjs --app-dir . --port 3812 \
  --baseline docs/evidence/detail-bench-20261215/baseline --out /dev/shm/bench
```

Recorded with:

```sh
TMPDIR=/dev/shm node scripts/detail-bench.mjs --origin http://127.0.0.1:3811 \
  --target-commit 709e50ced0ff05e4ab2c05ffba483bcd1f6f628c --corpus A \
  --repeat 2 --concurrency 3 --out docs/evidence/detail-bench-20261215/baseline
```

Wall time 605 s for both runs (269 s of captures per run, about 30 s of
analysis per run, then noise and packaging). The committed baseline is 6.2 MB.

## Determinism

Captures freeze scene time at a canonical elapsed time, step one second at a
fixed 60 Hz so frame-rate-dependent easing converges, give the page a virtual
`performance.now()` while frozen (game countdowns and keyframes), redraw the
shadow map every frame, and wait until no program, texture or geometry has
been added for 1.5 s. In this recording the two runs differ by at most
0.0039/255 per image and 0.32% per continuous metric; the colour-cluster
count `C` (an integer) flipped by one on 1 of 216 captures. Summary medians
are identical. An earlier full recording with the same capture steps showed
a rarer flake: courier's desktop editor shots differed by up to 0.43/255 per
image (E_full 1.7%, flicker F 5% on one tidepool shot), from an app-side
appearance state of `courier-details` that sometimes settles differently.
Summary deltas are judged against the summary-median noise and per-capture
flags against the per-capture noise, both with a 5% floor.

## Coverage

216 captures of 224 requested (8 focus shots not applicable: the world has fewer non-floor objects; 0 failures). Capture time 269 s per run.
Not applicable: chatgpt-input-game/desktop/focus-3, chatgpt-input-game/phone/focus-3, solid-wall/desktop/focus-3, solid-wall/phone/focus-3, moving-bounce/desktop/focus-2, moving-bounce/desktop/focus-3, moving-bounce/phone/focus-2, moving-bounce/phone/focus-3.

## Request guard

2497 requests, 0 violations, 0 blocked writes. API calls: GET /api/trial x64, GET /api/config x64, GET /api/auth/get-session x64, POST /api/catalog/playback x16.

## Tiers

Phone: shadow map 1024, pixel ratio 1.5, at most 56 full formations (ceiling 64). Failures: none.

## Summary medians

| metric | desktop/all | desktop/play+zoom | phone/all | phone/play+zoom |
| --- | ---: | ---: | ---: | ---: |
| E_half | 0.0711 | 0.0874 | 0.0723 | 0.0878 |
| E_full | 0.036 | 0.0455 | 0.0348 | 0.0409 |
| HB | 0.0255 | 0.0305 | 0.0234 | 0.0234 |
| V | 0.4114 | 0.4208 | 0.4035 | 0.4035 |
| S | 2.0412 | 2.0744 | 2.3203 | 2.2677 |
| concavity | 0.1167 | 0.1187 | 0.1251 | 0.1229 |
| C | 7 | 9 | 7 | 8 |
| F | 0.065 | 0.0904 | 0.0867 | 0.1164 |
| blobIndex | 0.1011 | 0.1645 | 0.0192 | 0 |
| band_E_half | 0.0149 | 0.019 | 0.0149 | 0.0177 |
| avatarCssHeight | 114.6 | 114.6 | 49.6 | 49.6 |

## Structural aggregate (detail-inspection)

| field | value |
| --- | ---: |
| worlds | 16 |
| entities | 237 |
| visible | 234 |
| grid | 30 |
| medianCustomParts | 1 |
| medianRecipeNodes | 4 |
| singlePrimitiveNonGridPercent | 17.6 |
| singlePrimitivePropPercent | 19.3 |
| underFloorPercent | 61.1 |

## Bundle

runtime.js 2624258 B; generated-geometry-worker.js 853292 B; asset-geometry-worker.js 497592 B; modeling worker 545550 B.

## Noise floor (two identical runs)

Per-image mean absolute difference: max 0.0039/255, mean 0/255 over 216 images.

| metric | captures | max relative | mean relative | worst capture | delta bar |
| --- | ---: | ---: | ---: | --- | ---: |
| E_half | 216 | 0.30% | 0.00% | astra/desktop/focus-1 | 5.00% |
| E_full | 216 | 0.00% | 0.00% | – | 5.00% |
| HB | 216 | 0.00% | 0.00% | – | 5.00% |
| V | 216 | 0.00% | 0.00% | – | 5.00% |
| S | 216 | 0.00% | 0.00% | – | 5.00% |
| concavity | 216 | 0.00% | 0.00% | – | 5.00% |
| C | 216 | 11.11% | 0.05% | astra/desktop/focus-2 | 33.33% |
| F | 216 | 0.32% | 0.00% | astra/desktop/focus-1 | 5.00% |
| blobIndex | 216 | 0.00% | 0.00% | – | 5.00% |
| band_E_half | 215 | 0.00% | 0.00% | – | 5.00% |
| band_HB | 215 | 0.00% | 0.00% | – | 5.00% |
| objectPixels | 216 | 0.00% | 0.00% | – | 5.00% |
| avatarCssHeight | 64 | 0.00% | 0.00% | – | 5.00% |
| wallTopFront | 22 | 0.00% | 0.00% | – | 5.00% |

Summary-median noise (what summary deltas are judged on; bar = max(3 x noise, 5%)):

| metric | desktop/all | desktop/play+zoom | phone/all | phone/play+zoom |
| --- | ---: | ---: | ---: | ---: |
| E_half | 0.00% | 0.00% | 0.00% | 0.00% |
| E_full | 0.00% | 0.00% | 0.00% | 0.00% |
| HB | 0.00% | 0.00% | 0.00% | 0.00% |
| V | 0.00% | 0.00% | 0.00% | 0.00% |
| S | 0.00% | 0.00% | 0.00% | 0.00% |
| concavity | 0.00% | 0.00% | 0.00% | 0.00% |
| C | 0.00% | 0.00% | 0.00% | 0.00% |
| F | 0.00% | 0.00% | 0.00% | 0.00% |
| blobIndex | 0.00% | 0.00% | 0.00% | 0.00% |
| band_E_half | 0.00% | 0.00% | 0.00% | 0.00% |
| avatarCssHeight | 0.00% | 0.00% | 0.00% | 0.00% |

## Corpus (tests/fixtures/detail-bench/corpus.json)

| world | corpus | source | source sha256 | project sha256 | models | notes |
| --- | --- | --- | --- | --- | ---: | --- |
| astra | A | docs/evidence/oneshot-integration-20261213/astra-public-replay/world.zip | 037477659f7c4797 | 28afa0b80c5a48b2 | 5 |  |
| courier | A | docs/evidence/game-delight-20261213/live/courier-model-world.zip | 3dac74ba82c91395 | 170849e5832dd76b | 4 |  |
| clockwork-theatre | A | docs/evidence/game-delight-20261213/live/clockwork-theatre-world.zip | b805d6922da9646b | a1710ec9b164a6ab | 8 |  |
| lantern | A | docs/evidence/game-delight-20261213/live/lantern-appearance-world.zip | f91eeaf2ea8e33b6 | 48f9bb33c547aa9a | 4 |  |
| tidepool | A | docs/evidence/game-delight-20261213/live/tidepool-tea-scene.json | 604e8375a5548bd2 | ea57bb7ff672f680 | 6 | 6 models rebuilt, exact: True; canopy: kaykit.hexagon.market-canopy -> kaykit.space-base.roof-solar; table: polyhaven.realistic.chinese-tea-table -> kaykit.dungeon.long-table |
| gateway-r5 | A | docs/evidence/provider-e2e/gateway-flagship-20260929-r5/gateway/world.zip | cce3ecd2d637c3f3 | 3fb1e267a13d602e | 0 |  |
| flagship-openrouter | A | docs/evidence/provider-e2e/flagship-openrouter/openrouter/world.zip | 4675d2a0eed88f14 | fdaabbd42a80478b | 5 |  |
| garden | A | docs/evidence/provider-e2e/garden-openrouter/openrouter/world.zip | 832c26880e69b35f | b1192cea5eea65c3 | 0 |  |
| strawberry | A | docs/evidence/provider-e2e/free-strawberry-current/free/world.zip | baaae47ddd407d96 | 845db59cb6d479ed | 1 |  |
| chatgpt-input-game | A | docs/evidence/provider-e2e/chatgpt-authored-input-game/chatgpt-local/world.zip | 01943c742c9ebeea | 9966ae036a5c2e27 | 0 |  |
| post-residency | A | docs/evidence/provider-e2e/openrouter-post-residency/openrouter/world.zip | a48b3a3948c6eea8 | 584652525e61a23c | 0 |  |
| seven-export | A | docs/evidence/provider-e2e/gateway-flagship-seven-export/gateway/world.zip | c57f153d3b1eccca | eb9f54790d563f45 | 5 |  |
| solid-wall | A | docs/evidence/solid-wall-browser/world.zip | 93b16bd69d64288e | e81e44ce54470c0b | 0 |  |
| moving-bounce | A | docs/evidence/moving-bounce-browser-ready/world.zip | f0afd299edf7ca72 | b198a9cdf7982924 | 0 |  |
| kind-gallery | synthetic | scripts/detail-bench/synthetic.mjs | – | 64dcdf6ded435a43 | 3 |  |
| stress-96 | synthetic | scripts/detail-bench/synthetic.mjs | – | edc9308e856d2a0d | 2 |  |

live-structural.json {"path": "live-structural.json", "sha256": "937bc0e79604c4d4667e1f10d84f4229898ffd54aa6b131fcab4e76976fb94ef", "worlds": 46}
