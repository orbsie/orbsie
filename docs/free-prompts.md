# Free prompts

Orbsie uses OpenRouter for sponsored generation. Leave `FREE_GENERATION_PROVIDER` unset or set it to `openrouter`, and put a funded OpenRouter inference key in the sensitive server variable `OPENROUTER_API_KEY_FREE`. Use a dedicated key with a spend cap when available. The default model for creation, edits, and authoring review is GPT-6 Astra (`openai/gpt-6-astra`) at low reasoning effort. Operators can set `ORBSIE_FREE_GENERATION_MODEL=deepseek/deepseek-v4.1-flash-1017` to use DeepSeek. An invalid provider or model setting, missing key, or failed availability check disables sponsored generation.

`GET /api/trial` returns `{enabled,remaining,limit}` and sets a signed, HTTP-only visitor cookie with `SameSite=Lax` and `Secure` on HTTPS when sponsored access is available. `POST /api/generate` accepts `provider:"free"`. The server chooses the model and key and caps the serialized project at 60,000 characters.

Free, Extended, and campaign generation have a 4,096-token output cap per call. Standard connected generation has a 10,000-token cap. Reviews default to 4,096 and support an explicit server allowance up to 8,192. `ORBSIE_GENERATION_MAX_TOKENS` can lower these limits. DeepSeek uses low reasoning effort at total output allowances up to 16,384 tokens to leave room for scene commands within the shared reasoning and response budget. [OpenRouter's measured DeepSeek example](https://openrouter.ai/blog/tutorials/reduce-token-usage-ai-agents/#step-4-set-a-reasoning-budget)

A same-prompt repair can reserve one additional shared inference unit when continuations are enabled. Set `ORBSIE_GENERATION_CONTINUATIONS=0` to disable automatic continuations for a bounded acceptance run. Users who connect OpenRouter use their own account and quota.

PostgreSQL row locks enforce 100 prompts per visitor cookie and 100 per network per UTC day. Existing counts carry over. Network identity comes from the Vercel forwarding header on Vercel. Only keyed IP hashes are stored. Missing trusted metadata blocks admission.

`FREE_PROMPTS_DAILY_LIMIT` controls a separate shared ceiling of inference units and defaults to 100. A standard free generation reserves one unit. A full authoring run reserves four units for its initial call and up to three reviews, so that ceiling covers at most 25 such runs each day. A prompt is charged when admitted. Legacy generation refunds a prompt when the provider rejects payment with HTTP 402 before streaming, and interrupted streams can still consume a prompt. The remaining count is returned in `X-Orbsie-Trial-Remaining`. Exhaustion returns HTTP 429 with `FREE_LIMIT_REACHED` before inference. Provider and database checks fail closed.

Authoring runs are bound to their admitted model. After a model change, users can start a new prompt from the committed revision.

Run deterministic checks with `npm test`. For concurrent admission, use a development database with the trial schema and run `RUN_TRIAL_DATABASE_TEST=1 node --env-file=.env.local node_modules/vitest/vitest.mjs run tests/trial-database.test.ts`. It uses synthetic bucket keys, checks that 10 of 12 parallel claims succeed, and removes its own rows. It performs no inference.
