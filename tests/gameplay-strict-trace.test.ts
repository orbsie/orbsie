import { createHash } from "node:crypto";
import { Matrix4 } from "three";
import { describe, expect, it } from "vitest";
import { fixtureEntities } from "../src/lib/fixtures";
import type { PlanetPlayerController } from "../src/lib/game-program";
import {
  GROUND_CENTER_Y,
  PLAYER_HALF_HEIGHT,
  movingEntityPosition,
  stepGameplay,
  type PlayerInput,
  type PlayerState,
  type Vec3,
} from "../src/lib/gameplay";
import { entitySchema, type Entity } from "../src/lib/protocol";
import { composeTransformMatrix } from "../src/lib/scene-transform";

/**
 * Verification (level connectivity, the authoring playtest, traversal
 * witnesses and review observations) relies on the strict jump step. These
 * digests were recorded from the step before interactive jump forgiveness
 * existed, so any change to strict outputs, including key order, fails here.
 */

function random(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DELTAS = [1 / 60, 1 / 144, 0.04, 1 / 30, 0.05, 1 / 60, 0];

/**
 * Deterministic closed-loop inputs: held walks that drift back toward the
 * scenario's structures, jump taps, held jumps and idle gaps.
 */
function inputDriver(seed: number, home: Vec3) {
  const next = random(seed);
  let x = 0;
  let z = 0;
  let holdJump = 0;
  return (frame: number, state: PlayerState): PlayerInput => {
    if (frame % 12 === 0) {
      if (next() < 0.45) {
        const dx = home[0] - state.position[0];
        const dz = home[2] - state.position[2];
        x = Math.abs(dx) > 0.3 ? Math.sign(dx) : 0;
        z = Math.abs(dz) > 0.3 ? Math.sign(dz) : 0;
      } else {
        const choice = Math.floor(next() * 9);
        x = [0, 1, -1, 0, 0, 1, -1, 1, -1][choice];
        z = [0, 0, 0, 1, -1, 1, -1, -1, 1][choice];
      }
    }
    if (holdJump === 0 && next() < 0.06) holdJump = 1 + Math.floor(next() * 20);
    const input = { x, z, jump: holdJump > 0 };
    if (holdJump > 0) holdJump--;
    return input;
  };
}

type Scenario = {
  entities: Entity[];
  home: Vec3;
  start: PlayerState;
  matrices?: (time: number) => ReadonlyMap<string, Matrix4>;
  controller?: PlanetPlayerController;
};

function runScenario(
  scenario: Scenario,
  seed: number,
  frames: number,
  prepare: (state: PlayerState) => PlayerState = (state) => state,
): string {
  const hash = createHash("sha256");
  const drive = inputDriver(seed, scenario.home);
  let state = scenario.start;
  let collected: readonly string[] = [];
  let time = 0;
  for (let frame = 0; frame < frames; frame++) {
    const delta = DELTAS[frame % DELTAS.length];
    time += delta;
    const result = stepGameplay(
      prepare(state),
      drive(frame, state),
      scenario.entities,
      collected,
      time,
      delta,
      undefined,
      scenario.matrices?.(time),
      scenario.controller,
    );
    hash.update(JSON.stringify(result));
    hash.update("\n");
    state = result;
    collected = result.collected;
  }
  return hash.digest("hex");
}

const islandEntities = fixtureEntities();
const platform1 = islandEntities.find((entity) => entity.id === "platform-1")!;
const platform1Top =
  movingEntityPosition(platform1, 0)[1] +
  0.52 * platform1.scale[1] +
  PLAYER_HALF_HEIGHT;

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
const spring = entitySchema.parse({
  id: "spring",
  label: "Spring",
  position: [2.4, 0, 2.5],
  scale: [1.2, 0.4, 1.2],
  geometry: { kind: "platform" },
  behavior: { type: "bounce" },
  stage: "ready",
});
const liftRamp = entitySchema.parse({
  id: "lift-ramp",
  label: "Lift ramp",
  position: [-2.6, 0.4, 2],
  scale: [1.6, 1, 1.6],
  geometry: { kind: "ramp" },
  behavior: { type: "move", axis: "x", amplitude: 0.7, speed: 1.3 },
  stage: "ready",
});
const wall: Entity = {
  id: "wall",
  label: "Solid wall",
  position: [1.6, 0, -1],
  scale: [1, 1, 1],
  color: "#ffffff",
  stage: "ready",
  geometry: {
    kind: "custom",
    detail: "refined",
    parts: [
      {
        shape: "box",
        position: [0, 0.4, 0],
        scale: [0.1, 0.8, 2.5],
        color: "#ffffff",
      },
    ],
  },
  behavior: { type: "solid" },
};

const matricesFor =
  (entities: Entity[]) =>
  (time: number): ReadonlyMap<string, Matrix4> =>
    new Map(
      entities.map((entity) => [
        entity.id,
        composeTransformMatrix({
          ...entity,
          position: movingEntityPosition(entity, time),
        }),
      ]),
    );

const planet: PlanetPlayerController = {
  type: "planet",
  center: [0, -4, 0],
  radius: 4,
};
function planetBox(
  id: string,
  angle: number,
  size: Vec3,
  type: "solid" | "collect",
): Entity {
  const radius = planet.radius + size[1] / 2;
  return {
    id,
    label: id,
    position: [0, -4 + Math.cos(angle) * radius, -Math.sin(angle) * radius],
    rotation: [-angle, 0, 0],
    scale: [1, 1, 1],
    stage: "ready",
    color: "#778844",
    behavior: { type },
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        { shape: "box", scale: size, position: [0, 0, 0], color: "#778844" },
      ],
    },
  };
}
const planetEntities = [
  planetBox("step", 0.25, [1.2, 0.5, 1.2], "solid"),
  planetBox("tall", -0.4, [1, 1.1, 1], "solid"),
  planetBox("gem", 0.6, [0.3, 0.3, 0.3], "collect"),
];

