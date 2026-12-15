import { describe, expect, it } from "vitest";
import {
  PlayerInputTracker,
  TouchInputEmitter,
  TouchPadSteering,
  actionForPlayerKey,
  dpadDirection,
  playerGameplayInput,
  stickDirections,
} from "../src/lib/player-input";
import type { GameSessionInput } from "../src/lib/game-session";

/** Wire touch edges into a tracker exactly as the orbsie-input listener does. */
function touchRig() {
  const tracker = new PlayerInputTracker();
  const events: { key: string; down: boolean; pointerId: number }[] = [];
  const emitter = new TouchInputEmitter((key, down, pointerId) => {
    events.push({ key, down, pointerId });
    tracker.setPointer(pointerId, key, down);
  });
  const held = () =>
    (["up", "down", "left", "right", "jump"] as GameSessionInput[]).filter(
      (action) => tracker.isHeld(action),
    );
  return { tracker, emitter, events, held };
}

describe("continuous player movement", () => {
  it("uses the play camera heading for keyboard and pointer movement", () => {
    const input = new PlayerInputTracker();
    input.setKeyboard("ArrowRight", true);
    input.setPointer(1, "w", true);

    const movement = playerGameplayInput(
      (action) => input.isHeld(action),
      input.consumePressed(),
      undefined,
      Math.PI / 2,
    );

    expect(movement.x).toBeCloseTo(-Math.SQRT1_2);
    expect(movement.z).toBeCloseTo(-Math.SQRT1_2);
    expect(Math.hypot(movement.x, movement.z)).toBeCloseTo(1);
  });

  it("uses the fixed movement heading when no camera heading is supplied", () => {
    const movement = playerGameplayInput(
      (action) => action === "right",
      ["jump"],
      undefined,
    );

    expect(movement.x).toBeCloseTo(Math.cos(0.5));
    expect(movement.z).toBeCloseTo(-Math.sin(0.5));
    expect(movement.jump).toBe(true);
  });
});

describe("player input lifecycle", () => {
  it("preserves a released grid tap and cancels simultaneous opposed directions", () => {
    const grid = {
      type: "grid",
      cellSize: 1,
      stepSeconds: 0.18,
      repeat: "press",
    } as const;
    expect(playerGameplayInput(() => false, ["right"], grid)).toEqual({
      x: 0,
      z: 0,
      jump: false,
      pressed: ["right"],
    });
    expect(
      playerGameplayInput(
        (action) => action === "left" || action === "right" || action === "up",
        ["left", "right", "up"],
        grid,
        Math.PI,
      ),
    ).toEqual({ x: 0, z: -1, jump: false, pressed: ["up"] });
  });

  it("maps keyboard aliases and queues each held action edge once", () => {
    const input = new PlayerInputTracker();

    expect(actionForPlayerKey("ArrowRight")).toBe("right");
    input.setKeyboard("d", true);
    input.setKeyboard("d", true);
    input.setKeyboard("ArrowRight", true);
    expect(input.consumePressed()).toEqual(["right"]);
    expect(input.isHeld("right")).toBe(true);

    input.setKeyboard("d", false);
    expect(input.isHeld("right")).toBe(true);
    input.setKeyboard("ArrowRight", false);
    expect(input.isHeld("right")).toBe(false);

    input.setKeyboard(" ", true);
    input.setKeyboard(" ", false);
    expect(input.isHeld("jump")).toBe(false);
  });

  it("keeps an action held until every pointer using it is released", () => {
    const input = new PlayerInputTracker();

    input.setPointer(11, "d", true);
    input.setPointer(12, "d", true);
    input.setPointer(13, " ", true);
    expect(input.consumePressed()).toEqual(["right", "jump"]);
    input.setPointer(11, "d", false);
    expect(input.isHeld("right")).toBe(true);
    expect(input.isHeld("jump")).toBe(true);
    input.setPointer(12, "d", false);
    input.setPointer(13, " ", false);
    expect(input.isHeld("right")).toBe(false);
    expect(input.isHeld("jump")).toBe(false);
  });

  it("clears held actions and pending edges when the page lifecycle resets", () => {
    const input = new PlayerInputTracker();

    input.setPointer("legacy:d", "d", true);
    input.setKeyboard("w", true);
    input.clear();
    expect(input.consumePressed()).toEqual([]);
    expect(input.isHeld("right")).toBe(false);
    expect(input.isHeld("up")).toBe(false);
  });

  it("ignores key repeats after a reset and accepts a fresh press", () => {
    const input = new PlayerInputTracker();
    input.setKeyboard("d", true);
    input.clear();

    input.setKeyboard("d", true, true);
    expect(input.isHeld("right")).toBe(false);
    expect(input.consumePressed()).toEqual([]);

    input.setKeyboard("d", false);
    input.setKeyboard("d", true);
    expect(input.isHeld("right")).toBe(true);
    expect(input.consumePressed()).toEqual(["right"]);
  });
});

