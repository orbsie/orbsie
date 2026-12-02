import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GameRigidBodySession } from "../src/lib/game-rigid-body";
import {
  GAME_RIGID_BODY_LIMITS,
  gameRigidBodySceneSchema,
  gameRigidBodyStepSchema,
  type GameRigidBodyScene,
} from "../src/lib/game-rigid-body-schema";
import {
  doorInput,
  hingedDoorScene,
  recordDoorFrames,
  runDoorFixture,
} from "./fixtures/game-rigid-body-door";

describe("rigid-body prototype", () => {
  it("pushes an anchored door open and crosses the exit sensor", async () => {
    const { original, restored } = await runDoorFixture();
    const transitions = original.flatMap(({ tick, events }) =>
      events.map((event) => ({ ...event, tick })),
    );
    const doorContact = transitions.find(
      (event) =>
        event.kind === "contact" &&
        event.transition === "begin" &&
        event.firstId === "ball" &&
        event.secondId === "door",
    );
    const sensorCrossing = transitions.filter(
      (event) => event.kind === "sensor" && event.firstId === "ball",
    );
    expect(doorContact).toBeDefined();
    expect(
      sensorCrossing.map(({ transition, secondId }) => [transition, secondId]),
    ).toEqual([
      ["begin", "exit-sensor"],
      ["end", "exit-sensor"],
    ]);
    expect(doorContact!.tick).toBeLessThan(sensorCrossing[0].tick);

    const before = original[0].bodies.find(({ id }) => id === "door")!;
    const after = original[sensorCrossing[0].tick].bodies.find(
      ({ id }) => id === "door",
    )!;
    expect(before.rotation).toEqual([0, 0, 0, 1]);
    expect(Math.abs(after.rotation[1])).toBeGreaterThan(0.45);
    // The left edge of the door remains beside the post as its center moves.
    const [qx, qy, qz, qw] = after.rotation;
    expect(after.position[0] - (1 - 2 * (qy * qy + qz * qz))).toBeCloseTo(
      -1.1,
      2,
    );
    expect(after.position[1] - 2 * (qx * qy + qw * qz)).toBeCloseTo(0.65, 2);
    expect(after.position[2] - 2 * (qx * qz - qw * qy)).toBeCloseTo(0, 2);

    const end = original.at(-1)!;
    expect(
      end.bodies.find(({ id }) => id === "ball")!.position[2],
    ).toBeGreaterThan(2.5);
    expect(restored[0].events).toContainEqual({
      kind: "sensor",
      transition: "begin",
      firstId: "ball",
      secondId: "exit-sensor",
    });
    expect(restored).toEqual(original.slice(restored[0].tick));
  });

  it("canonicalizes declarations and simultaneous impulses across sessions", async () => {
    const reversed: GameRigidBodyScene = {
      ...hingedDoorScene,
      gravity: [-0, -9.81, -0],
      bodies: [...hingedDoorScene.bodies].reverse(),
    };
    const forward = await GameRigidBodySession.create(hingedDoorScene);
    const backward = await GameRigidBodySession.create(reversed);
    try {
      expect(forward.frame()).toEqual(backward.frame());
      const input = {
        impulses: [
          { bodyId: "door", impulse: [0, 0, 0.5] },
          ...doorInput(1).impulses,
        ],
      };
      expect(forward.step(input)).toEqual(
        backward.step({ impulses: [...input.impulses].reverse() }),
      );
      expect(recordDoorFrames(forward, 20)).toEqual(
        recordDoorFrames(backward, 20),
      );
      const checkpoint = forward.checkpoint();
      expect(backward.restore(checkpoint)).toEqual(forward.frame());
      expect(recordDoorFrames(forward, 50)).toEqual(
        recordDoorFrames(backward, 50),
      );
    } finally {
      forward.dispose();
      backward.dispose();
    }
  });

  it("rejects invalid references and inputs before advancing the running scene", async () => {
    const session = await GameRigidBodySession.create(hingedDoorScene);
    try {
      const before = session.frame();
      for (const input of [
        {
          impulses: [
            ...doorInput(1).impulses,
            { bodyId: "ground", impulse: [0, 0, 1] },
          ],
        },
        { impulses: [{ bodyId: "unknown", impulse: [0, 0, 1] }] },
        { impulses: [{ bodyId: "ball", impulse: [0, Infinity, 0] }] },
        {
          impulses: [
            {
              bodyId: "ball",
              impulse: [0, 0, GAME_RIGID_BODY_LIMITS.maxImpulseComponent + 1],
            },
          ],
        },
        { impulses: [...doorInput(1).impulses, ...doorInput(1).impulses] },
        {
          impulses: Array.from(
            { length: GAME_RIGID_BODY_LIMITS.maxImpulsesPerTick + 1 },
            (_, index) => ({ bodyId: `ball-${index}`, impulse: [0, 0, 1] }),
          ),
        },
        { ...doorInput(1), delta: 1 },
        {
          impulses: [{ bodyId: "ball", impulse: [0, 0, 1], point: [0, 0, 0] }],
        },
      ]) {
        expect(() => session.step(input)).toThrow();
        expect(session.frame()).toEqual(before);
      }
      expect(session.step(doorInput(1)).tick).toBe(1);
    } finally {
      session.dispose();
    }
  });

  it("scopes checkpoints to their scene and keeps disposed sessions closed", async () => {
    const session = await GameRigidBodySession.create(hingedDoorScene);
    const modified = await GameRigidBodySession.create({
      ...hingedDoorScene,
      gravity: [0, 0, 0],
    });
    try {
      const checkpoint = session.checkpoint();
      const before = modified.frame();
      expect(() => modified.restore(checkpoint)).toThrow(
        /same rigid-body scene/,
      );
      expect(() => session.restore({ tick: 0 })).toThrow(
        /same rigid-body scene/,
      );
      expect(modified.frame()).toEqual(before);
      session.dispose();
      session.dispose();
      expect(() => session.step()).toThrow(/disposed/);
      expect(() => session.checkpoint()).toThrow(/disposed/);
    } finally {
      session.dispose();
      modified.dispose();
    }
  });

  it("exports the scene and step schemas for structured authoring", () => {
    expect(z.toJSONSchema(gameRigidBodySceneSchema)).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: { version: { const: 1 }, bodies: { type: "array" } },
    });
    expect(z.toJSONSchema(gameRigidBodyStepSchema)).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: { impulses: { type: "array" } },
    });
  });

  it("validates bounded data-only definitions before constructing physics", async () => {
    const [ground, anchor, door, ball, sensor] = hingedDoorScene.bodies;
    for (const input of [
      { ...hingedDoorScene, version: 2 },
      { ...hingedDoorScene, gravity: [0, NaN, 0] },
      { ...hingedDoorScene, bodies: [...hingedDoorScene.bodies, ball] },
      {
        ...hingedDoorScene,
        bodies: Array.from(
          { length: GAME_RIGID_BODY_LIMITS.maxBodies + 1 },
          (_, index) => ({ ...ground, id: `floor-${index}` }),
        ),
      },
      {
        ...hingedDoorScene,
        bodies: [ground, anchor, door, { ...ball, sensor: true }, sensor],
      },
      {
        ...hingedDoorScene,
        bodies: [ground, anchor, door, { ...ball, mass: 0 }, sensor],
      },
      {
        ...hingedDoorScene,
        bodies: [
          ground,
          anchor,
          door,
          { ...ball, position: [0, 0, 129] },
          sensor,
        ],
      },
      {
        ...hingedDoorScene,
        bodies: [
          ground,
          anchor,
          door,
          { ...ball, collider: { shape: "sphere", radius: 0 } },
          sensor,
        ],
      },
      {
        ...hingedDoorScene,
        bodies: [
          ground,
          anchor,
          door,
          { ...ball, collider: { shape: "mesh", triangles: [] } },
          sensor,
        ],
      },
      {
        ...hingedDoorScene,
        bodies: [
          ground,
          anchor,
          door,
          { ...ball, rotation: [0, 0, 0, 1] },
          sensor,
        ],
      },
      {
        ...hingedDoorScene,
        hinge: { ...hingedDoorScene.hinge, type: "spring" },
      },
      {
        ...hingedDoorScene,
        hinge: { ...hingedDoorScene.hinge, axis: [0, 0, 0] },
      },
      {
        ...hingedDoorScene,
        hinge: { ...hingedDoorScene.hinge, limits: [0, 0] },
      },
      {
        ...hingedDoorScene,
        hinge: { ...hingedDoorScene.hinge, dynamicBodyId: "ground" },
      },
      {
        ...hingedDoorScene,
        hinge: { ...hingedDoorScene.hinge, dynamicAnchor: [-0.8, 0, 0] },
      },
      {
        ...hingedDoorScene,
        hinge: { ...hingedDoorScene.hinge, motor: "automatic" },
      },
    ]) {
      expect(gameRigidBodySceneSchema.safeParse(input).success).toBe(false);
    }
    await expect(
      GameRigidBodySession.create({ ...hingedDoorScene, script: () => 1 }),
    ).rejects.toThrow();
  });
});