const scenarios: Record<string, Scenario> = {
  "island ground": {
    entities: islandEntities,
    home: [0.5, 0, -1.5],
    start: { position: [0.6, GROUND_CENTER_Y, 2.2], velocityY: 0 },
  },
  "island moving platform": {
    entities: islandEntities,
    home: [1, 0, -1.5],
    start: {
      position: [platform1.position[0], platform1Top, platform1.position[2]],
      velocityY: 0,
      groundedOn: platform1.id,
      supportPosition: movingEntityPosition(platform1, 0),
    },
  },
  "ramps, deck, spring and wall": {
    entities: [ramp, deck, spring, liftRamp, wall],
    home: [0.6, 0, 1.6],
    start: { position: [0, GROUND_CENTER_Y, -1.23], velocityY: 0 },
  },
  "matrix-posed island": {
    entities: islandEntities,
    home: [1, 0, -2.5],
    matrices: matricesFor(islandEntities),
    start: {
      position: [
        platform1.position[0],
        platform1Top + 0.3,
        platform1.position[2],
      ],
      velocityY: -1,
    },
  },
  planet: {
    entities: planetEntities,
    home: [0, 0, -0.4],
    controller: planet,
    start: { position: [0, 1.2, 0], velocityY: 0 },
  },
};

const RECORDED_DIGESTS: Record<string, string> = {
  "island ground":
    "0bb15432499e77f1210bf4c5b1efd2eb2082ab3db171ff560902780bac65cfae",
  "island moving platform":
    "acd877b2c4384c7445bda892cb50911c20dc772c1340355f5c1db76a0db98a32",
  "ramps, deck, spring and wall":
    "86e7bc02ac91acdc3d5e0a420c740f0761617af5954aeb02002eaf27f204413f",
  "matrix-posed island":
    "9e89678ca87c95592cc1ebf29b88bfc53977fcb67b60a2d3464cd4df6592a573",
  // Re-recorded when planet walks began following a solid's flat top (WP22).
  // Every planet divergence starts on a frame that lands on or walks across
  // the "step" box; the four flat scenarios are unchanged.
  planet: "a4bc98577df0a15e743c81e8982890ded2dae480f7c6957f6021478075e14e6a",
};

describe("strict gameplay step trace", () => {
  it.each(Object.keys(scenarios))(
    "replays %s bit for bit without forgiveness options",
    (name) => {
      const digests = [11, 29, 47].map((seed) =>
        runScenario(scenarios[name], seed, 1200),
      );
      const digest = createHash("sha256").update(digests.join()).digest("hex");
      expect(digest).toBe(RECORDED_DIGESTS[name]);
    },
  );
});
