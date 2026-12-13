# Scoped follow-up browser verification

The loopback fixture submits browser actions through the production editor and uses deterministic command streams in place of model replies. It makes zero live model calls. The starting scene contains a lantern body and stand, two identically named trail markers, authored sky and ground colors, and a three-point game that wins on a jump.

## Baseline

Optimized source `3e9356d4ad16899590158d8beb58d23620ce8f62` passed twelve of sixteen checks in Chromium 153.0.8010.12. Ten successive material, size, and shape edits advanced revisions 11 through 31 with a single unchanged digest for the other objects, game, and environment. Undo and Redo preserved scene content. Reload and the independent ZIP retained the edited scene. Keyboard play won the ZIP at three points and restart returned to zero. [Baseline report](baseline/report.json), [ten edits](baseline/ten-edits.png), [reload](baseline/reloaded.png), [offline ZIP win](baseline/offline-zip-win.png)

| Prompt and scenario | Baseline finding |
| --- | --- |
| “Paint the Lantern stand cobalt blue.” with Lantern body selected | The request sent `lantern` as the selected ID. The fixture changed the stand alone, so the result looked correct while the request still identified the wrong object. [Named target](baseline/named-target.png) |
| “Paint this lantern pink and leave the stand unchanged.” with Lantern body selected | The response painted the lantern pink and then painted the stand red before committing. Both changes survived reload, advancing revision 35 to 38 and changing the scene digest. [Mixed response](baseline/scope-rollback.png) |
| “Paint the Trail marker red.” with two matching labels | The request reached generation, and the fixture painted the west marker. [Duplicate name](baseline/ambiguous-target.png) |
| “Paint the Observatory sundial red.” with Lantern body selected and no sundial present | The request reached generation, and the fixture painted the selected lantern. [Missing name](baseline/missing-target.png) |

## Optimized integration candidate

Next.js build `uN_1_cbQuaZQRjplc2nDy`, built from `38e9030d` with pending integration changes, passed all sixteen checks. Chromium 153 ran at 1280×820 with SwiftShader configured. The individual cases totaled 47.7 seconds. The browser recorded thirteen fixture generation submissions, zero live calls, zero unexpected requests, and zero page errors. [Candidate report](candidate/report.json)

- Ten successive material, dimension, and shape edits preserved the same fingerprint for the three other entities, game, and environment. Exact Undo and Redo, reload, and ZIP scene comparison passed. The independent player won at three points and restarted at zero. [Ten edits](candidate/ten-edits.png), [reload](candidate/reloaded.png), [independent player](candidate/offline-zip-win.png)
- The explicit Lantern stand name resolved to `stand` while Lantern body remained selected. The edited stand received the cobalt finish and the other entities kept their content. [Named target](candidate/named-target.png)
- The mixed-scope response surfaced a scoped error. Revision 35 and the pre-edit scene digest matched the live editor's immediate ZIP export and the project reopened from local storage. [Rollback](candidate/scope-rollback.png)
- Duplicate and missing names surfaced local clarification. Both kept revision 35 and the same scene fingerprint without a generation request. [Duplicate name](candidate/ambiguous-target.png), [missing name](candidate/missing-target.png)

## Command

Run against an optimized loopback build. The script creates the evidence directory and records the project and session IDs, request targets, revisions, scene fingerprints, timings, and screenshots.

```sh
TEST_URL=http://127.0.0.1:3179 node scripts/verify-scoped-followups.mjs /tmp/orbsie-scoped-followups
```
