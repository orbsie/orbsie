import { afterEach, describe, expect, it, vi } from "vitest";
import * as geometryModule from "../src/lib/geometry";
import {
  clearProceduralGeometryCache,
  proceduralGeometryCacheStats,
} from "../src/lib/procedural-geometry-cache";
import {
  applyOperation,
  blankProject,
  entitySchema,
  groupSchema,
  type Cursor,
  type Project,
} from "../src/lib/protocol";
import {
  committedWorldNavigationBounds,
  selectedWorldNavigationBounds,
  worldNavigationBoundsByEntity,
} from "../src/lib/world-navigation-bounds";

function project(
  entities: Project["entities"],
  groups: NonNullable<Project["groups"]> = [],
): Project {
  return {
    version: 1,
    id: "bounds-fixture",
    title: "Bounds fixture",
    seed: 1,
    revision: 1,
    entities,
    groups,
    environment: { sky: "#ffffff", ground: "#ffffff", water: "#ffffff" },
    messages: [],
  };
}

function entity(
  id: string,
  stage: "seed" | "coarse" | "ready",
  position: [number, number, number],
  parentId?: string,
  behavior?: { type: "move"; axis?: "x" | "y" | "z"; amplitude?: number },
) {
  return entitySchema.parse({
    id,
    label: id,
    position,
    parentId,
    stage,
    behavior,
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          rotation: [0, 0, 0],
          color: "#ffffff",
        },
      ],
    },
  });
}

describe("world navigation bounds by entity", () => {
  it("resolves ready, coarse, and seed bounds through nested far groups", () => {
    const scene = project(
      [
        entity("ready-leaf", "ready", [8, 0, 0], "inner"),
        entity("coarse-leaf", "coarse", [0, 0, 0], "outer"),
        entity("seed-root", "seed", [1_000_000, 0, -1_000_000]),
      ],
      [
        groupSchema.parse({
          id: "outer",
          label: "Outer",
          position: [900_000, 5, -800_000],
          scale: [2, 1, 1],
        }),
        groupSchema.parse({
          id: "inner",
          label: "Inner",
          parentId: "outer",
          position: [50_000, 0, -20_000],
          scale: [1, 1, 1],
        }),
      ],
    );

    const all = worldNavigationBoundsByEntity(scene);
    expect([...all.keys()]).toEqual(["ready-leaf", "coarse-leaf", "seed-root"]);
    expect(all.get("ready-leaf")?.min[0]).toBeCloseTo(1_000_015);
    expect(all.get("ready-leaf")?.max[2]).toBeCloseTo(-819_999.5);
    expect(all.get("coarse-leaf")?.min[0]).toBeCloseTo(899_999);
    expect(all.get("seed-root")?.max[0]).toBeCloseTo(1_000_000.5);

    const committed = committedWorldNavigationBounds(scene);
    expect(committed).toHaveLength(1);
    expect(committed[0]).toEqual(all.get("ready-leaf"));
  });

  it("keeps moving-entity visibility bounds conservative without changing frame bounds", () => {
    const moving = entity("mover", "ready", [123_000, 4, -98_000], undefined, {
      type: "move",
      axis: "x",
      amplitude: 3,
    });
    const scene = project([moving]);
    const visibilityBounds = worldNavigationBoundsByEntity(scene).get("mover")!;
    const frameBounds = committedWorldNavigationBounds(scene)[0];

    expect(visibilityBounds.min[0]).toBeCloseTo(frameBounds.min[0] - 3);
    expect(visibilityBounds.max[0]).toBeCloseTo(frameBounds.max[0] + 3);
    expect(visibilityBounds.min[1]).toBe(frameBounds.min[1]);
    expect(frameBounds.min[0]).toBeCloseTo(122_999.5);
    expect(frameBounds.max[0]).toBeCloseTo(123_000.5);
  });

  it("retains an unknown entry for every entity when its scene graph is invalid", () => {
    const invalid = project([
      entity("kept-a", "seed", [0, 0, 0]),
      entity("kept-b", "ready", [10, 0, 0], "missing-parent"),
    ]);

    const all = worldNavigationBoundsByEntity(invalid);
    expect([...all.entries()]).toEqual([
      ["kept-a", undefined],
      ["kept-b", undefined],
    ]);
    expect(committedWorldNavigationBounds(invalid)).toEqual([]);
  });
});

