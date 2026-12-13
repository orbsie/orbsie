# Orbsie subscription connection: owner registration

Status, December 13, 2026: implementation is requested. Production still uses OpenRouter; no subscription connection or inference has been verified. The owner is checking registration access in their browser. This supersedes the earlier planning-only scope, but does not make an unregistered client usable.

Open [OAuth apps](https://platform.openai.com/oauth-apps), select the owning OpenAI organization, and check whether **Register app** is available. If an Orbsie client already exists, inspect it instead of creating a duplicate. Record its public client ID, registered callback, authentication method, review status, and whether **ChatGPT plan usage** is approved separately from identity. Never send a client secret or authorization token through chat. [Registration instructions](https://developers.openai.com/siwc/request-client-id)

For a new registration, use these proposed values, subject to OpenAI's approved browser inference contract:

| Field | Value |
| --- | --- |
| Product | Orbsie |
| Website | https://orbsie.com |
| Source | https://github.com/orbsie/orbsie |
| Production callback | https://orbsie.com/auth/openai/callback |
| Capability | Sign in and ChatGPT plan use for AI requests |

The proposed callback is not implemented or registered yet. Keep the client unpublished during development. New-client tests require membership in the registering OpenAI Platform organization; ChatGPT workspace membership alone is insufficient. Register a separate staging client once the supported runtime and staging origin are confirmed.

If OAuth apps is unavailable, use the [partner interest form](https://openai.com/form/sign-in-with-chatgpt-interest/). Fill contact and legal organization details from the owner's actual account. Suggested product description:

> Orbsie is an Apache-2.0 open-source browser editor for creating editable 3D models and playable games from prompts. Authors generate, inspect and revise their own scenes, then play, export or publish them. We want eligible users to connect their own ChatGPT plan through Sign in with ChatGPT and return to their existing draft. We request both identity and plan-funded Responses access, including confirmation of supported browser origins, direct browser inference, credential renewal and model availability. Published games run independently and must never consume the author's plan on behalf of visitors.

The approval request needs answers to these implementation questions:

- Can Orbsie's browser origin obtain an approved short-lived grant and call Responses directly? What are the supported CORS, exchange, renewal and disconnect mechanisms? The public terms require user-controlled inference and local user-controlled token persistence, so the old shared hosted token vault is not the replacement.
- Is GPT-6 Astra with low reasoning available under this specific grant? The connected account's model inventory must establish the actual ID and settings.
- What supported output control can replace `max_output_tokens`, which the current plan preview rejects? The requested 32,768-token setting cannot be represented as an enforced provider ceiling on that preview. Compaction and bounded continuation must operate on its actual supported completion signals.

Sources: [plan quickstart](https://developers.openai.com/siwc/quickstart), [runtime and credential terms](https://openai.com/policies/sign-in-with-chatgpt-terms/), [preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). The public open-source dynamic registration flow requires a loopback listener and local credential files; it does not establish a browser-only HTTPS callback for the hosted app. [Open-source sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)

The existing [implementation and acceptance plan](openai-subscription-plan-20261213.md) remains the engineering reference. No intake, publication, token exchange, or model request has been submitted by this registration preparation.
