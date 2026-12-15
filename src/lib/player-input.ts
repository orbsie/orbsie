import type { GameSessionInput } from "./game-session";
import type { PlayerController } from "./game-program";
import type { PlayerInput } from "./gameplay";

declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;
export const DEFAULT_MOVEMENT_HEADING = 0.5;

/** Exported games retain the fixed movement basis used by their playtests. */
export const STANDALONE_MOVEMENT_HEADING =
  typeof ORBSIE_STANDALONE_PLAYER !== "undefined" && ORBSIE_STANDALONE_PLAYER
    ? DEFAULT_MOVEMENT_HEADING
    : undefined;

/** Live callers can orient continuous movement to the play camera. */
export function playerGameplayInput(
  isHeld: (action: GameSessionInput) => boolean,
  pressed: readonly GameSessionInput[],
  controller: PlayerController | undefined,
  heading = DEFAULT_MOVEMENT_HEADING,
): PlayerInput {
  const right = isHeld("right");
  const left = isHeld("left");
  const down = isHeld("down");
  const up = isHeld("up");
  const x = Number(right) - Number(left);
  const z = Number(down) - Number(up);
  if (controller?.type === "grid") {
    const bothHorizontal = right && left;
    const bothVertical = down && up;
    const edges =
      bothHorizontal || bothVertical
        ? pressed.filter(
            (action) =>
              !(bothHorizontal && (action === "right" || action === "left")) &&
              !(bothVertical && (action === "down" || action === "up")),
          )
        : pressed;
    return { x, z, jump: false, pressed: edges };
  }
  const magnitude = Math.hypot(x, z) || 1;
  const jump = isHeld("jump") || pressed.includes("jump");
  if (controller?.type === "planet")
    return { x: x / magnitude, z: z / magnitude, jump };
  const cosHeading = Math.cos(heading);
  const sinHeading = Math.sin(heading);
  return {
    x: (x * cosHeading + z * sinHeading) / magnitude,
    z: (z * cosHeading - x * sinHeading) / magnitude,
    jump,
  };
}

const ACTIONS_BY_KEY: Record<string, GameSessionInput> = {
  w: "up",
  arrowup: "up",
  s: "down",
  arrowdown: "down",
  a: "left",
  arrowleft: "left",
  d: "right",
  arrowright: "right",
  " ": "jump",
};

export function actionForPlayerKey(key: string): GameSessionInput | undefined {
  return ACTIONS_BY_KEY[key.toLowerCase()];
}

export type PlayerInputDetail = {
  key: string;
  down: boolean;
  pointerId?: number;
};

export function dispatchPlayerPointerInput(
  key: string,
  down: boolean,
  pointerId: number,
): void {
  window.dispatchEvent(
    new CustomEvent<PlayerInputDetail>("orbsie-input", {
      detail: { key, down, pointerId },
    }),
  );
}

export function beginPlayerPointerInput(
  event: {
    currentTarget: { setPointerCapture(pointerId: number): void };
    pointerId: number;
  },
  key: string,
): void {
  event.currentTarget.setPointerCapture(event.pointerId);
  dispatchPlayerPointerInput(key, true, event.pointerId);
}

export function endPlayerPointerInput(
  event: { pointerId: number },
  key: string,
): void {
  dispatchPlayerPointerInput(key, false, event.pointerId);
}

export type PlayerDirection = "up" | "down" | "left" | "right";

const KEY_BY_ACTION: Record<GameSessionInput, string> = {
  up: "w",
  down: "s",
  left: "a",
  right: "d",
  jump: " ",
};

export function playerKeyForAction(action: GameSessionInput): string {
  return KEY_BY_ACTION[action];
}

// Counterclockwise from screen-right in 45 degree sectors.
const STICK_SECTORS: readonly (readonly PlayerDirection[])[] = [
  ["right"],
  ["up", "right"],
  ["up"],
  ["up", "left"],
  ["left"],
  ["down", "left"],
  ["down"],
  ["down", "right"],
];

/**
 * Quantize a screen-space thumb offset (x right, y down) to one of eight
 * held direction combinations. Movement stays full speed, so authored
 * traversal traces built from the discrete actions keep their meaning.
 */
export function stickDirections(
  x: number,
  y: number,
  deadZone: number,
): PlayerDirection[] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
  if (!(Math.hypot(x, y) > deadZone)) return [];
  const sector = Math.round(Math.atan2(-y, x) / (Math.PI / 4));
  return [...STICK_SECTORS[((sector % 8) + 8) % 8]];
}

/** A four-way D-pad: the dominant screen axis wins, so sliding switches. */
export function dpadDirection(
  x: number,
  y: number,
  deadZone: number,
): PlayerDirection | undefined {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (Math.max(Math.abs(x), Math.abs(y)) <= deadZone) return undefined;
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? "right" : "left";
  return y > 0 ? "down" : "up";
}

/**
 * Turns each touch pointer's held action set into ordered orbsie-input edges.
 * Releases are sent before presses so a slide never holds both directions.
 */
export class TouchInputEmitter {
  private readonly held = new Map<number, ReadonlySet<GameSessionInput>>();

  constructor(
    private readonly dispatch: (
      key: string,
      down: boolean,
      pointerId: number,
    ) => void = dispatchPlayerPointerInput,
  ) {}