describe("player input latency telemetry", () => {
  it("records acceptance to simulation-consumption latency with an injected clock", () => {
    let now = 100;
    const input = new PlayerInputTracker({
      latencyTelemetry: true,
      clock: () => now,
    });

    input.setKeyboard("d", true);
    now = 117.5;
    expect(input.consumePressed()).toEqual(["right"]);
    expect(input.getLatencySnapshot()).toEqual({
      sampleCount: 1,
      samplesMs: [17.5],
    });
  });

  it("records one sample for duplicate held keyboard and pointer sources", () => {
    let now = 10;
    const input = new PlayerInputTracker({
      latencyTelemetry: true,
      clock: () => now,
    });

    input.setKeyboard("d", true);
    input.setKeyboard("d", true);
    input.setPointer(1, "d", true);
    input.setPointer(2, "d", true);
    now = 20;
    expect(input.consumePressed()).toEqual(["right"]);
    expect(input.getLatencySnapshot().samplesMs).toEqual([10]);
  });

  it("clears pending telemetry when held input state is reset", () => {
    let now = 10;
    const input = new PlayerInputTracker({
      latencyTelemetry: true,
      clock: () => now,
    });

    input.setKeyboard("w", true);
    input.clear();
    now = 30;
    expect(input.consumePressed()).toEqual([]);
    expect(input.getLatencySnapshot()).toEqual({
      sampleCount: 0,
      samplesMs: [],
    });
  });

  it("retains at most 128 latency samples and returns a protected copy", () => {
    let now = 0;
    const input = new PlayerInputTracker({
      latencyTelemetry: true,
      clock: () => now,
    });

    for (let index = 0; index < 130; index += 1) {
      input.setPointer(index, "d", true);
      now += 1;
      input.consumePressed();
      input.setPointer(index, "d", false);
    }

    const snapshot = input.getLatencySnapshot();
    expect(snapshot.sampleCount).toBe(128);
    expect(snapshot.samplesMs).toEqual(Array(128).fill(1));
    snapshot.samplesMs[0] = 999;
    expect(input.getLatencySnapshot().samplesMs[0]).toBe(1);
  });

  it("omits samples when the injected clock is unavailable or regresses", () => {
    let now = 10;
    const input = new PlayerInputTracker({
      latencyTelemetry: true,
      clock: () => now,
    });

    input.setKeyboard("d", true);
    now = 5;
    input.consumePressed();
    expect(input.getLatencySnapshot().samplesMs).toEqual([]);

    input.setKeyboard("d", false);
    now = Number.NaN;
    input.setKeyboard("d", true);
    now = 20;
    input.consumePressed();
    expect(input.getLatencySnapshot().samplesMs).toEqual([]);
  });
});

