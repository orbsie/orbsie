# Goal benchmark workflow

Use six repeatable browser fixtures to check fixes to authoring, play, and
recovery. The fixtures exercise the built editor with fixed command streams
and synthetic replies and make zero live model calls.

## Run the benchmarks

Use Node 22, the repository dependencies, and Playwright Chromium. Build the
release candidate once, then keep it running for the affected checks.

```sh
npm run build
BETTER_AUTH_URL=http://127.0.0.1:3157 npm run start -- --port 3157
```

In another terminal, run all six cases at an integration or release
milestone. Keep `benchmarks.json` and the separate case logs in the evidence
directory.

```sh
evidence=$(mktemp -d /tmp/orbsie-benchmarks.XXXXXX)
export TEST_URL=http://127.0.0.1:3157
node scripts/verify-goal-benchmarks.mjs "$evidence/browser"
```

During implementation, run the relevant unit tests and browser case directly.
Use a fresh output directory for every harness that takes a path argument.

| Benchmark                 | Browser command                                                                                                     | Acceptance                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playable maze and grid    | `node scripts/verify-grid-controller-browser.mjs`                                                                   | The player starts in the authored cell, the divider blocks the direct move, and the route around it collects two chips for 5 and 10 points. The dock triggers a win and restart restores the starting cell and zero score. Editor reload, WebGL keyboard, Canvas2D touch, and the downloaded offline WebGL ZIP pass. The ZIP retains the grid controller, spawn, group, and dock label.                                                   |
| Multipart editable object | `AUTHORING_REVIEW_OBJECT_INSPECTION_ONLY=1 node scripts/verify-authoring-review-loop.mjs "$evidence/object-review"` | The lantern inspection matches the rendered revision and baked SHA-256, with measured dimensions and front, right, and top masks. An accepted repair widens the mesh from 4 m to 5 m. Rejection restores the saved object across reload, **Use this version** holds the saved revision, and an interrupted review resumes. A subsequent selected edit patches the opening node against the saved recipe revision and preserves the stand. |
| Multi-step world edit     | `node scripts/verify-queued-follow-up.mjs`                                                                          | A queued edit to the lantern body uses the committed project revision and copper finish from the preceding edit. Selection can move to the handle and an unfinished composer draft survives. Stopping or failing a run pauses the queue, removing a queued edit prevents dispatch, and desktop and phone-sized Chromium checks pass.                                                                                                      |
| Assembly fit | `node scripts/verify-assembly-fit-browser.mjs` | Inspect the pin and sleeve, move the pin into overlap, and restore clearance on a follow-up. |
| Animated platformer | `node scripts/verify-game-traversal-browser.mjs --keyframes` | Ride a keyframed ferry, jump, reach the goal, and restart in both editor renderers and the downloaded player. |
| Independent export | `ORBSIE_VERIFY_ARCHIVE=1 ORBSIE_VERIFY_MATERIAL_SLOTS=1 node scripts/verify-model-export.mjs "$evidence/export"` | Export editable material assignments in GLB and verify archive import, rejection of modified files, and offline play. |

Use `node scripts/verify-gameplay-verification.mjs "$evidence/maze"` when a
change affects the maze's loss branch or whether unverified games are presented
as verified. It checks the two-shard, ten-point keyboard win, wrong-turn loss,
restart, and persistence. It also checks missing score and control coverage.

Run the focused unit checks for the affected benchmark. The commands below
cover the first three rows.

```sh
npm test -- tests/grid-layout.test.ts tests/grid-route-search.test.ts tests/gameplay-grid.test.ts tests/authoring-playtest.test.ts
npm test -- tests/object-mesh-inspection.test.ts tests/model-recipe-patch.test.ts tests/store-authoring-review.test.ts
npm test -- tests/store-generation-journal.test.ts tests/generation-observability-replay.test.ts
```

## Work and release cadence

1. Reproduce the issue against an identified source revision. Save the first
   failing assertion, fixture, and start of the cycle in the task evidence.
2. The lead defines the acceptance check and assigns one owner per ticket.
   Up to four engineering worktrees can proceed in parallel on independent
   tickets, with a separate product manager running browser checks. The lead
   reviews shared interfaces, integrates each change, and verifies the combined
   build. Follow the roles and processing settings in [prompt.md](../prompt.md).
3. Batch related fixes before running the combined browser checks. Retain the
   passing report for the candidate commit. If it changes the standalone player,
   run `node scripts/verify-source-rebuild.mjs` from the candidate checkout.
4. After deployment, verify the affected behavior on the exact production
   deployment. From the release checkout, run the read-only production smoke
   check with `ORBSIE_RELEASE_EVIDENCE_DIRECTORY` pointing to a fresh evidence
   directory and `ORBSIE_RELEASE_DEPLOYMENT_ID` set to the deployed ID.

   ```sh
   node scripts/verify-production-release.mjs
   ```

   The smoke check defaults to `https://orbsie.com`. It checks the landing,
   signed-out route response, and runtime and worker bytes. Attach the affected
   scenario's production verification evidence to the same release record.

Use a bounded live DeepSeek probe at a release when the change affects model
authoring or review. Reuse the approved provider credential and select the
smallest scenario that exercises the changed behavior. Verify the exact
DeepSeek model ID and availability before submitting a prompt. Record the ID,
call count, output cap, and result. The ceilings in `prompt.md` are two calls
for routine OpenRouter tests and three for a bounded OpenRouter authoring
review. Use at most 4,096 output tokens per call, honor any
lower credential-specific cap, and disable automatic retries. The historical
`verify-live-authoring-review.mjs` and live OpenRouter game and follow-up
scripts hardcode Luna. Use an approved DeepSeek-configured probe for release
validation.

## Record cycle time

Keep one row per release cycle with the primary benchmark, reproduction and fix
commits, deployment ID, outcome, and links to its reports. Use UTC timestamps
when these milestones occur.

```text
failure reproduced | focused fix passed | browser checks passed | production deployed | production verified
```

Cycle time is the elapsed wall time from the first timestamp to the last.
Keep build, deployment queue, reruns, and other waiting time in that total.
The runner's per-case elapsed times help locate delays within the browser
stage. Record incomplete cycles with their latest timestamp and the blocker.
Keep benchmark time and end-to-end cycle time as separate measurements.

Use the first three comparable completed release cycles as the baseline and
compare them with the next three. Match the mix of primary benchmarks and note
changes in scope, environment, or release gates. Report the sample counts and
both medians. Divide the baseline median by the new median to measure speedup.
The 3× target means the new median is at most one-third of the baseline with
the same acceptance checks. Until both sets have enough comparable cycles,
report the observed timings and keep the speedup assessment pending. Link the
latest timing evidence from [the development checkpoint](development-checkpoint.md).
