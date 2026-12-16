// Recipes from recorded worlds (the W1-BENCH corpus A list plus the browser
// modeling evidence worlds), recorded streams, kits and assemblies. Baking
// each one before and after a change proves the GLB baker stayed
// byte-identical for recipes without the new shading field.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import Module, { type ManifoldToplevel } from "manifold-3d";
import { evaluateManifoldBrowserModelRecipe } from "../../../src/lib/browser-modeling-manifold";
import { bakeBrowserModelGLB } from "../../../src/lib/browser-modeling-glb";
import { browserModelRecipeSchema } from "../../../src/lib/browser-modeling";
import { overlappingTrunkCanopyUnionRecipe } from "../../../src/lib/browser-modeling-recipe-examples";
import { compileParametricAssembly } from "../../../src/lib/parametric-assembly";
import { compileModelKit } from "../../../src/lib/model-kit";

export const GLB_GOLDEN_PATH = new URL("./glb-identity.json", import.meta.url);

const root = new URL("../../../", import.meta.url);

const worlds = [
  "docs/evidence/oneshot-integration-20261213/astra-public-replay/world.zip",
  "docs/evidence/game-delight-20261213/live/courier-model-world.zip",
  "docs/evidence/game-delight-20261213/live/clockwork-theatre-world.zip",
  "docs/evidence/game-delight-20261213/live/lantern-appearance-world.zip",
  "docs/evidence/provider-e2e/gateway-flagship-20260929-r5/gateway/world.zip",
  "docs/evidence/provider-e2e/flagship-openrouter/openrouter/world.zip",
  "docs/evidence/provider-e2e/garden-openrouter/openrouter/world.zip",
  "docs/evidence/provider-e2e/free-strawberry-current/free/world.zip",
  "docs/evidence/provider-e2e/chatgpt-authored-input-game/chatgpt-local/world.zip",
  "docs/evidence/provider-e2e/openrouter-post-residency/openrouter/world.zip",
  "docs/evidence/provider-e2e/gateway-flagship-seven-export/gateway/world.zip",
  "docs/evidence/solid-wall-browser/world.zip",
  "docs/evidence/moving-bounce-browser-ready/world.zip",
  "docs/evidence/browser-modeling-editor-deformation/world.zip",
  "docs/evidence/browser-modeling-editor-variation/world.zip",
  "docs/evidence/browser-procedural-editor/world.zip",
];

type CorpusRecipe = { name: string; recipe: unknown; color: string };

function recipesFromProject(name: string, project: unknown): CorpusRecipe[] {
  const entities =
    (project as { entities?: Record<string, unknown>[] }).entities ?? [];
  const result: CorpusRecipe[] = [];
  for (const entity of entities) {
    const geometry = entity.geometry as
      | { kind?: string; job?: { backend?: string; recipe?: unknown } }
      | undefined;
    if (
      geometry?.kind === "generated" &&
      geometry.job?.backend === "browser-manifold"
    )
      result.push({
        name: `${name}#${String(entity.id)}`,
        recipe: geometry.job.recipe,
        color: String(entity.color ?? "#6ead60"),
      });
  }
  return result;
}

export function glbCorpusRecipes(): CorpusRecipe[] {
  const recipes: CorpusRecipe[] = [];
  for (const world of worlds) {
    const files = unzipSync(readFileSync(new URL(world, root)), {
      filter: ({ name }) => name === "project.json",
    });
    const project = JSON.parse(strFromU8(files["project.json"]));
    recipes.push(...recipesFromProject(world, project));
  }
  const astra = JSON.parse(
    readFileSync(
      new URL(
        "docs/evidence/oneshot-integration-20261213/live-astra/create-commands.json",
        root,
      ),
      "utf8",
    ),
  ) as { type: string; id?: string; geometry?: unknown }[];
  for (const command of astra)
    if (command.type === "set_geometry")
      recipes.push(
        ...recipesFromProject("live-astra", {
          entities: [
            { id: command.id, geometry: command.geometry, color: "#c5beb2" },
          ],
        }),
      );
  recipes.push({
    name: "example:trunk-canopy",
    recipe: overlappingTrunkCanopyUnionRecipe,
    color: "#5b8c3a",
  });
  for (const template of [
    {
      version: 1,
      id: "frame",
      template: "opening-frame",
      position: [0, 0, 0],
      parameters: {
        openingWidth: 2.2,
        openingHeight: 3,
        memberWidth: 0.18,
        depth: 0.24,
      },
    },
  ])
    for (const { id, recipe } of compileParametricAssembly(template).components)
      recipes.push({ name: `assembly:${id}`, recipe, color: "#8a6a4a" });
  for (const command of compileModelKit({
    version: 1,
    id: "lock",
    style: "lantern-lock",
    dressing: "normal",
    landmarks: [
      { id: "tower", kind: "lockhouse", position: [-2, 0.25, 0] },
      { id: "arch", kind: "spillway-arch", position: [2, 0.25, 0], turn: 1 },
      {
        id: "valve",
        kind: "valve-beacon",
        position: [2, 0.25, 2],
        scale: 0.85,
      },
    ],
    dressingSites: [
      { id: "post", kind: "bollard", position: [-2, 0.25, -2] },
      { id: "marker", kind: "tile-marker", position: [2, 0.25, -2], turn: 3 },
    ],
    protectedAreas: [{ center: [0, 0], size: [1.5, 8], clearance: 0.15 }],
  }).commands)
    if (command.type === "set_geometry")
      recipes.push(
        ...recipesFromProject("kit", {
          entities: [
            { id: command.id, geometry: command.geometry, color: "#7b6a55" },
          ],
        }),
      );
  return recipes;
}

let manifold: ManifoldToplevel | undefined;
export async function loadManifold() {
  if (!manifold) {
    manifold = await Module();
    manifold.setup();
  }
  return manifold;
}

export async function glbCorpusDigests() {
  const kernel = await loadManifold();
  const digests: Record<string, string> = {};
  for (const { name, recipe, color } of glbCorpusRecipes()) {
    const parsed = browserModelRecipeSchema.safeParse(recipe);
    if (!parsed.success) {
      digests[name] = "invalid-recipe";
      continue;
    }
    try {
      const evaluation = evaluateManifoldBrowserModelRecipe(
        parsed.data,
        kernel,
      );
      const glb = bakeBrowserModelGLB(evaluation, { color });
      digests[name] = createHash("sha256").update(glb).digest("hex");
    } catch (error) {
      digests[name] = `error:${(error as Error).message.slice(0, 80)}`;
    }
  }
  return digests;
}
