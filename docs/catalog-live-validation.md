# Catalog live validation

This harness is for a newly authorized run on a protected, isolated Vercel deployment. The four reserved slots are Maze creation, Little Prince creation, Maze follow-up, and Little Prince follow-up. The Maze prompts and Prince follow-up come from `quality-benchmark-v1.json`. The Prince creation uses the retained historical prompt verbatim, including its spelling. Each journey starts in a separate empty anonymous world. A follow-up uses its own exact saved revision and skips an unusable baseline.

## Candidate configuration

The isolated environment uses sponsored direct OpenAI `gpt-6-astra` with low reasoning effort. Set `FREE_GENERATION_PROVIDER=openai`, `ORBSIE_FREE_GENERATION_MODEL=gpt-6-astra`, `ORBSIE_GENERATION_MAX_TOKENS=16384`, `ORBSIE_GENERATION_CONTINUATIONS=0`, `ORBSIE_CATALOG_LOOKUP_ROUNDS=3`, and `ORBSIE_AUTHORING_PLAN=1`. The plan supplies a keyboard trace for the authored Maze win. Keep review, durable review, and authoring checkpoints disabled. Confirm the protected deployment uses the intended commit and release before writing the authorization artifact. It needs sponsored capacity for four initial calls and up to twelve catalog lookup calls.

The runner checks the effective config, exact SHA-256 of the served `/player/source.json`, and exact release version, release digest, and catalog entries. It checks the release again before every submission. Set the optional Vercel bypass secret locally only when required by the protected deployment. Keep the authorization, ledger, and evidence directory private.

## Authorization artifact

The release owner writes one private JSON file after the owner grants this run. Include these fields with values for the exact deployment.

| Field                                    | Required value                                                                                                                |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                          | `orbsie.catalog-live-authorization/v1`                                                                                        |
| `authorizationId`                        | Fresh UUID                                                                                                                    |
| `deploymentOrigin`                       | Exact isolated `https://…vercel.app` origin, without trailing slash                                                           |
| `sourceCommit`                           | Full 40-character Git SHA of the deployed candidate                                                                           |
| `playerSourceSha256`                     | Full SHA-256 of the deployed `/player/source.json` bytes                                                                      |
| `catalogVersion`, `catalogReleaseSha256` | Exact catalog version and manifest digest reported by catalog search                                                          |
| `catalogPins`                            | One to twelve unique `{ "id": "…", "sha256": "…" }` entries from the exact release                                            |
| `slots`                                  | `["maze-create","prince-create","maze-edit","prince-edit"]`                                                                   |
| `caps`                                   | `{"browserRequests":4,"providerRequests":16,"providerRequestsPerSlot":4,"catalogLookupRounds":3,"generationMaxTokens":16384}` |
| `ledgerPath`                             | Canonical absolute path in a private directory, with a filename that does not yet exist                                       |
| `expiresAt`                              | Future ISO timestamp within 24 hours                                                                                          |

Run from the reviewed checkout after authorization.

```sh
ORBSIE_CATALOG_LIVE_E2E=1 \
TEST_URL="$ISOLATED_DEPLOYMENT_URL_WITH_TRAILING_SLASH" \
ORBSIE_CATALOG_LIVE_LEDGER="$NEW_ABSOLUTE_LEDGER" \
ORBSIE_CATALOG_LIVE_AUTHORIZATION="$ABSOLUTE_AUTHORIZATION_JSON" \
node scripts/verify-catalog-live.mjs "$NEW_EVIDENCE_DIRECTORY"
```

The browser must send the current editor and catalog protocol headers for the exact prompt and expected world. Every accepted POST reserves and flushes four provider calls before forwarding. Each slot can reserve once. Unexpected generation or review traffic halts the run. A timed-out request retains all four reserved calls and its browser context closes. A normal editor-generated follow-up image is allowed when it is bounded and belongs to the exact saved revision. The request ledger is exclusive. Use it to account for the batch even if the evidence process is interrupted.

## Evidence and accounting

The report records request IDs and timings, saved scene revisions and hashes, reload equality, editor and standalone playback, and exact license, catalog variant and generated model bytes from each ZIP. An export without an approved catalog model leaves catalog acceptance incomplete. The standalone player loads the extracted ZIP over loopback with external and API requests blocked.

The Maze witness drives the authored win trace with actual keyboard input, observes three or more unique collections, checks a playable restart, and observes a loss and another restart in the editor. The Prince witness samples radial position and local up through a continuous orbit, then measures two click-triggered lamp transitions in a fixed screen patch near the emitter. A missing keyboard route, offscreen switch, or ambiguous render response leaves acceptance incomplete. Review the screenshots and scene against the benchmark appearance and scoped-edit rubric. Browser evidence represents the headless Chromium environment.

Pending provider rounds stay charged at the full reservation. Retrieve exact request IDs and provider attempt events from the private server evidence after the run. Supply a sanitized reconciliation file with `schemaVersion: "orbsie.catalog-live-accounting/v1"`, the report's `authorizationId` and `sourceCommit`, and a `requests` array. Each included record gives `requestId`, `provider: "openai"`, `model: "gpt-6-astra"`, `reasoningEffort: "low"`, and the complete `attempts` list. Each attempt gives one-based `round`, `kind` of `initial` for round one or `catalog-lookup` for subsequent rounds, the effective `maxOutputTokens`, and `outputTokens` when measured. Omit requests with incomplete attempt evidence so their accounting remains unverified.

```sh
node scripts/verify-catalog-live.mjs --accounting \
  "$EVIDENCE_DIRECTORY/report.json" "$SANITIZED_ATTEMPTS_JSON" "$NEW_REPORT_JSON"
```

Reconciliation runs offline. Its verified count requires a complete matching record for every admitted browser request. The original ledger always retains the full reserved total. Running the fixture tests uses local data and performs zero provider calls.
