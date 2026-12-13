# Astra low release — December 13, 2026

Astra low is live at https://orbsie.com. Latest source `11493794`, deployment `dpl_EunmE5Y6VojxFkCgC5rmtVezfibo`. The initial live acceptance used source `f8f72600` on `dpl_FSmrbmkf9RttYgH2CNBdTMS7STcy`; the follow-up clarified test-plan instructions and the connection message. Sponsored prompts and new OpenRouter connections default to Astra; explicit existing choices are preserved. ChatGPT/Gateway inference remains disabled. Production smoke and exact runtime, worker and material bytes passed.

## Live attempts and retained replay

1. [DeepSeek attempt](live-deepseek/report.json): one 4,096-output-token call, no retries, review or continuations. Output limit reached before a usable scene. Do not omit this failure from the denominator.
2. [Astra low attempt](live-astra/report.json): the owner explicitly authorized the remaining call with Astra low, same output cap and zero retries. Request `c8c676ea-e5de-4f85-b0c2-175746ec7fd3` produced a 22-entity Clockwork Courier game in 30.7 seconds. Real keyboard play blocked the shortcut, collected the key, won with five points, restarted at zero, reloaded and repeated. Automatic verification reported incomplete coverage. The protected acceptance deployment returned HTTP 302 for credential-free material requests, so this original run failed at export.
3. [Public retained-response replay](astra-public-replay/report.json): the exact captured response was served by a browser fixture on public production, with generation/review network calls blocked. All three real material packages returned HTTP 200 with exact size/checksum; the saved scene survived reload and ZIP export. Both editor and disconnected ZIP blocked the shortcut, won at five and restarted at zero. The ZIP made zero external requests. This is retained model output tested with **zero additional inference**, not a second live creation or live follow-up. [Offline game](astra-public-replay/world.zip).

Both paid calls are consumed. No further inference is authorized by this milestone. The protected export failure does not require weakening the product's credential-free asset fetching.

## Other verification

[Astra defaults](astra-default-browser/report.json) cover synthetic OAuth, draft preservation, automatic Quality/Astra selection even behind other catalog models, explicit Luna/DeepSeek choice preservation, and fail-closed selection when Astra is absent. These are fixtures, not live OAuth consent. The existing one-shot integration suite passed 3,369 tests before the model-default update; the update passed 397 affected tests and an optimized build. [Validation summary](astra-validation.json), [public smoke](production-astra/report.json), [public configuration/materials](production-astra/config-materials.json).

This proves one live generated game's basic mechanics and retained export, not a general one-shot success rate, visual craftsmanship or GA readiness. Broader live benchmarks, fresh follow-ups, physical devices, performance, final publication/recovery and operational release gates remain in the [implementation status](../../one-shot-authoring-status.md).

## Verification diagnosis

[Exact-artifact replay](astra-verification-diagnosis.json) confirmed that the verifier correctly rejected the generated test plan. Collecting the key hides the brass gate, so the planned `key → gate → dock` route stops when its gate target disappears. The permanent low wall also cannot satisfy a required passage check that expects it to open or move. The unchanged artifact passes independent explicit keyboard input, 180 neutral frames without a win, reset/replay, and a `key → dock` route checking the actual dynamic brass gate. The original incorrect permanent-wall assertion stays failed. Generation instructions now explicitly distinguish visible route targets and dynamic passage witnesses. No paid call was added to test that clarification.

The clarified instructions passed 174 prompt/envelope checks and an optimized build; the retained real-game regression passed independently. Reproduce it with `npx vitest run tests/retained-astra-game.test.ts`. Repeat the zero-inference public export check with `node docs/evidence/oneshot-integration-20261213/astra-public-replay/replay.mjs NEW_OUTPUT_DIRECTORY`.

[Final public release smoke](production-astra-final/report.json) and [persisted default/configuration](production-astra-final/config.json). Both scoped paid calls remain consumed.
