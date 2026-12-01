# Generation reliability

An Orbsie provider response can fail in three places. The provider can stop
before sending all commands. A command can fail schema or scene validation.
A valid recipe can still fail in the modeling worker or produce a game whose
controls or objective fail runtime verification. Track these failures separately
using the generation request ID and scene revision.

## Prevent incomplete saves

1. Validate every command against the model's advertised capabilities and apply
   it to the current draft. Repair unambiguous representations before canonical
   validation, such as a misplaced policy or a missing reference to the sole
   valid output node. Preserve declared valid outputs and reject ambiguous
   graphs. Keep the saved revision available while the draft renders.
2. When sponsored DeepSeek stops without committing, gets cut off after valid
   commands, or returns a repairable scene error, offer one continuation from
   the validated draft. Include the failure code, command path and rejected
   command when they fit the request. Require a fresh model-issued commit and
   revalidate every replacement command. Charge shared inference capacity
   without consuming a second visitor prompt. Preserve provider refusals.
3. Verify object geometry and appearance using the baked revision. For games,
   check controls, an earned objective and restart using the actual runtime.
   Report any missing coverage or failed check. Keep review candidates
   provisional when they can be promoted safely after verification.
4. Use one server-owned budget per extended AI Gateway build. Allow at most
   ten calls within fifteen minutes, including a verdict-only last slot. Stop
   early on acceptance or a user decision to keep the saved version. A reopened
   build starts at its exact saved checkpoint and replays completed correction
   commands and verdicts. Verify every reconstructed revision before saving it.
   Keep the same run ID and deadline, and leave prior calls spent. A live
   review holds its phase until it finishes, is canceled, or its lease expires.
   If a replay cannot be applied, the user can resume from the saved scene
   with the calls that remain.

Extended review results are stored with their before and after bindings in the
same transaction as the phase result. Recovery checks the original owner,
model, request and saved scene. The archive holds validated scene commands and
verdict data for the run's recovery window. Subsequent Extended admissions
remove expired rows in bounded batches.

For sponsored DeepSeek builds, the relay runs browser-manifold recipes through
the same pinned Manifold evaluator before applying them to its draft. A geometry
rejection supplies the worker error and, when it fits, the rejected command to
the same single continuation. The continuation starts from the accepted draft,
and the relay checks its replacement recipe before sending it to the editor.
Preflight uses disposable worker threads with a two-second deadline per
recipe and a per-process concurrency cap. If the check is unavailable, the
browser still validates the recipe as before.

Procedural source execution, GLB export, and local storage still happen in the
browser. A failure there can still require the browser's recovery action. The
modeling-worker rejection has its own diagnostic reason and error message.

## Investigate production failures

The application correlates private provider captures with the generation
request ID and round number. The raw bytes it received before parsing are in
`public.orbsie_raw_provider_outputs`. The ordinary event log includes capture
metadata. Compare `observed_bytes` with `captured_bytes`, and check `complete`
and `truncated` before treating a capture as the whole reply. Each reply has a
2 MiB capture limit. Old captures are pruned during subsequent writes after seven
days. Access is restricted to database roles with private credentials.

To locate a capture by request ID, read metadata first.

```sql
SELECT id, source, round, format, observed_bytes, captured_bytes, complete, truncated
FROM public.orbsie_raw_provider_outputs
WHERE request_id = $1
ORDER BY created_at, round;
```

Replay the identified failure through the relay and the browser before shipping
a recovery change. Add regression cases for the original error, the corrected
reply, and a second failure. Verify that the second failure uses no further
model calls and cannot replace the saved scene. Use the
[goal benchmark workflow](goal-benchmark-workflow.md) to check the maze,
multipart object and multi-step edit with the same fixtures on each release.
