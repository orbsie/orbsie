# Automatic generation diagnostics

Orbsie sends a diagnostic report after a failed generation. The report includes the request and run IDs, a world session token when available, phase timings, bounded counters, and recognized error codes. Prompt text, scene content, provider output, keys, full URLs, and error messages stay out of the report. Successful builds, Stop actions, and runs replaced by a newer operation do not send reports.

Sending runs independently of generation. A failed delivery stays in the browser's outbox for another app load, up to 20 reports and 14 days from the start of each run. The first load after the update also checks recent failure records saved by earlier versions. Those records can be retrieved by request or run ID when they lack a session reference. The manual diagnostics download remains available.

Apply [generation-diagnostics-schema.sql](../scripts/generation-diagnostics-schema.sql) before releasing the client. It is also part of the standard migration for fresh databases. The write endpoint uses Orbsie's configured origin and signed visitor cookie. It limits reports to 12 per visitor and 40 per network in 24 hours, with shared limits of 2,000 per 24 hours and 8,000 retained records. Each run ID can create one record. Stored network and visitor identities are HMACs. Records expire 14 days after receipt and are removed on the next accepted payload processing.

Use the read-only script with the approved database connection provided privately through the environment. Pass the exact Orbsie link, its session token, or a request or run UUID. The script returns up to 20 reports for the selector and excludes expired entries and rate-limiting identities.

```bash
node scripts/download-generation-diagnostics.mjs --session "$ORB_SESSION_URL"
node scripts/download-generation-diagnostics.mjs --request "$ORB_REQUEST_ID"
node scripts/download-generation-diagnostics.mjs --run "$ORB_RUN_ID"
```
