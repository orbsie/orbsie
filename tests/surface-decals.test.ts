import { Quaternion, Euler, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { entityGeometry } from "../src/lib/geometry";
import { worldContactBoundsForEntity } from "../src/lib/gameplay";
import { GameSession } from "../src/lib/game-session";
import {
  applyOperation,
  blankProject,
  commandSchema,
  committed,
  projectSchema,
  type Cursor,
} from "../src/lib/protocol";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
} from "../src/lib/scene-runtime";
import { SURFACE_DECAL_LIFT } from "../src/lib/surface-decals";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";

const stamp = {
  type: "set_surface_decal",
  id: "badge",
  targetId: "panel",
  label: "Badge",
  position: [0.5, 0, 0.5],
  normal: [0, 0, 1],
  shape: "ring",
  width: 0.5,
  height: 0.7,
  color: "#ff00ff",
  surface: {
    id: "white-oak-grain",
    atlas: { u0: 0, v0: 0, u1: 0.5, v1: 0.75 },
  },
};

function fixture() {
  let project = projectSchema.parse({
    ...blankProject(),
    groups: [{ id: "stand", label: "Stand", position: [2, 3, 4] }],
    entities: [
      {
        id: "panel",
        label: "Panel",
        parentId: "stand",
        position: [0, 0, 0],
        stage: "ready",
        geometry: { kind: "custom" },
      },
    ],
  });
  let cursor: Cursor = { sequence: 0, runId: "decal-run", seen: new Set() };
  function apply(command: unknown) {
    const result = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        operationId: `op-${cursor.sequence + 1}`,
        sequence: cursor.sequence + 1,
        baseRevision: project.revision,
        command,
      },
      cursor,
    );
    project = result.project;
    cursor = result.cursor;
    return project;
  }
  return { project, apply };
}

describe("surface decals", () => {
  it("keeps the decal independently editable and follows target and ancestor transforms", () => {
    const { project, apply } = fixture();
    const first = apply(stamp);
    expect(first.entities[0]).toBe(project.entities[0]);
    expect(
      resolveRuntimeScene(first).entities.get("badge")!.worldPosition,
    ).toEqual([2.5, 3, 4.5]);
    apply({ type: "set_transform", id: "panel", position: [1, 2, 3] });
    const moved = apply({
      type: "set_group_transform",
      id: "stand",
      position: [5, 6, 7],
    });
    expect(
      resolveRuntimeScene(moved).entities.get("badge")!.worldPosition,
    ).toEqual([6.5, 8, 10.5]);
    expect(moved.entities[1]).toBe(first.entities[1]);
    const edited = apply({ ...stamp, shape: "ellipse", normal: [0, 1, 0] });
    expect(edited.entities).toHaveLength(2);
    expect(edited.entities[1].geometry).toMatchObject({
      targetId: "panel",
      shape: "ellipse",
    });
    const serialized = projectSchema.parse(JSON.parse(JSON.stringify(edited)));
    expect(serialized.entities[1].surface).toEqual({
      ...stamp.surface,
      projection: "xy",
    });
    const rotation = new Quaternion().setFromEuler(
      new Euler(...serialized.entities[1].rotation!),
    );
    expect(new Vector3(0, 0, 1).applyQuaternion(rotation).y).toBeCloseTo(1);
    expect(apply({ type: "remove_entity", id: "panel" }).entities).toHaveLength(
      0,
    );
  });

  it("uses real open ring geometry, follows play overrides and contributes no collision bounds", () => {
    const { apply } = fixture();
    const project = apply(stamp);
    const [, decal] = project.entities;
    const scene = resolveRuntimeScene(project);
    const pose = runtimeEntityMatrix(scene, decal, 0, undefined, (id) =>
      id === "panel" ? { position: [10, 20, 30] } : undefined,
    );
    expect(pose.elements.slice(12, 15)).toEqual([10.5, 20, 30.5]);
    expect(worldContactBoundsForEntity(decal, pose)).toBeUndefined();
    const session = new GameSession();
    session.sync(
      project.id,
      {
        variables: [],
        rules: [
          {
            id: "hide",
            trigger: { type: "click", entityId: "panel" },
            conditions: [],
            actions: [
              { type: "set_visibility", entityId: "panel", visible: false },
            ],
          },
        ],
      },
      0,
    );
    session.advance(0, []);
    expect(session.effectiveEntity(decal)).toBe(decal);
    session.queueClick("panel");
    session.advance(0, []);
    expect(session.effectiveEntity(decal)).toBeNull();
    const geometry = entityGeometry(decal);
    const vertex = geometry.getAttribute("position");
    for (let i = 0; i < vertex.count; i++) {
      expect(vertex.getZ(i)).toBeCloseTo(SURFACE_DECAL_LIFT);
      expect(
        Math.hypot(vertex.getX(i) / 0.5, vertex.getY(i) / 0.7),
      ).toBeGreaterThan(0.28);
    }
    geometry.dispose();
  });

  it("saves without orphan decals and retains a decal when the baseline recovers its target", () => {
    const { apply } = fixture();
    const lastReady = apply(stamp);
    const draft = apply({
      type: "set_geometry",
      id: "panel",
      geometry: { kind: "custom", detail: "coarse" },
    });
    expect(committed(draft).entities).toEqual([]);
    expect(committed(draft, lastReady).entities.map(({ id }) => id)).toEqual([
      "panel",
      "badge",
    ]);
  });

  it("hides decals on collected legacy props and restores them on restart", () => {
    const { apply } = fixture();
    const project = apply(stamp);
    const decal = project.entities[1];
    const session = new GameSession();
    session.sync(project.id, undefined, 0);
    expect(session.effectiveEntity(decal)).toBe(decal);
    session.emitCollections(["panel"]);
    expect(session.effectiveEntity(decal)).toBeNull();
    session.sync(project.id, undefined, 1);
    expect(session.effectiveEntity(decal)).toBe(decal);
  });

  it("bounds the stamp inputs and rejects missing or decal targets", () => {
    const { apply } = fixture();
    for (const invalid of [
      { normal: [0, 0, 0] },
      { width: Infinity },
      { position: [101, 0, 0] },
      { surface: { id: "https://example.invalid/texture.png" } },
    ])
      expect(commandSchema.safeParse({ ...stamp, ...invalid }).success).toBe(
        false,
      );
    expect(() => apply({ ...stamp, targetId: "missing" })).toThrow(
      "existing, ready",
    );
    apply(stamp);
    expect(() => apply({ ...stamp, id: "second", targetId: "badge" })).toThrow(
      "existing, ready",
    );
    expect(() =>
      apply({ type: "set_behavior", id: "badge", behavior: { type: "solid" } }),
    ).toThrow();
  });

  it("round-trips the decal through strict authoring output", () => {
    const absent = { present: false };
    const { id, atlas } = stamp.surface;
    const decoded = decodeStrictSceneCommand({
      ...stamp,
      rollDegrees: absent,
      surface: {
        present: true,
        value: {
          id,
          repeatMeters: absent,
          uvTransform: absent,
          atlas: { present: true, value: atlas },
        },
      },
    });
    expect(commandSchema.parse(decoded)).toEqual(stamp);
  });
});
