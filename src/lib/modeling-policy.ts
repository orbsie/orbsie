import { overlappingTrunkCanopyUnionCommand } from "./browser-modeling-recipe-examples";
import { browserModelRecipeLimits } from "./browser-modeling";
import { assemblyFitInstructions } from "./assembly-fit";
import type { ModelCommand } from "./protocol";

const overlappingTrunkCanopyUnionExample = JSON.stringify(
  overlappingTrunkCanopyUnionCommand,
);

export const sceneAnchorInstructions = `For precise attachment, define stable named points on existing entities or groups with {type:"set_anchor",id:"piece",anchor:{name:"mount",position:[0,0.5,0]}}. Positions are local meters before the node's scale and rotation, with each coordinate between -100 and 100. Use up to 16 points per node with unique, case-sensitive names. Then emit {type:"align_anchors",source:{id:"piece",name:"mount"},target:{id:"frame",name:"socket"}} after both points exist. It moves the source once, preserving its rotation, scale and parent. A moving group carries its descendants, so aim at a target outside that group. The target stays fixed. Saved points are in the project snapshot and can be reused in follow-up edits. Use remove_anchor with id and name when a point is obsolete.`;

export const sceneCopyInstructions = `For repeated objects, finish the source first and use {type:"duplicate_entity",sourceId:"beam",id:"beam-east",label:"East beam",position:[4,0,0],linked:true}. Each copy has its own position, surface assignments, anchors, and game identity. Its optional rotation, scale and parentId inherit from the copied object. Linked copies refer to a shared geometrySourceId in the scene snapshot. Changing the source's geometry or whole color changes its linked copies. Use linked:false for an independent copy. Use make_instance_unique with the object's id before changing only that member of a linked set. It preserves the geometry and the placement and can detach the source as well. Use set_geometry on the shared source only when the change is intended for the whole set. Detach a source before removing it if any copies still depend on it.`;

export const localModelingInstructions = `When localModeling is true, use kind generated with a typed local Blender job for genuinely new shapes that benefit from custom meshes, extrusions, lathes or modifiers. Mix useful catalog, procedural and generated geometry; new-only still forbids catalog reuse. Reserve the entity first without geometry, optionally provide a procedural coarse preview, then send one refined generated job. Do not repeat the same Blender job for coarse and refined stages. Never supply the model metadata field: the trusted local executor creates it. Jobs use Y-up coordinates, radians for XYZ rotation, positive scale, and hex colors. Extrude profile points [x,y] along Z using depth; lathe profile points [radius,height] around Y. Primitive box/sphere/cylinder/cone have size/diameter 2 before scaling. Set collision platform only for a generated walkable platform; otherwise use none. Use bounded, low-complexity jobs. No Python, URLs or files. Preserve stable entity IDs on edits. Use set_material for a recolor without rebuilding the mesh.`;

