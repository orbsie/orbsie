# Detail bench

An objective, inference-free yardstick for "more detailed, less blobby" and
for phone performance. It renders a pinned corpus of saved worlds in a real
`next start` build, measures image and structure metrics, and compares a
candidate against the committed baseline
`docs/evidence/detail-bench-20261215/baseline/` (recorded on 709e50ce).

No model calls are made. Every run installs a request guard: generate,
provider, ChatGPT, model-proxy, sign-in, publish and non-loopback requests
are aborted and fail the run (exit 2); project, run and waitlist writes are
aborted and logged. `metrics.json` carries the route log summary under
`guard`.

## Running against another branch

The bench, its corpus and the baseline live only in this checkout
(`bic/W1-BENCH` until it merges); candidate worktrees do not have them. Run
the bench from this checkout and point it at the candidate with absolute
paths. The bench takes its scripts, corpus, cameras and baseline from its
own checkout, and the server and player build from the candidate. It writes
nothing into the candidate apart from `next build`'s `.next/`: the
standalone player is built in a scratch copy under `/dev/shm`, so the
candidate's tracked `public/player`, `public/modeling` and
`assets/catalog/playback-manifest.json` stay untouched.

```sh
BENCH=/home/marcos/Disk-Combined-8TB/Projects/Personal/.orbsie-bic-20261214/W1-BENCH
CANDIDATE=/home/marcos/Disk-Combined-8TB/Projects/Personal/.orbsie-bic-20261214/W1-XYZ
BASELINE=$BENCH/docs/evidence/detail-bench-20261215/baseline
```

`--baseline` and `--compare` are checked before any capture. The directory
must hold `metrics.json`, and with the visual profile also `cameras.json`.
A relative path is tried against the working directory, then against the
bench checkout. The port must be free: the bench refuses to start when
anything answers on it, and after `next start` it checks that the server
serves the candidate's `.next/BUILD_ID`.

## Quick compare (under 10 minutes)

Build and start the candidate on a free port. Compare five worlds (both
viewports, all 7 cameras) against the baseline cameras, and build its player
in a scratch copy for the bundle delta (3 to 10 s):

```sh
cd "$BENCH" && TMPDIR=/dev/shm node scripts/detail-bench.mjs \
  --app-dir "$CANDIDATE" --port 3812 \
  --worlds astra,courier,lantern,kind-gallery,stress-96 \
  --baseline "$BASELINE" \
  --out /dev/shm/bench-quick
```

The default profile is `visual,bundle` whenever the target checkout is known.
To use a server that is already running, add `--origin
http://127.0.0.1:3812` and keep `--app-dir "$CANDIDATE"`. Start that server
with the provider variables blanked: `OPENAI_API_KEY=
OPENROUTER_API_KEY_FREE= OPENROUTER_TEST_KEY= OPENROUTER_API_KEY=
FREE_GENERATION_PROVIDER= BETTER_AUTH_URL=<origin>`. The bench then checks
that the server serves that checkout's build. With `--origin` and no
`--app-dir`, the bench measures images only. It refuses the bundle and
export profiles, because it would not know which checkout to build.

Measured on the RTX 5080 host for the base commit: 128 s wall time in all.
`next build` took about 20 s of that (warm Turbopack cache) and the 70
captures 100 s. A cold build adds about a minute. With the bundle and
export profiles added, a 4-world compare took 143 s.

Open `/dev/shm/bench-quick/gallery.html`. It copies the baseline images into
`before/` next to itself, so the folder can be moved or shared.
`deltas.json` holds every delta.

## Full compare

All 16 worlds (corpus A plus the two synthetic fixtures), both viewports,
visual, bundle, perf and export smoke, with a blind A/B sheet:

```sh
cd "$BENCH" && TMPDIR=/dev/shm node scripts/detail-bench.mjs \
  --app-dir "$CANDIDATE" --port 3812 \
  --profile visual,bundle,perf,export --perf-extras \
  --baseline "$BASELINE" --gate scripts/detail-bench/gates.example.json \
  --blind --out /dev/shm/bench-full
```

