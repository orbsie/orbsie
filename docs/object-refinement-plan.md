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

**Extended builds** with a supported linked connection allow up to ten calls
in fifteen minutes. After reopening the saved scene and reconnecting the
original model, **Resume build** spends only the calls left on that run.
Orbsie rebuilds the preview from completed passes and verifies the reconstructed
scene before saving it. An accepted verdict can be recovered without a new
model call. Already admitted calls stay spent.

With background refinement enabled, OpenRouter can start the first review of
a confirmed saved scene after the editor closes. Later passes run in separate
invocations from the candidate saved by the preceding pass. Redelivery uses the same
fifteen-minute and ten-call budget. The editor can restore a finished review
without sending the provider key. For a game with declared checks, each
candidate is tested with the same fixed-step runtime. Accepted gameplay
evidence is tied to the saved revision and the exact mesh bounds used by the
simulation.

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

Extended builds compare the authored scene produced by a proposed correction
with the current candidate and earlier archived candidates. The comparison
ignores project and recipe revision numbers, conversation messages, and
derived mesh caches. A repeated candidate ends the run and leaves the last
saved scene available with the unresolved review finding. The same check
applies in the editor and after a background handoff.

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

## Blender capability roadmap

Give DeepSeek a versioned modeling API that describes the editable scene and
the operations supported by its current tools. Blender's data-block model is
the reference for persistent objects, shared geometry, materials, collections,
and animation. Each operation takes explicit IDs and a base revision so it can
run in the browser or headless Blender. [Blender Python API quickstart](https://docs.blender.org/api/current/info_quickstart.html)

1. **Scene and data-block editing.** Add typed queries and atomic edit batches
   over collections, meshes, curves, material slots, cameras, lights, and
   animation. Support linked instances, independent copies, named selections,
   parenting, anchors, local and world transforms, and stable IDs across
   follow-ups. Reference reusable components by version and expose only the
   parameters intended for an edit.
2. **Mesh, curve, and surface operations.** Start with spline sweeps, lofts,
   extrude, inset, bridge, weld, and selected bevels. Add symmetry,
   subdivision, shell, Boolean, and array as reorderable modifiers. Add bounded
   remesh, sculpt masks, smoothing, and decimation after topology IDs and
   selection validation are stable. Let each operation target named face or
   edge groups, attributes, or an explicit selection query.
3. **Reusable procedural graphs.** Introduce typed inputs, named sockets,
   attributes, field evaluation, repeat and scatter, and linked instances.
   Version reusable groups and let one graph serve as an editable asset or
   drive many scene objects. Keep evaluation limits on nodes, iterations,
   instances, vertices, and time. Begin with a small compatible graph surface
   and advertise backend support per operation. [Geometry Nodes manual](https://docs.blender.org/manual/en/latest/modeling/geometry_nodes/introduction.html)
4. **Look development and motion.** Add UV unwrap and named projections,
   per-slot PBR settings, graph-based materials, texture bake, and color-space
   controls. Add keyframes, constraints, skeletal animation, and bounded baked
   simulations incrementally. Track animation and collision capabilities
   separately for Blender exports and the interactive Orbsie runtime.
5. **Evaluation, preview, and export.** Start with a responsive browser
   preview. Send expensive supported jobs through the isolated headless Blender
   executor. Return progress only when a stage produces a result, plus
   dimensions, topology, fit, surface assignments, and multi-angle previews
   tied to the evaluated revision. Save editable `.blend` projects and baked
   GLB through the same artifact interface. Report unsupported export features
   before baking them where possible. [Blender background rendering](https://docs.blender.org/manual/en/latest/advanced/command_line/render.html) · [Blender glTF export](https://docs.blender.org/manual/en/latest/addons/import_export/scene_gltf2.html)

Give the agent discovery, bounded transaction, inspection, and preview tools.
The discovery result supplies exact argument schemas and limits for relevant
operations. Transactions run validated data-only operations and report the
affected IDs. A failure rolls back the batch, while accepted stages remain
editable and visible during later work. Constrain the Blender executor to
isolated files, approved assets, and explicit CPU, memory, and duration limits.

Track parity per capability as **editable**, **bakeable**, or **unavailable**
for the browser, Blender, and export. Use the same scene fixtures on both
backends and compare measured geometry and rendered views within documented
tolerances. The [offline Blender runner](agent-blender-runtime.md#per-part-transform-keyframes)
supports editable per-part transform curves in `.blend` and a static first
pose in GLB. Orbsie gameplay motion has its own runtime behavior and export
path. The first release should prove a curved multi-part object with
deliberate clearance, a procedural environment reused at multiple scales, and
an animated game asset with materials and collision. Each fixture must accept a
follow-up edit on one part, preserve the surrounding scene, reopen correctly,
and stay within the existing model-call and runtime budgets.
