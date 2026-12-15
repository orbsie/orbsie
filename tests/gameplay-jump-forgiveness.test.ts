import type { Matrix4 } from "three";
import { describe, expect, it } from "vitest";
import { fixtureEntities } from "../src/lib/fixtures";
import type { PlanetPlayerController } from "../src/lib/game-program";
import {
  GRAVITY,
  GROUND_CENTER_Y,
  INTERACTIVE_GAMEPLAY_OPTIONS,
  INTERACTIVE_JUMP_FORGIVENESS,
  JUMP_SPEED,
  PLAYER_HALF_HEIGHT,
  movingEntityPosition,
  stepGameplay,
  type GameplayStep,
  type GameplayStepOptions,
  type PlayerInput,
  type PlayerState,
  type Vec3,
} from "../src/lib/gameplay";
import type { Entity } from "../src/lib/protocol";
import { composeTransformMatrix } from "../src/lib/scene-transform";

const idle: PlayerInput = { x: 0, z: 0, jump: false };
const walk = (x: number, z: number, jump = false): PlayerInput => ({
  x,
  z,
  jump,
});

const ledge: Entity = {
  id: "ledge",
  label: "Ledge",
  position: [0, 1, 0],
  scale: [1, 1, 1],
  color: "#eedda5",
  stage: "ready",
  geometry: { kind: "platform", detail: "refined" },
};
/** Procedural platform top: anchor + 0.52 local units + half the capsule. */
const LEDGE_TOP = 1 + 0.52 + PLAYER_HALF_HEIGHT;

type Run = {
  entities: Entity[];
  dt: number;
  options?: GameplayStepOptions;
  time?: number;
  controller?: PlanetPlayerController;
  matrices?: (time: number) => ReadonlyMap<string, Matrix4>;
};

function play(
  start: PlayerState,
  inputs: readonly PlayerInput[],
  { entities, dt, options, time = 0, controller, matrices }: Run,
): GameplayStep[] {
  const steps: GameplayStep[] = [];
  let state = start;
  let collected: readonly string[] = [];
  for (const input of inputs) {
    time += dt;
    const step = stepGameplay(
      state,
      input,
      entities,
      collected,
      time,
      dt,
      undefined,
      matrices?.(time),
      controller,
      options,
    );
    steps.push(step);
    state = step;
    collected = step.collected;
  }
  return steps;
}

const repeat = (input: PlayerInput, frames: number) =>
  Array.from({ length: frames }, () => input);
const jumpFrames = (steps: readonly GameplayStep[]) =>
  steps.flatMap((step, index) => (step.jumped ? [index] : []));

/** Land on the ledge, settle, then walk right until the ledge is left. */
function walkOffLedge(dt: number, options?: GameplayStepOptions) {
  const settle = play(
    { position: [0.3, LEDGE_TOP + 0.001, 0], velocityY: -1 },
    repeat(idle, 3),
    { entities: [ledge], dt, options },
  );
  const standing = settle.at(-1)!;
  expect(standing.groundedOn).toBe(ledge.id);
  const walking = play(standing, repeat(walk(1, 0), 40), {
    entities: [ledge],
    dt,
    options,
  });
  const leave = walking.findIndex((step) => step.groundedOn === undefined);
  expect(leave).toBeGreaterThan(0);
  expect(walking[leave].velocityY).toBeLessThan(0);
  return { standing, leave };
}

/** Walk off the ledge and press jump `frames` steps after the leaving step. */
function lateJump(dt: number, frames: number, options?: GameplayStepOptions) {
  const { standing, leave } = walkOffLedge(dt, options);
  const inputs = [
    ...repeat(walk(1, 0), leave + 1 + frames - 1),
    walk(1, 0, true),
    ...repeat(walk(1, 0), 4),
  ];
  const steps = play(standing, inputs, { entities: [ledge], dt, options });
  return { steps, jumpAt: leave + frames, leave };
}

