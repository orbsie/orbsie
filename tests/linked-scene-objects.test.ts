import { describe, expect, it } from "vitest";
import { decodeWorld, encodeWorld } from "../src/lib/export";
import { gameProgramSchema } from "../src/lib/game-program";
import {
  applyModelOperation,
  applyOperation,
  blankProject,
  commandSchema,
  compactSceneGeometry,
  entitySchema,
  geometrySchema,
  modelCommandJSONSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
  type Command,
  type Cursor,
  type Entity,
} from "../src/lib/protocol";
import { MAX_SCENE_ENTITIES } from "../src/lib/scene-transform";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";

const oak = { id: "white-oak-grain", repeatMeters: 2 };
const nickel = { id: "brushed-nickel-sheet", repeatMeters: 4 };
const source = entitySchema.parse({
  id: "source",
  label: "Source",
  position: [0, 0, 0],
  scale: [2, 1, 1],
  rotation: [0, 1, 0],
  stage: "ready",
  color: "#92785b",
  geometry: { kind: "tree", tint: "#92785b" },
  behavior: { type: "solid" },
  anchors: [{ name: "foot", position: [0, -1, 0] }],
  surface: oak,
});

const duplicate: Extract<Command, { type: "duplicate_entity" }> = {
  type: "duplicate_entity",
  sourceId: source.id,
  id: "copy",
  label: "A copy",
  position: [4, 0, 0],
  linked: true,
};

function start(entities: Entity[] = [source]) {
  let project = projectSchema.parse({ ...blankProject(), entities });
  let cursor: Cursor = { runId: "duplicate", sequence: 0, seen: new Set() };
  return {
    get project() {
      return project;
    },
    get cursor() {
      return cursor;
    },
    apply(command: unknown, model = false) {
      const op = {
        version: 1,
        operationId: `op-${cursor.sequence + 1}`,
        sequence: cursor.sequence + 1,
        projectId: project.id,
        baseRevision: project.revision,
        runId: cursor.runId,
        command,
      };
      ({ project, cursor } = (model ? applyModelOperation : applyOperation)(
        project,
        op,
        cursor,
      ));
      return project;
    },
  };
}

function slottedGeometry(slot: string) {
  return geometrySchema.parse({
    kind: "generated",
    job: {
      backend: "browser-manifold",
      recipe: {
        version: 1,
        revision: 0,
        output: slot,
        nodes: [
          { id: "body", kind: "box", size: [1, 1, 1] },
          { id: slot, kind: "material", input: "body", color: "#644b35" },
        ],
      },
    },
  });
}

