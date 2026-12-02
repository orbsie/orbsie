import { describe, expect, it } from "vitest";
import { Matrix4, Mesh, Raycaster, Vector3 } from "three";
import {
  GROUND_CENTER_Y,
  PLAYER_HALF_HEIGHT,
  stepGameplay,
  type PlayerInput,
  type PlayerState,
  type Vec3,
} from "../src/lib/gameplay";
import { entityGeometry } from "../src/lib/geometry";
import {
  blankProject,
  entitySchema,
  geometrySchema,
  modelCommandSchemaForCapabilities,
  projectSchema,
  type Entity,
} from "../src/lib/protocol";
import { composeTransformMatrix } from "../src/lib/scene-transform";
import { rampSupportSurface } from "../src/lib/walkable-ramp";

const ramp = entitySchema.parse({
  id: "ramp",
  label: "Ramp",
  position: [0, 0, 0],
  scale: [2, 1.5, 2],
  color: "#31badc",
  geometry: { kind: "ramp" },
  stage: "ready",
});
const deck = entitySchema.parse({
  id: "deck",
  label: "Deck",
  position: [0, 1.5 - 0.52 * 0.5, 2.5],
  scale: [2, 0.5, 3],
  geometry: { kind: "platform" },
  stage: "ready",
});
const idle = { x: 0, z: 0, jump: false };
const uphill = { ...idle, z: 1 };
const downhill = { ...idle, z: -1 };
const ground = (x: number, z: number): PlayerState => ({
  position: [x, GROUND_CENTER_Y, z],
  velocityY: 0,
});
function advance(
  state: PlayerState,
  input: PlayerInput,
  scene: Entity[] = [ramp, deck],
  matrices?: ReadonlyMap<string, Matrix4>,
  time = 0,
) {
  return stepGameplay(state, input, scene, [], time, 0.04, undefined, matrices);
}