Measured for the baseline: the visual baseline (two runs) took 605 s, and
perf, extras and export took 696 s with three concurrent perf lanes. A gate
on a `perf.*` number switches perf to one page at a time
(`--perf-concurrency 1`), which roughly triples the perf time. The
baseline's perf table is in
`docs/evidence/detail-bench-20261215/baseline-perf/perf.md`. Perf numbers
are only comparable on the same machine, and headless Chromium caps frames
at 60 Hz, so frame cost shows in GPU ms, frames over 20 ms and p99 rather
than p50. The perf extras (`measure-build-smoothness.mjs`,
`verify-render-idle-lights-residency.mjs`) run from the candidate's checkout
when it has them, so a candidate that updates a verifier is checked with its
own version. `perf.json` records `ranFrom`.

The blind sheet is `blind/index.html`. Its 20 pairs are copied as
`pair-NN-a.webp` and `pair-NN-b.webp`, so nothing in the page, its source or
the image names shows which side is the candidate. The answer key is
`blind-key.json`, outside that folder. Share the `blind/` folder on its own.

## Exit status

The run exits 2 when any request was forbidden. It exits 1 when one of
these fails:

- a `--gate` gate;
- a phone or desktop tier check;
- capture coverage;
- the export smoke, which fails when `build-player` exits non-zero (for
  example when `runtime.js` is over its 2,831,155 B budget), on any page
  error, or when a view fails;
- the bundle build;
- a perf job that still errors after its retry.

The perf extras are reported but do not fail the run:
`verify-render-idle-lights-residency` fails on the base itself (see the
baseline README).

## What the cameras show (fidelity)

Play cameras (`play-start`, `play-walk`) are the app's own camera after
real input, so everything that follows the camera is as a user sees it.

Editor cameras (`overview`, `zoom`, `focus-1..3`) replace only the camera
transform: the bench shadows `camera.position.set` and `lookAt`. The app's
view-dependent state follows its navigation target and distance, which the
bench does not move. That state is:

- fog near and far (`worldFogRange`: distance x 1.3 and x 3.5);
- the far plane and terrain chunks;
- the key-light follow, which centres the shadow box on the navigation
  target and sizes it from the navigation distance (`keyLightFollow`,
  `keyShadowExtent`), and so sets the shadow texel density.

The `zoom` shot sits at a third of the overview distance, and focus shots
aim at entities away from the navigation target. Both render with the
far-view shadow box and fog that a user who zoomed in would not get:
shadows are softer and coarser than in the app, focus targets can fall
outside the shadow box, and fog is lighter. Editor-camera images therefore
measure geometry, materials and silhouettes faithfully. They do not measure
focus-dependent lighting and shadow changes (for example a shadow
normal-bias that depends on the shadow extent). Judge those on the play
cameras. Driving the editor poses through the app's navigation needs a
probe hook in `world.tsx`; it is requested from the lead for the W2-LOOK
scope.

## Reading a comparison

- A delta counts only if `|relative| > max(3 x noise, 5%)`. Noise comes from
  the baseline's two identical runs (`noise.json`): summary deltas use the
  median-to-median noise of their group, per-capture flags the largest
  per-capture noise of the metric. Summary medians are recomputed on the
  captures both runs share, so a quick compare over a subset compares like
  with like. The gallery colours significant changes green (better) or red
  (worse) and greys out the rest.
- Detail metrics (higher is more detail): `E_half` (edge density at half
  resolution, the "survives on a phone" number), `E_full`, `HB` (band energy,
  DoG 0.7 to 2.5 px over mean luma), `V` (luma range), `S` (silhouette
  perimeter squared over area), `concavity` (1 - area / hull area), `C`
  (distinct colour clusters, CIEDE2000 8, at least 0.5% share),
  `band_E_half` and `band_HB` (terrain band within 6 m of objects).
