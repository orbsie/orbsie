# Game and model delight implementation

Active work from source `6e5fdfb0`, December 13, 2026. The owner requested completion of the pending detailed-games improvements. Direct OpenAI Astra low, 65,536 output tokens, lower operator caps and bounded compaction remain the production contract. The owner subsequently authorized eight fresh Astra-low calls: six creations and two follow-ups, each capped at16,384 output tokens with no retries, reviews or automatic continuations. These run on an isolated test deployment; production keeps65,536 and compaction. Results are pending.

| Task | Implementation and acceptance |
| --- | --- |
| D1 Baseline | Product lane captures source-bound bare game vs explicit figurine intent, playable latency and browser evidence on the prior build. |
| D2 Playable checkpoints | Core lane adds frozen checked playback, restores saved step cursor and protects recovery. Lead server resume/genre work is `1df40efe`; 187 tests pass. Signed-in journal binding is a separate integration check. |
| D3 Game systems | Bounded recipe compiler for collection/blockers, patrol/pursuit, checkpoint/inventory and switch rescue. Lead integrates canonical compile records, existing typed runtime, scopes and budgets. |
| D4 Model kits | Original editable Manifold landmarks, two material styles and normal/reduced dressing; protected corridors and measured geometry workload. Lead integrates compiler records without runtime code generation. |
| D5 Feedback | Exact gate visibility, health and pursuit transitions drive optional shared feedback; mute/reduced-motion/reset and standalone parity required. |
| D6 Review and edits | Retain independent input/restart/counterfactual proof, stale revision and selected-edit guards. Targeted regressions and final composed artifact tests required. |
| D7 Play while finishing | Same core lane; current round stays on checked revision, deliberate switch to latest, named queued scope retained. |
| D8 Distribution | Product lane prepares source-bound optimized browser, reload and disconnected ZIP evidence. Lead owns integration, source rebuild, production promotion and smoke. Physical Android/iOS and independent visual scores require actual external evidence and will not be claimed from emulation. |

The separately requested [input/output control proposal](input-output-control-plan-20261213.md) is complete as a plan (`4a927055`); its new custom action/remapping roadmap is not silently included in this release's implementation claims.