describe("selected world navigation bounds", () => {
  it("frames one object's transformed corners and bounded world-space motion", () => {
    const selected = {
      ...entity("beacon", "ready", [1, 2, -1], "inner", { type: "move" }),
      scale: [0.5, 2, 1.5] as [number, number, number],
    };
    const scene = project(
      [
        entity("origin", "ready", [0, 0, 0]),
        selected,
        entity("tower", "ready", [40, 0, 0], "outer"),
      ],
      [
        groupSchema.parse({
          id: "outer",
          label: "Outpost",
          position: [1600, 5, -70],
          rotation: [0, Math.PI / 2, 0],
          scale: [2, 3, 4],
        }),
        groupSchema.parse({
          id: "inner",
          label: "Mount",
          parentId: "outer",
          position: [2, 1, 3],
          rotation: [0, 0, Math.PI / 2],
          scale: [1, 2, 1],
        }),
      ],
    );

    const selectedBounds = selectedWorldNavigationBounds(scene, "beacon")!;
    for (const [axis, expected] of [1605, 9.75, -70].entries())
      expect(selectedBounds.min[axis]).toBeCloseTo(expected);
    for (const [axis, expected] of [1611, 12.25, -62].entries())
      expect(selectedBounds.max[axis]).toBeCloseTo(expected);
    expect(committedWorldNavigationBounds(scene)).toHaveLength(3);
    expect(committedWorldNavigationBounds(scene)[1].min[1]).toBeCloseTo(10.25);
  });

  it("ignores missing, group, unfinished, and invalid selections", () => {
    const scene = project(
      [
        entity("seed", "seed", [0, 0, 0]),
        entity("coarse", "coarse", [1, 0, 0]),
      ],
      [groupSchema.parse({ id: "group", label: "Group", position: [0, 0, 0] })],
    );
    for (const id of [undefined, "deleted", "seed", "coarse", "group"])
      expect(selectedWorldNavigationBounds(scene, id)).toBeUndefined();
    expect(
      selectedWorldNavigationBounds(
        project([entity("invalid", "ready", [0, 0, 0], "missing-parent")]),
        "invalid",
      ),
    ).toBeUndefined();
  });
});

describe("incremental navigation bounds", () => {
  afterEach(() => vi.restoreAllMocks());

  const kinds = [
    "tree",
    "mushroom",
    "platform",
    "arch",
    "crystal",
    "pond",
    "flower",
    "rock",
  ] as const;

  function streamedProject() {
    clearProceduralGeometryCache();
    let project = blankProject();
    let cursor: Cursor = { runId: "bounds-run", sequence: 0, seen: new Set() };
    const apply = (command: Record<string, unknown>) => {
      ({ project, cursor } = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: "bounds-run",
          operationId: `op-${cursor.sequence + 1}`,
          sequence: cursor.sequence + 1,
          baseRevision: project.revision,
          command,
        },
        cursor,
      ));
      return project;
    };
    for (let index = 0; index < 15; index++)
      apply({
        type: "reserve_entity",
        entity: {
          id: `object-${index}`,
          label: `Object ${index}`,
          position: [index * 3, 0, -index],
          color: "#88aa66",
          stage: "ready",
          geometry: {
            kind: kinds[index % kinds.length],
            detail: index < kinds.length ? "refined" : "coarse",
          },
        },
      });
    return { apply, project: () => project };
  }

  it("measures only changed recipes and never builds a mesh", () => {
    const stream = streamedProject();
    const build = vi.spyOn(geometryModule, "entityGeometry");
    const measure = vi.spyOn(geometryModule, "proceduralRecipeBounds");
    const initial = worldNavigationBoundsByEntity(stream.project());
    expect(initial.size).toBe(15);
    expect([...initial.values()].every(Boolean)).toBe(true);
    expect(measure).toHaveBeenCalledTimes(15);
    measure.mockClear();

    // Twenty single-entity commands, recomputing bounds after each one the
    // way the Scene memo does on every project change.
    const commands: Record<string, unknown>[] = [];
    for (let index = 0; index < 20; index++) {
      const id = `object-${index % 15}`;
      if (index % 4 === 0)
        commands.push({
          type: "set_transform",
          id,
          position: [index, 1, index],
          scale: [2, 1, 2],
        });
      else if (index % 4 === 1)
        commands.push({ type: "set_material", id, color: "#ed99b5" });
      else
        commands.push({
          type: "set_geometry",
          id,
          geometry: {
            kind: "custom",
            detail: "refined",
            parts: [
              {
                shape: "sphere",
                position: [0, index * 0.1, 0],
                scale: [0.5, 0.5, 0.5],
                color: "#ffffff",
              },
            ],
          },
        });
    }
    // set_geometry replaces the recipe; set_material writes its tint into a
    // new recipe object. set_transform keeps the recipe by reference.
    const recipeChanges = commands.filter(({ type }) =>
      ["set_geometry", "set_material"].includes(type as string),
    ).length;
    let latest = initial;
    for (const command of commands)
      latest = worldNavigationBoundsByEntity(stream.apply(command));
    // About 300 builds (15 entities x 20 commands) before per-recipe caching.
    // Bounds now come from the recipe's primitives, so no mesh is built.
    expect(build).not.toHaveBeenCalled();
    expect(measure.mock.calls.length).toBeLessThanOrEqual(20);
    expect(measure).toHaveBeenCalledTimes(recipeChanges);
    // Navigation bounds leave the shared Formation build cache untouched.
    expect(proceduralGeometryCacheStats().entries).toBe(0);

    // Cached results match a cold computation over fresh recipe objects.
    build.mockRestore();
    measure.mockRestore();
    clearProceduralGeometryCache();
    const cold = worldNavigationBoundsByEntity(
      structuredClone(stream.project()),
    );
    expect([...latest.entries()]).toEqual([...cold.entries()]);
  });
});