describe("walkable ramp", () => {
  it("walks from the ground over the rendered slope onto the deck and down again", () => {
    let frame: PlayerState = ground(0, -1.23);
    const visits = new Set<string>();
    for (const direction of [uphill, downhill]) {
      for (let step = 0; step < 20; step++) {
        frame = advance(frame, direction);
        const [x, height, z] = frame.position;
        expect(x).toBe(0);
        expect(frame.velocityY).toBe(0);
        expect(height).toBeCloseTo(
          GROUND_CENTER_Y + Math.min(1.5, Math.max(0, ((z + 1) / 2) * 1.5)),
          8,
        );
        visits.add(frame.groundedOn ?? "ground");
      }
    }
    expect(frame.position[2]).toBeCloseTo(-1.23);
    expect(visits).toEqual(new Set(["ground", "ramp", "deck"]));
  });

  it("lands from above and ignores the slope when entering from its side below the surface", () => {
    const below = advance(ground(1.1, 0), { ...idle, x: -1 });
    expect(below.groundedOn).toBeUndefined();
    expect(below.position[1]).toBe(GROUND_CENTER_Y);
    const above = advance({ position: [0, 1.22, 0], velocityY: -2 }, idle);
    expect(above.platformContactId).toBe("ramp");
    expect(above.position[1]).toBeCloseTo(0.75 + PLAYER_HALF_HEIGHT);
    const outside = advance({ position: [1.01, 1.22, 0], velocityY: -2 }, idle);
    expect(outside.groundedOn).toBeUndefined();
    expect(outside.position[1]).toBeLessThan(above.position[1]);
  });

  it("keeps a jump on the last supported frame and falls when walking sideways off", () => {
    const atEdge = advance({ position: [0.95, 1.22, 0], velocityY: -2 }, idle);
    expect(atEdge.platformContactId).toBe("ramp");
    const jump = advance(atEdge, { ...idle, x: 1, jump: true });
    expect(jump.jumped).toBe(true);
    expect(jump.position[0]).toBeGreaterThan(1);
    expect(jump.position[1]).toBeGreaterThan(atEdge.position[1]);
    expect(jump.groundedOn).toBeUndefined();
    const walkOff = advance(atEdge, { ...idle, x: 1 });
    expect(walkOff.jumped).toBeUndefined();
    expect(walkOff.groundedOn).toBeUndefined();
    expect(walkOff.position[1]).toBeLessThan(atEdge.position[1]);
  });

  it("carries a supported player when a root ramp moves", () => {
    const movingRamp: Entity = {
      ...ramp,
      behavior: { type: "move", axis: "x", amplitude: 1, speed: 1 },
    };
    const start = advance({ position: [0.3, 1.22, 0], velocityY: -2 }, idle, [
      movingRamp,
    ]);
    const carried = advance(
      start,
      uphill,
      [movingRamp],
      undefined,
      Math.PI / 2,
    );
    expect(carried.groundedOn).toBe("ramp");
    expect(carried.position[0]).toBeCloseTo(1.3);
    expect(carried.position[1]).toBeCloseTo(0.87 + PLAYER_HALF_HEIGHT);
    expect(carried.position[2]).toBeCloseTo(0.16);
  });

  it("supports yaw when called without any supplied world matrices", () => {
    const rotatedRamp: Entity = { ...ramp, rotation: [0, Math.PI / 2, 0] };
    let frame = ground(-1.17, 0);
    for (let step = 0; step < 8; step++)
      frame = advance(frame, { ...idle, x: 1 }, [rotatedRamp]);
    expect(frame.groundedOn).toBe("ramp");
    expect(frame.position[1]).toBeCloseTo(
      0.75 * (frame.position[0] + 1) + PLAYER_HALF_HEIGHT,
    );
  });

  it("projects support onto the same triangles used by rendering after a parent transform", () => {
    const parent = composeTransformMatrix({
      id: "parent",
      position: [234, 1.4, -512],
      scale: [2, 1.25, 1.5],
      rotation: [0, Math.PI / 3, 0],
    });
    const matrix = parent.multiply(
      composeTransformMatrix({
        ...ramp,
        scale: [-2, 1.5, 2],
        rotation: [0.07, Math.PI / 5, 0.02],
      }),
    );
    const geometry = entityGeometry(ramp);
    const mesh = new Mesh(geometry);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    mesh.updateMatrixWorld(true);
    try {
      for (const local of [
        [0.21, 0.19, -0.31],
        [-0.32, 0.85, 0.35],
      ] as Vec3[]) {
        const point = new Vector3(...local).applyMatrix4(matrix);
        const ray = new Raycaster(
          point.clone().add(new Vector3(0, 3, 0)),
          new Vector3(0, -1, 0),
        );
        const hit = ray.intersectObject(mesh)[0];
        expect(hit.point.y).toBeCloseTo(point.y, 9);
        const surface = rampSupportSurface(matrix);
        expect(surface?.heightAt(point.toArray())).toBeCloseTo(hit.point.y, 9);
        const frame = advance(
          {
            position: [point.x, point.y + PLAYER_HALF_HEIGHT + 0.05, point.z],
            velocityY: -2,
          },
          idle,
          [ramp],
          new Map([[ramp.id, matrix]]),
        );
        expect(frame.groundedOn).toBe("ramp");
        expect(frame.position[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(
          hit.point.y,
          9,
        );
      }
    } finally {
      geometry.dispose();
    }
  });

  it("validates bounded ramp recipes and usable world transforms", () => {
    expect(geometrySchema.parse({ kind: "ramp" })).toEqual({
      kind: "ramp",
      detail: "refined",
    });
    expect(
      modelCommandSchemaForCapabilities(false, false).safeParse({
        type: "set_geometry",
        id: "ramp",
        geometry: { kind: "ramp" },
      }).success,
    ).toBe(true);
    expect(geometrySchema.safeParse({ kind: "ramp", parts: [] }).success).toBe(
      false,
    );
    expect(
      entitySchema.safeParse({ ...ramp, scale: [101, 1.5, 2] }).success,
    ).toBe(false);
    expect(
      entitySchema.safeParse({ ...ramp, scale: [2, Infinity, 2] }).success,
    ).toBe(false);

    const project = { ...blankProject(), entities: [ramp, deck] };
    expect(projectSchema.safeParse(project).success).toBe(true);
    for (const replacement of [
      { ...ramp, scale: [2, 0, 2] },
      { ...ramp, rotation: [Math.PI, 0, 0] },
    ]) {
      expect(
        projectSchema.safeParse({ ...project, entities: [replacement] })
          .success,
      ).toBe(false);
    }
  });
});
