# Live game and model acceptance

Run the live harness only against the isolated Vercel deployment approved for this eight-call batch. The app config must report direct OpenAI, `gpt-6-astra`, low reasoning, 16,384 output tokens, and disabled authoring review and generation continuations. The staging origin must match the app's origin configuration. The harness verifies config and sponsored availability before opening a creation tab.

```bash
ORBSIE_LIVE_E2E=1 TEST_URL="$ORB_STAGING_URL" \
  ORBSIE_DELIGHT_LEDGER="$ORB_NEW_ABSOLUTE_LEDGER_PATH" \
  node scripts/verify-game-delight-live.mjs "$ORB_NEW_EVIDENCE_DIRECTORY"
```

Pass `VERCEL_AUTOMATION_BYPASS_SECRET` privately in the environment for a protected deployment. The harness uses it to obtain a cookie for that origin, and omits it from the report and artifacts. Keep the ledger and evidence directory for the entire batch. The harness refuses an existing ledger. Each allowed generation slot is written and synchronized before the request proceeds, so an ambiguous transport outcome consumes a slot.

The six fresh browser contexts cover four original games, the editable model, and the owner's exact Little Prince prompt. The optional follow-ups use the existing generated scene and run only when there is an eligible lantern or grid controller. The railway campaign is outside this batch because its stages require multiple calls.

The report records app budget, expected outcomes, request IDs, phase timings, browser diagnostics, scene JSON, editor and gameplay screenshots, observed input, restart, reload, and exported archives where available. A movement probe is evidence of runtime input and observed state. Inspect and play the artifacts to score their specified objectives, art direction, and accessibility. The harness distinguishes completed generation from a verified scope, successful playback, and export fidelity.
