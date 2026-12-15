import { describe, expect, it } from "vitest";
import { Color, Mesh } from "three";
import {
  authoredCameraComposition,
  MATERIAL_ROLE_BLEND,
  paletteColorForEntity,
} from "../src/lib/art-direction";
import { decodeWorld, encodeWorld } from "../src/lib/export";
import {
  applyOperation,
  blankProject,
  commandSchema,
  projectSchema,
  type Command,
  type Cursor,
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
      keyIntensity: 0.8,
      keyColor: "#6efafb",
    });
    // Authored light is key-dominant (AUTHORED_LIGHTING_MODEL 2): the
    // authored ambient sets a modest fill instead of the ambient light itself.
    expect(lighting.ambient).toBeLessThanOrEqual(authoredFill(0.72).ambient);
    expect(lighting.ambient).toBeGreaterThan(0);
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
