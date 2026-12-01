import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import {
  applyOperation,
  blankProject,
  commandSchema,
  committed,
  MAX_SCENE_ANCHORS,
  MAX_SCENE_POSITION,
  modelCommandSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
  type Command,
  type Cursor,
  type Entity,
  type Group,
  type Project,
} from "../src/lib/protocol";
import { encodeWorld, decodeWorld } from "../src/lib/export";
import { resolveSceneTransforms } from "../src/lib/scene-transform";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";

function entity(id: string, overrides: Record<string, unknown> = {}): Entity {
  return {
    id,
    label: id,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#6ead60",
    stage: "ready",
    geometry: { kind: "tree", detail: "refined" },
    ...overrides,
  } as Entity;
}

function group(id: string, overrides: Record<string, unknown> = {}): Group {
  return {
    id,
    label: id,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    ...overrides,
  } as Group;
}

function operation(
  project: Project,
  cursor: Cursor,
  command: Command,
  operationId = `op-${cursor.sequence + 1}`,
) {
  return applyOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: cursor.runId,
      operationId,
      sequence: cursor.sequence + 1,
      baseRevision: project.revision,
      command,
    },
    cursor,
  );
}

function start() {
  return {
    project: blankProject(),
    cursor: { runId: "hierarchy", sequence: 0, seen: new Set<string>() },
  } satisfies { project: Project; cursor: Cursor };
}