- Lower is better: `blobIndex` (share of object pixels on entities whose
  concavity is below 0.05 and E_full below 0.05) and `F_edge` (flicker per
  unit of edge density, `F / E_full`).
- Raw flicker `F` (mean |dL*| under a 0.25 px camera shift) is reported as
  up or down, not better or worse. Over the 216 baseline captures it
  correlates 0.94 with `E_full`, because sharp edges move under a sub-pixel
  shift whether or not they shimmer, so more real detail raises it. `F_edge`
  correlates -0.12 with `E_full`. A baseline recorded before `F_edge`
  existed takes its noise as the sum of the noise of `F` and `E_full`.
- Relative deltas divide by `max(|before|, floor)`, with a per-metric floor
  (`METRIC_SCALE_FLOOR` in `gallery.mjs`, about the baseline's 5th
  percentile). 98 of the 216 baseline captures have `blobIndex` 0, and a raw
  relative change from 0 is unbounded. With the 0.2 floor, a `blobIndex`
  delta counts once it exceeds one percentage point of object pixels.
  `deltas.json` also records the absolute delta (`absolute`).
- Bundle deltas (`deltas.bundle.deltaBytes`) are reported only when the
  candidate run built its player (`--profile bundle` or `export`). A run
  without a build records the committed sizes with `source: "committed"`.
  Candidates do not commit `public/player`, so those sizes are not their
  bundle, and no delta is shown.
- Context: `avatarCssHeight` (projected player height in CSS px at play
  start), `wallTopFront` (top versus camera-facing luma of grid walls).
- `structural` in `metrics.json` comes from `src/lib/detail-inspection.ts`
  (expanded leaves, nodes, material slots, single-primitive share and the
  under-floor list per role).
- `tiers` asserts the coarse-pointer tier on phone (1024 shadow map, at most
  64 full formations) and the desktop tier (2048, at most 96). A tier failure
  fails the run.

## Gates

`--gate FILE` evaluates JSON gates and exits 1 when one fails, for example:

```json
{ "gates": [
  { "name": "phone detail up", "metric": "delta.phone/play+zoom.E_half", "min": 0.10 },
  { "name": "no blob regress", "metric": "delta.desktop/all.blobIndex", "max": 0.05 },
  { "name": "phone frame p95", "metric": "perf.phone-emu-cpu4.stress-96.orbit.p95", "max": 40 },
  { "name": "no forbidden requests", "metric": "guard.violations", "max": 0 }
] }
```

Gate metric paths:

- `delta.<group>.<metric>`: the zero-safe relative summary delta. The groups
  are `desktop/all`, `desktop/play+zoom`, `phone/all` and `phone/play+zoom`.
- `absdelta.<group>.<metric>`: the absolute summary delta.
- `summary.<group>.<metric>`: the absolute median.
- `perf.<profile>.<world>.<path>`: a perf number such as
  `restoreToSettledMs` or `orbit.p95`.
- `bundle.<file>`: bytes of a fresh build, for example `bundle.runtimeJs`.
- `bundledelta.<file>`: bytes added versus the baseline.
- `guard.violations`, `export.pageErrors` and `export.pass`.

`scripts/detail-bench/gates.example.json` is a starting point. A gate whose
metric the run did not produce fails (fail closed). So a visual-only run
should not carry `perf.*` gates, and `bundle.*` fails without a fresh build.

Perf numbers are single runs on a shared host. A perf gate only means
something when the run is on the same machine as the baseline, one page at
a time. The bench switches to `--perf-concurrency 1` whenever a gate reads
`perf.*`. Treat perf differences below about 20% as noise unless they
repeat.

The example's detail gates ask for a 10% gain, so a candidate identical to
the baseline fails them by design. This was checked: a quick compare of the
base against its own baseline reports every delta within noise, and fails
exactly those gates and the perf gate it did not measure.

## Options

