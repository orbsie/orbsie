# Six-agent delivery pilot

The project manager integrated changes from four independent Codex worktrees
while the product manager drove Chromium playtests. Each engineering lane
owned its changes and ran targeted checks. The first integrated production
release was `fae9813`.

## Six creation journeys

Five of six journeys passed on baseline `51679dd`. All six passed on
`fae9813`. The browser used deterministic generation and review responses.
Elapsed times are individual observations from submission to the settled
revision unless a row names a different event.

| Journey | Baseline | After | What passed |
| --- | ---: | ---: | --- |
| Lantern object and review | 4.206 s | 4.329 s | Review repaired the model, a follow-up widened the targeted opening, and rejection restored the saved model. |
| Sleeve and pin assembly, visible completion | 0.990 s | 0.657 s | Moving the pin changed measured clearance to overlap. A follow-up restored clearance. |
| Queued world edit | 0.298 s | 0.527 s | The saved scene, queued prompt, and selected part survived reload. Confirmation sent one edit. Another reload retained the result. |
| Grid maze | 0.861 s | 0.656 s | Keyboard, touch, and the offline player passed the route, objectives, and restart. |
| Keyframed ferry platformer | 0.657 s | 0.578 s | The player rode the ferry, jumped, bounced, won, and restarted in both renderers and the offline player. |
| Model and game export | 4.237 s | 4.159 s | Both GLBs exported. The ZIP imported, rejected tampering, and won twice in an independent offline player. |

The queue follow-up passed with the tab open in both runs. On reload it went
from losing the intent to restoring and applying it exactly once. The export
candidate used the real local catalog endpoints, and the baseline used catalog
metadata fixtures after an origin mismatch. The mixed ZIP went from 1.162 s
to 0.900 s from navigation to ready. These single runs provide reproduction
context. Browser concurrency and catalog differences limit comparisons.

## Fixes and regression evidence

- Saved authoring. Same-tab reload preserves an accepted queued follow-up and
  its target as a paused draft. A separate browser check passed for an
  interrupted review, which can be resumed from its failure notice.
- Interrupted generation. A deterministic stream test preserves a validated
  structured commit if the framed stop reaches Orbsie before a read failure.
- Object inspection. A fixture measured the same custom-part revision from
  four views, repaired the boxy contour, and remeasured the result while
  preserving neighboring parts.
- Game verification. A grid fixture passes for a crossed rotating or shrinking
  blocker. Cosmetic motion alone cannot satisfy the passage objective.
- Benchmark maintenance. The runner covers six cases. Updated allowance and
  review assertions and a matching local auth origin let all cases exercise
  their actual browser paths.
- Scene framing. `35aa870` also shipped the fix reproduced by the product
  manager on both viewport sizes. Screenshots passed for the first settled
  pose and for Frame content after zooming, in WebGL and Canvas2D. The
  [framing report](</tmp/orbsie-pm-framing.nrFSpk/framing-report.md>) includes
  the measured object and overlay bounds for the eight checks.

Run `node scripts/verify-goal-benchmarks.mjs <evidence-directory>` to repeat
the cases against a local production build. Set `TEST_URL` and start the server
with `BETTER_AUTH_URL` set to that same origin so catalog metadata uses the
correct origin. The baseline and candidate measurements are preserved locally
at `/tmp/orbsie-pm-baseline.awU1Lv/baseline.md` and
`/tmp/orbsie-pm-candidate.M1xkWo/candidate-report.md`.

This pilot made zero live model calls. Fresh DeepSeek prompt interpretation,
output quality, and latency still need an authorized OpenRouter run. Phone
coverage used Chromium emulation.
