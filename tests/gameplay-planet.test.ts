import { Matrix4, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { runAuthoringPlaytest } from "../src/lib/authoring-playtest";
import {
  gameProgramSchema,
  type PlanetPlayerController,
} from "../src/lib/game-program";
import {
  PLAYER_HALF_HEIGHT,
  playerSpawnForProject,
  stepGameplay,
  type GameplayStep,
  type PlayerInput,
  type PlayerState,
  type Vec3,
} from "../src/lib/gameplay";
import {
  planetFollowCamera,
  planetPlayerQuaternion,
} from "../src/lib/planet-controller";
import {
  playerControlsHelp,
  playerSpaceControl,
} from "../src/lib/player-controls";
import { playerGameplayInput } from "../src/lib/player-input";
import { blankProject, projectSchema, type Entity } from "../src/lib/protocol";

const controller: PlanetPlayerController = {
  type: "planet",
  center: [2, -3, 4],
  radius: 4,
};
const surfaceRadius = controller.radius + PLAYER_HALF_HEIGHT;
const idle: PlayerInput = { x: 0, z: 0, jump: false };
const forward: PlayerInput = { ...idle, z: -1 };
const center = new Vector3(...controller.center);
const start = (spawn?: Vec3): PlayerState => ({
  position: playerSpawnForProject({
    entities: [],
    game: { controller, spawn, variables: [], rules: [] },
  }),
  velocityY: 0,
});

function at(angle: number, height = PLAYER_HALF_HEIGHT): Vec3 {
  return center
    .clone()
    .addScaledVector(
      new Vector3(0, Math.cos(angle), -Math.sin(angle)),
      controller.radius + height,
    )
    .toArray();
}

function step(
  state: PlayerState,
  input: PlayerInput,
  dt = 1 / 60,
  entities: Entity[] = [],
  collected: readonly string[] = [],
  matrices?: ReadonlyMap<string, Matrix4>,
): GameplayStep {
  return stepGameplay(
    state,
    input,
    entities,
    collected,
    0,
    dt,
    undefined,
    matrices,
    controller,
  );
}

function expectVector(actual: Vec3, expected: Vec3) {
  for (const [axis, component] of actual.entries())
    expect(component).toBeCloseTo(expected[axis], 9);
}

function radialProp(
  id: string,
  angle: number,
  dimensions: Vec3,
  type: "collect" | "solid",
): Entity {
  return {
    id,
    label: id,
    position: at(angle, dimensions[1] / 2),
    rotation: [-angle, 0, 0],
    scale: [1, 1, 1],
    stage: "ready",
    color: "#778844",
    behavior: { type },
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          scale: dimensions,
          position: [0, 0, 0],
          color: "#778844",
        },
      ],
    },
  };
}

