import { describe, expect, it } from "vitest";
import { Matrix4 } from "three";
import { fixtureEntities } from "../src/lib/fixtures";
import { entitySchema, type Entity } from "../src/lib/protocol";
import {
  PlayerInputTracker,
  playerGameplayInput,
} from "../src/lib/player-input";
import {
  clearGridPressBuffer,
  stepGameplay,
  type PlayerInput,
  type PlayerState,
} from "../src/lib/gameplay";

const idle = { x: 0, z: 0, jump: false };
const player = (position: [number, number, number]): PlayerState => ({
  position,
  velocityY: 0,
});

const grid = {
  type: "grid",
  cellSize: 1,
  stepSeconds: 0.2,
  repeat: "press",
} as const;

function boxEntity(
  id: string,
  position: [number, number, number],
  size: [number, number, number],
  behavior: Entity["behavior"],
): Entity {
  return entitySchema.parse({
    id,
    label: id,
    position,
    scale: [1, 1, 1],
    color: "#ffffff",
    stage: "ready",
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, 0, 0],
          scale: size,
          color: "#ffffff",
        },
      ],
    },
    behavior,
  });
}

function step(
  state: PlayerState,
  input: PlayerInput,
  controller: {
    type: "grid";
    cellSize: number;
    stepSeconds: number;
    repeat: "hold" | "press";
  } = grid,
  entities: Entity[] = [],
  delta = 0.04,
  collisionTargets?: ReadonlySet<string>,
  matrices?: ReadonlyMap<string, Matrix4>,
) {
  return stepGameplay(
    state,
    input,
    entities,
    [],
    0,
    delta,
    collisionTargets,
    matrices,
    controller,
  );
}

