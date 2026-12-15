import type { ManifoldToplevel } from "manifold-3d";
import type { BrowserModelRecipe } from "./browser-modeling";
import { BrowserModelGeometryError } from "./browser-modeling-errors";
import {
  evaluateBrowserModelRecipe,
  type BrowserModelEvaluationOptions,
  type BrowserModelKernel,
} from "./browser-modeling-kernel";
import {
  browserModelWorkerPayloadBytes,
  MAX_BROWSER_MODEL_WORKER_MATERIAL_SPANS_BYTES,
} from "./browser-modeling-materials";

function createKernel(manifold: ManifoldToplevel): BrowserModelKernel {
  return {
    cube: (size, center) => manifold.Manifold.cube(size, center),
    sphere: (radius, segments) => manifold.Manifold.sphere(radius, segments),
    extrude: (profile, depth) => manifold.Manifold.extrude(profile, depth),
    cylinder: (depth, radiusLow, radiusHigh, segments, center) =>
      manifold.Manifold.cylinder(
        depth,
        radiusLow,
        radiusHigh,
        segments,
        center,
      ),
    revolve: (profile, segments, degrees) =>
      manifold.Manifold.revolve(profile, segments, degrees),
    compose: (manifolds) =>
      manifold.Manifold.compose(
        manifolds as unknown as ReturnType<typeof manifold.Manifold.cube>[],
      ),
    union: (manifolds) =>
      manifold.Manifold.union(
        manifolds as unknown as ReturnType<typeof manifold.Manifold.cube>[],
      ),
    mesh: (vertices, triangles) =>
      manifold.Manifold.ofMesh(
        new manifold.Mesh({
          numProp: 3,
          vertProperties: vertices,
          triVerts: triangles,
        }),
      ),
  };
}

export function evaluateManifoldBrowserModelRecipe(
  recipe: BrowserModelRecipe,
  manifold: ManifoldToplevel,
  options: BrowserModelEvaluationOptions = {},
) {
  const evaluation = evaluateBrowserModelRecipe(
    recipe,
    createKernel(manifold),
    options,
  );
  if (
    evaluation.materialSpans &&
    browserModelWorkerPayloadBytes(evaluation.materialSpans) >
      MAX_BROWSER_MODEL_WORKER_MATERIAL_SPANS_BYTES
  )
    throw new BrowserModelGeometryError(
      "Browser modeling material spans exceed their payload budget.",
    );
  return evaluation;
}