describe("linked scene objects", () => {
  it("copies source properties and flattens lineage while keeping game rules on their original IDs", () => {
    const scene = start([{ ...source, assetPolicy: "new-only" }]);
    scene.apply({
      type: "create_group",
      group: { id: "parent", label: "Parent", position: [10, 0, 0] },
    });
    scene.apply({
      type: "set_parent",
      id: source.id,
      parentId: "parent",
      keepWorldTransform: false,
    });
    const game = gameProgramSchema.parse({
      rules: [
        {
          id: "click-source",
          trigger: { type: "click", entityId: source.id },
          actions: [{ type: "win" }],
        },
      ],
    });
    scene.apply({ type: "set_game", game });
    const [root, copy] = scene.apply(duplicate).entities;
    expect(copy).toEqual({
      ...root,
      id: duplicate.id,
      label: duplicate.label,
      position: duplicate.position,
      geometrySourceId: source.id,
    });
    scene.apply({
      ...duplicate,
      sourceId: copy.id,
      id: "other",
      parentId: null,
      rotation: [1, 0, 0],
      scale: [1, 1, 1],
    });
    scene.apply({ ...duplicate, sourceId: copy.id, id: "free", linked: false });
    const [, , other, free] = scene.project.entities;
    expect(other).toMatchObject({
      geometrySourceId: source.id,
      parentId: null,
      rotation: [1, 0, 0],
      scale: [1, 1, 1],
    });
    expect(free).not.toHaveProperty("geometrySourceId");
    expect(scene.project.game).toEqual(game);
    expect(decodeWorld(encodeWorld(scene.project))).toEqual(scene.project);
    const compact = compactSceneGeometry(scene.project);
    expect(compact.entities[0].geometry).toBeDefined();
    expect(compact.entities[1]).not.toHaveProperty("geometry");
    expect(compact.entities[2]).not.toHaveProperty("geometry");
    expect(compact.entities[3].geometry).toBeDefined();
    expect(projectSchema.parse(JSON.parse(JSON.stringify(compact)))).toEqual(
      scene.project,
    );
  });

  it("propagates source shape and color, retaining compatible per-instance surfaces and placement", () => {
    const sourceGeometry = slottedGeometry("shell");
    const scene = start([
      {
        ...source,
        geometry: sourceGeometry,
        surfaceSlots: [{ slot: "shell", surface: oak }],
      },
    ]);
    const [, copy] = scene.apply(duplicate).entities;
    expect(copy.surfaceSlots).toEqual([{ slot: "shell", surface: oak }]);
    scene.apply({
      type: "set_surface",
      id: copy.id,
      slot: "shell",
      surface: nickel,
    });
    scene.apply({ type: "set_surface", id: copy.id, surface: nickel });
    scene.apply({ type: "set_transform", id: copy.id, position: [18, 0, 0] });
    scene.apply({
      type: "set_behavior",
      id: copy.id,
      behavior: { type: "bounce" },
    });
    scene.apply({ type: "set_label", id: copy.id, label: "Individual label" });
    scene.apply({
      type: "set_geometry",
      id: source.id,
      geometry: { ...sourceGeometry, tint: "#98bba1" },
    });
    const [changedRoot, changedCopy] = scene.project.entities;
    expect(changedCopy).toMatchObject({
      label: "Individual label",
      position: [18, 0, 0],
      behavior: { type: "bounce" },
      geometry: changedRoot.geometry,
      surface: nickel,
      surfaceSlots: [{ slot: "shell", surface: nickel }],
    });
    scene.apply({ type: "set_material", id: source.id, color: "#aabbcc" });
    expect(
      scene.project.entities.map((entity) => [
        entity.color,
        entity.geometry?.tint,
      ]),
    ).toEqual([
      ["#aabbcc", "#aabbcc"],
      ["#aabbcc", "#aabbcc"],
    ]);
    scene.apply({
      type: "set_geometry",
      id: source.id,
      geometry: slottedGeometry("frame"),
    });
    expect(scene.project.entities.map((entity) => entity.surfaceSlots)).toEqual(
      [undefined, undefined],
    );
    expect(scene.project.entities.map((entity) => entity.surface)).toEqual([
      oak,
      nickel,
    ]);
  });

  it("detaches a copy or promotes the first copy when detaching the source", () => {
    const scene = start();
    scene.apply(duplicate);
    scene.apply({ ...duplicate, id: "other" });
    scene.apply({ ...duplicate, id: "detached" });
    scene.apply({ type: "set_surface", id: "copy", surface: nickel });
    const before = scene.project.entities;
    scene.apply({ type: "make_instance_unique", id: "detached" });
    scene.apply({ type: "make_instance_unique", id: source.id });
    const [original, promoted, other, detached] = scene.project.entities;
    expect(original).toEqual(before[0]);
    expect(promoted).toEqual({ ...before[1], geometrySourceId: undefined });
    expect(other).toEqual({ ...before[2], geometrySourceId: promoted.id });
    expect(detached).toEqual({ ...before[3], geometrySourceId: undefined });
    scene.apply({
      type: "set_geometry",
      id: source.id,
      geometry: { kind: "rock" },
    });
    scene.apply({
      type: "set_geometry",
      id: promoted.id,
      geometry: { kind: "pond" },
    });
    expect(
      scene.project.entities.map(({ geometry }) => geometry?.kind),
    ).toEqual(["rock", "pond", "pond", "tree"]);
    expect(() =>
      scene.apply({ type: "make_instance_unique", id: source.id }),
    ).toThrow(/independent/);
  });

  it("rejects edits that break a linked family atomically", () => {
    const scene = start();
    scene.apply(duplicate);
    scene.apply({
      type: "set_behavior",
      id: duplicate.id,
      behavior: { type: "solid" },
      assetPolicy: "new-only",
    });
    const { project, cursor } = scene;
    expect(() => scene.apply({ type: "remove_entity", id: source.id })).toThrow(
      /linked copies/,
    );
    expect(() =>
      scene.apply({
        type: "set_geometry",
        id: source.id,
        geometry: { kind: "tree", detail: "coarse" },
      }),
    ).toThrow(/refined geometry/);
    expect(() =>
      scene.apply({
        type: "set_geometry",
        id: source.id,
        geometry: { kind: "asset", assetId: "kenney.nature.tree-default" },
      }),
    ).toThrow(/new-only/);
    expect(() =>
      scene.apply({
        type: "set_geometry",
        id: duplicate.id,
        geometry: { kind: "rock" },
      }),
    ).toThrow(/unique/);
    expect(() =>
      scene.apply({ type: "set_material", id: duplicate.id, color: "#aabbcc" }),
    ).toThrow(/unique/);
    expect(scene.project).toBe(project);
    expect(scene.cursor).toBe(cursor);
    scene.apply({ type: "remove_entity", id: duplicate.id });
    expect(
      scene.apply({ type: "remove_entity", id: source.id }).entities,
    ).toEqual([]);
  });

  it("rejects unavailable sources, bad parent references, occupied IDs and excess copies", () => {
    const scene = start([source, { ...source, id: "seed", stage: "seed" }]);
    scene.apply({
      type: "create_group",
      group: { id: "group", label: "Group", position: [0, 0, 0] },
    });
    const { project, cursor } = scene;
    expect(() => scene.apply({ ...duplicate, sourceId: "seed" })).toThrow(
      /ready/,
    );
    expect(() => scene.apply({ ...duplicate, sourceId: "group" })).toThrow(
      /source/,
    );
    expect(() => scene.apply({ ...duplicate, id: "group" })).toThrow(/exists/);
    expect(() => scene.apply({ ...duplicate, parentId: "missing" })).toThrow(
      /parent/i,
    );
    expect(scene.project).toBe(project);
    expect(scene.cursor).toBe(cursor);
    const full = start(
      Array.from({ length: MAX_SCENE_ENTITIES }, (_, index) =>
        index === 0 ? source : { ...source, id: `object-${index}` },
      ),
    );
    expect(() => full.apply(duplicate)).toThrow(/object limit/);
  });

  it("rejects missing, chained, cyclic, nonready, and stale saved links", () => {
    const project = start().apply(duplicate);
    const [root, copy] = project.entities;
    const invalidScenes: Entity[][] = [
      [copy],
      [root, { ...copy, geometrySourceId: copy.id }],
      [{ ...root, geometrySourceId: copy.id }, copy],
      [root, copy, { ...copy, id: "nested", geometrySourceId: copy.id }],
      [{ ...root, stage: "coarse" }, copy],
      [root, { ...copy, stage: "seed" }],
      [root, { ...copy, geometry: undefined }],
      [root, { ...copy, color: "#ffffff" }],
      [root, { ...copy, geometry: { kind: "pond", detail: "refined" } }],
    ];
    for (const entities of invalidScenes)
      expect(projectSchema.safeParse({ ...project, entities }).success).toBe(
        false,
      );
    expect(
      projectSchema.parse({ ...project, entities: [root] }).entities[0],
    ).not.toHaveProperty("geometrySourceId");
  });

  it("allows same-stream duplication after opaque geometry and refuses named surface changes it cannot validate", () => {
    const browserGeometry = {
      type: "set_geometry",
      id: source.id,
      geometry: {
        kind: "generated",
        detail: "refined",
        job: {
          backend: "browser-procedural",
          source: {
            version: 1,
            language: "quickjs",
            seed: 17,
            code: "export default { version: 1, output: 'body', nodes: [{ id: 'body', kind: 'box', size: [1, 1, 1] }] }",
          },
        },
      },
    };
    const scene = start([{ ...source, geometry: slottedGeometry("shell") }]);
    scene.apply(duplicate, true);
    scene.apply({
      type: "set_surface",
      id: duplicate.id,
      slot: "shell",
      surface: nickel,
    });
    expect(() => scene.apply(browserGeometry, true)).toThrow(
      /clear named surface assignments/,
    );
    scene.apply({
      type: "set_surface",
      id: duplicate.id,
      slot: "shell",
      surface: null,
    });
    scene.apply(browserGeometry, true);
    scene.apply({ ...duplicate, sourceId: duplicate.id, id: "other" }, true);
    expect(
      scene.project.entities.map(({ stage, geometry, geometrySourceId }) => [
        stage,
        geometry,
        geometrySourceId,
      ]),
    ).toEqual([
      ["ready", undefined, undefined],
      ["ready", undefined, source.id],
      ["ready", undefined, source.id],
    ]);
  });

  it("parses canonical and strict model commands with nullable parent overrides", () => {
    const command = { ...duplicate, parentId: null };
    const makeUnique = { type: "make_instance_unique", id: duplicate.id };
    const wire = {
      ...command,
      parentId: { present: true, value: null },
      rotation: { present: false },
      scale: { present: false },
    };
    expect(decodeStrictSceneCommand(wire)).toEqual(command);
    expect(decodeStrictSceneCommand(makeUnique)).toEqual(makeUnique);
    expect(
      parseModelCommandForProcessing(
        JSON.parse(JSON.stringify(command)),
        false,
        false,
      ),
    ).toEqual(command);
    expect(parseModelCommandForProcessing(makeUnique, false, false)).toEqual(
      makeUnique,
    );
    expect(
      JSON.stringify(modelCommandJSONSchemaForCapabilities(false, false)),
    ).toContain('"duplicate_entity"');
    expect(() =>
      decodeStrictSceneCommand({ ...wire, color: "#ffffff" }),
    ).toThrow();
    expect(
      commandSchema.safeParse({ ...command, color: "#ffffff" }).success,
    ).toBe(false);
    const reservation = {
      type: "reserve_entity",
      entity: {
        id: "spoofed",
        label: "Spoofed",
        position: [0, 0, 0],
        geometrySourceId: source.id,
      },
    };
    expect(() =>
      parseModelCommandForProcessing(reservation, false, false),
    ).toThrow();
    expect(() => start().apply(reservation)).toThrow(/duplicate_entity/);
  });
});