describe("opt-in grid gameplay", () => {
  it("keeps a released tap to one cell and repeats a held direction", () => {
    const tapped = step(player([0, 0.42, 0]), {
      ...idle,
      pressed: ["right"],
    });
    let afterTapRelease = tapped;
    for (let frame = 0; frame < 10; frame++)
      afterTapRelease = step(afterTapRelease, idle);
    expect(tapped.position).toEqual([1, 0.42, 0]);
    expect(afterTapRelease.position).toEqual([1, 0.42, 0]);

    const holdController = {
      ...grid,
      repeat: "hold" as const,
      stepSeconds: 0.08,
    };
    let held = step(
      player([0, 0.42, 0]),
      { x: 1, z: 0, jump: false, pressed: ["right"] },
      holdController,
    );
    held = step(held, { x: 1, z: 0, jump: false }, holdController);
    expect(held.position).toEqual([1, 0.42, 0]);
    held = step(held, { x: 1, z: 0, jump: false }, holdController);
    expect(held.position).toEqual([2, 0.42, 0]);
  });

  it("does not turn a held axis into extra moves in press mode", () => {
    const held = { ...idle, x: 1 };
    let state = step(player([0, 0.42, 0]), held);
    expect(state.position).toEqual([0, 0.42, 0]);
    state = step(state, { ...held, pressed: ["right"] });
    for (let frame = 0; frame < 10; frame++) state = step(state, held);
    expect(state.position).toEqual([1, 0.42, 0]);
  });

  it("buffers a cardinal turn until the cooldown expires", () => {
    const controller = { ...grid, stepSeconds: 0.2 };
    let state = step(
      player([0, 0.5, 0]),
      {
        x: 1,
        z: 0,
        jump: false,
        pressed: ["right"],
      },
      controller,
    );
    state = step(state, { ...idle, pressed: ["up"] }, controller);
    expect(state.position).toEqual([1, 0.5, 0]);
    for (let frame = 0; frame < 3; frame++)
      state = step(state, idle, controller);
    expect(state.position).toEqual([1, 0.5, 0]);
    state = step(state, idle, controller);
    expect(state.position).toEqual([1, 0.5, -1]);
  });

  it("queues every released tap in a single frame in press mode", () => {
    const tracker = new PlayerInputTracker();
    for (const [index, key] of ["d", "w", "w"].entries()) {
      tracker.setPointer(index, key, true);
      tracker.setPointer(index, key, false);
    }
    const input = playerGameplayInput(
      (action) => tracker.isHeld(action),
      tracker.consumePressed(),
      grid,
    );
    let state = step(player([0, 0.42, 0]), input);
    expect(state.position).toEqual([1, 0.42, 0]);
    for (let frame = 0; frame < 4; frame++) state = step(state, idle);
    expect(state.position).toEqual([1, 0.42, 0]);
    state = step(state, idle);
    expect(state.position).toEqual([1, 0.42, -1]);
    for (let frame = 0; frame < 10; frame++) state = step(state, idle);
    expect(state.position).toEqual([1, 0.42, -2]);
  });

  it("preserves identical taps arriving on successive cooldown frames", () => {
    const controller = { ...grid, stepSeconds: 0.18 };
    let state = step(
      player([0, 0.42, 0]),
      { ...idle, pressed: ["left"] },
      controller,
    );
    expect(state.position).toEqual([-1, 0.42, 0]);
    state = step(state, idle, controller);
    state = step(state, { ...idle, pressed: ["right"] }, controller);
    state = step(state, idle, controller);
    state = step(state, { ...idle, pressed: ["right"] }, controller);
    expect(state.position).toEqual([-1, 0.42, 0]);
    state = step(state, idle, controller);
    expect(state.position).toEqual([0, 0.42, 0]);
    for (let frame = 0; frame < 9; frame++)
      state = step(state, idle, controller);
    expect(state.position).toEqual([1, 0.42, 0]);
  });

  it("keeps the first three pending moves and drops excess presses", () => {
    let state = step(player([0, 0.42, 0]), { ...idle, pressed: ["left"] });
    state = step(state, { ...idle, pressed: ["right", "up"] });
    state = step(state, { ...idle, pressed: ["right", "down", "left"] });
    for (let frame = 0; frame < 25; frame++) state = step(state, idle);
    expect(state.position).toEqual([1, 0.42, -1]);
  });

  it("clears buffered taps on input reset and accepts a fresh tap after cooldown", () => {
    const moved = step(player([0, 0.42, 0]), {
      ...idle,
      pressed: ["right", "right"],
    });
    const cleared = clearGridPressBuffer(moved);
    expect(cleared.position).toEqual([1, 0.42, 0]);
    expect(cleared.grid?.cooldown).toBe(moved.grid?.cooldown);
    expect(moved.grid?.bufferedPresses).toEqual([[1, 0]]);

    let state = step(cleared, { ...idle, pressed: ["down"] });
    expect(state.position).toEqual([1, 0.42, 0]);
    for (let frame = 0; frame < 12; frame++) state = step(state, idle);
    expect(state.position).toEqual([1, 0.42, 1]);
  });

  it("does not consume a tap at zero delta and restart begins without buffered state", () => {
    const zeroDelta = step(
      player([3, 0.7, -2]),
      { ...idle, pressed: ["left"], jump: true },
      grid,
      [],
      0,
    );
    expect(zeroDelta.position).toEqual([3, 0.7, -2]);
    expect(zeroDelta.velocityY).toBe(0);
    expect(zeroDelta.grid?.bufferedPresses).toEqual([[-1, 0]]);

    const consumed = step(zeroDelta, idle);
    expect(consumed.position).toEqual([2, 0.7, -2]);
    const restarted = step(player([3, 0.7, -2]), idle);
    expect(restarted.position).toEqual([3, 0.7, -2]);
    expect(restarted.grid?.cell).toEqual([0, 0]);
    expect(restarted.grid?.bufferedPresses).toBeUndefined();
  });

  it("keeps integer cell offsets anchored in a large world", () => {
    const controller = {
      ...grid,
      cellSize: 0.25,
      stepSeconds: 0.02,
      repeat: "hold" as const,
    };
    let state = step(
      player([120_000, 0.42, -80_000]),
      { x: 1, z: 0, jump: false, pressed: ["right"] },
      controller,
    );
    for (let frame = 0; frame < 400; frame++)
      state = step(state, { x: 1, z: 0, jump: false }, controller);

    expect(state.grid?.cell).toEqual([401, 0]);
    expect(state.position).toEqual([120_100.25, 0.42, -80_000]);
    expect(state.position[0] - state.grid!.origin[0]).toBe(
      state.grid!.cell[0] * controller.cellSize,
    );
  });

  it("sweeps thin ready solids and emits only nearest transformed blockers", () => {
    const nearWall = boxEntity("near-wall", [0, 0.42, 0], [0.04, 1, 1], {
      type: "solid",
    });
    const fartherHazard = boxEntity("far-wall", [0, 0.42, 0], [0.04, 1, 1], {
      type: "solid",
    });
    const matrices = new Map([
      [nearWall.id, new Matrix4().makeTranslation(0.5, 0, 0)],
      [fartherHazard.id, new Matrix4().makeTranslation(1.5, 0, 0)],
    ]);
    const controller = { ...grid, cellSize: 2 };
    const result = step(
      player([0, 0.42, 0]),
      { x: 1, z: 0, jump: false, pressed: ["right"] },
      controller,
      [nearWall, fartherHazard],
      0.04,
      new Set([nearWall.id, fartherHazard.id]),
      matrices,
    );

    expect(result.position).toEqual([0, 0.42, 0]);
    expect(result.contacts).toEqual([nearWall.id]);
  });

  it("collects and wins through thin trigger bounds on a successful sweep", () => {
    const collectible = boxEntity(
      "thin-pickup",
      [1, 0.42, 0],
      [0.02, 0.5, 0.2],
      { type: "collect" },
    );
    const portal = boxEntity("thin-portal", [1, 0.42, 0], [0.02, 0.5, 0.2], {
      type: "portal",
    });
    const result = step(
      player([0, 0.42, 0]),
      { x: 1, z: 0, jump: false, pressed: ["right"] },
      { ...grid, cellSize: 2 },
      [collectible, portal],
      0.04,
      new Set([collectible.id, portal.id]),
    );

    expect(result.position).toEqual([2, 0.42, 0]);
    expect(result.collected).toContain(collectible.id);
    expect(result.contacts).toEqual([collectible.id, portal.id]);
    expect(result.won).toBe(true);
  });

  it("keeps canceled input still and never moves diagonally", () => {
    const controller = { ...grid, repeat: "hold" as const };
    const result = step(player([0, 0.42, 0]), idle, controller);
    expect(result.position).toEqual([0, 0.42, 0]);

    const diagonal = step(
      player([0, 0.42, 0]),
      { x: 1, z: -1, jump: false, pressed: ["right", "up"] },
      controller,
    );
    expect(diagonal.position).toEqual([0, 0.42, -1]);
  });

  it("keeps hold cadence within one move across 30 and 60 Hz", () => {
    const controller = { ...grid, stepSeconds: 0.1, repeat: "hold" as const };
    const run = (frameDelta: number, frames: number) => {
      let state = step(
        player([0, 0.42, 0]),
        { x: 1, z: 0, jump: false, pressed: ["right"] },
        controller,
        [],
        frameDelta,
      );
      for (let frame = 1; frame < frames; frame++)
        state = step(
          state,
          { x: 1, z: 0, jump: false },
          controller,
          [],
          frameDelta,
        );
      return state.grid!.cell[0];
    };

    expect(Math.abs(run(1 / 30, 90) - run(1 / 60, 180))).toBeLessThanOrEqual(1);
  });

  it("keeps existing collectible geometry authority available to the grid path", () => {
    const crystal = fixtureEntities().find(
      (entity) => entity.behavior?.type === "collect",
    )!;
    const result = step(
      player([crystal.position[0], 0.42, crystal.position[2]]),
      idle,
      grid,
      [crystal],
    );
    expect(result.collected).toContain(crystal.id);
  });
});