export const browserModelingInstructions = `When browserModeling is true, use kind generated with a browser-manifold recipe shaped as {backend:"browser-manifold",recipe:{version:1,revision,output,nodes}} for genuinely new shapes. Prefer structured browser-manifold recipes; for an unusual shape that needs deterministic procedural construction, you may instead use {backend:"browser-procedural",source:{version:1,language:"quickjs",seed,code}} where code is a bounded expression returning one complete versioned recipe. The browser builder supports only centered box(size), sphere(radius, segments), cylinder(radius, depth, axis x/y/z), revolve(profile, segments), extrude(profile, depth), bounded closed triangle mesh(vertices, triangles), capped open tube(path, radius, segments), variable-profile sweep(path, profiles, interpolation, section, widthDirection), loft(sections), transform(input, position, rotation, scale), mirror(input, normal), linear-array(input, count, offset), path-array(input, path, count, closed, orientation), instances(input, transforms), compose(inputs), twist(input, angle), taper(input, bottomScale, topScale), vary(input, seed, amplitude), and boolean union/subtract/intersect nodes. For compound parts that overlap, use boolean union so surfaces merge; compose, linear-array, path-array, and instances only accept separated solids. The kernel rejects touching or overlapping copies, so give contacting parts a real overlap before boolean union. Keep each command as one complete compact NDJSON line: close the recipe, then job and geometry, then the command-level assetPolicy and final command brace before the newline; never pretty-print a command across records. This complete schema-valid set_geometry command uses a generic reserved ID and shows the placement: ${overlappingTrunkCanopyUnionExample}. Deformations rebuild the solid through bounded mesh validation, so keep deformed inputs within ${browserModelRecipeLimits.maxMeshRecipeVertices} vertices and ${browserModelRecipeLimits.maxMeshRecipeTriangles} triangles. Twist rotates each Y slice by angle*t about the input's vertical axis at its XZ center, with angle in radians within ±π/2 and unchanged Y extents. Taper linearly scales XZ from bottomScale at the bottom to topScale at the top, both within [${browserModelRecipeLimits.minDeformationScale}, ${browserModelRecipeLimits.maxDeformationScale}], leaving Y unchanged. Vary scales slices radially about the XZ center with a seeded coherent profile: integer seed 0–${browserModelRecipeLimits.maxVarySeed} and amplitude in (0, ${browserModelRecipeLimits.maxVaryAmplitude}]; identical recipe and seed reproduce identical geometry and different seeds produce a different silhouette. Mesh nodes use 4–${browserModelRecipeLimits.maxMeshVertices} finite Y-up vertices within ±${browserModelRecipeLimits.maxCoordinateMeters} meters and 4–${browserModelRecipeLimits.maxMeshTriangles} triangles; they must form one connected, positively oriented closed shell with no duplicate, unused, degenerate, overlapping, or self-intersecting triangles. Mesh validation is bounded and fail-closed; use separate graph nodes for compound solids. Tube paths use 2–${browserModelRecipeLimits.maxTubePathPoints} unique Float32-normalized Y-up points within ±${browserModelRecipeLimits.maxCoordinateMeters} meters, radius greater than ${browserModelRecipeLimits.minTubeRadius} and at most ${browserModelRecipeLimits.maxTubeRadius} meters, and 3–${browserModelRecipeLimits.maxTubeSegments} radial segments (default ${browserModelRecipeLimits.defaultTubeSegments}). Tubes are open polylines with flat caps; reject closed loops, repeated endpoints, variable radius, twist, and custom profiles. Reject ambiguous reversals, degenerate segments, self-overlap, and generated vertices outside ±${browserModelRecipeLimits.maxCoordinateMeters} meters. Mirror normals must be nonzero and define a plane through the origin. Linear arrays use 2–${browserModelRecipeLimits.maxCopyCount} copies with a nonzero per-copy offset. A path-array spaces 2–${browserModelRecipeLimits.maxCopyCount} copies by distance along 2–${browserModelRecipeLimits.maxArrayPathPoints} Y-up polyline points. Open paths include both ends. For a loop, set closed:true and supply at least three points without repeating the first. Optional orientation is fixed by default, heading to turn the part’s +Z axis with the route while upright, or tangent to also follow slopes. Vertical spans keep the original heading. Space copies farther apart than the part’s extent. Instances use 1–${browserModelRecipeLimits.maxCopyCount} explicit positive-scale XYZ transforms. These operations bake copies into one geometry output; they do not provide scene parenting, separate entity IDs, or GPU instancing. Revolve profiles use [radius,height] points with nonnegative radius and a full 360-degree sweep around Y, preserving the explicit heights without automatic centering; segments default to 32 (maximum ${browserModelRecipeLimits.maxSegments}). Extrude profiles use [x,y] points along Z, centered from -depth/2 to +depth/2. Both profiles are simple closed polygons with 3–64 distinct points and implicit closing edges; do not repeat the first point, request holes, or request a partial sweep. Keep recipes within ${browserModelRecipeLimits.maxNodes} nodes, depth ${browserModelRecipeLimits.maxDepth}, ${browserModelRecipeLimits.maxExpandedLeaves} expanded geometry leaves, segments ${browserModelRecipeLimits.maxSegments}, and the evaluator's 100,000-triangle and 8 MiB intermediate mesh limits; the baked GLB must stay within 2 MiB. Dimensions and positions are meters in a Y-up world; rotations are radians using XYZ order; scale is positive. Reserve the entity first without geometry, then send one refined browser job; do not send a coarse browser job. Never supply model metadata: the trusted browser builder creates it. Every node ID must be unique. recipe.output must exactly match an existing node ID; Connect every part meant to appear through the output node’s input, inputs, or operands. Omit unused draft nodes. Node IDs are separate from the scene entity ID. For one-node extrusion, use output:"mesh" and nodes:[{id:"mesh",kind:"extrude",profile:[[-1,-1],[1,-1],[0,1]],depth:1}]. Preserve editable recipe revisions and stable node/entity IDs on edits. Follow new-only rules. Do not pair this backend with Blender, and do not claim support for partial sweeps, external scripts, URLs, or external assets.`;

