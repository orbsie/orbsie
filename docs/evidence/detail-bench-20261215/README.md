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

Compare a candidate (see `scripts/detail-bench/README.md`). Run the bench
from the W1-BENCH checkout, because candidate worktrees have neither the
bench nor this baseline until it merges:

```sh
BENCH=/home/marcos/Disk-Combined-8TB/Projects/Personal/.orbsie-bic-20261214/W1-BENCH
cd "$BENCH" && TMPDIR=/dev/shm node scripts/detail-bench.mjs \
  --app-dir /path/to/candidate-worktree --port 3812 \
  --baseline "$BENCH/docs/evidence/detail-bench-20261215/baseline" --out /dev/shm/bench
```

Editor cameras (overview, zoom, focus) move only the camera transform. Fog,
the far plane and the key-light shadow box still follow the app's
navigation target and distance. Those shots measure geometry and materials
faithfully, but not focus-dependent lighting or shadows; the play cameras
do. See "What the cameras show" in the bench README.

Recorded with:

```sh
TMPDIR=/dev/shm node scripts/detail-bench.mjs --origin http://127.0.0.1:3811 \
  --target-commit 709e50ced0ff05e4ab2c05ffba483bcd1f6f628c --corpus A \
  --repeat 2 --concurrency 3 --out docs/evidence/detail-bench-20261215/baseline
```

Wall time 605 s for both runs (269 s of captures per run, about 30 s of
analysis per run, then noise and packaging). The committed baseline is 6.2 MB;
with `baseline-perf/` and `checks/` the evidence directory is under 7 MB.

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

Acceptance status: partial. The brief's bar is MAD 0.5/255 or less and
every metric within 2%. Every continuous metric meets it, but the integer
colour-cluster count `C` cannot: a flip by one is 11% on a capture with 9
clusters. The proposal is to accept `C` as integer noise. Its per-capture
bar is 33% (3 x 11.1%), and its summary-median noise is 0, so summary `C`
deltas keep the 5% bar. This needs the lead's sign-off. The rare courier
appearance flake is app-side and belongs in a ticket for a src/components
package.

Comparisons made after this baseline was recorded also report:

- `F_edge`, which is F / E_full, computed from the recorded fields. Raw `F`
  tracks edge density (r = 0.94 with E_full), so it is reported as up or
  down, and `F_edge` is judged instead.
- Zero-safe relative deltas, which divide by a per-metric floor (see the
  bench README).

Neither needs this baseline to be re-recorded.

Two further checks (`checks/`):

- SwiftShader (`--renderer swiftshader --worlds astra,courier,kind-gallery,tidepool
  --repeat 2`, 56 captures per run, 0 forbidden requests): the two runs are
  bit-identical, MAD 0/255 and every metric 0% apart
  (`checks/swiftshader-noise.json`). 1254 s wall time; SwiftShader is for
  goldens, not routine runs.
- Quick compare of this same commit against the committed baseline from a
  separate `next build` and server (`--app-dir . --port 3812 --worlds
  astra,courier,lantern,kind-gallery,stress-96 --blind`, 70 captures): 128 s
  wall time, 0 significant deltas, every per-capture metric within 1.5% of
  the baseline (largest: F 1.46% and E_half 1.30% on courier/desktop/focus-2),
  summary medians within 0.75% (`checks/quick-self-compare-deltas.json`).
- The same quick compare after the comparison and CLI fixes (bench and target
  4cce206e, clean tree). It was run from the bench checkout with
  `--app-dir <abs> --profile visual,bundle,export --gate
  scripts/detail-bench/gates.example.json --blind`, 70 captures, 188 s wall
  time. Results:
  - 0 significant deltas, and all 48 summary verdicts within noise. Every
    per-capture metric is within 2.3% (largest: F_edge 2.2% on
    lantern/desktop/focus-2, E_full 1.7%).
  - The BUILD_ID check passed.
  - The fresh scratch player build is 0 B from the baseline on every bundle
    file, and the export smoke passed.
  - 0 forbidden requests.
  - The blind sheet holds 20 pairs, and its page source shows no path or
    side.
  - The run exits 1, as designed: the example's two +10% detail gates and
    the unmeasured perf gate fail
    (`checks/quick-self-compare-4cce206e-deltas.json`).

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

runtime.js 2624258 B; generated-geometry-worker.js 853292 B; asset-geometry-worker.js 497592 B; modeling worker 545550 B. These are the committed files of 709e50ce. A fresh `build-player` of that commit is byte-identical (`baseline-perf/export.json`), so bundle deltas of a candidate's fresh build are measured against these sizes.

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

