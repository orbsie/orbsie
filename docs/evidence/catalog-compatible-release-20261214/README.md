# Compatible catalog app release

Source `cbee60f94a5f25a972860f3510e9bdc65418e37b`, deployment `dpl_4eiN4chma93uPEpKusYFUuv5jNnH`, protected candidate `https://orbsie-9w0musw6u-grappeggias-projects.vercel.app`, promoted to `https://orbsie.com`.

The optimized production build passed. Offline reconstruction passed for 229 source files with zero network installs. Config reports direct OpenAI Astra low, 65,536 output tokens, compaction enabled and 3 bounded catalog lookup rounds.

The free-access browser fixture passed all five cases locally and on the hosted candidate: submitted prompt resumes exactly once, a selected edit retains its object and project IDs, cancellation keeps the draft, exhausted allowance prevents sending, and campaign requests preserve the draft. All API generation responses were intercepted fixtures. Zero provider calls were made.

The first local run reached the fixture's five-second expectation timeout before the selected follow-up request appeared. An instrumented rerun and the hosted run passed unchanged. This isolated timeout is retained in the release notes; it does not establish a product regression or its cause. No application fix or retry of a real provider request was made.

Compatibility probes sent empty bodies and obsolete first-party headers, so none could produce inference. Build/review endpoints returned 409 `EDITOR_UPDATE_REQUIRED` with `no-store`. Campaign rejects the malformed body with 400 before its action-specific compatibility guard; valid obsolete campaign starts/generation have separate unit coverage. The initial local report incorrectly expected 409 for that malformed campaign and is retained as `local-old-editor-initial.json`. The final hosted probe uses the correct expected status.

The production-configured candidate intentionally rejects requests whose Origin is the preview domain. `candidate-origin-rejection.json` records 403 responses; the compatibility probe uses the configured `https://orbsie.com` Origin. This check must not be mistaken for a successful live generation from an isolated preview. A future authorized live deployment must have an appropriate same-origin configuration before any paid validation.