describe("scene hierarchy protocol", () => {
  it("keeps new fields omitted when decoding a flat project", () => {
    const parsed = projectSchema.parse({
      ...blankProject(),
      entities: [entity("leaf")],
    });
    expect(parsed).not.toHaveProperty("groups");
    expect(parsed.entities[0]).not.toHaveProperty("rotation");
    expect(parsed.entities[0]).not.toHaveProperty("parentId");
    expect(parsed.entities[0]).not.toHaveProperty("anchors");
  });

  it("validates the shared graph at the project boundary", () => {
    const invalidProjects = [
      {
        groups: [group("a"), group("a")],
        entities: [],
      },
      {
        groups: [group("a", { parentId: "missing" })],
        entities: [],
      },
      {
        groups: [group("a", { parentId: "b" }), group("b", { parentId: "a" })],
        entities: [],
      },
      {
        groups: [group("a", { scale: [1, 0, 1] })],
        entities: [],
      },
      {
        groups: [group("a")],
        entities: [entity("a")],
      },
      {
        groups: [],
        entities: [entity("leaf", { parentId: "missing" })],
      },
    ];
    for (const scene of invalidProjects)
      expect(
        projectSchema.safeParse({ ...blankProject(), ...scene }).success,
      ).toBe(false);

    const tooDeep = Array.from({ length: 33 }, (_, index) =>
      group(`g${index}`, index ? { parentId: `g${index - 1}` } : {}),
    );
    expect(
      projectSchema.safeParse({
        ...blankProject(),
        groups: tooDeep,
        entities: [],
      }).success,
    ).toBe(false);
  });

  it("creates, transforms, reparents, and removes groups atomically", () => {
    let { project, cursor } = start();
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("parent", { position: [1, 0, 3] }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("other", { position: [10, 0, 0] }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "reserve_entity",
      entity: entity("leaf", {
        stage: "seed",
        geometry: undefined,
        position: [2, 0, 0],
      }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "leaf",
      parentId: "parent",
      keepWorldTransform: false,
    }));
    expect(
      resolveSceneTransforms(project).entities.get("leaf")?.worldPosition,
    ).toEqual([3, 0, 3]);

    ({ project, cursor } = operation(project, cursor, {
      type: "set_group_transform",
      id: "parent",
      position: [5, 0, 3],
      rotation: [0, Math.PI / 2, 0],
      scale: [2, 2, 2],
    }));
    expect(project.groups?.find((g) => g.id === "parent")).toMatchObject({
      position: [5, 0, 3],
      rotation: [0, Math.PI / 2, 0],
      scale: [2, 2, 2],
    });
    expect(() =>
      operation(project, cursor, { type: "remove_group", id: "parent" }),
    ).toThrow(/children/i);
    expect(project.revision).toBe(5);

    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "leaf",
      parentId: null,
      keepWorldTransform: false,
    }));
    ({ project } = operation(project, cursor, {
      type: "remove_group",
      id: "parent",
    }));
    expect(project.groups?.map((g) => g.id)).toEqual(["other"]);
  });

  it("preserves local and world reparenting modes", () => {
    let { project, cursor } = start();
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("a", { position: [10, 0, 0] }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("b", { position: [20, 0, 0] }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "reserve_entity",
      entity: entity("leaf", {
        stage: "seed",
        geometry: undefined,
        position: [1, 0, 0],
      }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "leaf",
      parentId: "a",
      keepWorldTransform: false,
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "leaf",
      parentId: "b",
      keepWorldTransform: false,
    }));
    let scene = resolveSceneTransforms(project);
    expect(project.entities[0].position).toEqual([1, 0, 0]);
    expect(scene.entities.get("leaf")?.worldPosition).toEqual([21, 0, 0]);

    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "leaf",
      parentId: "a",
      keepWorldTransform: true,
    }));
    scene = resolveSceneTransforms(project);
    expect(scene.entities.get("leaf")?.worldPosition).toEqual([21, 0, 0]);
    expect(project.entities[0].position).toEqual([11, 0, 0]);
  });

  it("rejects missing parents, cycles, and shear without changing state", () => {
    let { project, cursor } = start();
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("a"),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("b", { rotation: [0, Math.PI / 4, 0], scale: [2, 1, 3] }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "reserve_entity",
      entity: entity("leaf", { stage: "seed", geometry: undefined }),
    }));
    const beforeMissing = structuredClone(project);
    const cursorBeforeMissing = {
      ...cursor,
      seen: new Set(cursor.seen),
    };
    expect(() =>
      operation(project, cursor, {
        type: "set_parent",
        id: "leaf",
        parentId: "missing",
        keepWorldTransform: false,
      }),
    ).toThrow(/missing|group/i);
    expect(project).toEqual(beforeMissing);
    expect(cursor).toEqual(cursorBeforeMissing);

    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "a",
      parentId: "b",
      keepWorldTransform: false,
    }));
    const beforeCycle = structuredClone(project);
    const cursorBeforeCycle = { ...cursor, seen: new Set(cursor.seen) };
    expect(() =>
      operation(project, cursor, {
        type: "set_parent",
        id: "b",
        parentId: "a",
        keepWorldTransform: false,
      }),
    ).toThrow(/cycle/i);
    expect(project).toEqual(beforeCycle);
    expect(cursor).toEqual(cursorBeforeCycle);

    // The parent has a rotated nonuniform scale. Keeping the root entity's
    // world matrix would require a sheared local transform.
    const beforeShear = structuredClone(project);
    const cursorBeforeShear = { ...cursor, seen: new Set(cursor.seen) };
    expect(() =>
      operation(project, cursor, {
        type: "set_parent",
        id: "leaf",
        parentId: "b",
        keepWorldTransform: true,
      }),
    ).toThrow(/shear|represent/i);
    expect(project).toEqual(beforeShear);
    expect(cursor).toEqual(cursorBeforeShear);
  });

  it("advertises integrated hierarchy through the model schema", () => {
    expect(
      commandSchema.safeParse({
        type: "set_transform",
        id: "leaf",
        rotation: [0, 0.5, 0],
      }).success,
    ).toBe(true);
    const advertised = modelCommandSchemaForCapabilities(false, false);
    const reservation = entity("leaf", { rotation: [0, 0.5, 0] });
    delete reservation.geometry;
    expect(
      advertised.safeParse({
        type: "set_transform",
        id: "leaf",
        rotation: [0, 0.5, 0],
      }).success,
    ).toBe(true);
    expect(
      advertised.safeParse({
        type: "reserve_entity",
        entity: reservation,
      }).success,
    ).toBe(true);
    expect(
      advertised.safeParse({
        type: "create_group",
        group: group("g"),
      }).success,
    ).toBe(true);
  });

  it("recovers ready geometry while retaining the current valid hierarchy", () => {
    let { project, cursor } = start();
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("a"),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("b", { position: [10, 0, 0] }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "reserve_entity",
      entity: entity("child", {
        stage: "seed",
        geometry: undefined,
        position: [1, 0, 0],
        assetPolicy: "new-only",
      }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "child",
      parentId: "a",
      keepWorldTransform: false,
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_geometry",
      id: "child",
      geometry: { kind: "tree", detail: "refined" },
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "reserve_entity",
      entity: entity("unrelated", {
        stage: "seed",
        geometry: undefined,
        position: [7, 0, 0],
      }),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_geometry",
      id: "unrelated",
      geometry: { kind: "tree", detail: "refined" },
    }));
    const baseline = structuredClone(project);

    ({ project, cursor } = operation(project, cursor, {
      type: "set_geometry",
      id: "child",
      geometry: { kind: "tree", detail: "coarse" },
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_parent",
      id: "child",
      parentId: "b",
      keepWorldTransform: false,
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "remove_group",
      id: "a",
    }));
    ({ project } = operation(project, cursor, {
      type: "set_transform",
      id: "unrelated",
      position: [8, 0, 0],
    }));
    const checkpoint = committed(project, baseline);
    expect(checkpoint.groups?.map((g) => g.id)).toEqual(["b"]);
    expect(checkpoint.entities[0]).toMatchObject({
      parentId: "b",
      position: [1, 0, 0],
      stage: "ready",
      geometry: baseline.entities[0].geometry,
      color: baseline.entities[0].color,
      assetPolicy: "new-only",
    });
    expect(checkpoint.entities[1].position).toEqual([8, 0, 0]);
    expect(() => projectSchema.parse(checkpoint)).not.toThrow();
  });

  it("round-trips hierarchy through world encoding", () => {
    const project = projectSchema.parse({
      ...blankProject(),
      groups: [
        group("outer", { position: [1, 2, 3], rotation: [0.1, 0.2, 0.3] }),
        group("inner", { parentId: "outer", scale: [2, 2, 2] }),
      ],
      entities: [
        entity("leaf", {
          parentId: "inner",
          position: [4, 0, 0],
          rotation: [0, 0.5, 0],
        }),
      ],
    });
    const decoded = decodeWorld(encodeWorld(project));
    expect(decoded.groups).toEqual(project.groups);
    expect(decoded.entities).toEqual(project.entities);
  });
});