describe("touch stick and D-pad input", () => {
  it("lets one pointer slide from up onto right and report only right", () => {
    const { tracker, emitter, events, held } = touchRig();

    emitter.set(7, [dpadDirection(0, -40, 12)!]);
    expect(held()).toEqual(["up"]);
    expect(tracker.consumePressed()).toEqual(["up"]);

    // The thumb slides onto the right arm without lifting.
    emitter.set(7, [dpadDirection(38, -6, 12)!]);
    expect(held()).toEqual(["right"]);
    expect(tracker.consumePressed()).toEqual(["right"]);
    expect(events).toEqual([
      { key: "w", down: true, pointerId: 7 },
      { key: "w", down: false, pointerId: 7 },
      { key: "d", down: true, pointerId: 7 },
    ]);
  });

  it("reports up and right for a 45 degree stick vector", () => {
    const { tracker, emitter, held } = touchRig();
    const vector = 40 * Math.SQRT1_2;

    expect(stickDirections(vector, -vector, 10)).toEqual(["up", "right"]);
    emitter.set(3, stickDirections(vector, -vector, 10));
    expect(held()).toEqual(["up", "right"]);
    expect(tracker.consumePressed()).toEqual(["up", "right"]);

    const movement = playerGameplayInput(
      (action) => tracker.isHeld(action),
      [],
      undefined,
      0,
    );
    expect(movement.x).toBeCloseTo(Math.SQRT1_2);
    expect(movement.z).toBeCloseTo(-Math.SQRT1_2);
  });

  it("quantizes the stick to eight sectors with a dead zone", () => {
    const at = (degrees: number, radius = 30) => {
      const radians = (degrees * Math.PI) / 180;
      return stickDirections(
        Math.cos(radians) * radius,
        -Math.sin(radians) * radius,
        10,
      );
    };
    expect(at(0)).toEqual(["right"]);
    expect(at(22)).toEqual(["right"]);
    expect(at(23)).toEqual(["up", "right"]);
    expect(at(90)).toEqual(["up"]);
    expect(at(135)).toEqual(["up", "left"]);
    expect(at(180)).toEqual(["left"]);
    expect(at(225)).toEqual(["down", "left"]);
    expect(at(270)).toEqual(["down"]);
    expect(at(-45)).toEqual(["down", "right"]);
    expect(at(45, 9)).toEqual([]);
    expect(stickDirections(Number.NaN, 4, 1)).toEqual([]);
    expect(dpadDirection(5, 5, 10)).toBeUndefined();
    expect(dpadDirection(-30, 12, 10)).toBe("left");
    expect(dpadDirection(4, 30, 10)).toBe("down");
  });

  it("keeps a diagonal held while the other direction is released", () => {
    const { tracker, emitter, held } = touchRig();

    emitter.set(1, ["up", "right"]);
    tracker.consumePressed();
    emitter.set(1, ["up"]);
    expect(held()).toEqual(["up"]);
    expect(tracker.consumePressed()).toEqual([]);
  });

  it("does not release an action another source still holds", () => {
    const { tracker, emitter, held } = touchRig();

    tracker.setKeyboard("d", true);
    emitter.set(4, ["right", "up"]);
    expect(tracker.consumePressed()).toEqual(["right", "up"]);
    emitter.release(4);
    expect(held()).toEqual(["right"]);
  });

  it("clears every held touch action on pointercancel and blur", () => {
    const { tracker, emitter, held } = touchRig();

    emitter.set(1, ["down", "left"]);
    emitter.set(2, ["jump"]);
    // pointercancel for the stick finger releases only that finger.
    emitter.release(1);
    expect(held()).toEqual(["jump"]);
    expect(emitter.get(1).size).toBe(0);

    emitter.set(1, ["up"]);
    // Blur clears the tracker and the controls drop their pointer state.
    tracker.clear();
    emitter.releaseAll();
    expect(held()).toEqual([]);
    expect(tracker.consumePressed()).toEqual([]);
    expect(emitter.get(1).size + emitter.get(2).size).toBe(0);

    emitter.set(1, ["up"]);
    expect(tracker.consumePressed()).toEqual(["up"]);
  });

  it("replaces a pointer's whole action set with setDirections", () => {
    const tracker = new PlayerInputTracker();

    tracker.setDirections(9, ["up", "left"]);
    expect(tracker.consumePressed()).toEqual(["up", "left"]);
    tracker.setDirections(9, ["left", "down"]);
    expect(tracker.consumePressed()).toEqual(["down"]);
    expect(tracker.isHeld("up")).toBe(false);
    tracker.setDirections(9, []);
    expect(tracker.isHeld("left")).toBe(false);
    tracker.setDirections(1.5, ["up"]);
    expect(tracker.isHeld("up")).toBe(false);
  });
});

