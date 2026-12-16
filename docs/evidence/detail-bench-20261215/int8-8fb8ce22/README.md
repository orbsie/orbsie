# Detail wave 1 on bic/int8 (8fb8ce22) against the 709e50ce baseline

Release-candidate measurement of detail wave 1 as merged on `bic/int8`
(W1-BENCH, W1-LOOKLIGHT, W1-KIT, W1-AVATAR, W1-GENCORE with generators off,
plus wave 7 and the build-plan fix), against the committed baseline in
`../baseline` and `../baseline-perf` (709e50ce). Recorded 2026-12-16 UTC on
the RTX 5080 host (ANGLE/Vulkan) while other agents kept the load average
at 25-58 on 80 cores. No model calls: every request guard recorded 0
violations, provider variables were blank and only loopback was reachable.

## Commands

Run from this checkout (branch `rel/bench`, HEAD 8fb8ce22, clean tree apart
from `.env.local` and `next-env.d.ts`), which is also the target:

```sh
# visual (all 16 worlds, 2 viewports, 7 cameras, pinned baseline cameras), fresh player build, export smoke
TMPDIR=/dev/shm node scripts/detail-bench.mjs --app-dir "$PWD" --port 3761 \
  --profile visual,bundle,export --baseline docs/evidence/detail-bench-20261215/baseline \
  --gate GATES_VISUAL --blind --out /dev/shm/rel-bench/visual
# perf (desktop-gpu, phone-emu, phone-emu-cpu4), one page at a time, plus extras
TMPDIR=/dev/shm node scripts/detail-bench.mjs --app-dir "$PWD" --no-build --port 3762 \
  --profile perf --perf-extras --perf-concurrency 1 \
  --baseline docs/evidence/detail-bench-20261215/baseline-perf --gate GATES_PERF --out /dev/shm/rel-bench/perf
```