  set(pointerId: number, actions: Iterable<GameSessionInput>): void {
    const previous = this.held.get(pointerId) ?? new Set<GameSessionInput>();
    const next = new Set(actions);
    for (const action of previous)
      if (!next.has(action))
        this.dispatch(KEY_BY_ACTION[action], false, pointerId);
    for (const action of next)
      if (!previous.has(action))
        this.dispatch(KEY_BY_ACTION[action], true, pointerId);
    if (next.size) this.held.set(pointerId, next);
    else this.held.delete(pointerId);
  }

  get(pointerId: number): ReadonlySet<GameSessionInput> {
    return this.held.get(pointerId) ?? new Set();
  }

  release(pointerId: number): void {
    this.set(pointerId, []);
  }

  releaseAll(): void {
    for (const pointerId of [...this.held.keys()]) this.release(pointerId);
  }
}

const MAX_LATENCY_SAMPLES = 128;

export type PlayerInputTrackerOptions = {
  /** Enable opt-in simulation-consumption latency samples. */
  latencyTelemetry?: boolean;
  /** Monotonic clock used for acceptance and consumption timestamps. */
  clock?: () => number;
};

export type PlayerInputLatencySnapshot = {
  /** Accepted press to consumePressed simulation-boundary samples in ms. */
  sampleCount: number;
  samplesMs: number[];
};

function defaultMonotonicClock(): number {
  const clock = globalThis.performance?.now;
  return typeof clock === "function" ? clock.call(globalThis.performance) : NaN;
}

export class PlayerInputTracker {
  private readonly keyboardKeys = new Set<string>();
  private readonly pointerActions = new Map<
    number | string,
    ReadonlySet<GameSessionInput>
  >();
  private readonly pressed: GameSessionInput[] = [];
  private readonly pendingPressTimes: (number | undefined)[] = [];
  private readonly latencySamples: number[] = [];
  private readonly latencyTelemetry: boolean;
  private readonly clock: () => number;
  private lastClockTime: number | undefined;

  constructor(options: PlayerInputTrackerOptions = {}) {
    this.latencyTelemetry = options.latencyTelemetry === true;
    this.clock = options.clock ?? defaultMonotonicClock;
  }

  getLatencySnapshot(): PlayerInputLatencySnapshot {
    return {
      sampleCount: this.latencySamples.length,
      samplesMs: [...this.latencySamples],
    };
  }

  private queuePressed(action: GameSessionInput): void {
    if (this.pressed.length >= 64) return;
    this.pressed.push(action);
    if (this.latencyTelemetry) this.pendingPressTimes.push(this.readClock());
  }

  private readClock(): number | undefined {
    const value = this.clock();
    if (
      !Number.isFinite(value) ||
      (this.lastClockTime !== undefined && value < this.lastClockTime)
    ) {
      // Do not turn an unavailable or regressing clock into a fake zero sample.
      return undefined;
    }
    this.lastClockTime = value;
    return value;
  }

  setKeyboard(key: string, down: boolean, repeat = false): void {
    const normalized = key.toLowerCase();
    const action = actionForPlayerKey(normalized);
    // A key held across a restart can keep repeating after its state is cleared.
    if (!action || (down && repeat)) return;
    if (down) {
      if (this.keyboardKeys.has(normalized)) return;
      const wasHeld = this.isHeld(action);
      this.keyboardKeys.add(normalized);
      if (!wasHeld) this.queuePressed(action);
    } else this.keyboardKeys.delete(normalized);
  }

  /**
   * Press or release one action for a pointer. A pointer may hold several
   * actions at once, such as up and right from one thumb on the stick.
   */
  setPointer(pointerId: number | string, key: string, down: boolean): void {
    const action = actionForPlayerKey(key);
    if (!action) return;
    const held = new Set(this.pointerActions.get(pointerId));
    if (down) held.add(action);
    else held.delete(action);
    this.setDirections(pointerId, held);
  }

  /** Replace everything one pointer holds; new actions queue one edge each. */
  setDirections(
    pointerId: number | string,
    actions: Iterable<GameSessionInput>,
  ): void {
    if (typeof pointerId === "number" && !Number.isInteger(pointerId)) return;
    const previous = this.pointerActions.get(pointerId);
    const next = new Set<GameSessionInput>();
    for (const action of actions)
      if (Object.hasOwn(KEY_BY_ACTION, action)) next.add(action);
    const pressed = [...next].filter(
      (action) => !previous?.has(action) && !this.isHeld(action),
    );
    if (next.size) this.pointerActions.set(pointerId, next);
    else this.pointerActions.delete(pointerId);
    for (const action of pressed) this.queuePressed(action);
  }

  isHeld(action: GameSessionInput): boolean {
    if (
      [...this.keyboardKeys].some((key) => actionForPlayerKey(key) === action)
    )
      return true;
    for (const actions of this.pointerActions.values())
      if (actions.has(action)) return true;
    return false;
  }

  consumePressed(): GameSessionInput[] {
    const consumed = this.pressed.splice(0, 64);
    if (!this.latencyTelemetry || consumed.length === 0) return consumed;

    const acceptedAt = this.pendingPressTimes.splice(0, consumed.length);
    const consumedAt = this.readClock();
    for (const accepted of acceptedAt) {
      if (accepted === undefined || consumedAt === undefined) continue;
      const latencyMs = consumedAt - accepted;
      if (latencyMs < 0) continue;
      this.latencySamples.push(latencyMs);
      if (this.latencySamples.length > MAX_LATENCY_SAMPLES)
        this.latencySamples.shift();
    }
    return consumed;
  }

  clear(): void {
    this.keyboardKeys.clear();
    this.pointerActions.clear();
    this.pressed.length = 0;
    this.pendingPressTimes.length = 0;
  }
}