describe("touch pad steering with several fingers", () => {
  // A 112px pad at the origin; each point is the centre of one arm.
  const pad = { left: 0, top: 0, width: 112, height: 112 };
  const arm = {
    up: [56, 18],
    left: [18, 56],
    right: [94, 56],
    down: [56, 94],
  } as const;

  for (const mode of ["stick", "dpad"] as const) {
    it(`replays chorded traversal steps on the ${mode}`, () => {
      const { emitter, held } = touchRig();
      const steering = new TouchPadSteering(emitter);
      // Traversal replays put one finger per held key: [d, w] then [w].
      steering.begin(201, mode, pad, ...arm.right);
      steering.begin(202, mode, pad, ...arm.up);
      expect(held()).toEqual(["up", "right"]);
      expect(steering.held()).toEqual(["up", "right"]);

      steering.end(201);
      expect(held()).toEqual(["up"]);
      expect(steering.held()).toEqual(["up"]);

      // [w, space]: the action button is a separate pointer on the emitter.
      emitter.set(203, ["jump"]);
      expect(held()).toEqual(["up", "jump"]);
      emitter.release(203);

      // [a]: the up finger lifts and a new finger lands on left.
      steering.end(202);
      steering.begin(204, mode, pad, ...arm.left);
      expect(held()).toEqual(["left"]);
      steering.end(204);
      expect(held()).toEqual([]);
      expect(steering.held()).toEqual([]);
    });
  }

  it("lets the first finger lift while a second keeps steering and sliding", () => {
    const { emitter, held } = touchRig();
    const steering = new TouchPadSteering(emitter);
    steering.begin(1, "stick", pad, ...arm.up);
    steering.begin(2, "stick", pad, ...arm.left);
    expect(held()).toEqual(["up", "left"]);
    steering.end(1);
    expect(held()).toEqual(["left"]);
    // The remaining finger slides onto the right arm.
    expect(steering.move(2, ...arm.right)).toBe(true);
    expect(held()).toEqual(["right"]);
    // Moves and ends for fingers that are not on the pad are ignored.
    expect(steering.move(9, ...arm.down)).toBe(false);
    expect(steering.end(9)).toBe(false);
    expect(steering.begin(2, "stick", pad, ...arm.down)).toBe(false);
    expect(held()).toEqual(["right"]);
  });

  it("keeps an action held while another finger still steers that way", () => {
    const { emitter, held } = touchRig();
    const steering = new TouchPadSteering(emitter);
    steering.begin(1, "dpad", pad, ...arm.up);
    steering.begin(2, "dpad", pad, 56, 10);
    steering.end(1);
    expect(held()).toEqual(["up"]);
  });

  it("draws the knob for the earliest finger still down", () => {
    const { emitter } = touchRig();
    const steering = new TouchPadSteering(emitter);
    expect(steering.knob()).toEqual({ baseX: 0, baseY: 0, knobX: 0, knobY: 0 });
    steering.begin(1, "stick", pad, 66, 56);
    steering.begin(2, "stick", pad, 56, 36);
    expect(steering.knob()).toMatchObject({ knobX: 10, knobY: 0 });
    steering.end(1);
    expect(steering.knob()).toMatchObject({ knobX: 0, knobY: -20 });
    steering.clear();
    expect(steering.knob()).toEqual({ baseX: 0, baseY: 0, knobX: 0, knobY: 0 });
  });

  it("releases every finger on clear", () => {
    const { emitter, held, events } = touchRig();
    const steering = new TouchPadSteering(emitter);
    steering.begin(1, "stick", pad, ...arm.down);
    steering.begin(2, "stick", pad, ...arm.right);
    steering.clear();
    expect(held()).toEqual([]);
    expect(steering.has(1) || steering.has(2)).toBe(false);
    expect(events.filter((event) => !event.down)).toHaveLength(2);
  });
});
