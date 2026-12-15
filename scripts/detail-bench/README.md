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

## Quick compare (under 10 minutes)

Build and start the candidate worktree on a free port and compare five
worlds (both viewports, all 7 cameras) against the baseline cameras:

```sh
cd /path/to/candidate-worktree
TMPDIR=/dev/shm node scripts/detail-bench.mjs \
  --app-dir . --port 3812 \
  --worlds astra,courier,lantern,kind-gallery,stress-96 \
  --baseline docs/evidence/detail-bench-20261215/baseline \
  --out /dev/shm/bench-quick
```

With a server that is already running (started with the provider variables
blanked: `OPENAI_API_KEY= OPENROUTER_API_KEY_FREE= OPENROUTER_TEST_KEY=
OPENROUTER_API_KEY= FREE_GENERATION_PROVIDER= BETTER_AUTH_URL=<origin>`),
replace `--app-dir . --port 3812` with `--origin http://127.0.0.1:3812`.
The captures take about 2 minutes; `next build` takes about 3 to 4.

Open `/dev/shm/bench-quick/gallery.html`. `deltas.json` holds every delta.

## Full compare

All 16 worlds (corpus A plus the two synthetic fixtures), both viewports,
visual plus perf plus export smoke, with a blind A/B sheet:

```sh
TMPDIR=/dev/shm node scripts/detail-bench.mjs \
  --app-dir . --port 3812 \
  --profile visual,perf,export --perf-extras \
  --baseline docs/evidence/detail-bench-20261215/baseline \
  --blind --out /dev/shm/bench-full
```

The baseline's own perf table is in `perf.json` beside its `metrics.json`;
perf numbers are only comparable on the same machine.

## Reading a comparison

- A delta counts only if `|relative| > max(3 x noise, 5%)`, where noise is
  the largest relative difference between the baseline's two identical runs
  (`noise.json`). The gallery colours significant changes green (better) or
  red (worse) and greys out the rest.
- Detail metrics (higher is more detail): `E_half` (edge density at half
  resolution, the "survives on a phone" number), `E_full`, `HB` (band energy,
  DoG 0.7 to 2.5 px over mean luma), `V` (luma range), `S` (silhouette
  perimeter squared over area), `concavity` (1 - area / hull area), `C`
  (distinct colour clusters, CIEDE2000 8, at least 0.5% share),
  `band_E_half` and `band_HB` (terrain band within 6 m of objects).
- Lower is better: `blobIndex` (share of focus objects with low S, low HB and
  few colours) and `F` (flicker: mean |dL*| under a 0.25 px camera shift).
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

`delta.<group>.<metric>` reads the relative summary delta (groups:
`desktop/all`, `desktop/play+zoom`, `phone/all`, `phone/play+zoom`),
`summary.<group>.<metric>` the absolute median, and
`perf.<profile>.<world>.<path>` a perf number such as `restoreToSettledMs`
or `orbit.p95`. `scripts/detail-bench/gates.example.json` is a starting
point.

## Options

| Option | Meaning |
| --- | --- |
| `--origin URL` | Measure a running server. |
| `--app-dir DIR --port N` | `next build` and `next start` DIR (default: this worktree on 3811). `--no-build` reuses the existing build. |
| `--profile` | `visual` (default), `perf`, `export`, `structural` or `all`, comma separated. |
| `--perf-profiles` | `desktop-gpu,phone-emu,phone-emu-cpu4` (default all three). |
| `--perf-extras` | Also run `measure-build-smoothness.mjs` (BUILD_THROTTLE=4) and `verify-render-idle-lights-residency.mjs` (GPU). |
| `--corpus` | `A` (default: corpus A plus synthetic), `A-only`, `synthetic`, `gallery` (`tests/fixtures/detail-generators/gallery`), `B` with `--corpus-dir`, or a directory of `project.json` files with `<sha256>.glb` models. |
| `--worlds`, `--viewports`, `--cameras` | Subsets. Cameras: overview, zoom, focus-1..3, play-start, play-walk. |
| `--renderer swiftshader` | Software rendering (slower, bit-stable). Default: ANGLE/Vulkan on the GPU. |
| `--repeat 2` | Capture twice and write `noise.json`. |
| `--baseline DIR` | Reuse DIR's `cameras.json` poses and compare against it. |
| `--compare DIR` | Compare against DIR without pinning cameras. |
| `--blind` | Write `blind.html` (20 random pairs) and `blind-key.json`. |
| `--concurrency N` | Parallel browser contexts for visual captures (default 2). |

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

```sh
TMPDIR=/dev/shm node scripts/detail-bench.mjs --origin http://127.0.0.1:3811 \
  --target-commit "$(git rev-parse HEAD)" --repeat 2 --concurrency 3 \
  --out docs/evidence/<date>/baseline
TMPDIR=/dev/shm node scripts/detail-bench.mjs --origin http://127.0.0.1:3811 \
  --profile perf,export --out docs/evidence/<date>/baseline-perf
```
