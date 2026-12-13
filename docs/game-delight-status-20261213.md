# Game and model delight implementation

December 13, 2026. Released at **https://orbsie.com**, source `dc728f2f`, deployment `dpl_FsP4cq68MikmAor4cQ3q3x1d6AZ5`. [Production checks](evidence/game-delight-20261213/production/report.json) passed. Astra uses direct OpenAI, with a 65,536-token production ceiling and bounded compaction. The separate eight-call live allowance is exhausted. Every audited request used Astra low, the regular service tier, a 16,384-token ceiling and one provider round. There were no model retries, reviews or continuations in that benchmark.

| Area | Implemented and tested |
| --- | --- |
| Intent and first playable section | Bare game requests cannot succeed as static figurines. Local gameplay checks gate Play. A checked section remains playable while details arrive. |
| Recovery | Stop, truncation and quota refusal retain the checked scene through reload. Account continuation verifies the owner, current cloud base, exact journal prefix or separately bound accepted review draft. Explicit Edit remains Edit after rollback. |
| Composed game systems | Bounded collection, switches, blockers, patrol/pursuit, checkpoint and inventory recipes compile into existing editable game rules. Scope and command budgets remain enforced. Replayed kits do not consume the space needed for a final commit. |
| Detailed editable models | Explicit object projects now open in a fitted inspection view, with standalone zoom/frame controls. The same courier improved from about 90 px to 348 × 354 px without changing its geometry. Two original landmark-kit styles, normal/reduced dressing, stable part IDs, surface assignments and protected corridors. Oversized GLBs use lossless position/normal indexing before the existing byte cap. |
| Feedback and timing | Gate, health and pursuit events drive optional cues. Mute, readable cues, reduced motion and reset work in the editor and standalone player. Keyframe tracks and countdown deadlines now share the active clock; physics remains bounded. |
| Follow-ups | Captured selection and named edit scope survive queued edits/reload. Both live follow-ups changed only the requested property. |
| Automatic diagnostics | Failed builds upload a strict content-free report; private retrieval works by request/run/session. New typed geometry error stages identify worker, mesh, storage and schema failures. Opt-in server trace finalization retains observed prefixes after response closure; deployed disconnect behavior still needs host acceptance. |
| Distribution | Optimized fixture passed keyboard, emulated touch, reload, interruption, downloaded-player and source-rebuilt-player win/restart. The original live theatre also won/restarted through trusted pointer input without network access. |

## Live results

Six fresh creations produced three saved scenes and three failures. The clockwork theatre completed its local checks, reopened, exported and independently won/restarted. The tea stall saved a verified gameplay core while retaining an unfinished visual criterion. The courier figurine saved editable parts with visual criteria still open. Its teal lantern follow-up preserved shape and unrelated objects; the theatre timing follow-up preserved every other rule and scene property.

The night market was rejected because its 263-character instructions exceeded the previous 240-character limit. The deliberate new limit is 512; the exact captured command now passes offline, but its aborted response had no final commit. The roof garden supplied 1 m of stair run where 2.6 m was required. The compiler correctly retains that safety check; generation guidance now states the constraints explicitly. The fresh Little Prince still failed during geometry preparation. Its report was automatically retrieved, but the old server implementation lost the in-flight geometry on cancellation, so its exact cause remains unknown.

[Original eight-call evidence](evidence/game-delight-20261213/live/report.json) · [last gameplay follow-up](evidence/game-delight-20261213/live-followup/report.json) · [audited provider parameters](evidence/game-delight-20261213/live/provider-parameters.json) · [fixture evidence](evidence/game-delight-20261213/README.md).

The live harness initially reported false export mismatches from comparing optional JavaScript properties against decoded JSON. Independent comparison verified the original theatre archive differs only in intentionally omitted chat. The raw reports are retained. The rebuilt-runtime replay additionally proves the curtain reaches its exact authored endpoint before winning: [before](evidence/game-delight-20261213/clockwork-original/report.json), [after](evidence/game-delight-20261213/clockwork-rebuilt/report.json).

## Remaining acceptance gates

This is not a GA certification. Little Prince's specific geometry failure remains unresolved, and a fresh diagnostic reproduction would require separate spending authorization. The benchmark does not establish broad one-shot reliability or independently verified visual quality. Physical Android/iOS, hardware performance, and the later portable Blender release requirements remain separate gates. Software-rendered latency outliers are retained in the reports.

The separately requested [input/output control proposal](input-output-control-plan-20261213.md) is a plan. Custom Q/A/W/S/E/D action remapping is not implemented by these changes. The [ten landing-orb investigation](landing-orb-detail-plan-20261213.md) is also a separate visual proposal.