describe("named scene anchors", () => {
  const source = { id: "source", name: "mount" };
  const target = { id: "target", name: "socket" };
  const align = { type: "align_anchors", source, target } as const;
  const mount = { name: "mount", position: [0.2, 1.6, 0.1] } as const;
  const socket = { name: "socket", position: [-1.1, 0.8, -0.4] } as const;

  function nestedScene() {
    const { project, cursor } = start();
    return {
      cursor,
      project: projectSchema.parse({
        ...project,
        groups: [
          group("frame", {
            position: [-3, 1, 5],
            rotation: [0.3, 0.6, 0.1],
            scale: [1.5, 2.1, 0.9],
          }),
          group("support", {
            parentId: "frame",
            position: [0.6, -0.5, 2],
            rotation: [0.1, -0.3, 0.3],
            scale: [0.5, 0.8, 2.3],
          }),
          group("source", {
            parentId: "support",
            position: [1, 2, 3],
            rotation: [-0.3, 0.5, 0.1],
            scale: [0.7, 1.2, 2.1],
            anchors: [mount],
          }),
          group("target-frame", {
            parentId: "frame",
            position: [3, -1, 6],
            rotation: [0.7, -0.2, 0.3],
            scale: [1.2, 0.8, 1.3],
          }),
        ],
        entities: [
          entity("child", { parentId: "source", position: [2, 0, 1] }),
          entity("sibling", { parentId: "support", position: [3, 0, 1] }),
          entity("target", {
            parentId: "target-frame",
            position: [-6, 3, 10],
            rotation: [0.9, 0.3, -0.2],
            scale: [1.2, 0.1, 0.2],
            anchors: [socket],
          }),
        ],
      }),
    };
  }

  it("sets, replaces, removes, and round-trips anchors with stable node IDs", () => {
    let { project, cursor } = start();
    ({ project, cursor } = operation(project, cursor, {
      type: "create_group",
      group: group("target"),
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "reserve_entity",
      entity: entity("source"),
    }));
    for (const [id, anchor] of [
      ["source", mount],
      ["target", socket],
      ["source", { name: "end", position: [0, 2, 0] }],
      ["source", { name: "mount", position: [0.13, 0, 1] }],
    ] as const) {
      ({ project, cursor } = operation(project, cursor, {
        type: "set_anchor",
        id,
        anchor: { name: anchor.name, position: [...anchor.position] },
      }));
    }
    expect(project.entities[0].anchors).toEqual([
      { name: "mount", position: [0.13, 0, 1] },
      { name: "end", position: [0, 2, 0] },
    ]);
    ({ project, cursor } = operation(project, cursor, {
      type: "remove_anchor",
      id: "source",
      name: "end",
    }));
    ({ project, cursor } = operation(project, cursor, {
      type: "set_geometry",
      id: "source",
      geometry: { kind: "tree", detail: "refined" },
    }));
    const restored = decodeWorld(encodeWorld(project));
    expect(restored.entities[0]).toMatchObject({
      id: "source",
      anchors: [{ name: "mount", position: [0.13, 0, 1] }],
    });
    expect(restored.groups?.[0]).toMatchObject({
      id: "target",
      anchors: [socket],
    });
    const removed = operation(project, cursor, {
      type: "remove_anchor",
      id: "target",
      name: "socket",
    }).project;
    expect(removed.groups?.[0].anchors).toEqual([]);
    expect(project.groups?.[0].anchors).toEqual([socket]);
  });

  it("moves a nested group and its child to a nested entity anchor", () => {
    const { project, cursor } = nestedScene();
    const before = resolveSceneTransforms(project);
    const beforeGroup = before.get("source")!;
    const beforeChild = before.get("child")!;
    const moved = operation(project, cursor, align).project;
    const scene = resolveSceneTransforms(moved);
    const movedGroup = scene.get("source")!;
    const movedAnchor = new Vector3(...mount.position).applyMatrix4(
      movedGroup.worldMatrix,
    );
    const targetAnchor = new Vector3(...socket.position).applyMatrix4(
      before.get("target")!.worldMatrix,
    );

    expect(movedAnchor.distanceTo(targetAnchor)).toBeLessThan(1e-10);
    expect(moved.groups?.[2]).toEqual({
      ...project.groups?.[2],
      position: moved.groups?.[2].position,
    });
    expect(moved.groups?.[2].position).not.toEqual(
      project.groups?.[2].position,
    );
    expect(moved.groups?.[1]).toBe(project.groups?.[1]);
    expect(moved.entities).toBe(project.entities);
    expect(scene.get("sibling")!.worldMatrix).toEqual(
      before.get("sibling")!.worldMatrix,
    );
    expect(scene.get("target")!.worldMatrix).toEqual(
      before.get("target")!.worldMatrix,
    );
    const groupDelta = new Vector3(...movedGroup.worldPosition).sub(
      new Vector3(...beforeGroup.worldPosition),
    );
    const childDelta = new Vector3(...scene.get("child")!.worldPosition).sub(
      new Vector3(...beforeChild.worldPosition),
    );
    expect(childDelta.distanceTo(groupDelta)).toBeLessThan(1e-10);
  });

  it("moves a nested entity without changing its group anchor or its local orientation", () => {
    const { project, cursor } = nestedScene();
    const applied = operation(project, cursor, {
      ...align,
      source: target,
      target: source,
    });
    const scene = resolveSceneTransforms(applied.project);
    const movedPoint = new Vector3(...socket.position).applyMatrix4(
      scene.get("target")!.worldMatrix,
    );
    const fixedPoint = new Vector3(...mount.position).applyMatrix4(
      scene.get("source")!.worldMatrix,
    );
    expect(movedPoint.distanceTo(fixedPoint)).toBeLessThan(1e-10);
    expect(applied.project.groups).toBe(project.groups);
    expect(applied.project.entities[2]).toEqual({
      ...project.entities[2],
      position: applied.project.entities[2].position,
    });

    const later = operation(applied.project, applied.cursor, {
      type: "set_group_transform",
      id: "source",
      position: [0, 1, 0],
    }).project;
    expect(later.entities[2]).toBe(applied.project.entities[2]);
    expect(resolveSceneTransforms(later).get("target")!.worldMatrix).toEqual(
      scene.get("target")!.worldMatrix,
    );
  });

  it("retains a flat anchor move and removal when checkpointing over coarse geometry", () => {
    const { project, cursor } = start();
    const baseline = projectSchema.parse({
      ...project,
      entities: [
        entity("source", { anchors: [mount] }),
        entity("target", { position: [3, 0, 0], anchors: [socket] }),
      ],
    });
    const aligned = operation(baseline, cursor, align);
    const removed = operation(aligned.project, aligned.cursor, {
      type: "remove_anchor",
      id: "source",
      name: "mount",
    });
    const coarse = operation(removed.project, removed.cursor, {
      type: "set_geometry",
      id: "source",
      geometry: { kind: "tree", detail: "coarse" },
    });
    expect(committed(coarse.project, baseline).entities[0]).toMatchObject({
      anchors: [],
      position: aligned.project.entities[0].position,
      geometry: baseline.entities[0].geometry,
      stage: "ready",
    });
  });

  it("rejects invalid names, nonfinite or oversized points, duplicates, and excess anchors", () => {
    const { project, cursor } = start();
    const fullAnchors = Array.from(
      { length: MAX_SCENE_ANCHORS },
      (_, index) => ({
        name: `p${index}`,
        position: [0, 0, 0],
      }),
    );
    const full = projectSchema.parse({
      ...project,
      entities: [entity("source", { anchors: fullAnchors })],
    });
    expect(() =>
      operation(full, cursor, {
        type: "set_anchor",
        id: "source",
        anchor: { name: "overflow", position: [0, 0, 0] },
      }),
    ).toThrow(/limit/i);
    expect(full.entities[0].anchors).toEqual(fullAnchors);
    expect(
      operation(full, cursor, {
        type: "set_anchor",
        id: "source",
        anchor: { name: "p0", position: [100, 0, -100] },
      }).project.entities[0].anchors,
    ).toHaveLength(MAX_SCENE_ANCHORS);
    for (const anchor of [
      { name: "bad name", position: [0, 0, 0] },
      { name: "x".repeat(49), position: [0, 0, 0] },
      { name: "valid", position: [0, 101, 0] },
      { name: "valid", position: [0, Infinity, 0] },
      { name: "valid", position: [0, NaN, 0] },
    ])
      expect(
        commandSchema.safeParse({ type: "set_anchor", id: "source", anchor })
          .success,
      ).toBe(false);

    for (const anchors of [
      [mount, mount],
      [...fullAnchors, mount],
    ]) {
      expect(
        projectSchema.safeParse({
          ...project,
          entities: [entity("source", { anchors })],
        }).success,
      ).toBe(false);
      expect(
        projectSchema.safeParse({
          ...project,
          groups: [group("target", { anchors })],
        }).success,
      ).toBe(false);
    }
  });

  it("rejects invalid references and alignment to a descendant atomically", () => {
    const { project, cursor } = nestedScene();
    const withChildAnchor = operation(project, cursor, {
      type: "set_anchor",
      id: "child",
      anchor: { ...socket, position: [...socket.position] },
    });
    const before = structuredClone(withChildAnchor.project);
    const cursorBefore = structuredClone(withChildAnchor.cursor);
    const invalid = [
      [
        { ...align, source: { ...source, id: "missing" } },
        /node missing does not exist/i,
      ],
      [
        { ...align, target: { ...target, id: "missing" } },
        /target missing does not exist/i,
      ],
      [
        { ...align, source: { ...source, name: "missing" } },
        /source has no anchor named missing/i,
      ],
      [
        { ...align, target: { ...target, name: "missing" } },
        /target has no anchor named missing/i,
      ],
      [{ ...align, target: source }, /itself/i],
      [{ ...align, target: { ...target, id: "child" } }, /descendant/i],
      [
        { type: "remove_anchor", id: "source", name: "missing" },
        /source has no anchor named missing/i,
      ],
    ] satisfies [Command, RegExp][];
    for (const [command, message] of invalid)
      expect(() =>
        operation(withChildAnchor.project, withChildAnchor.cursor, command),
      ).toThrow(message);
    expect(withChildAnchor.project).toEqual(before);
    expect(withChildAnchor.cursor).toEqual(cursorBefore);
  });

  it("rejects out-of-range, singular, and numerically unusable alignment atomically", () => {
    const { project, cursor } = start();
    const origin = { name: "mount", position: [0, 0, 0] };
    const targetOrigin = { name: "socket", position: [0, 0, 0] };
    const tiny = Array.from({ length: 4 }, (_, index) =>
      group(`tiny${index}`, {
        ...(index > 0 && { parentId: `tiny${index - 1}` }),
        scale: [1e-30, 1e-30, 1e-30],
      }),
    );
    const huge = Array.from({ length: 8 }, (_, index) =>
      group(`huge${index}`, {
        ...(index > 0 && { parentId: `huge${index - 1}` }),
        ...(index === 7 && { position: [1e6, 0, 0] }),
        scale: [100, 100, 100],
      }),
    );
    for (const [groups, sourceOverrides, targetOverrides, message] of [
      [
        [],
        {},
        {
          position: [MAX_SCENE_POSITION, 0, 0],
          anchors: [{ ...targetOrigin, position: [1, 0, 0] }],
        },
        /local position range/i,
      ],
      [[], {}, { scale: [0, 1, 1] }, /singular/i],
      [tiny, { parentId: "tiny3" }, {}, /singular/i],
      [
        [group("subnormal", { scale: [1e-320, 1, 1] })],
        { parentId: "subnormal" },
        {},
        /nonfinite matrix/i,
      ],
      [
        huge,
        { parentId: "huge7" },
        { position: [0.13, 0, 0] },
        /numerical precision/i,
      ],
    ] as const) {
      const scene = projectSchema.parse({
        ...project,
        groups,
        entities: [
          entity("source", { anchors: [origin], ...sourceOverrides }),
          entity("target", { anchors: [targetOrigin], ...targetOverrides }),
        ],
      });
      const before = structuredClone(scene);
      expect(() => operation(scene, cursor, align)).toThrow(message);
      expect(scene).toEqual(before);
      expect(cursor.sequence).toBe(0);
      expect(cursor.seen.size).toBe(0);
    }
  });

  it("accepts all three anchor commands in strict and NDJSON model streams", () => {
    const commands = [
      {
        type: "set_anchor",
        id: "source",
        anchor: { ...mount, position: [...mount.position] },
      },
      { type: "remove_anchor", ...source },
      align,
    ] satisfies Command[];
    for (const command of commands) {
      expect(
        modelCommandSchemaForCapabilities(false, true).parse(command),
      ).toEqual(command);
      const decoded = decodeStrictSceneCommand(command, false, true);
      expect(decoded).toEqual(command);
      expect(parseModelCommandForProcessing(decoded, false, true)).toEqual(
        command,
      );
    }
  });
});
