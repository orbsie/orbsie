import { describe, expect, it } from "vitest";
import { Color, Mesh } from "three";
import {
  authoredCameraComposition,
  authoredRecipeColorCount,
  MATERIAL_ROLE_BLEND,
  paletteColorForEntity,
} from "../src/lib/art-direction";
import { decodeWorld, encodeWorld } from "../src/lib/export";
import {
  applyOperation,
  blankProject,
  commandSchema,
  entitySchema,
  projectSchema,
  type Command,
  type Cursor,
  type Entity,
  type Project,
} from "../src/lib/protocol";
import { createRefinementCandidateDigest } from "../src/lib/scene-binding";
import {
  applyWorldNavigationCommand,
  createWorldNavigationState,
  worldNavigationCameraPose,
  worldNavigationFollowState,
} from "../src/lib/world-navigation";
import { worldTerrainGroundViewRadius } from "../src/lib/world-terrain";
import {
  AUTHORED_MAX_EXPOSURE_GAIN,
  authoredFill,
  getWorldLighting,
  worldFogAmount,
  worldFogRange,
} from "../src/lib/world-lighting";
import { withStaticModelScene } from "../src/lib/static-model-export";

function scene() {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "marker",
        label: "Marker",
        position: [0, 1, 0],
        color: "#c88464",
        stage: "ready",
        materialRole: "primary",
        geometry: { kind: "platform" },
      },
    ],
    game: {
      variables: [],
      rules: [
        {
          id: "trigger-score",
          trigger: { type: "input", action: "right" },
          actions: [{ type: "add_score", amount: 7 }],
        },
      ],
    },
  });
}

function update(project: Project, ...commands: unknown[]): Project {
  let current = {
    project,
    cursor: { runId: "style", sequence: 0, seen: new Set() } as Cursor,
  };
  for (const [index, command] of commands.entries())
    current = applyOperation(
      current.project,
      {
        version: 1,
        projectId: project.id,
        runId: current.cursor.runId,
        operationId: `style-${index}`,
        sequence: index + 1,
        baseRevision: current.project.revision,
        command,
      },
      current.cursor,
    );
  return current.project;
}