## Perf baseline (`baseline-perf/`)

Recorded with `--profile perf,export --perf-extras` against the same server: 10 s orbit and 10 s scripted play (W, A, D, S) per world and profile, three profiles in parallel lanes, 682 s for perf and extras, 696 s wall time with the export smoke. Request guard: 3767 requests, 0 violations. Headless Chromium caps frames at 60 Hz, so p50 to p99 sit at 16.7 to 16.8 ms everywhere; frame cost shows in GPU ms (EXT_disjoint_timer_query_webgl2, orbit), frames over 20 ms and long tasks. Restore to settled is 3.5 to 4.1 s unthrottled and 4.6 to 13.9 s under 4x CPU throttling, with one 34.5 s outlier (solid-wall). These are single runs with no noise estimate, on a host other agents were also using, so treat perf deltas below about 20% as noise unless they repeat.

| world | profile | restore ms | orbit p50/p95/p99 ms | orbit >20 ms | play p50/p95/p99 ms | play >20 ms | GPU p50/p95 ms (orbit) | draw calls | triangles | long tasks restore / play | heap MB | full / proxies | shadow |
| --- | --- | ---: | --- | ---: | --- | ---: | --- | ---: | ---: | --- | ---: | --- | ---: |
| astra | desktop-gpu | 3828 | 16.7/16.8/16.8 | 1 | 16.7/16.8/16.8 | 1 | 0.23/0.67 | 76 | 10684 | 3 (max 66) / 0 (max 0) | 68.86 | 22 / 0 | 2048 |
| astra | phone-emu | 3973 | 16.7/16.7/16.8 | 1 | 16.7/16.7/16.8 | 1 | 0.37/0.54 | 56 | 8604 | 2 (max 65) / 1 (max 51) | 64.85 | 22 / 0 | 1024 |
| astra | phone-emu-cpu4 | 10192 | 16.7/16.8/16.8 | 0 | 16.7/16.8/16.8 | 2 | 0.31/2.33 | 56 | 8604 | 8 (max 3199) / 1 (max 73) | 48.07 | 22 / 0 | 1024 |
| courier | desktop-gpu | 3686 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.53/1.81 | 24 | 16938 | 2 (max 67) / 0 (max 0) | 61.04 | 4 / 0 | 2048 |
| courier | phone-emu | 3962 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.34/1.57 | 16 | 14372 | 2 (max 70) / 0 (max 0) | 51.02 | 4 / 0 | 1024 |
| courier | phone-emu-cpu4 | 9188 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.24/1.9 | 16 | 14372 | 7 (max 2441) / 0 (max 0) | 54.17 | 4 / 0 | 1024 |
| clockwork-theatre | desktop-gpu | 3742 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.41/1.02 | 37 | 14604 | 2 (max 81) / 0 (max 0) | 82.4 | 8 / 0 | 2048 |
| clockwork-theatre | phone-emu | 3938 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.26/0.74 | 26 | 12032 | 2 (max 65) / 0 (max 0) | 51.02 | 8 / 0 | 1024 |
| clockwork-theatre | phone-emu-cpu4 | 6735 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.21/1.69 | 26 | 12032 | 8 (max 1867) / 1 (max 63) | 48.07 | 8 / 0 | 1024 |
| lantern | desktop-gpu | 3692 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.18/0.4 | 24 | 16938 | 2 (max 71) / 0 (max 0) | 68.86 | 4 / 0 | 2048 |
| lantern | phone-emu | 3966 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.19/0.53 | 16 | 14372 | 1 (max 65) / 0 (max 0) | 54.17 | 4 / 0 | 1024 |
| lantern | phone-emu-cpu4 | 4579 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.11/1.04 | 16 | 14372 | 5 (max 210) / 0 (max 0) | 57.51 | 4 / 0 | 1024 |
| tidepool | desktop-gpu | 4050 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.07/0.39 | 36 | 17228 | 2 (max 75) / 0 (max 0) | 68.86 | 9 / 0 | 2048 |
| tidepool | phone-emu | 4068 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.19/0.57 | 27 | 15170 | 2 (max 65) / 0 (max 0) | 68.86 | 9 / 0 | 1024 |
| tidepool | phone-emu-cpu4 | 10169 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 1 | 0.27/0.88 | 27 | 15170 | 7 (max 5560) / 1 (max 61) | 54.17 | 9 / 0 | 1024 |
| gateway-r5 | desktop-gpu | 3911 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.58/0.73 | 53 | 26676 | 4 (max 73) / 0 (max 0) | 77.63 | 13 / 0 | 2048 |
| gateway-r5 | phone-emu | 3666 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.34/1.01 | 46 | 24112 | 2 (max 64) / 0 (max 0) | 61.04 | 13 / 0 | 1024 |
| gateway-r5 | phone-emu-cpu4 | 7597 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.38/2.28 | 46 | 24112 | 7 (max 2012) / 1 (max 78) | 57.51 | 13 / 0 | 1024 |
| flagship-openrouter | desktop-gpu | 3941 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.24/0.63 | 53 | 13906 | 1 (max 76) / 0 (max 0) | 77.63 | 13 / 0 | 2048 |
| flagship-openrouter | phone-emu | 3946 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.41/0.69 | 44 | 10828 | 1 (max 54) / 0 (max 0) | 57.51 | 13 / 0 | 1024 |
| flagship-openrouter | phone-emu-cpu4 | 11133 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.24/2.31 | 44 | 10828 | 7 (max 4843) / 1 (max 74) | 54.17 | 13 / 0 | 1024 |
| garden | desktop-gpu | 3912 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.36/0.82 | 38 | 35810 | 2 (max 85) / 0 (max 0) | 57.51 | 8 / 0 | 2048 |
| garden | phone-emu | 3702 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.35/0.9 | 28 | 33750 | 1 (max 53) / 0 (max 0) | 51.02 | 8 / 0 | 1024 |
| garden | phone-emu-cpu4 | 9754 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.28/1.75 | 28 | 33750 | 7 (max 3297) / 1 (max 50) | 54.17 | 8 / 0 | 1024 |
| strawberry | desktop-gpu | 3656 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.27/1.05 | 28 | 8046 | 2 (max 79) / 0 (max 0) | 77.63 | 5 / 0 | 2048 |
| strawberry | phone-emu | 3959 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.18/0.61 | 18 | 5476 | 1 (max 50) / 0 (max 0) | 45.2 | 5 / 0 | 1024 |
| strawberry | phone-emu-cpu4 | 5342 | 16.7/16.8/16.8 | 1 | 16.7/16.7/16.8 | 1 | 0.17/1.39 | 18 | 5476 | 6 (max 599) / 1 (max 54) | 45.2 | 5 / 0 | 1024 |
| chatgpt-input-game | desktop-gpu | 3934 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.41/0.9 | 19 | 26372 | 3 (max 96) / 0 (max 0) | 82.4 | 2 / 0 | 2048 |
| chatgpt-input-game | phone-emu | 3707 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.59/0.93 | 14 | 24832 | 2 (max 65) / 0 (max 0) | 54.17 | 2 / 0 | 1024 |
| chatgpt-input-game | phone-emu-cpu4 | 13917 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 1 | 0.04/1.18 | 14 | 24832 | 8 (max 9037) / 1 (max 63) | 51.02 | 2 / 0 | 1024 |
| post-residency | desktop-gpu | 3747 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.24/0.58 | 22 | 9818 | 2 (max 118) / 0 (max 0) | 61.04 | 3 / 0 | 2048 |
| post-residency | phone-emu | 3823 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.12/0.53 | 15 | 7764 | 2 (max 69) / 0 (max 0) | 48.07 | 3 / 0 | 1024 |
| post-residency | phone-emu-cpu4 | 5807 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 1 | 0.3/2.3 | 15 | 7764 | 8 (max 389) / 1 (max 71) | 42.63 | 3 / 0 | 1024 |
| seven-export | desktop-gpu | 3954 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 1 | 0.29/0.99 | 54 | 15024 | 2 (max 96) / 0 (max 0) | 61.04 | 13 / 0 | 2048 |
| seven-export | phone-emu | 4082 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.34/0.89 | 44 | 11944 | 2 (max 75) / 0 (max 0) | 64.85 | 13 / 0 | 1024 |
| seven-export | phone-emu-cpu4 | 5520 | 16.7/16.8/16.8 | 0 | 16.7/16.8/16.8 | 2 | 0.09/2.39 | 44 | 11944 | 7 (max 675) / 1 (max 58) | 48.07 | 13 / 0 | 1024 |
| solid-wall | desktop-gpu | 3769 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.19/1.05 | 20 | 7284 | 2 (max 69) / 0 (max 0) | 57.51 | 2 / 0 | 2048 |
| solid-wall | phone-emu | 3807 | 16.7/16.8/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.18/0.64 | 14 | 4722 | 2 (max 75) / 0 (max 0) | 48.07 | 2 / 0 | 1024 |
| solid-wall | phone-emu-cpu4 | 34530 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 1 | 0.28/1.45 | 14 | 4722 | 7 (max 11318) / 1 (max 56) | 48.07 | 2 / 0 | 1024 |
| moving-bounce | desktop-gpu | 3670 | 16.7/16.8/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.12/0.49 | 14 | 6516 | 3 (max 68) / 0 (max 0) | 61.04 | 1 / 0 | 2048 |
| moving-bounce | phone-emu | 3930 | 16.7/16.8/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.13/0.48 | 10 | 4468 | 1 (max 50) / 0 (max 0) | 37.77 | 1 / 0 | 1024 |
| moving-bounce | phone-emu-cpu4 | 8258 | 16.7/16.7/16.8 | 1 | 16.7/16.7/16.8 | 1 | 0.3/1.25 | 10 | 4468 | 7 (max 2151) / 0 (max 0) | 54.17 | 1 / 0 | 1024 |
| kind-gallery | desktop-gpu | 3544 | 16.7/16.7/16.8 | 0 | 16.7/16.8/16.8 | 0 | 0.07/0.71 | 121 | 45890 | 3 (max 70) / 0 (max 0) | 92.89 | 34 / 0 | 2048 |
| kind-gallery | phone-emu | 3976 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 0 | 0.24/1.01 | 77 | 39682 | 4 (max 84) / 0 (max 0) | 61.04 | 34 / 0 | 1024 |
| kind-gallery | phone-emu-cpu4 | 5642 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 7 | 1.61/2.96 | 77 | 39682 | 7 (max 1166) / 1 (max 62) | 77.63 | 34 / 0 | 1024 |
| stress-96 | desktop-gpu | 3860 | 16.7/16.7/16.8 | 0 | 16.7/16.7/16.8 | 4 | 2.39/2.96 | 288 | 265424 | 3 (max 108) / 0 (max 0) | 117.3 | 92 / 4 | 2048 |
| stress-96 | phone-emu | 3813 | 16.7/16.8/16.8 | 0 | 16.7/16.8/16.8 | 1 | 0.1/2.13 | 169 | 105824 | 6 (max 306) / 0 (max 0) | 103.95 | 48 / 48 | 1024 |
| stress-96 | phone-emu-cpu4 | 8731 | 16.7/16.8/16.8 | 3 | 16.7/16.7/16.8 | 5 | 0.37/4.32 | 169 | 105824 | 13 (max 3263) / 2 (max 148) | 98.23 | 48 / 48 | 1024 |