const editableBlockInstructions = `Use editableModelingBlocks as source examples for the shared recipe graph. Copy only relevant nodes, then adapt their stable IDs, dimensions, repeats, and attachment points. The examples provide starting geometry even when the request calls for a new original object. For a variable-profile sweep use kind "sweep", path with 2–${browserModelRecipeLimits.maxSweepPathPoints} distinct Y-up points, and an equal-length profiles array of positive [width,depth] pairs in meters. Path is the centerline, and each pair specifies full dimensions. A plain sweep is a polyline with rectangular sections. For a smooth bend set interpolation:{kind:"catmull-rom",samplesPerSpan:6}. Use 2–8 samples per span and at most ${browserModelRecipeLimits.maxSweepPathPoints} rings after interpolation, counted as (path.length-1)*samplesPerSpan+1. Choose section:{kind:"ellipse",segments:16} for a smooth oval or section:{kind:"rounded-rectangle",cornerFraction:0.25,segmentsPerCorner:3} for flat faces with rounded corners. Ellipse segments are multiples of four from 8–32. Corner fraction is 0.05–0.95 of the section half-dimensions with 1–6 subdivisions per corner. For a custom or concave outline use section:{kind:"polygon",points:[[-1,-1],[1,-1],[1,1],[0,0],[-1,1]]}. Use 3–${browserModelRecipeLimits.maxSweepPolygonPoints} ordered points in [-1,1] relative to the half-width and half-depth. Keep the outline simple and omit the closing duplicate. Optionally set widthDirection:[1,0,0] to project the width axis onto the first section plane and carry it along the curve. Use a direction with a nonzero perpendicular projection. Profiles vary between control points and travel along an open, capped path. Keep the profile narrow enough to clear nearby spans and tight bends. Reduce samples or section segments for very long and thin sweeps. For a centered Z extrusion of a convex XY profile use kind "shell" with depth, side wall thickness (wall), and floor thickness (floor), open at +Z. For rounded ends use kind "bevel" with profile, depth, radius under half the depth, and 1–6 segments. One segment makes a straight chamfer. Keep an inset wide enough for the entire profile. Use a loft for a closed solid whose cross-section changes shape. Supply 2–12 sections, each with position and a simple counterclockwise profile in its local XY plane. Use the same 3–24 points per profile, in matching order around the part, with no duplicated closing point. Optionally rotate each plane with XYZ radians. Adjacent sections must advance in a consistent direction through their planes. In a compound piece use stable nodes for the profile, modifiers, and repeated geometry. Keep separately adjustable parts as named entities under a shared parent group. For material slots inside a generated mesh, wrap each source solid in kind "material" with input, hex color, and optional roughness and metalness in [0,1]. Use up to ${browserModelRecipeLimits.maxMaterialSlots} slots and keep their node IDs stable. Apply twist, taper, or vary before assigning materials. Use set_material only for a whole-entity color override. Use assemblyInspection for resting dimensions, positive clearance lower bounds, and candidate overlaps. A candidate overlap calls for inspection of the actual parts before treating it as an intersection.`;

export function modelingInstructions(
  localModeling = false,
  browserModeling = false,
) {
  return [
    localModeling ? localModelingInstructions : "",
    browserModeling
      ? `${browserModelingInstructions} ${editableBlockInstructions} ${assemblyFitInstructions}`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Model output may request construction, but cannot assert trusted artifact identity. */
export function assertModelingCommand(
  command: ModelCommand,
  available: boolean,
  browserAvailable = false,
) {
  if (
    command.type === "reserve_entity" &&
    command.entity.geometry?.kind === "generated"
  )
    throw Error(
      "Reserve the object first, then request its local model with set_geometry.",
    );
  if (command.type !== "set_geometry" || command.geometry.kind !== "generated")
    return;
  const browserBackend =
    "backend" in command.geometry.job &&
    (command.geometry.job.backend === "browser-manifold" ||
      command.geometry.job.backend === "browser-procedural");
  if (browserBackend) {
    if (!browserAvailable)
      throw Error(
        "Browser modeling is unavailable. Use a browser with Web Workers and WebAssembly support.",
      );
    if ("model" in command.geometry && command.geometry.model)
      throw Error(
        "Generated model identities must come from the browser builder.",
      );
    if (command.geometry.detail !== "refined")
      throw Error(
        "Browser modeling jobs must provide refined geometry; use a procedural preview first.",
      );
    return;
  }
  if (!available)
    throw Error(
      "This modeling job is unsupported. Request a browser-manifold recipe instead.",
    );
  if ("model" in command.geometry && command.geometry.model)
    throw Error("Generated model identities must come from the local builder.");
  if (command.geometry.detail !== "refined")
    throw Error(
      "Local Blender jobs must provide refined geometry; use a procedural preview first.",
    );
}
