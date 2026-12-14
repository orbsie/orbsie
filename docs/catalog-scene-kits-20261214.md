# Catalog scene kits and hero review

The twelve guides pair exact reviewed catalog models with a starting layout, a coherent palette, lighting advice and one working prefab schema. The guides reference 51 distinct catalog IDs and their pinned GLB digests. Both lists use the locally reviewed admission inventory as their source. The availability check limits results to assets that can be used from the current catalog snapshot.

| Scene kit | Starting scene | First behavior to verify |
| --- | --- | --- |
| Lantern garden planet | A keeper carrying a lantern and a separate post lamp beside a flower path on a small sphere | Reach the switch, toggle the light both ways and restart in darkness. The storybook fixture also checks grounded orbit and the moving attachment. |
| Forest lookout trail | Two grassy shelves with a rope bridge between them, with a lookout behind the bridge | Cross the walkable span and collect the blue flag once. |
| Village farm and mill | Crop rows, a waterwheel, a yard and a route that leaves the pumpkin reachable | Collect the pumpkin once while keeping the route open. |
| Cozy diner counter | A refrigerator-to-counter aisle with a serving pass and a plated meal | Reach the served meal and increment the score once. |
| Lantern-lit haunted ruins | A flagstone approach through a free-standing arch toward the crypt and lamp | Traverse the arch and verify both visible light changes from the stone lever. |
| Cave gate expedition | One straight corridor, a rock arch and a separate barred shutter | Raise the shutter with its control, walk through the opening, and verify the closed obstruction. |
| Lunar exploration outpost | A landing apron, a habitat gate and a rover parked beside the approach | Move the separately authored airlock panel clear of the passage in response to the control. |
| City rail terminal | A short straight tram route beside a separated boarding platform | Observe the scripted tram reach both endpoints while the avatar remains on the platform. |
| Factory inspection workshop | A processing cabinet, a distinct safe standing area, a gear and an amber beacon | Switch the beacon and observe the light change on nearby surfaces. |
| Underwater creature garden | An open seabed with a central reef and a visible fish loop | Keep the blue tang above the seabed through the authored path and replay it in the export. |
| Coastal harbor lights | A timber deck, a moored ship and a sheltered lamp over the handoff point | Reach the switch and observe both light states on the wharf. |
| Arcade hedge maze | One walkable route, one dead end and a star, framed by an arcade cabinet | Verify walls block shortcuts and collection and restart behave as intended. |

## Using a guide in authoring

Use the kit as art direction and a starting layout. Begin with the shortest playable route, place collision independently where bridges, stairs or portal frames have openings, and attach behaviors to authored scene entities. Choose source clips separately from route or player movement. A source clip name describes the motion in the GLB. Interactions, seats, driving, swim controls and collision semantics come from the authored scene.

`findCatalogSceneKits` returns at most three compact descriptors. Pass the capability-filtered IDs from the pinned run snapshot and a digest map for exact identity checks. A kit needs all required models and drops unavailable optional dressing. Each result provides exact role IDs and digests, authored roles, layout, visual direction, prefab templates and acceptance guidance. `getCatalogSceneKit` retrieves the full guide by its stable key.

```ts
const availableAssetDigests = new Map(
  usableAssets.map(({ id, sha256 }) => [id, sha256]),
);
const suggestions = findCatalogSceneKits({
  query: "storybook planet with a night lantern",
  limit: 2,
  availableAssetIds: new Set(availableAssetDigests.keys()),
  availableAssetDigests,
});
```

Place the roles in the scene and resolve each binding with actual entity IDs before emitting `bind_interaction_prefab`. Positions in sliding-door and patrol templates are relative to the guide origin. Pass the composition origin to `catalogSceneKitBindings` to translate those positions. A second composition of the same kit needs fresh prefab IDs.

The storybook pilot uses the pinned archer and authored lantern meshes. It has a saved [fixture project](evidence/storybook-catalog-pilot-20261214/fixture-project.json) and a [browser report](evidence/storybook-catalog-pilot-20261214/report.json) covering editor WebGL, offline WebGL with emulated touch, and offline Canvas2D with emulated touch. The other eleven kits have exact reviewed source roles and schema-validated recipes. Their assembled scenes still need editor, save and reload, mobile and disconnected export checks.

## Hero review ledger

The independent close-up review approved 50 of 62 distinct candidates for their stated focal roles. Each review included two 480 × 360 close views using the production catalog loaders and the original three-view admission sheet. The 17 animated models also showed two poses from a named source clip. The browser reports record zero render errors and zero external requests. [Independent review and machine-readable decisions](catalog-kits-and-hero-review-20261214.md)

The ledger records each model’s inspection focus, exact GLB and source archive digests, measured triangles and texture count, original admission evidence and close-up evidence index. The 12 held models retain their existing catalog roles. A future detail family can use one semantic ID and track exact resolution variants separately. [Catalog module](../src/lib/catalog-scene-kits.ts)

Focal approval covers shape, material readability and model identity in the inspected views. Device-specific detail profiles, composed lighting and scale, and gameplay-camera acceptance still need validation. [Catalog quality and reference plan](catalog-quality-plan-20261214.md)
