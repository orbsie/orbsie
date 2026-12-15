import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { DEFAULT_MOVEMENT_HEADING } from "../src/lib/player-input";
import {
  PLAY_FRAMING_DISTANCE,
  PLAY_FRAMING_MAX_PORTRAIT_DISTANCE,
  PLAY_FRAMING_MODEL,
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
  createWorldNavigationState,
  worldNavigationCameraPose,
  worldNavigationFollowState,
  worldNavigationPlayFramingDistance,
  worldNavigationPlayMinimumDistance,
  type WorldNavigationState,
  type WorldNavigationVec3,
} from "../src/lib/world-navigation";

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };

describe("play framing model 2", () => {
  it("is the default, with model 1 one constant away", () => {
    expect(PLAY_FRAMING_MODEL).toBe(2);
    const saved = createWorldNavigationState({ distance: 24 });
    expect(
      worldNavigationFollowState(saved, [0, 0.5, 5], desktop).distance,
    ).toBe(PLAY_FRAMING_DISTANCE);
    expect(
      worldNavigationFollowState(saved, [0, 0.5, 5], desktop, 1).distance,
    ).toBe(24);
  });

  it("frames 11 m in landscape and widens portrait by the root of its aspect, to 15 m", () => {
    expect(worldNavigationPlayFramingDistance(desktop)).toBe(11);
    expect(worldNavigationPlayFramingDistance({ width: 800, height: 800 })).toBe(
      11,
    );
    expect(
      worldNavigationPlayFramingDistance({ width: 900, height: 1000 }),
    ).toBeCloseTo(11 * Math.sqrt(1000 / 900), 10);
    // A phone held upright: 11·√(844/390) ≈ 16.2 m, capped at 15 m.
    expect(worldNavigationPlayFramingDistance(phone)).toBe(
      PLAY_FRAMING_MAX_PORTRAIT_DISTANCE,
    );
    for (const viewport of [
      undefined,
      { width: 0, height: 786 },
      { width: 412, height: Number.NaN },
      { width: Number.POSITIVE_INFINITY, height: 786 },
    ])
      expect(worldNavigationPlayFramingDistance(viewport)).toBe(11);
  });

  it("never frames farther than model 1, and cuts the phone's 26 m to 15 m", () => {
    for (const distance of [4, 8, 12, 16, 24, 25, 40, 600])
      for (const viewport of [
        desktop,
        phone,
        { width: 844, height: 390 },
        { width: 412, height: 786 },
        { width: 1000, height: 1000 },
        undefined,
      ]) {
        const saved = createWorldNavigationState({ distance });
        const model1 = worldNavigationFollowState(
          saved,
          [0, 0.5, 5],
          viewport,
          1,
        ).distance;
        const model2 = worldNavigationFollowState(
          saved,
          [0, 0.5, 5],
          viewport,
          2,
        ).distance;
        expect(model2).toBeLessThanOrEqual(model1);
        expect(model2).toBe(worldNavigationPlayFramingDistance(viewport));
      }
    // The earlier phone play start: 12·844/390 ≈ 26 m.
    expect(worldNavigationPlayMinimumDistance(phone)).toBeCloseTo(
      (WORLD_NAVIGATION_PLAY_MIN_DISTANCE * 844) / 390,
    );
  });

  it("keeps heading, elevation and the saved view, and follows the player", () => {
    const saved = createWorldNavigationState({
      target: [12_000, 4, -8_000],
      heading: 2.25,
      elevation: Math.PI / 4,
      distance: 25,
    });
    const snapshot = JSON.stringify(saved);
    const player: WorldNavigationVec3 = [12_003, 0.5, -7_990];
    const view = worldNavigationFollowState(saved, player, desktop);
    expect(view.target).toEqual(player);
    expect(view.heading).toBe(saved.heading);
    expect(view.elevation).toBe(saved.elevation);
    expect(view.distance).toBe(11);
    expect(JSON.stringify(saved)).toBe(snapshot);
    // An invalid player position keeps the saved target.
    expect(
      worldNavigationFollowState(saved, [Number.NaN, 0, 0], desktop).target,
    ).toEqual(saved.target);
  });
});

type FramingWorld = {
  name: string;
  spawn: [number, number, number];
  entities: {
    id: string;
    behavior: "collect" | "portal" | "bounce";
    position: [number, number, number];
    scale: [number, number, number];
  }[];
};

const { worlds } = JSON.parse(
  readFileSync(
    new URL("./fixtures/play-framing-worlds.json", import.meta.url),
    "utf8",
  ),
) as { worlds: FramingWorld[] };

/** The play camera as world.tsx builds it: 43° vertical field of view. */
function playFrustum(
  navigation: WorldNavigationState,
  viewport: { width: number; height: number },
) {
  const camera = new THREE.PerspectiveCamera(
    43,
    viewport.width / viewport.height,
    0.1,
    1000,
  );
  const pose = worldNavigationCameraPose(navigation);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    ),
  );
}

/** Where a gameplay entity reads: a portal by its disc, others by origin. */
function entityFocus(entity: FramingWorld["entities"][number]) {
  const [x, y, z] = entity.position;
  return new THREE.Vector3(
    x,
    entity.behavior === "portal" ? y + 1.2 * entity.scale[1] : y,
    z,
  );
}

describe("play-start framing on the acceptance worlds", () => {
  it("covers the three named worlds", () => {
    expect(worlds.map(({ name }) => name)).toEqual([
      "solid-wall-browser",
      "moving-bounce-browser-ready",
      "gateway-flagship-20260929-r5",
    ]);
  });

  /**
   * A phone held upright sees about 21° across. At the default movement
   * heading (0.5 rad) the gateway route runs diagonally away from the
   * camera, so its far crystals, 8 and 11 m ahead, leave a 15 m portrait
   * frame (model 1's 26 m kept them; even 20 m would not). They come into
   * view as the player walks the route. Pinned so it cannot grow.
   */
  const phoneOutside: Record<string, string[]> = {
    "gateway-flagship-20260929-r5": ["platform-c", "crystal-4", "crystal-5"],
  };

  for (const world of worlds)
    for (const [label, viewport] of [
      ["desktop", desktop],
      ["phone", phone],
    ] as const)
      it(`${world.name} on ${label}: the collect, portal and bounce entities within 12 m of spawn are in the play-start frustum`, () => {
        // Play starts at the default movement heading, the editor's
        // elevation, from the overview's play distance.
        const saved = createWorldNavigationState({
          heading: DEFAULT_MOVEMENT_HEADING,
          distance: WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
        });
        const view = worldNavigationFollowState(saved, world.spawn, viewport);
        expect(view.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS).toBe(
          WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
        );
        const frustum = playFrustum(view, viewport);
        const spawn = new THREE.Vector3(...world.spawn);
        const near = world.entities.filter(
          (entity) => entityFocus(entity).distanceTo(spawn) <= 12,
        );
        expect(near.length).toBeGreaterThan(0);
        const outside = near
          .filter((entity) => !frustum.containsPoint(entityFocus(entity)))
          .map(({ id }) => id);
        expect(outside).toEqual(
          label === "phone" ? (phoneOutside[world.name] ?? []) : [],
        );
        // The avatar itself, feet to antenna, is in view.
        for (const dy of [-0.4, 0.4])
          expect(
            frustum.containsPoint(spawn.clone().add(new THREE.Vector3(0, dy, 0))),
          ).toBe(true);
      });
});