`GATES_VISUAL` is `scripts/detail-bench/gates.example.json` without its perf
gate, plus `export.pass >= 1` and `export.pageErrors <= 0`; `GATES_PERF` is
the example's perf gate (`perf.phone-emu-cpu4.stress-96.restoreToSettledMs
<= 20000`). The two invocations together cover the README's full compare;
splitting them only moved perf after the visual analysis.

Same-host A/B perf re-run (`perf-ab/`): a `next build` of 709e50ce in a
separate worktree served on 3763 and this build on 3764, both `next start`
with blank provider variables, the bench's perf profile one page at a time,
interleaved per world (int8 then base) for the five worlds whose first run
showed a hitch: `--origin http://127.0.0.1:376x --app-dir <checkout>
--profile perf --perf-concurrency 1 --worlds <world>`.

Canvas2D software renderer (`software/`): `software-frame-probe.mjs` forces
the SoftwareWorld fallback (WebGL contexts return null), seeds a pinned
corpus world, and samples SoftwareWorld's own fixture diagnostic
`lastFrameDurationMs` (the time `animate()` takes to draw one frame) for 6 s
in the editor and 6 s of scripted play (W, A, D, S). Desktop 1440x900 and a
390x844 phone with 4x CPU throttling. Two runs; in each run the base and
int8 probes ran at the same time so they shared the host's load.

## Verdict

| item | result |
| --- | --- |
| forbidden requests | PASS: 0 (visual 2501 requests, perf 3770, export 34, A/B and software probes 0) |
| capture coverage and tiers | PASS: 216 of 224 captures (8 focus shots not applicable, 0 failed); phone 1024 shadow map, at most 56 full formations; desktop 2048, at most 92 |
| detail gates (example) | PASS: phone play+zoom E_half +13.7% (gate +10%), desktop all E_half +32.6% (gate +10%), phone HB +23.9%, desktop blobIndex -47.3%, phone F_edge +0.35% (gate +15%) |
| summary verdicts | 26 better, 0 worse, 14 within noise (F and avatar height are reported as up/down) |
| runtime.js | PASS: 2,652,027 B, +27,769 B over the baseline's 2,624,258 B, 179,128 B under the 2,831,155 B budget; fresh build byte-identical to the committed file |
| export smoke | PASS: astra packed with a fresh player, desktop and phone, start card and play start, 0 page errors |
| perf frame p95 | PASS: 16.7-16.8 ms in all 96 phases (same as baseline) |
| perf restore gate | PASS: stress-96 phone-emu-cpu4 restore 6,494 ms (A/B: 6,275 vs base 6,640) |
| perf hitches | PASS after re-run: run 1 showed a 1,105 ms play long task (chatgpt-input-game, cpu4), a 5,192 ms orbit long task (solid-wall, cpu4) and p99 33.3 ms on stress-96 cpu4; none repeated in the same-host A/B |
| Canvas2D software | PASS: see below |
| perf extras | build smoothness unchanged; `verify-render-idle-lights-residency` fails its `lights` scenario exactly as on the baseline (pre-existing) |

## Summary medians (all 216 captures, pinned cameras)

| metric | desktop/all | desktop/play+zoom | phone/all | phone/play+zoom |
| --- | ---: | ---: | ---: | ---: |
| E_half | 0.0711 -> 0.0943 (+32.6%, better) | 0.0874 -> 0.1255 (+43.6%, better) | 0.0723 -> 0.0925 (+27.9%, better) | 0.0878 -> 0.0998 (+13.7%, better) |
| E_full | 0.036 -> 0.0485 (+34.7%, better) | 0.0455 -> 0.065 (+42.9%, better) | 0.0348 -> 0.0447 (+28.4%, better) | 0.0409 -> 0.0513 (+25.4%, better) |
| HB | 0.0255 -> 0.0325 (+27.5%, better) | 0.0305 -> 0.0387 (+26.9%, better) | 0.0234 -> 0.029 (+23.9%, better) | 0.0234 -> 0.0314 (+34.2%, better) |
| V | 0.4114 -> 0.4262 (+3.6%, within noise) | 0.4208 -> 0.4312 (+2.5%, within noise) | 0.4035 -> 0.4061 (+0.6%, within noise) | 0.4035 -> 0.4061 (+0.6%, within noise) |
| S | 2.0412 -> 2.1334 (+4.5%, within noise) | 2.0744 -> 2.2287 (+7.4%, better) | 2.3203 -> 2.3674 (+2.0%, within noise) | 2.2677 -> 2.3742 (+4.7%, within noise) |
| concavity | 0.1167 -> 0.124 (+6.3%, better) | 0.1187 -> 0.124 (+4.5%, within noise) | 0.1251 -> 0.1376 (+10.0%, better) | 0.1229 -> 0.1394 (+13.4%, better) |
| C | 7 -> 9 (+28.6%, better) | 9 -> 10 (+11.1%, better) | 7 -> 9 (+28.6%, better) | 8 -> 9.5 (+18.8%, better) |
| F | 0.065 -> 0.0919 (+41.4%, up) | 0.0904 -> 0.1036 (+14.6%, up) | 0.0867 -> 0.1009 (+16.4%, up) | 0.1164 -> 0.127 (+9.1%, up) |
| F_edge | 1.8421 -> 1.8327 (-0.5%, within noise) | 1.8577 -> 1.8333 (-1.3%, within noise) | 2.376 -> 2.3843 (+0.4%, within noise) | 2.3716 -> 2.4106 (+1.6%, within noise) |
| blobIndex | 0.1011 -> 0.0065 (-47.3%, better) | 0.1645 -> 0.1088 (-27.9%, better) | 0.0192 -> 0 (-9.6%, better) | 0 -> 0 (0.0%, within noise) |
| band_E_half | 0.0149 -> 0.0168 (+12.8%, better) | 0.019 -> 0.0227 (+19.5%, better) | 0.0149 -> 0.0166 (+11.4%, better) | 0.0177 -> 0.0183 (+3.4%, within noise) |
| avatarCssHeight | 114.6 -> 98.2 (-14.3%, down) | 114.6 -> 98.2 (-14.3%, down) | 49.6 -> 45.5 (-8.3%, down) | 49.6 -> 45.5 (-8.3%, down) |

Delta bar: `|relative| > max(3 x summary noise, 5%)`. Raw F rises with real
detail (r = 0.94 with E_full on the baseline), so F_edge is the flicker
judgement; it is within noise everywhere.

Per capture (significant only): E_half 126 better / 20 worse, S 50 / 2,
blobIndex 40 / 8, C 67 / 2, F_edge 58 / 61. 19 of the 20 E_half drops are
play cameras, where the closer play framing (PLAY_FRAMING_MODEL) changes
what is in frame: a wall or a single prop fills more of the view, so edge
density per object pixel falls (solid-wall, moving-bounce, strawberry,
post-residency, chatgpt-input-game). On the editor cameras of those worlds
E_half is unchanged or better (-3% to +16%).

## Per world

desktop (median over the world's cameras, before -> after; [significantly better / worse captures])

| world | E_half | S | blobIndex | F_edge | C |
| --- | --- | --- | --- | --- | --- |
| lantern | 0.112 -> 0.134 (+20%) [7/0] | 1.70 -> 1.70 (0%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 1.95 -> 2.04 (+5%) [0/4] | 6.00 -> 10.0 (+67%) [6/0] |
| courier | 0.108 -> 0.134 (+25%) [7/0] | 1.70 -> 1.70 (0%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 2.03 -> 2.21 (+9%) [0/6] | 6.00 -> 8.00 (+33%) [3/0] |
| clockwork-theatre | 0.077 -> 0.129 (+67%) [7/0] | 5.74 -> 5.74 (0%) [0/0] | 0.381 -> 0.381 (0%) [0/0] | 3.64 -> 2.99 (-18%) [5/0] | 7.00 -> 10.0 (+43%) [6/0] |
| astra | 0.055 -> 0.072 (+31%) [6/0] | 4.63 -> 4.63 (-0%) [0/0] | 0.594 -> 0.594 (-0%) [2/0] | 1.72 -> 1.84 (+7%) [1/6] | 7.00 -> 8.00 (+14%) [1/0] |
| flagship-openrouter | 0.073 -> 0.126 (+72%) [2/1] | 2.04 -> 2.04 (0%) [1/0] | 0.162 -> 0.000 (-81%) [4/0] | 2.37 -> 2.30 (-3%) [2/1] | 9.00 -> 10.0 (+11%) [1/0] |
| tidepool | 0.080 -> 0.099 (+24%) [6/0] | 3.10 -> 3.10 (0%) [0/0] | 0.000 -> 0.000 (0%) [1/0] | 1.90 -> 1.80 (-5%) [4/1] | 9.00 -> 12.0 (+33%) [5/0] |
| gateway-r5 | 0.062 -> 0.095 (+52%) [5/0] | 2.42 -> 2.71 (+12%) [5/0] | 0.688 -> 0.713 (+4%) [0/1] | 1.66 -> 1.98 (+19%) [1/4] | 9.00 -> 13.0 (+44%) [1/0] |
| garden | 0.096 -> 0.112 (+16%) [5/1] | 2.24 -> 2.87 (+28%) [6/0] | 0.000 -> 0.000 (0%) [0/2] | 1.92 -> 1.69 (-12%) [4/0] | 14.0 -> 15.0 (+7%) [0/0] |
| chatgpt-input-game | 0.073 -> 0.072 (-1%) [0/0] | 1.60 -> 1.60 (0%) [0/0] | 0.172 -> 0.172 (0%) [0/0] | 1.41 -> 1.41 (-1%) [0/0] | 7.50 -> 7.50 (0%) [0/0] |
| strawberry | 0.086 -> 0.086 (+0%) [0/2] | 2.45 -> 2.43 (-1%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 1.60 -> 1.58 (-1%) [1/0] | 5.00 -> 5.00 (0%) [2/0] |
| post-residency | 0.074 -> 0.085 (+15%) [5/0] | 2.02 -> 2.03 (+1%) [0/0] | 0.033 -> 0.000 (-17%) [3/0] | 1.38 -> 1.44 (+5%) [1/3] | 5.00 -> 5.00 (0%) [1/0] |
| seven-export | 0.058 -> 0.058 (+1%) [0/0] | 1.85 -> 1.85 (0%) [0/0] | 0.481 -> 0.481 (0%) [0/0] | 1.86 -> 1.88 (+1%) [0/0] | 12.0 -> 12.0 (0%) [0/0] |
| moving-bounce | 0.028 -> 0.023 (-18%) [0/1] | 2.03 -> 1.96 (-3%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 2.25 -> 2.50 (+11%) [0/1] | 3.00 -> 3.00 (0%) [0/0] |
| solid-wall | 0.022 -> 0.021 (-4%) [1/2] | 1.80 -> 1.85 (+3%) [2/1] | 0.991 -> 0.990 (-0%) [1/0] | 0.526 -> 0.658 (+25%) [0/5] | 2.50 -> 2.50 (0%) [0/1] |
| kind-gallery | 0.063 -> 0.119 (+90%) [7/0] | 2.73 -> 2.85 (+4%) [2/0] | 0.328 -> 0.238 (-27%) [4/0] | 1.67 -> 1.66 (-1%) [2/1] | 12.0 -> 17.0 (+42%) [3/0] |
| stress-96 | 0.070 -> 0.154 (+121%) [7/0] | 2.18 -> 3.72 (+70%) [7/0] | 0.611 -> 0.479 (-22%) [6/0] | 2.82 -> 1.83 (-35%) [7/0] | 10.0 -> 13.0 (+30%) [2/0] |

phone (median over the world's cameras, before -> after; [significantly better / worse captures])

| world | E_half | S | blobIndex | F_edge | C |
| --- | --- | --- | --- | --- | --- |
| lantern | 0.123 -> 0.151 (+23%) [7/0] | 1.56 -> 1.56 (0%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 2.39 -> 2.53 (+6%) [0/3] | 6.00 -> 10.0 (+67%) [6/0] |
| courier | 0.118 -> 0.151 (+28%) [7/0] | 1.56 -> 1.56 (0%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 2.58 -> 2.67 (+4%) [0/3] | 6.00 -> 10.0 (+67%) [4/0] |
| clockwork-theatre | 0.081 -> 0.126 (+57%) [7/0] | 4.27 -> 4.27 (0%) [0/0] | 0.396 -> 0.396 (0%) [0/0] | 4.65 -> 3.93 (-15%) [7/0] | 6.00 -> 10.0 (+67%) [5/0] |
| astra | 0.036 -> 0.061 (+68%) [7/0] | 4.38 -> 4.38 (-0%) [0/0] | 0.616 -> 0.537 (-13%) [3/0] | 1.81 -> 2.26 (+25%) [2/3] | 8.00 -> 8.00 (0%) [1/0] |
| flagship-openrouter | 0.087 -> 0.125 (+43%) [2/0] | 2.32 -> 2.32 (0%) [1/0] | 0.092 -> 0.000 (-46%) [3/0] | 4.36 -> 2.83 (-35%) [2/0] | 8.00 -> 9.00 (+13%) [0/0] |
| tidepool | 0.072 -> 0.087 (+21%) [6/0] | 3.15 -> 3.15 (0%) [0/0] | 0.000 -> 0.000 (0%) [1/0] | 2.51 -> 2.57 (+2%) [0/2] | 8.00 -> 12.0 (+50%) [5/0] |
| gateway-r5 | 0.072 -> 0.108 (+49%) [5/1] | 3.04 -> 3.34 (+10%) [5/0] | 0.297 -> 0.304 (+2%) [0/3] | 2.20 -> 2.27 (+3%) [2/2] | 11.0 -> 11.0 (0%) [3/0] |
| garden | 0.082 -> 0.099 (+21%) [5/2] | 2.62 -> 4.29 (+64%) [6/0] | 0.000 -> 0.000 (0%) [1/0] | 2.26 -> 2.12 (-6%) [4/0] | 11.0 -> 9.00 (-18%) [0/0] |
| chatgpt-input-game | 0.081 -> 0.081 (+0%) [0/2] | 1.67 -> 1.78 (+7%) [2/0] | 0.000 -> 0.000 (0%) [0/0] | 1.78 -> 2.37 (+33%) [0/2] | 6.50 -> 6.00 (-8%) [0/0] |
| strawberry | 0.109 -> 0.109 (0%) [0/2] | 3.36 -> 3.36 (0%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 2.15 -> 2.15 (+0%) [1/1] | 5.00 -> 5.00 (0%) [0/0] |
| post-residency | 0.092 -> 0.082 (-11%) [0/2] | 1.60 -> 1.72 (+7%) [2/0] | 0.000 -> 0.000 (0%) [0/1] | 1.71 -> 1.91 (+12%) [0/6] | 5.00 -> 5.00 (0%) [2/0] |
| seven-export | 0.067 -> 0.066 (-2%) [0/0] | 1.68 -> 1.68 (0%) [0/0] | 0.214 -> 0.214 (0%) [0/0] | 2.71 -> 2.74 (+1%) [0/0] | 13.0 -> 13.0 (0%) [0/0] |
| moving-bounce | 0.034 -> 0.027 (-21%) [0/2] | 2.07 -> 2.08 (+0%) [0/0] | 0.000 -> 0.000 (0%) [0/0] | 3.06 -> 3.29 (+7%) [0/2] | 4.00 -> 4.00 (0%) [0/0] |
| solid-wall | 0.030 -> 0.018 (-42%) [1/2] | 1.77 -> 1.78 (+1%) [1/1] | 0.990 -> 0.986 (-0%) [1/0] | 1.08 -> 1.07 (-1%) [1/5] | 3.00 -> 3.00 (0%) [0/1] |
| kind-gallery | 0.056 -> 0.094 (+69%) [7/0] | 2.66 -> 2.79 (+5%) [3/0] | 0.380 -> 0.364 (-4%) [4/1] | 2.21 -> 1.96 (-11%) [4/0] | 11.0 -> 16.0 (+45%) [7/0] |
| stress-96 | 0.072 -> 0.172 (+140%) [7/0] | 3.06 -> 5.15 (+68%) [7/0] | 0.487 -> 0.379 (-22%) [6/0] | 4.31 -> 2.35 (-46%) [7/0] | 5.00 -> 6.00 (+20%) [3/0] |

## Colour fidelity

The bench's colour measure is C, the number of distinct CIEDE2000 colour
clusters on object pixels. Summary C: desktop 7 -> 9, phone 7 -> 9 (both
better); play+zoom 9 -> 10 and 8 -> 9.5. Per entity (median over cameras
where the entity covers at least 3,000 px in both runs, 172 entities): C up
on 75, down on 8 (each by at most one cluster). The multi-colour generated
models gain most, which is the palette fix (W1-LOOKLIGHT 6393943d,
2c969665): clockwork-theatre's drummer 4 -> 14, kind-gallery's drummer
6 -> 13, courier-details 4 -> 10 (courier and lantern), the courier body
2 -> 5, tidepool's lavender 2.5 -> 5. On garden/phone the summary C falls
11 -> 9 (no significant capture), from the closer play framing.

## Avatar height

`avatarCssHeight` is the projected height, in CSS px at play start, of the
bounding box of the object that moves when the player walks. Medians:
desktop 114.6 -> 98.2 px (-14%), phone 49.6 -> 45.5 px (-8%).

Two things changed, measured from a second capture of the play cameras on
both builds (same pinned corpus, `--keep-work`, box and camera position
from `capture.json` for lantern, moving-bounce, garden, astra,
kind-gallery and gateway-r5; the heights match the full run exactly, and
the other worlds are placed by their identical projected heights):

- The avatar's box is 0.80 m tall, down from 0.98 m. The old capsule was
  0.80 m too, but its glow orb sat above it (top at 0.58 m), so the old
  silhouette read 0.98 m. At an unchanged distance the avatar now reads 18%
  shorter.
- Play framing model 2 moves the camera in only on free-roam worlds:
  desktop 12 m -> 11 m (garden, gateway-r5, moving-bounce, post-residency,
  solid-wall, strawberry), phone 26 m -> 15 m (garden, moving-bounce,
  post-residency, solid-wall, strawberry) and 26 m -> 23.9 m on gateway-r5
  (backs off to keep its crystals in frame). Worlds that keep the editor
  distance (grid boards or authored shots, d8f65523) do not move (astra
  25-26 m; lantern, courier, clockwork-theatre, tidepool, kind-gallery 16 m
  desktop / 26 m phone), and so do worlds whose
  goals need model 1's distance (seven-export, stress-96,
  flagship-openrouter).

| world group | desktop before -> after (px) | phone before -> after (px) |
| --- | --- | --- |
| free-roam, closer framing (garden, moving-bounce, post-residency, solid-wall, strawberry) | 114.6 -> 102.0 | 49.5 -> 70.1 |
| gateway-r5 | 114.6 -> 102.0 | 49.5 -> 43.9 |
| goal-fit back-off (seven-export, stress-96, flagship-openrouter) | 114.6 -> 93.5-94.4 | 49.5 -> 40.5 |
| editor distance kept (lantern, courier, clockwork-theatre, tidepool, kind-gallery) | 86.1 -> 70.6 | 49.6 -> 40.8 |
| editor distance kept, grid board (astra) | 51.9 -> 41.7 | 46.9 -> 37.6 |

So the avatar is bigger on a phone in 5 of the 15 worlds where the bench
finds it (chatgpt-input-game has no walking avatar to detect) (+42%) and
smaller in the other 10 (-11% to -20%), and smaller on desktop in all 15
(-11% to -20%). In px per metre the framing is unchanged or closer everywhere.

## Perf

Full serial run (`perf/perf.md`) against `../baseline-perf` (recorded with
three concurrent lanes, so its GPU-timer numbers carry GPU contention:
GPU ms per frame is lower on every world here, including worlds whose
triangle count did not change, so GPU ms is not compared).

| profile | frames >20 ms (orbit+play) | play long tasks (max) | restore median | restore long tasks (median of max) | triangles, sum of p50 | draw calls, sum |
| --- | --- | --- | --- | --- | --- | --- |
| desktop-gpu | 7 -> 11 | 0 -> 2 (78 ms) | 3,799 -> 3,923 ms | 75.5 -> 107 ms | 537,158 -> 331,398 | 907 -> 903 |
| phone-emu | 3 -> 18 | 1 -> 1 (51 -> 55 ms) | 3,942 -> 3,855 ms | 65 -> 80.5 ms | 337,952 -> 256,480 | 620 -> 616 |
| phone-emu-cpu4 | 33 -> 56 | 14 -> 21 (148 -> 1,105 ms) | 8,495 -> 7,268 ms | 2,296 -> 1,168 ms | 337,952 -> 256,992 | 620 -> 617 |

Same-host A/B re-run, five worlds (stress-96, chatgpt-input-game,
solid-wall, kind-gallery, astra), base -> int8:

| profile | frame p95 / p99 (max over 10 phases) | frames >20 ms | orbit+play long tasks (max) | restore ms (per world) | restore long tasks (max per world) |
| --- | --- | --- | --- | --- | --- |
| desktop-gpu | 16.8 / 16.8 -> 16.8 / 16.8 | 6 -> 12 | 1 (54) -> 1 (52) | 3957, 4014, 3859, 3745, 4031 -> 3510, 3784, 3624, 3879, 3865 | 120, 167, 89, 100, 114 -> 84, 81, 113, 81, 98 |
| phone-emu | 16.8 / 16.8 -> 16.8 / 16.8 | 3 -> 5 | 0 -> 1 (53) | 3756, 3624, 3700, 3933, 3900 -> 3962, 3705, 3717, 3913, 3667 | 113, 87, 67, 79, 104 -> 102, 64, 82, 74, 67 |
| phone-emu-cpu4 | 16.8 / 16.8 -> 16.8 / 16.8 | 15 -> 17 | 9 (211) -> 5 (253) | 6640, 4801, 6798, 5002, 12531 -> 6275, 9211, 13937, 5507, 7190 | 1112, 482, 2362, 286, 6616 -> 583, 1420, 8291, 626, 2047 |

Reading: frame p95 and p99 are unchanged everywhere (headless Chromium caps
at 60 Hz). Under 4x CPU throttling, restore time and its longest task swing
by 2-3x between runs of the same build (base: 4.8-12.5 s; int8 astra 18.3 s
in run 1, 7.2 s in the A/B), so restore differences are noise. The one
direction that held in both runs is desktop frames over 20 ms (7 -> 11 and
6 -> 12, out of about 19,000 frames per run of five worlds): small in
absolute terms and within what one busy-host run can move, but worth a
look if it repeats. Triangles fall because the faceted kit is lower-poly
than the smooth primitives it replaces (stress-96 desktop 265,424 ->
95,056; garden 35,810 -> 12,866).

Extras: `measure-build-smoothness.mjs` (BUILD_THROTTLE=4, 2 runs): desktop
building task max [138, 107] ms (baseline [114, 115]), build frame p99
[33.4, 33.3] ([33.3, 50]); mobile [149, 148] ([154, 123]), p99 [33.4,
33.4] ([50, 16.8]); 0 page errors, 0 external requests.
`verify-render-idle-lights-residency.mjs`: idle, platform and trees pass;
`lights` fails on desktop and mobile with the same assertion as the baseline
("every lit program uses the pool's fixed point-light count").

## Canvas2D software renderer

SoftwareWorld's own draw time per frame (`lastFrameDurationMs`), base
709e50ce vs int8, two runs each:

| world/profile | phase | base p50/p95 ms (run 1; run 2) | int8 p50/p95 ms (run 1; run 2) | p95 change (mean of runs) |
| --- | --- | --- | --- | ---: |
| kind-gallery/desktop | idle | 31.7/51.3; 31.9/42.1 | 20.8/33.7; 21.4/29.2 | -33% |
| kind-gallery/desktop | play | 29.5/40.3; 21.5/32.5 | 21.3/29.4; 18.6/28.3 | -21% |
| kind-gallery/phone-cpu4 | idle | 112.8/136.1; 141.2/198.2 | 75.8/111.8; 81.9/109.7 | -34% |
| kind-gallery/phone-cpu4 | play | 79.9/118.5; 74.9/103.7 | 62.8/91.3; 55.4/77 | -24% |
| stress-96/desktop | idle | 166/189.9; 174.3/227.7 | 50.7/60.3; 54.5/75.7 | -67% |
| stress-96/desktop | play | 148.1/168.1; 143/184.3 | 30.1/38.7; 34.2/49.8 | -75% |
| stress-96/phone-cpu4 | idle | 615.7/681.3; 737.4/874.1 | 192.9/267.6; 202.1/230.5 | -68% |
| stress-96/phone-cpu4 | play | 290.3/383.2; 279.2/338 | 66.9/88.9; 86.8/115.4 | -72% |
| gateway-r5/desktop | idle | 17.1/22.1; 16.1/22.8 | 15.7/22.4; 14.6/21.9 | -1% |
| gateway-r5/desktop | play | 15.7/25.4; 15.3/21.3 | 15.4/21.8; 12.4/15.6 | -20% |
| gateway-r5/phone-cpu4 | idle | 54.2/77.8; 73/91.1 | 57.9/94.9; 59.1/80.2 | 4% |
| gateway-r5/phone-cpu4 | play | 49.7/72.1; 53.5/75.1 | 54.2/73.2; 56/81.5 | 5% |
| garden/desktop | idle | 21.4/27.5; 27.4/35.8 | 5.3/6.5; 4.7/7.1 | -79% |
| garden/desktop | play | 17.2/24.5; 18.9/30.7 | 3.9/6.8; 4.3/7.3 | -74% |
| garden/phone-cpu4 | idle | 80.6/99.5; 83.5/104 | 15.3/17.7; 15.6/23.9 | -80% |
| garden/phone-cpu4 | play | 84.7/104.9; 99.7/143.3 | 8.4/11.5; 9/12.9 | -90% |
| tidepool/desktop | idle | 6.4/9.4; 9/13.1 | 8.1/12.1; 9/13.3 | 13% |
| tidepool/desktop | play | 4.1/5.8; 6.1/9.1 | 4.6/6.5; 5.7/9.4 | 7% |
| tidepool/phone-cpu4 | idle | 42/54.1; 34/43.2 | 36/42; 43.1/62.6 | 8% |
| tidepool/phone-cpu4 | play | 16.2/24.9; 18.4/24.1 | 16.9/21.9; 19.4/31.5 | 9% |

The kit is lower-poly than the smooth primitives it replaced, and the
Canvas2D renderer pays per triangle: stress-96 draws in 51-55 ms instead of
166-174 ms on desktop (p50, editor) and 193-202 ms instead of 616-737 ms on
a 4x-throttled phone; garden 5 ms instead of 21-27 ms. gateway-r5 (crystal
clusters gained triangles, other kinds lost some; 24,112 -> 23,536 on
phone) and tidepool (generated models, no kit kinds) move within
run-to-run noise (the same build differs by up to about 50% between
runs on this host), so they are not a regression. Screenshots of both builds in
the software renderer show the same scene (kit shapes drawn, residency
placeholders identical). PASS.

## Bundle

runtime.js 2,652,027 B (+27,769 B), runtime.css 18,748 B,
generated-geometry-worker.js 853,292 B (+0), asset-geometry-worker.js
497,592 B (+0), modeling worker 545,666 B (+116 B). The fresh scratch build
is byte-identical to the committed `public/player/runtime.js` (sha256
c8fd139d...).

## What got worse

- Avatar reads smaller in most play starts (see "Avatar height"): -14%
  median on desktop, -18% on phone in the 10 worlds that keep their camera
  distance; 37.6 px tall on astra's phone play start. On kind-gallery's
  phone play start the shorter avatar is now almost entirely hidden behind
  the spiral wall (only the cap shows; the old orb peeked over it).
- Play-camera detail on simple worlds: E_half falls on 19 play captures
  (solid-wall phone -42% median, moving-bounce -18% / -21%, post-residency
  phone -11%, strawberry and chatgpt-input-game phone play -28% to -45%).
  This is the closer framing filling the view with one flat wall or prop,
  not lost geometry; their editor cameras are unchanged.
- F_edge, per capture: 61 captures worse and 58 better (summary within
  noise). The worse ones cluster on lantern and courier (+5% to +9%),
  astra (+7% desktop, +25% phone; astra phone focus-3 0.93 -> 2.26),
  gateway-r5 desktop (+19%), post-residency phone (+12%) and
  chatgpt-input-game phone play (+33%). Worth a look on a real device for
  shimmer under the key-first lighting.
- blobIndex worse on 8 captures, mostly gateway-r5 (faceted hill: desktop
  focus-1 0.688 -> 0.741, phone overview 0.032 -> 0.071).
- Desktop frames over 20 ms: 7 -> 11 (full run) and 6 -> 12 (A/B), about
  0.05% of frames; p95 and p99 unchanged. Probably noise on a busy host;
  re-check if it repeats.
- Phone play-start sky: the closer phone framing looks down more steeply, so
  the horizon and sky leave the top of the frame on the free-roam worlds
  (garden, moving-bounce, solid-wall, strawberry, chatgpt-input-game).
  A taste call, not a metric.
- runtime.js +27,769 B (within budget).

## Files

- `visual/gallery.html`: every capture before and after with heat maps
  (before images load from `../../baseline/`); `visual/deltas.json`,
  `visual/metrics.json`, `visual/cameras.json`, `visual/export/`.
- `perf/`: perf.json, perf.md, metrics.json, deltas.json, perf-extras.
- `perf-ab/`: the A/B re-run, `r1-<base|int8>-<world>/perf.json`.
- `software/`: the probe and its two runs per build.
