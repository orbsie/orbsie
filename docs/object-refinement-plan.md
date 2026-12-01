# Multi-step object refinement

A single prompt should produce an editable object that becomes more
recognizable and more precise as Orbsie works. Show the first usable form
quickly. Keep that form available while later passes improve it, and explain
which improvements the user can see.

Automatic refinement connects construction, inspection, and a bounded repair
loop for supported connections. A generated-object correction stays in
preview until review accepts the rendered revision. Orbsie can build two
independent parts concurrently, reports measurements from exact baked meshes,
and keeps stable recipe node IDs available to follow-up prompts. Vision-capable
connections can receive four-angle review images.

**Extended builds** with an AI Gateway connection allow up to ten calls in
fifteen minutes. After reopening the saved scene and reconnecting the
original model, **Resume build** spends only the calls left on that run.
Orbsie rebuilds the preview from completed passes and verifies the reconstructed
scene before saving it. An accepted verdict can be recovered without a new
model call. Already admitted calls stay spent.

## One coordinator and five roles

| Step | Role | Output |
| --- | --- | --- |
| Plan | Designer | Identify the object, main silhouette, expected parts and relationships, scale, finish, and the few criteria that distinguish a good result. Give parts stable IDs and expose artistically important assumptions as editable parameters. |
| Block out | Builder | Create silhouettes, anchors, and coarse forms using the existing typed modeling commands. Prepare independent parts concurrently in a bounded worker queue. Assemble dependent parts only after their anchors are ready. |
| Inspect | Inspector | Report dimensions, clearances, resting contacts, disconnected pieces, intersections, and assignable material regions. Capture matching front, side, top, and three-quarter views after the exact revision renders. |
| Refine | Finisher | Patch named recipe nodes to address specific defects in order of impact. Preserve the accepted proportions, transforms, material assignments, and unrelated parts. Compare the candidate with the previous version after it bakes. |
| Verify and save | Coordinator | Check the repaired criteria again, preserve passing requirements, save the strongest accepted version, and expose remaining limitations where specific requirements are unresolved. |

The coordinator owns the sequence and budgets. Roles share a compact part
list and evidence, with model calls at decision points. Geometry workers,
structural inspection, render captures, and progress updates run locally
where supported. A single DeepSeek request can produce the initial plan and
blockout. A later bounded request can select and apply the highest-impact
repairs. Vision-capable connections receive the rendered review views.
DeepSeek can use the measured geometry, per-part evidence, and projected
silhouette summaries.

## Show construction as it happens

Let the object grow in place. Start with a visible outline or set of coarse
parts. Refine each part in place as its verified mesh is ready. Use a brief
highlight for the part currently changing, with a reduced-motion equivalent
that switches directly to the new version. Keep orbit, zoom, and part
selection available throughout.

Use a compact activity feed alongside the canvas. Each event must follow a
real state change. For example, show “Shaping the handle” after starting the
geometry job, “Handle attached” after the renderer draws the verified part,
and “Opening widened from 18 to 23 mm” after inspection measures the change.
Use a neutral status while a provider is responding. When an accepted version
exists, show **Use this version**. **Stop** cancels outstanding work and keeps
the last accepted version. A follow-up can target a named part or ask for a
specific further refinement without repeating the original prompt.

## Keep revisions dependable

- Bind each review to the exact project revision, entity, and baked mesh
  hashes shown on screen. Discard a review if the user edits that object or
  starts a newer run.
- Stage repairs against the accepted recipe. Promote a repair after the
  browser builds it, the renderer draws it, and the relevant checks pass.
  Keep the accepted version available across reload, Stop, and provider
  interruption. Final exports use the accepted revision.
- Use separate criteria for silhouettes, requested dimensions, fit, and
  materials. Compare those criteria before and after each repair. Keep
  uncertain observations labeled and respect intentionally detached parts
  and openings.
- Start with one automatic repair pass and allow a second when evidence
  identifies remaining material improvements and the run has budget.
  Reuse the existing inference ledger. Stop when checks pass, a patch
  repeats a failed approach, observed quality stops improving, or the run
  exhausts its allowance.

## Build and verify

1. Add the object plan and part-level progress events to the existing
   construction stream. Verify that two independently built parts assemble
   correctly and their activity entries match the actual draw order.
2. Extend revision-bound inspection with model-space dimensions, connected
   components, part clearances, and projected silhouettes. Use the existing
   four-view capture and keep text-only review usable.
3. Enable one opt-in repair pass with a candidate preview and rollback.
   Benchmark a hard-surface enclosure with moving clearance, an organic form
   with a distinctive silhouette, and a multi-part assembly with intentional
   separation. Use fixtures for errors, cancellation, stale reviews, budget
   exhaustion, and reload. Use DeepSeek for live validation.
4. Roll out after the benchmark shows a measurable improvement from the
   first usable form, verified exports remain editable, the preview stays
   responsive, and the run stays within its token, time, and draw budgets.
   Compare the initial and final versions side by side for each benchmark.