describe("planet gameplay", () => {
  it("bounds the controller and projects authored spawns to the surface", () => {
    const valid = gameProgramSchema.parse({ controller });
    expect(valid.controller).toEqual(controller);
    expectVector(start().position, at(0));
    expectVector(start(controller.center).position, at(0));
    expectVector(start(at(Math.PI, 10)).position, at(Math.PI));

    for (const invalid of [
      { ...controller, radius: 0.01 },
      { ...controller, radius: 129 },
      { ...controller, radius: Infinity },
      { ...controller, center: [Infinity, 0, 0] },
      { ...controller, repeat: "press" },
    ])
      expect(gameProgramSchema.safeParse({ controller: invalid }).success).toBe(
        false,
      );
    expect(playerSpaceControl({ game: valid })).toBe("Jump");
    expect(playerControlsHelp({ game: valid, entities: [] })).toContain(
      "Space to jump",
    );
  });

  it("walks one great circle with continuous frame and camera through both poles", () => {
    const frames = 432;
    const dt = (2 * Math.PI * surfaceRadius) / (4 * frames);
    let state = step(start(), idle);
    let last = state.planet!;
    let lastCamera = planetFollowCamera(state, controller);
    for (let frame = 1; frame <= frames; frame++) {
      state = step(state, forward, dt);
      const pose = state.planet!;
      const up = new Vector3(...pose.up);
      const camera = planetFollowCamera(state, controller);
      const avatar = new Quaternion(
        ...planetPlayerQuaternion(state, controller),
      );
      expect(state.planet?.grounded).toBe(true);
      expect(up.dot(new Vector3(...last.up))).toBeGreaterThan(0.999);
      expect(up.dot(new Vector3(...pose.forward))).toBeCloseTo(0, 10);
      expect(new Vector3(...state.position).distanceTo(center)).toBeCloseTo(
        surfaceRadius,
        9,
      );
      expect(
        new Vector3(...camera.position).distanceTo(
          new Vector3(...lastCamera.position),
        ),
      ).toBeLessThan(0.16);
      expectVector(camera.up, pose.up);
      expectVector(
        new Vector3(0, 1, 0).applyQuaternion(avatar).toArray(),
        pose.up,
      );
      expectVector(
        new Vector3(0, 0, 1).applyQuaternion(avatar).toArray(),
        pose.facing,
      );
      if (frame % (frames / 4) === 0)
        expectVector(state.position, at((frame / frames) * Math.PI * 2));
      last = pose;
      lastCamera = camera;
    }
    expectVector(state.position, start().position);
    expectVector(state.planet!.forward, [0, 0, -1]);
  });

  it("normalizes diagonal input in the planet's camera frame", () => {
    const held = (key: string) => key === "up" || key === "right";
    const diagonal = playerGameplayInput(held, [], controller, 3);
    expect(diagonal.x).toBeCloseTo(Math.SQRT1_2, 12);
    expect(diagonal.z).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(diagonal.jump).toBe(false);
    const diagonalStep = step(start(), diagonal);
    const straightStep = step(start(), forward);
    expect(
      new Vector3(...diagonalStep.position).distanceTo(
        new Vector3(...start().position),
      ),
    ).toBeCloseTo(
      new Vector3(...straightStep.position).distanceTo(
        new Vector3(...start().position),
      ),
      10,
    );
    expect(diagonalStep.position[0] - controller.center[0]).toBeCloseTo(
      controller.center[2] - diagonalStep.position[2],
      10,
    );
  });

  it("launches, falls and lands radially at the south pole", () => {
    const spawn = start(at(Math.PI));
    let state = step(spawn, { ...idle, jump: true });
    expect(state.jumped).toBe(true);
    expect(state.position[1]).toBeLessThan(spawn.position[1]);
    expect(state.planet?.grounded).toBe(false);
    expect(state.planet!.radialVelocity).toBeGreaterThan(0);
    let maxRadius = surfaceRadius;
    for (let frame = 0; frame < 90; frame++) {
      state = step(state, idle);
      maxRadius = Math.max(
        maxRadius,
        new Vector3(...state.position).distanceTo(center),
      );
    }
    expect(maxRadius - surfaceRadius).toBeGreaterThan(1);
    expectVector(state.position, spawn.position);
    expect(state.planet).toMatchObject({ grounded: true, radialVelocity: 0 });
  });

  it("blocks a surface arc, keeps far-side pickups separate, then collects on an open route", () => {
    const wall = radialProp("wall", 0.38, [1.2, 1.2, 0.08], "solid");
    const pickup = radialProp("pickup", 0.65, [0.24, 0.4, 0.24], "collect");
    const antipodal = radialProp(
      "far",
      0.65 + Math.PI,
      [0.24, 0.4, 0.24],
      "collect",
    );

    let state = step(start(), idle);
    for (let frame = 0; frame < 60; frame++)
      state = step(
        state,
        forward,
        1 / 60,
        [wall, pickup, antipodal],
        state.collected,
      );
    expect(state.contacts).toContain(wall.id);
    expect(state.position[2]).toBeGreaterThan(wall.position[2] + 0.15);
    expect(state.collected).toEqual([]);

    for (let frame = 0; frame < 30; frame++)
      state = step(
        state,
        forward,
        1 / 60,
        [pickup, antipodal],
        state.collected,
      );
    expect(state.collected).toEqual([pickup.id]);
    expect(state.planet?.grounded).toBe(true);
  });

  it("uses rotated 3D collision bounds rather than a projected world box", () => {
    const spawn = start([10, -3, 4]);
    const wall = radialProp("rotated-wall", 0, [0.08, 0.6, 3], "solid");
    const right = new Vector3(0, Math.SQRT1_2, Math.SQRT1_2);
    const up = new Vector3(1, 0, 0);
    const front = right.clone().cross(up);
    const pose = new Matrix4().makeBasis(right, up, front);
    pose.setPosition(
      new Vector3(...spawn.position).addScaledVector(right, 0.8),
    );
    const matrices = new Map([[wall.id, pose]]);

    const clear = step(spawn, idle, 1 / 60, [wall], [], matrices);
    expect(clear.contacts).toEqual([]);

    let blocked = clear;
    for (let frame = 0; frame < 20; frame++)
      blocked = step(
        blocked,
        { ...idle, x: -1, z: 1 },
        1 / 60,
        [wall],
        [],
        matrices,
      );
    expect(blocked.contacts).toEqual([wall.id]);
    expect(
      new Vector3(...blocked.position).distanceTo(
        new Vector3(...spawn.position),
      ),
    ).toBeLessThan(0.6);
  });

  it("verifies input-driven collection and restart through the shared playtest path", async () => {
    const pickup = radialProp("rose", 0.35, [0.24, 0.4, 0.24], "collect");
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [pickup],
      game: {
        controller,
        rules: [
          {
            id: "rose-win",
            trigger: { type: "collect", entityId: pickup.id },
            actions: [{ type: "win" }],
          },
        ],
      },
    });
    const replay = await runAuthoringPlaytest(
      project,
      {
        expected: "won",
        collect: [pickup.id],
        segments: [{ frames: 60, held: ["up"] }],
      },
      AbortSignal.timeout(3000),
    );
    expect(replay).toMatchObject({
      status: "passed",
      collected: [pickup.id],
      restartVerified: true,
    });
  });
});