/** A browser-manifold recipe: one box per material node, unioned. */
function generatedRecipe(materials: [id: string, color: string][]) {
  const nodes: unknown[] = [];
  const outputs: string[] = [];
  for (const [index, [id, color]] of materials.entries()) {
    nodes.push(
      { id: `${id}-raw`, kind: "box", size: [0.2, 0.2, 0.2] },
      {
        id: `${id}-placed`,
        kind: "transform",
        input: `${id}-raw`,
        position: [index * 0.3, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id,
        kind: "material",
        input: `${id}-placed`,
        color,
        roughness: 0.5,
        metalness: 0,
      },
    );
    outputs.push(id);
  }
  if (!materials.length)
    nodes.push({ id: "plain", kind: "cylinder", radius: 0.6, depth: 0.1, axis: "y", segments: 32 });
  else if (outputs.length > 1)
    nodes.push({ id: "complete", kind: "boolean", operation: "union", operands: outputs });
  return entitySchema.shape.geometry.parse({
    kind: "generated",
    job: {
      backend: "browser-manifold",
      recipe: {
        version: 1,
        revision: 0,
        output: !materials.length ? "plain" : outputs.length > 1 ? "complete" : outputs[0],
        nodes,
      },
    },
  })!;
}

const initialStyle = {
  type: "set_environment",
  artDirection: {
    palette: { primary: "#8066cf", goal: "#fab065" },
    lighting: { horizon: "#cfbfa6", keyIntensity: 2 },
    camera: "showcase",
    feedback: { score: { tone: "chime" }, win: { color: "#fff285" } },
  },
} satisfies Command;

describe("saved art direction", () => {
  it("merges each scoped style change while preserving geometry, behavior and other fields", () => {
    const before = scene();
    const after = update(before, initialStyle, {
      type: "set_environment",
      sky: "#ccccbb",
      artDirection: {
        palette: { primary: "#c63b61" },
        lighting: { ambient: 0.72 },
        feedback: { score: { color: "#ff8482" } },
      },
    });
    expect(after.entities).toEqual(before.entities);
    expect(after.game).toEqual(before.game);
    expect(after.environment).toEqual({
      ...before.environment,
      sky: "#ccccbb",
      artDirection: {
        palette: { primary: "#c63b61", goal: "#fab065" },
        lighting: { horizon: "#cfbfa6", keyIntensity: 2, ambient: 0.72 },
        camera: "showcase",
        feedback: {
          score: { tone: "chime", color: "#ff8482" },
          win: { color: "#fff285" },
        },
      },
    });
    expect(decodeWorld(encodeWorld(after))).toEqual(after);
    const cleared = update(after, {
      type: "set_environment",
      artDirection: {
        palette: { goal: null, primary: null },
        lighting: null,
        camera: null,
        feedback: null,
      },
    });
    expect(cleared.environment).toEqual({
      ...before.environment,
      sky: "#ccccbb",
    });
  });

  it("changes and clears palette links independently of geometry, and binds them into reviewed revisions", async () => {
    const base = update(scene(), initialStyle);
    const role = update(base, {
      type: "set_material",
      id: "marker",
      materialRole: "goal",
    });
    expect(role.entities[0]).toEqual({
      ...base.entities[0],
      materialRole: "goal",
    });
    expect(role.game).toEqual(base.game);
    expect(
      paletteColorForEntity(role.environment.artDirection, role.entities[0]),
    ).toBe("#fab065");
    expect(await createRefinementCandidateDigest(role)).not.toBe(
      await createRefinementCandidateDigest(base),
    );

    const direct = update(role, {
      type: "set_material",
      id: "marker",
      color: "#aa7755",
    });
    expect(direct.entities[0].materialRole).toBeUndefined();
    expect(direct.entities[0].geometry?.tint).toBe("#aa7755");
    expect(
      update(role, { type: "set_material", id: "marker", materialRole: null })
        .entities[0].geometry,
    ).toEqual(base.entities[0].geometry);
  });

  it("keeps explicit finishes and legacy materials as fallbacks", () => {
    const {
      entities: [entity],
    } = scene();
    const style = initialStyle.artDirection;
    expect(
      paletteColorForEntity(style, { ...entity, materialRole: "neutral" }),
    ).toBeUndefined();
    expect(
      paletteColorForEntity(style, { ...entity, stage: "seed" }),
    ).toBeUndefined();
    expect(
      paletteColorForEntity(style, {
        ...entity,
        surface: { id: "provided-finish" },
      }),
    ).toBeUndefined();
    expect(paletteColorForEntity(undefined, entity)).toBeUndefined();
  });

  it("keeps a multi-colour generated model's own colours under a palette role", () => {
    const style = {
      palette: { primary: "#ffc84c", accent: "#e97664", neutral: "#202e50" },
    };
    // The live courier: a gold body with a navy cap and sneakers. An 82%
    // primary blend painted the cap gold.
    const courier = entitySchema.parse({
      id: "courier",
      label: "Golden arcade courier with navy cap and sneakers",
      position: [0, 0, 0],
      color: "#ffc84c",
      materialRole: "primary",
      stage: "ready",
      geometry: generatedRecipe([
        ["body-gold", "#ffc84c"],
        ["legs-gold", "#eab23e"],
        ["cap-navy", "#26395f"],
      ]),
    });
    expect(authoredRecipeColorCount(courier)).toBe(3);
    expect(paletteColorForEntity(style, courier)).toBeUndefined();
    // Ivory eyes and ink pupils keep their contrast under the accent role.
    const details = {
      ...courier,
      id: "courier-details",
      materialRole: "accent" as const,
      geometry: generatedRecipe([
        ["eye-ivory", "#fff8dd"],
        ["pupil-ink", "#14223e"],
      ]),
    };
    expect(paletteColorForEntity(style, details)).toBeUndefined();
    // One authored colour (however it is spelled), or none, still takes the
    // role's colour, and so does a model a tint repaints in one colour.
    for (const geometry of [
      generatedRecipe([
        ["shell", "#26395F"],
        ["trim", "#26395f"],
      ]),
      generatedRecipe([]),
      { ...courier.geometry!, tint: "#336699" },
    ])
      expect(paletteColorForEntity(style, { ...courier, geometry })).toBe(
        "#ffc84c",
      );
    // A recorded single-colour plinth keeps its neutral role colour.
    expect(
      paletteColorForEntity(style, {
        ...courier,
        materialRole: "neutral",
        geometry: generatedRecipe([]),
      }),
    ).toBe("#202e50");
    // Modeling-job parts count the same way.
    const modeled = (colors: string[]) =>
      entitySchema.parse({
        ...courier,
        geometry: {
          kind: "generated",
          job: {
            version: 1,
            parts: colors.map((color, index) => ({
              id: `part-${index}`,
              shape: "box",
              color,
            })),
          },
        },
      });
    expect(paletteColorForEntity(style, modeled(["#26395f", "#ffc84c"])))
      .toBeUndefined();
    expect(paletteColorForEntity(style, modeled(["#26395f", "#26395f"]))).toBe(
      "#ffc84c",
    );
  });

  it("counts the colours a generated recipe's output shows, including faces baked in the entity colour", () => {
    const style = { palette: { primary: "#ffc84c" } };
    const box = (id: string, x = 0) => [
      { id: `${id}-raw`, kind: "box", size: [0.2, 0.2, 0.2] },
      {
        id,
        kind: "transform",
        input: `${id}-raw`,
        position: [x, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
    ];
    const material = (id: string, input: string, color: string) => ({
      id,
      kind: "material",
      input,
      color,
      roughness: 0.5,
      metalness: 0,
    });
    const recipe = (output: string, nodes: unknown[], parse = true) => {
      const geometry = {
        kind: "generated",
        job: {
          backend: "browser-manifold",
          recipe: { version: 1, revision: 0, output, nodes },
        },
      };
      return (
        parse ? entitySchema.shape.geometry.parse(geometry) : geometry
      ) as NonNullable<Entity["geometry"]>;
    };
    const courier = (geometry: NonNullable<Entity["geometry"]>) =>
      entitySchema.parse({
        id: "courier",
        label: "Golden courier",
        position: [0, 0, 0],
        color: "#ffc84c",
        materialRole: "primary",
        stage: "ready",
        geometry,
      });
    // An unmaterialed gold body (baked in the entity colour) and one navy
    // cap material: two colours, so the cap stays navy.
    const capped = courier(
      recipe("all", [
        ...box("body"),
        ...box("cap", 0.3),
        material("cap-navy", "cap", "#26395f"),
        { id: "all", kind: "compose", inputs: ["body", "cap-navy"] },
      ]),
    );
    expect(authoredRecipeColorCount(capped)).toBe(2);
    expect(paletteColorForEntity(style, capped)).toBeUndefined();
    // The same recipe with its one material in the entity colour is one.
    const plain = courier(
      recipe("all", [
        ...box("body"),
        ...box("cap", 0.3),
        material("cap-gold", "cap", "#FFC84C"),
        { id: "all", kind: "boolean", operation: "union", operands: ["body", "cap-gold"] },
      ]),
    );
    expect(authoredRecipeColorCount(plain)).toBe(1);
    expect(paletteColorForEntity(style, plain)).toBe("#ffc84c");
    // A material the output never reaches does not count. The schema now
    // rejects such recipes, so build this one as older saved data holds it.
    const stray: Entity = {
      ...plain,
      geometry: recipe(
        "body-gold",
        [
          ...box("body"),
          material("body-gold", "body", "#eab23e"),
          ...box("spare", 0.3),
          material("spare-navy", "spare", "#26395f"),
        ],
        false,
      ),
    };
    expect(authoredRecipeColorCount(stray)).toBe(1);
    expect(paletteColorForEntity(style, stray)).toBe("#ffc84c");
    // An outer material repaints everything under it, inner materials and
    // bare primitives alike.
    const repainted = courier(
      recipe("outer", [
        ...box("body"),
        ...box("cap", 0.3),
        material("cap-navy", "cap", "#26395f"),
        { id: "both", kind: "compose", inputs: ["body", "cap-navy"] },
        material("outer", "both", "#d22f2f"),
      ]),
    );
    expect(authoredRecipeColorCount(repainted)).toBe(1);
    // A cutter's material colours the cavity it leaves.
    const carved = courier(
      recipe("carved", [
        ...box("body"),
        material("body-gold", "body", "#ffc84c"),
        ...box("cut", 0.1),
        material("cut-ink", "cut", "#14223e"),
        { id: "carved", kind: "boolean", operation: "subtract", operands: ["body-gold", "cut-ink"] },
      ]),
    );
    expect(authoredRecipeColorCount(carved)).toBe(2);
    // The count follows the entity colour for one shared recipe.
    expect(
      authoredRecipeColorCount({ ...capped, color: "#26395f" }),
    ).toBe(1);
    expect(authoredRecipeColorCount(capped)).toBe(2);
  });

  it("counts custom part colours and a built-in kind's body as authored colours", () => {
    const style = { palette: { goal: "#fab065" } };
    const base = scene().entities[0];
    const custom = (colors: string[], tint?: string) => ({
      ...base,
      materialRole: "goal" as const,
      geometry: {
        kind: "custom" as const,
        detail: "refined" as const,
        ...(tint && { tint }),
        parts: colors.map((color, index) => ({
          shape: "box" as const,
          position: [index, 0, 0] as [number, number, number],
          scale: [1, 1, 1] as [number, number, number],
          color,
        })),
      },
    });
    expect(paletteColorForEntity(style, custom(["#ff0000", "#0000ff"])))
      .toBeUndefined();
    expect(paletteColorForEntity(style, custom(["#ff0000", "#FF0000"]))).toBe(
      "#fab065",
    );
    expect(
      paletteColorForEntity(style, custom(["#ff0000", "#0000ff"], "#00ff00")),
    ).toBe("#fab065");
    // A built-in kind's fixed kit accents (a platform's cream top, a tree's
    // trunk) follow along with its body: still one authored colour.
    for (const kind of ["platform", "tree", "rock", "crystal"] as const)
      expect(
        paletteColorForEntity(style, {
          ...base,
          materialRole: "goal",
          geometry: { kind, detail: "refined" },
        }),
      ).toBe("#fab065");
    // A part in its own colour beside the body in the entity colour is two.
    expect(
      paletteColorForEntity(style, {
        ...base,
        materialRole: "goal",
        geometry: {
          kind: "tree",
          detail: "refined",
          parts: [
            {
              shape: "sphere",
              position: [0, 2, 0],
              scale: [0.2, 0.2, 0.2],
              color: "#d22f2f",
            },
          ],
        },
      }),
    ).toBeUndefined();
  });

  it("leaves a multi-colour model's colours unblended in the standalone 3D model", async () => {
    const base = projectSchema.parse({
        ...blankProject(),
        entities: [
          {
            id: "duo",
            label: "Two-tone marker",
            position: [0, 0, 0],
            color: "#c88464",
            stage: "ready",
            materialRole: "primary",
            geometry: {
              kind: "custom",
              parts: [
                {
                  shape: "box",
                  position: [0, 0.5, 0],
                  scale: [1, 1, 1],
                  color: "#26395f",
                },
                {
                  shape: "box",
                  position: [0, 1.5, 0],
                  scale: [1, 1, 1],
                  color: "#ffc84c",
                },
              ],
            },
          },
        ],
      });
    const themed = update(base, initialStyle);
    const colors = (project: Project) =>
      withStaticModelScene(project, "duo", (scene) => {
        const mesh = scene.getObjectByProperty("isMesh", true) as Mesh;
        return Array.from(mesh.geometry.getAttribute("color").array);
      });
    expect(await colors(themed)).toEqual(await colors(base));
  });

  it("bakes palette colors into the standalone 3D model without replacing source material data", async () => {
    const base = scene();
    const project = update(base, initialStyle);
    const baseColor = await withStaticModelScene(base, "marker", (scene) => {
      const mesh = scene.getObjectByProperty("isMesh", true) as Mesh;
      return mesh.geometry.getAttribute("color").getX(0);
    });
    const themedColor = await withStaticModelScene(
      project,
      "marker",
      (scene) => {
        const mesh = scene.getObjectByProperty("isMesh", true) as Mesh;
        return mesh.geometry.getAttribute("color").getX(0);
      },
    );
    const roleColor = new Color(initialStyle.artDirection.palette.primary).r;
    expect(themedColor).toBeCloseTo(
      baseColor * (1 - MATERIAL_ROLE_BLEND) + roleColor * MATERIAL_ROLE_BLEND,
      7,
    );
    expect(base.entities).toEqual(project.entities);
  });

  it.each([
    { palette: { primary: "red" } },
    { palette: { unknown: "#ff0000" } },
    { camera: "subterranean" },
    { lighting: { ambient: 0 } },
    { lighting: { keyIntensity: Number.POSITIVE_INFINITY } },
  ])("rejects an invalid style patch %j", (artDirection) => {
    expect(
      commandSchema.safeParse({ type: "set_environment", artDirection })
        .success,
    ).toBe(false);
  });

  it("keeps bounded lighting and distinguishable renderer-neutral camera compositions", () => {
    const legacy = getWorldLighting("#dceee9", "#91b977");
    const lighting = getWorldLighting("#dceee9", "#91b977", {
      ambient: 0.72,
      keyIntensity: 0.8,
      keyColor: "#6efafb",
      horizon: "#51415f",
    });
    expect(legacy.softwareExposure).toBe(0.94);
    expect(legacy.fogColor).toBeUndefined();
    expect(lighting).toMatchObject({
      horizon: "#51415f",
      fogColor: "#51415f",
      keyColor: "#6efafb",
    });
    // Model 1, the revert, renders the authored intensities as written.
    expect(
      getWorldLighting(
        "#dceee9",
        "#91b977",
        { ambient: 0.72, keyIntensity: 0.8, keyColor: "#6efafb" },
        1,
      ),
    ).toMatchObject({ ambient: 0.72, keyIntensity: 0.8 });
    // Authored light is key-dominant (AUTHORED_LIGHTING_MODEL 2): the
    // authored ambient sets a modest fill under the key, and one exposure
    // gain on every light keeps the scene as bright as model 1.
    const gain = lighting.keyIntensity / 0.8;
    expect(gain).toBeGreaterThanOrEqual(1);
    expect(gain).toBeLessThanOrEqual(AUTHORED_MAX_EXPOSURE_GAIN);
    expect(lighting.ambient).toBeLessThanOrEqual(
      authoredFill(0.72).ambient * gain,
    );
    expect(lighting.ambient).toBeGreaterThan(0);
    expect(lighting.ambient / lighting.keyIntensity).toBeLessThan(
      0.72 / 0.8 / 2,
    );
    expect(lighting.softwareExposure).toBeLessThan(legacy.softwareExposure);
    expect(lighting.softwareKeyTint?.[0]).toBeLessThan(
      lighting.softwareKeyTint![2],
    );
    expect(worldFogAmount(12, worldFogRange(12))).toBe(0);
    expect(worldFogAmount(50, worldFogRange(12))).toBe(1);

    const overview = createWorldNavigationState(
      authoredCameraComposition("overview"),
    );
    const lowAngle = createWorldNavigationState(
      authoredCameraComposition("low-angle"),
    );
    expect(worldNavigationCameraPose(overview).position[1]).toBeGreaterThan(
      worldNavigationCameraPose(lowAngle).position[1],
    );
    expect(
      worldTerrainGroundViewRadius(lowAngle.distance, 2, 0, lowAngle.elevation),
    ).toBeGreaterThan(lowAngle.distance);
    const moved = applyWorldNavigationCommand(lowAngle, {
      type: "north_reset",
    });
    const following = worldNavigationFollowState(moved, [10, 1, 10]);
    expect(following).toMatchObject({
      heading: 0,
      elevation: lowAngle.elevation,
      target: [10, 1, 10],
    });
  });
});
