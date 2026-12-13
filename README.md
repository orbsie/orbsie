# Orbsie

A little world, made by you. An open-source experiment in conversational 3D creation, licensed under Apache 2.0.

**App:** https://orbsie.com · **Also:** https://orbsie.app · **Vercel:** https://orbsie.vercel.app · **Source:** https://github.com/orbsie/orbsie

## Run

Requires Node.js 22 and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Next.js. `npm run build` builds both the editor and the independent player. `npm run typecheck` and `npm test` check the protocol and provider framing.

## Current release scope

OpenRouter is the only AI connection, through OAuth or an API key. Sponsored prompts also use OpenRouter. ChatGPT and Vercel AI Gateway connections are deferred. Existing worlds and exported games remain compatible. This source change has not yet been promoted to production.

The implementation includes streamed browser modeling, scoped edits, gameplay, undo/redo, local recovery, account/cloud saving, share links, standalone ZIP export, and public Orb publishing. The full GA gate remains open: real OpenRouter OAuth and recovery, quality acceptance, physical iOS/Android, representative performance, and final source/deployment verification.

See the [current readiness ledger](docs/publish-readiness-status.md) and the [proposed one-shot generation and follow-up plan](docs/one-shot-authoring-plan.md). Older evidence documents describe historical provider support and do not override the current scope.

## Cloud configuration

Copy `.env.example` to `.env.local`, fill it privately, and configure the same variables in Vercel. Never commit credentials. Supply managed Postgres `DATABASE_URL`, a random `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL`. Then run:

```sh
npm run db:migrate
```

Better Auth owns its account tables; `scripts/schema.sql` adds Orbsie project/revision/publication tables; migrations also install trial quota and Plus waitlist tables. Email/password login is implemented; optional Google provider configuration is accepted by the auth server, but its UI is not yet exposed. Production and development Neon migrations passed, and real production authentication/save/recovery checks passed.

AI keys are entered in connection settings, kept only in tab memory, and sent to the server relay for the chosen provider. Generating with your own key does not require an Orbsie account; signing in is needed to publish. Signed-out work saves locally. No remembered-key storage is implemented. Disconnect clears the tab's key. Model IDs are obtained from the OpenRouter catalog rather than invented. NDJSON generation depends on the selected model following the framing instructions and needs live testing per model.

Dedicated publishing additionally requires `VERCEL_DEPLOY_TOKEN` and `VERCEL_TEAM_ID`; these are separate from an AI Gateway key. Save the current revision to the cloud first. Published Orbs get deterministic project names, owner-scoped database records, bounded account quotas, and independent static player files. Publication, same-project republishing and signed-out share playback passed on 2026-09-27 against `orbsie.com` ([evidence](docs/evidence/publication-flagship-openrouter-gpt6-20260927/report.json)); re-verify the token's project-creation permission before a release. Play links and ZIP export do not require it.

## Deployment

```sh
vercel --prod --scope grappeggias-projects
```

The Vercel project is `orbsie`. Deployment currently uses the authenticated CLI. Automatic GitHub linkage was rejected because the Vercel account needs a GitHub Login Connection. Repository pushes work independently.

See [architecture](docs/architecture.md), [infrastructure](docs/infrastructure.md), [model recommendations](docs/model-recommendations.md), [ChatGPT decision](docs/chatgpt-integration.md), and [verification](docs/verification.md).

Historical ChatGPT/Gateway runtime code and harnesses are retained for compatibility and cleanup, not offered as active connectors. Ordinary development/build startup no longer builds the ChatGPT host bundle. New live validation remains DeepSeek-only through OpenRouter under the bounds in `prompt.md`; deterministic tests make no model calls.

Free generation requires `OPENROUTER_API_KEY_FREE`. `FREE_GENERATION_PROVIDER` may be unset or `openrouter`; an explicit retired provider fails closed. Waitlist email delivery remains post-launch work pending sender setup; saved signups remain pending meanwhile.