| Option | Meaning |
| --- | --- |
| `--app-dir DIR --port N` | `next build` and `next start` DIR on a free port (default: this worktree on 3811). `--no-build` reuses the existing build. |
| `--origin URL` | Measure a running server. With `--app-dir DIR`, the server must serve DIR's `.next` build (`--skip-build-check` to record it unverified). |
| `--profile` | `visual`, `bundle` (fresh player build in a scratch copy), `perf`, `export`, `structural` or `all`, comma separated. Default `visual,bundle`, or `visual` with `--origin` and no `--app-dir`. |
| `--perf-concurrency N` | Perf pages at a time (default: one per profile, or 1 when a gate reads `perf.*`). |
| `--gate FILE` | JSON gates (read before the run starts). |
| `--perf-profiles` | `desktop-gpu,phone-emu,phone-emu-cpu4` (default all three). |
| `--perf-extras` | Also run `measure-build-smoothness.mjs` (BUILD_THROTTLE=4) and `verify-render-idle-lights-residency.mjs` (GPU). |
| `--corpus` | `A` (default: corpus A plus synthetic), `A-only`, `synthetic`, `gallery` (`tests/fixtures/detail-generators/gallery`), `B` with `--corpus-dir`, or a directory of `project.json` files with `<sha256>.glb` models. |
| `--worlds`, `--viewports`, `--cameras` | Subsets. Cameras: overview, zoom, focus-1..3, play-start, play-walk. |
| `--renderer swiftshader` | Software rendering (slower, bit-stable). Default: ANGLE/Vulkan on the GPU. |
| `--repeat 2` | Capture twice and write `noise.json`. |
| `--baseline DIR` | Reuse DIR's `cameras.json` poses and compare against it. |
| `--compare DIR` | Compare against DIR without pinning cameras. |
| `--blind` | Write `blind/index.html` (20 random pairs, images under opaque names) and `blind-key.json`. |
| `--concurrency N` | Parallel browser contexts for visual captures (default 3, as recorded). |

## Corpus

`tests/fixtures/detail-bench/corpus.json` pins every world by sha256.
Regenerate with `node scripts/detail-bench/build-fixtures.mjs`; verify with
`--check`. Corpus A is 13 recorded `world.zip` worlds and the tidepool tea
scene (its 6 generated models are rebuilt locally from their recipes and
match the recorded sha256 exactly; its two catalog assets exist only in the
cloud catalog, so they are replaced by locally served stand-ins listed under
`substitutions`). The synthetic fixtures are `kind-gallery` (every built-in
kind, every custom part shape, three multi-part characters and astra's
15-box wall grid) and `stress-96` (96 entities on a 12 x 8 grid).

## Recording a new baseline

From the checkout being recorded, with its server already running on 3811:

```sh
TMPDIR=/dev/shm node scripts/detail-bench.mjs --origin http://127.0.0.1:3811 --app-dir . \
  --repeat 2 --concurrency 3 --out docs/evidence/<date>/baseline
TMPDIR=/dev/shm node scripts/detail-bench.mjs --origin http://127.0.0.1:3811 --app-dir . \
  --profile bundle,perf,export --perf-extras --perf-concurrency 1 \
  --out docs/evidence/<date>/baseline-perf
node scripts/detail-bench/report.mjs docs/evidence/<date>/baseline   # markdown summary
```

The 20261215 baseline predates `--app-dir` with `--origin` and was recorded
with `--target-commit` instead. Its perf lanes ran three at a time.

The export smoke and the bundle profile run `scripts/build-player.mjs` in a
scratch copy of the target checkout (source files only, `node_modules`
symlinked, no env files) and record whether the fresh `runtime.js` is
byte-identical to the committed one. They never rewrite the target's
`public/player`.

`proxies` in `metrics.json` counts residency proxies scene-wide. These are
the placeholder boxes for entities beyond the full-formation ceiling, for
example 48 of stress-96's 96 entities on phones. The ID pass labels proxies
as other scene meshes, so they are excluded from the object and per-entity
metrics and can fall inside the terrain band. The committed 20261215
baseline was analyzed before this count existed and records `proxies: 0`;
its `readiness.proxies` holds the true count.