### Extras

- `measure-build-smoothness.mjs` (BUILD_THROTTLE=4, 2 runs, desktop): building task max [114, 115] ms, build frame max [133.3, 133.3] ms, build frame p99 [33.3, 50] ms, submit to complete [9707, 9785] ms, 0 page errors, 0 external requests.
- `measure-build-smoothness.mjs` (BUILD_THROTTLE=4, 2 runs, mobile): building task max [154, 123] ms, build frame max [166.7, 133.3] ms, build frame p99 [50, 16.8] ms, submit to complete [9802, 9661] ms, 0 page errors, 0 external requests.
- `verify-render-idle-lights-residency.mjs` (GPU): idle-desktop pass, platform-desktop pass, lights-desktop FAIL, trees-desktop pass, idle-mobile pass, platform-mobile pass, lights-mobile FAIL, trees-mobile pass. The `lights` scenario fails on this base in both views ("every lit program uses the pool's fixed point-light count", 2 !== 1); idle, platform and trees pass. This is the state of 709e50ce, not a bench change. It is a real program-count risk and needs an owner in the lighting package. The bench reports perf extras without failing the run on them.

## Export smoke (`baseline-perf/export/`)

The astra world packed with a freshly built standalone player, served on loopback: PASS, 0 page errors, 0 forbidden requests. (This recording built the player in the bench checkout; the export smoke now builds it in a scratch copy and also fails when `build-player` exits non-zero.) The rebuilt `runtime.js` is 2624258 B (sha256 6178e6c2cb1f4d625ea91e7990fef40237874a0bf4154f8c3819e24a71d7caa7) and byte-identical to the committed file; generated-geometry-worker.js 853292 B, asset-geometry-worker.js 497592 B, modeling worker 545550 B. Hard budget 2,831,155 B; this package adds 0 B.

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