describe("interactive jump forgiveness", () => {
  it("uses about 100 ms of coyote time and a 120 ms jump buffer", () => {
    expect(INTERACTIVE_JUMP_FORGIVENESS).toEqual({
      coyoteTime: 0.1,
      jumpBuffer: 0.12,
    });
    expect(INTERACTIVE_GAMEPLAY_OPTIONS.jumpForgiveness).toBe(
      INTERACTIVE_JUMP_FORGIVENESS,
    );
  });

  it.each([
    ["50 Hz", 0.02],
    ["60 Hz", 1 / 60],
    ["144 Hz", 1 / 144],
  ])(
    "jumps 80 ms after walking off a ledge only with forgiveness (%s)",
    (_, dt) => {
      const frames = Math.round(0.08 / dt);
      const forgiving = lateJump(dt, frames, INTERACTIVE_GAMEPLAY_OPTIONS);
      expect(forgiving.leave).toBe(lateJump(dt, frames).leave);
      expect(jumpFrames(forgiving.steps)).toEqual([forgiving.jumpAt]);
      const launched = forgiving.steps[forgiving.jumpAt];
      expect(launched.velocityY).toBe(JUMP_SPEED - GRAVITY * dt);
      expect(launched.groundedOn).toBeUndefined();
      expect(launched.position[1]).toBeGreaterThan(
        forgiving.steps[forgiving.jumpAt - 1].position[1],
      );

      const strict = lateJump(dt, frames);
      expect(jumpFrames(strict.steps)).toEqual([]);
      expect(strict.steps[strict.jumpAt].velocityY).toBeLessThan(0);
    },
  );

  it("still jumps on the very frame that walks off the ledge", () => {
    const forgiving = lateJump(0.02, 0, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(jumpFrames(forgiving.steps)).toEqual([forgiving.leave]);
    const strict = lateJump(0.02, 0);
    expect(jumpFrames(strict.steps)).toEqual([]);
  });

  it("ends coyote time with its window", () => {
    for (const dt of [0.02, 1 / 60, 1 / 144]) {
      const frames = Math.ceil(0.12 / dt);
      const late = lateJump(dt, frames, INTERACTIVE_GAMEPLAY_OPTIONS);
      expect(jumpFrames(late.steps)).toEqual([]);
    }
  });

  it("does not grant a second jump in the air after a real jump", () => {
    const start: PlayerState = {
      position: [0, GROUND_CENTER_Y, 0],
      velocityY: 0,
    };
    const inputs = [
      walk(0, 0, true),
      idle,
      idle,
      walk(0, 0, true),
      ...repeat(idle, 90),
    ];
    const steps = play(start, inputs, {
      entities: [],
      dt: 1 / 60,
      options: INTERACTIVE_GAMEPLAY_OPTIONS,
    });
    expect(jumpFrames(steps)).toEqual([0]);
    expect(steps.at(-1)!.position[1]).toBe(GROUND_CENTER_Y);
  });

  /** Fall from `start`, tapping jump at step `tapAt`, if any. */
  function drop(
    tapAt: number | undefined,
    dt: number,
    options?: GameplayStepOptions,
    entities: Entity[] = [],
    start: Vec3 = [0, GROUND_CENTER_Y + 1.2, 0],
  ) {
    const inputs = Array.from({ length: 160 }, (_, index) =>
      index === tapAt ? walk(0, 0, true) : idle,
    );
    return play({ position: start, velocityY: 0 }, inputs, {
      entities,
      dt,
      options,
    });
  }
  const landingIndex = (steps: readonly GameplayStep[]) =>
    steps.findIndex(
      (step, index) =>
        index > 0 && step.velocityY === 0 && steps[index - 1].velocityY < 0,
    );

  it.each([
    ["the ground", [] as Entity[], [0, GROUND_CENTER_Y + 1.2, 0] as Vec3],
    ["a platform", [ledge], [0, LEDGE_TOP + 1.2, 0] as Vec3],
  ])(
    "fires a jump pressed 100 ms before landing on %s exactly once",
    (_, entities, start) => {
      const dt = 0.02;
      const land = landingIndex(
        drop(undefined, dt, undefined, entities, start),
      );
      expect(land).toBeGreaterThan(10);
      // The press is read at the start of its step; the landing completes at
      // the end of step `land`: five 20 ms steps is 100 ms.
      const tapAt = land - 4;

      const forgiving = drop(
        tapAt,
        dt,
        INTERACTIVE_GAMEPLAY_OPTIONS,
        entities,
        start,
      );
      expect(landingIndex(forgiving)).toBe(land);
      expect(jumpFrames(forgiving)).toEqual([land + 1]);
      expect(forgiving[land + 1].velocityY).toBe(JUMP_SPEED - GRAVITY * dt);
      // It lands again and stays down: the buffer was spent once.
      expect(forgiving.at(-1)!.velocityY).toBe(0);

      const strict = drop(tapAt, dt, undefined, entities, start);
      expect(jumpFrames(strict)).toEqual([]);
      expect(strict.at(-1)!.velocityY).toBe(0);
    },
  );

  it("forgets a buffered jump pressed too long before landing", () => {
    const dt = 0.02;
    const land = landingIndex(drop(undefined, dt));
    const steps = drop(land - 7, dt, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(jumpFrames(steps)).toEqual([]);
  });

  it("keeps today's held-jump repeat and adds no extra jump to it", () => {
    const start: PlayerState = {
      position: [0, GROUND_CENTER_Y, 0],
      velocityY: 0,
    };
    // Hold jump through two full arcs, then let go.
    const inputs = [...repeat(walk(1, 0, true), 140), ...repeat(idle, 60)];
    const strict = play(start, inputs, { entities: [ledge], dt: 1 / 60 });
    const forgiving = play(start, inputs, {
      entities: [ledge],
      dt: 1 / 60,
      options: INTERACTIVE_GAMEPLAY_OPTIONS,
    });
    expect(jumpFrames(strict).length).toBeGreaterThan(1);
    expect(jumpFrames(forgiving)).toEqual(jumpFrames(strict));
    expect(forgiving.map(({ position }) => position)).toEqual(
      strict.map(({ position }) => position),
    );
  });

  it("lets a spring bounce run its course with a buffered press", () => {
    const spring: Entity = {
      ...ledge,
      id: "spring",
      position: [0, 0, 0],
      scale: [1.2, 0.4, 1.2],
      behavior: { type: "bounce" },
    };
    const top = 0.52 * 0.4 + PLAYER_HALF_HEIGHT;
    const dt = 1 / 60;
    const start: Vec3 = [0, top + 1, 0];
    const strictDrop = drop(undefined, dt, undefined, [spring], start);
    const bounce = strictDrop.findIndex((step) => step.bounceContactId);
    expect(bounce).toBeGreaterThan(5);
    const forgiving = drop(
      bounce - 3,
      dt,
      INTERACTIVE_GAMEPLAY_OPTIONS,
      [spring],
      start,
    );
    const strict = drop(bounce - 3, dt, undefined, [spring], start);
    expect(jumpFrames(forgiving)).toEqual([]);
    expect(
      forgiving.map(({ position, velocityY }) => [position, velocityY]),
    ).toEqual(strict.map(({ position, velocityY }) => [position, velocityY]));
  });

  it("keeps the strict step when the option is absent, even with timers", () => {
    const { steps } = lateJump(0.02, 3, INTERACTIVE_GAMEPLAY_OPTIONS);
    const withTimers = steps.filter((step) => step.jumpForgiveness);
    expect(withTimers.length).toBe(steps.length);
    for (const [index, step] of steps.entries()) {
      const input = index % 3 === 0 ? walk(1, 0, true) : walk(1, 0);
      const { jumpForgiveness, ...bare } = step;
      expect(jumpForgiveness).toBeDefined();
      const carried = stepGameplay(step, input, [ledge], [], index, 0.02);
      const plain = stepGameplay(bare, input, [ledge], [], index, 0.02);
      expect(carried).toStrictEqual(plain);
      expect("jumpForgiveness" in carried).toBe(false);
    }
  });

  it("does not advance or fire forgiveness on a paused (zero delta) step", () => {
    const { steps, leave } = lateJump(0.02, 1, INTERACTIVE_GAMEPLAY_OPTIONS);
    const airborne = steps[leave];
    const paused = stepGameplay(
      airborne,
      walk(0, 0, true),
      [ledge],
      [],
      1,
      0,
      undefined,
      undefined,
      undefined,
      INTERACTIVE_GAMEPLAY_OPTIONS,
    );
    expect(paused.jumped).toBeUndefined();
    expect(paused.jumpForgiveness).toEqual(airborne.jumpForgiveness);
  });
});

describe("interactive jump forgiveness on moving platforms", () => {
  const platform = fixtureEntities().find(({ id }) => id === "platform-1")!;
  const dt = 1 / 60;
  const t0 = 0.4;
  const halfZ = platform.scale[2] * 0.55;
  const top = (time: number) =>
    movingEntityPosition(platform, time)[1] +
    0.52 * platform.scale[1] +
    PLAYER_HALF_HEIGHT;

  function ride(jumpAt: number | undefined, options?: GameplayStepOptions) {
    const pose = movingEntityPosition(platform, t0);
    const landed = stepGameplay(
      {
        position: [pose[0], top(t0) + 0.001, pose[2] + halfZ - 0.2],
        velocityY: -0.5,
      },
      idle,
      [platform],
      [],
      t0,
      dt,
      undefined,
      undefined,
      undefined,
      options,
    );
    expect(landed.groundedOn).toBe(platform.id);
    const inputs = Array.from({ length: 30 }, (_, index) =>
      walk(0, 1, index === jumpAt),
    );
    return play(landed, inputs, {
      entities: [platform],
      dt,
      options,
      time: t0,
    });
  }

  it("launches a coyote jump with the same velocity as a supported jump and no carried drift", () => {
    const walkOff = ride(undefined);
    const leave = walkOff.findIndex((step) => step.groundedOn === undefined);
    expect(leave).toBeGreaterThan(1);
    // The platform moves along x while the player is carried.
    expect(walkOff[leave - 1].position[0]).not.toBe(walkOff[0].position[0]);

    const supported = ride(leave - 1);
    expect(jumpFrames(supported)).toEqual([leave - 1]);

    const coyoteAt = leave + 3;
    const coyote = ride(coyoteAt, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(jumpFrames(coyote)).toEqual([coyoteAt]);
    expect(jumpFrames(ride(coyoteAt))).toEqual([]);

    // The same launch speed a supported jump gets from this platform.
    expect(coyote[coyoteAt].velocityY).toBe(supported[leave - 1].velocityY);
    expect(coyote[coyoteAt].velocityY).toBe(JUMP_SPEED - GRAVITY * dt);
    // Like a supported jump, nothing of the platform's motion is carried once
    // the player has left it: x stays where the last carry left it.
    const leftAt = coyote[leave].position[0];
    for (const step of coyote.slice(leave))
      expect(step.position[0]).toBe(leftAt);
    for (const step of supported.slice(leave))
      expect(step.position[0]).toBe(supported[leave - 1].position[0]);
    // Walking continues at the same speed through the coyote launch.
    expect(
      coyote[coyoteAt].position[2] - coyote[coyoteAt - 1].position[2],
    ).toBeCloseTo(4 * dt, 12);
  });

  it.each([
    ["flat platform pose", false],
    ["matrix-posed platform", true],
  ])(
    "launches a buffered jump on a moving %s exactly like a pressed one",
    (_, posed) => {
      const pose = movingEntityPosition(platform, t0);
      const matrices = posed
        ? (time: number) =>
            new Map([
              [
                platform.id,
                composeTransformMatrix({
                  ...platform,
                  position: movingEntityPosition(platform, time),
                }),
              ],
            ])
        : undefined;
      const fall = (inputs: PlayerInput[], options?: GameplayStepOptions) =>
        play(
          { position: [pose[0], top(t0) + 0.8, pose[2]], velocityY: 0 },
          inputs,
          { entities: [platform], dt, options, time: t0, matrices },
        );
      const idleFall = fall(repeat(idle, 90));
      const land = idleFall.findIndex((step) => step.groundedOn);
      expect(land).toBeGreaterThan(5);
      expect(idleFall[land].groundedOn).toBe(platform.id);

      const tapped = Array.from({ length: 90 }, (_, index) =>
        index === land - 4 ? walk(0, 0, true) : idle,
      );
      const pressed = Array.from({ length: 90 }, (_, index) =>
        index === land + 1 ? walk(0, 0, true) : idle,
      );
      const buffered = fall(tapped, INTERACTIVE_GAMEPLAY_OPTIONS);
      const strict = fall(pressed);
      expect(jumpFrames(buffered)).toEqual([land + 1]);
      expect(jumpFrames(strict)).toEqual([land + 1]);
      const physical = (steps: GameplayStep[]) =>
        steps.map(({ position, velocityY, groundedOn, supportPosition }) => ({
          position,
          velocityY,
          groundedOn,
          supportPosition,
        }));
      expect(physical(buffered)).toEqual(physical(strict));
    },
  );

  it("carries the leaving frame exactly as the strict walk-off does", () => {
    const walkOff = ride(undefined);
    const leave = walkOff.findIndex((step) => step.groundedOn === undefined);
    const coyote = ride(leave, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(jumpFrames(coyote)).toEqual([leave]);
    expect(coyote[leave].position[0]).toBe(walkOff[leave].position[0]);
    expect(coyote[leave].position[2]).toBe(walkOff[leave].position[2]);
    expect(coyote[leave].velocityY).toBe(JUMP_SPEED - GRAVITY * dt);
  });
});

describe("interactive jump forgiveness on ramps", () => {
  const ramp: Entity = {
    id: "ramp",
    label: "Ramp",
    position: [0, 0, 0],
    scale: [2, 1.5, 2],
    color: "#31badc",
    stage: "ready",
    geometry: { kind: "ramp", detail: "refined" },
  };

  it("jumps shortly after walking sideways off a ramp only with forgiveness", () => {
    const dt = 0.02;
    const run = (options?: GameplayStepOptions) => {
      // Settle with the same 40 ms landing step the ramp tests use.
      const atEdge = stepGameplay(
        { position: [0.95, 1.22, 0], velocityY: -2 },
        idle,
        [ramp],
        [],
        0,
        0.04,
        undefined,
        undefined,
        undefined,
        options,
      );
      expect(atEdge.platformContactId).toBe(ramp.id);
      return play(
        atEdge,
        [...repeat(walk(1, 0), 4), walk(1, 0, true), ...repeat(idle, 4)],
        { entities: [ramp], dt, options },
      );
    };
    const strict = run();
    expect(strict[0].groundedOn).toBeUndefined();
    expect(jumpFrames(strict)).toEqual([]);
    expect(jumpFrames(run(INTERACTIVE_GAMEPLAY_OPTIONS))).toEqual([4]);
  });
});

describe("interactive jump forgiveness on a planet", () => {
  const controller: PlanetPlayerController = {
    type: "planet",
    center: [0, -4, 0],
    radius: 4,
  };
  const box: Entity = {
    id: "box",
    label: "Box",
    position: [0, 0.25, 0],
    scale: [1, 1, 1],
    stage: "ready",
    color: "#778844",
    behavior: { type: "solid" },
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          scale: [1.2, 0.5, 1.2],
          position: [0, 0, 0],
          color: "#778844",
        },
      ],
    },
  };
  const dt = 1 / 60;

  function planetRun(
    inputs: readonly PlayerInput[],
    start: Vec3,
    options?: GameplayStepOptions,
  ) {
    return play({ position: start, velocityY: 0 }, inputs, {
      entities: [box],
      dt,
      options,
      controller,
    });
  }

  it("jumps 80 ms after its solid support goes away only with forgiveness", () => {
    // Walking across a flat box top on a planet is blocked by the box's own
    // curvature today, so the support leaves instead (a rule removing it).
    const onBox: Vec3 = [0, 0.5 + PLAYER_HALF_HEIGHT + 0.01, 0];
    const run = (jumpAt: number, options?: GameplayStepOptions) => {
      const settled = play({ position: onBox, velocityY: 0 }, repeat(idle, 4), {
        entities: [box],
        dt,
        options,
        controller,
      });
      expect(settled.at(-1)!.groundedOn).toBe(box.id);
      const inputs = Array.from({ length: 40 }, (_, index) =>
        walk(0, -1, index === jumpAt),
      );
      return play(settled.at(-1)!, inputs, {
        entities: [],
        dt,
        options,
        controller,
      });
    };
    const fallen = run(-1);
    expect(fallen[0].groundedOn).toBeUndefined();
    expect(fallen[0].planet!.grounded).toBe(false);
    const jumpAt = Math.round(0.08 / dt);
    expect(jumpFrames(run(jumpAt))).toEqual([]);
    const forgiving = run(jumpAt, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(jumpFrames(forgiving)).toEqual([jumpAt]);
    expect(forgiving[jumpAt].planet!.radialVelocity).toBe(
      JUMP_SPEED - GRAVITY * dt,
    );
    expect(
      jumpFrames(run(Math.ceil(0.12 / dt), INTERACTIVE_GAMEPLAY_OPTIONS)),
    ).toEqual([]);
  });

  it("fires a jump pressed 100 ms before landing on the surface exactly once", () => {
    const high: Vec3 = [0, -4 + 4 + PLAYER_HALF_HEIGHT + 1, -3];
    const fall = (tapAt?: number, options?: GameplayStepOptions) =>
      play(
        { position: high, velocityY: 0 },
        Array.from({ length: 150 }, (_, index) =>
          index === tapAt ? walk(0, 0, true) : idle,
        ),
        { entities: [], dt, options, controller },
      );
    const land = fall().findIndex((step) => step.planet?.grounded);
    expect(land).toBeGreaterThan(10);
    const tapAt = land - Math.round(0.1 / dt) + 1;
    expect(jumpFrames(fall(tapAt))).toEqual([]);
    const forgiving = fall(tapAt, INTERACTIVE_GAMEPLAY_OPTIONS);
    expect(jumpFrames(forgiving)).toEqual([land + 1]);
    expect(forgiving.at(-1)!.planet!.grounded).toBe(true);
  });
});
