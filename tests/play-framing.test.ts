import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { authoredCameraComposition } from "../src/lib/art-direction";
import { DEFAULT_MOVEMENT_HEADING } from "../src/lib/player-input";
import { resolveSceneTransforms } from "../src/lib/scene-transform";
import { PORTAL_DISC_CENTER_Y } from "../src/components/portal-swirl";
import {
  PLAY_FRAMING_DISTANCE,
  PLAY_FRAMING_GOAL_EDGE,
  PLAY_FRAMING_GOAL_RADIUS,
  PLAY_FRAMING_MAX_PORTRAIT_DISTANCE,
  PLAY_FRAMING_MODEL,
  PLAY_FRAMING_PORTAL_FOCUS_Y,
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
  createWorldNavigationState,
  worldNavigationCameraPose,
  worldNavigationFollowState,
  worldNavigationPlayAvatarDistance,
  worldNavigationPlayDistance,
  worldNavigationPlayFraming,
  worldNavigationPlayFramingDistance,
  worldNavigationPlayMinimumDistance,
  type WorldNavigationPlayFraming,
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
      worldNavigationFollowState(saved, [0, 0.5, 5], desktop, undefined, 1)
        .distance,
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

  it("never frames farther than model 1, and with no goals near cuts the phone's 26 m to 15 m", () => {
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
          undefined,
          1,
        ).distance;
        const model2 = worldNavigationFollowState(
          saved,
          [0, 0.5, 5],
          viewport,
          undefined,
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

/** The play camera as world.tsx builds it: 43° vertical field of view. */
function playCamera(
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
  return camera;
}

function playFrustum(
  navigation: WorldNavigationState,
  viewport: { width: number; height: number },
) {
  const camera = playCamera(navigation, viewport);
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    ),
  );
}

/** A point's normalized device coordinates in the play camera. */
function ndc(
  point: WorldNavigationVec3,
  navigation: WorldNavigationState,
  viewport: { width: number; height: number },
) {
  return new THREE.Vector3(...point).project(playCamera(navigation, viewport));
}

const editorView = createWorldNavigationState({
  heading: DEFAULT_MOVEMENT_HEADING,
  distance: WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
});

type TestEntity = {
  id: string;
  behavior: string;
  position: WorldNavigationVec3;
  scale?: WorldNavigationVec3;
};

/** A world without a grid controller or authored camera composition. */
function openWorld(entities: TestEntity[]) {
  return {
    entities: entities.map(({ behavior, scale = [1, 1, 1], ...entity }) => ({
      ...entity,
      scale,
      behavior: { type: behavior },
    })),
    environment: {},
  };
}

describe("fitting play framing to the goals near the spawn", () => {
  const spawn: WorldNavigationVec3 = [0, 0.5, 5];

  it("reads a portal at its swirl disc and a collectible at its origin", () => {
    expect(PLAY_FRAMING_PORTAL_FOCUS_Y).toBe(PORTAL_DISC_CENTER_Y);
    const framing = worldNavigationPlayFraming(
      openWorld([
        { id: "coin", behavior: "collect", position: [1, 0.6, 2] },
        {
          id: "goal",
          behavior: "portal",
          position: [0, 1, -3],
          scale: [2, 2, 0.5],
        },
        { id: "spring", behavior: "bounce", position: [0, 0.1, 3] },
        { id: "rock", behavior: "static", position: [1, 0, 4] },
        { id: "far-coin", behavior: "collect", position: [0, 0.5, -8] },
      ]),
      spawn,
    );
    expect(framing.keepEditorDistance).toBe(false);
    expect(framing.spawn).toEqual(spawn);
    // Bounce and static pieces are not goals; a coin 13 m out is beyond
    // PLAY_FRAMING_GOAL_RADIUS.
    expect(framing.goals).toEqual([
      [1, 0.6, 2],
      [0, 1 + 2 * PLAY_FRAMING_PORTAL_FOCUS_Y, -3],
    ]);
  });

  it("resolves grouped goals through the scene's world matrices", () => {
    const world = openWorld([
      { id: "gate", behavior: "portal", position: [1, 0, 0] },
    ]);
    const project = {
      ...world,
      groups: [
        {
          id: "island",
          position: [2, 0.5, -1] as WorldNavigationVec3,
          rotation: [0, Math.PI / 2, 0] as WorldNavigationVec3,
          scale: [2, 2, 2] as WorldNavigationVec3,
        },
      ],
      entities: world.entities.map((entity) => ({
        ...entity,
        parentId: "island",
      })),
    };
    const framing = worldNavigationPlayFraming(
      project,
      spawn,
      resolveSceneTransforms(project),
    );
    expect(framing.goals).toHaveLength(1);
    // The group turns +x to -z, doubles the size and lifts by 0.5 m.
    const [x, y, z] = framing.goals[0];
    expect(x).toBeCloseTo(2, 10);
    expect(y).toBeCloseTo(0.5 + 2 * PLAY_FRAMING_PORTAL_FOCUS_Y, 10);
    expect(z).toBeCloseTo(-3, 10);
  });

  it("backs off only as far as the widest goal needs, to the frame's inset", () => {
    // A goal off to the side of the spawn: 6 m on desktop, 3 m on a phone
    // held upright, which sees less than a third as wide.
    for (const [viewport, side] of [
      [desktop, 6],
      [phone, 3],
    ] as const) {
      const close = worldNavigationPlayFramingDistance(viewport);
      const editor = worldNavigationPlayMinimumDistance(viewport);
      const framing = worldNavigationPlayFraming(
        openWorld([
          { id: "coin", behavior: "collect", position: [side, 0.5, 5] },
        ]),
        spawn,
      );
      const distance = worldNavigationPlayDistance(
        editorView,
        viewport,
        framing,
      );
      const view = worldNavigationFollowState(
        editorView,
        spawn,
        viewport,
        framing,
      );
      expect(view.distance).toBe(distance);
      expect(distance).toBeGreaterThan(close);
      expect(distance).toBeLessThan(editor);
      // The binding goal sits exactly on the inset edge.
      const point = ndc(framing.goals[0], view, viewport);
      expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeCloseTo(
        PLAY_FRAMING_GOAL_EDGE,
        6,
      );
    }
    // A goal right beside the player needs no backing off.
    const near = worldNavigationPlayFraming(
      openWorld([{ id: "coin", behavior: "collect", position: [0.5, 0.5, 4] }]),
      spawn,
    );
    expect(worldNavigationPlayDistance(editorView, desktop, near)).toBe(11);
    expect(worldNavigationPlayDistance(editorView, phone, near)).toBe(15);
  });

  it("fits a square view when the viewport is unusable", () => {
    const framing = worldNavigationPlayFraming(
      openWorld([{ id: "coin", behavior: "collect", position: [6, 0.5, 5] }]),
      spawn,
    );
    const square = worldNavigationPlayDistance(editorView, undefined, framing);
    expect(square).toBeGreaterThan(11);
    for (const viewport of [
      { width: 0, height: 786 },
      { width: 412, height: Number.NaN },
      { width: Number.POSITIVE_INFINITY, height: 786 },
      { width: 412, height: Number.POSITIVE_INFINITY },
      { width: -412, height: 786 },
    ])
      expect(worldNavigationPlayDistance(editorView, viewport, framing)).toBe(
        square,
      );
  });

  it("never frames a fitted world farther than model 1", () => {
    const framing = worldNavigationPlayFraming(
      openWorld([
        { id: "left", behavior: "collect", position: [-11, 0.5, 5] },
        { id: "right", behavior: "collect", position: [11, 0.5, 5] },
      ]),
      spawn,
    );
    for (const viewport of [desktop, phone])
      expect(worldNavigationPlayDistance(editorView, viewport, framing)).toBe(
        worldNavigationPlayDistance(editorView, viewport, framing, 1),
      );
  });

  it("keeps as much of the editor distance on grid boards and with an authored camera composition as the avatar's size allows", () => {
    const goals: TestEntity[] = [
      { id: "coin", behavior: "collect", position: [1, 0.5, 4] },
    ];
    const saved = createWorldNavigationState({ distance: 30, heading: 0.4 });
    const grid = {
      ...openWorld(goals),
      game: { controller: { type: "grid" } },
    };
    const composed = {
      ...openWorld(goals),
      environment: { artDirection: { camera: "overview" } },
    };
    for (const project of [grid, composed]) {
      const framing = worldNavigationPlayFraming(project, spawn);
      expect(framing).toEqual({
        spawn,
        goals: [[1, 0.5, 4]],
        keepEditorDistance: true,
        objectives: [{ id: "coin", position: [1, 0.5, 4], portal: false }],
      });
      for (const viewport of [desktop, phone]) {
        const distance = worldNavigationFollowState(
          saved,
          spawn,
          viewport,
          framing,
        ).distance;
        // Closer than the editor's 30 m: the avatar keeps its minimum size,
        // but never closer than the open-world play distance.
        expect(distance).toBeCloseTo(
          worldNavigationPlayAvatarDistance(viewport),
          10,
        );
        expect(distance).toBeGreaterThan(
          worldNavigationPlayFramingDistance(viewport),
        );
        expect(distance).toBeLessThan(
          worldNavigationFollowState(saved, spawn, viewport, undefined, 1)
            .distance,
        );
      }
    }
    // A close editor view is kept as it is.
    const close = createWorldNavigationState({ distance: 9, heading: 0.4 });
    expect(
      worldNavigationFollowState(
        close,
        spawn,
        desktop,
        worldNavigationPlayFraming(grid, spawn),
      ).distance,
    ).toBe(WORLD_NAVIGATION_PLAY_MIN_DISTANCE);
  });

  it("fits every goal of a grid board within 25 m of the spawn", () => {
    const board = {
      ...openWorld([
        { id: "near", behavior: "collect", position: [2, 0.5, 4] },
        { id: "far", behavior: "portal", position: [-9, 0, -14] },
        { id: "beyond", behavior: "collect", position: [0, 0.5, -26] },
      ]),
      game: { controller: { type: "grid" } },
    };
    const framing = worldNavigationPlayFraming(board, spawn);
    expect(framing.goals).toHaveLength(2);
    expect(framing.objectives.map(({ id }) => id)).toEqual([
      "near",
      "far",
      "beyond",
    ]);
    const saved = createWorldNavigationState({
      distance: 40,
      heading: DEFAULT_MOVEMENT_HEADING,
    });
    for (const viewport of [desktop, phone]) {
      const view = worldNavigationFollowState(saved, spawn, viewport, framing);
      expect(view.distance).toBeLessThan(
        worldNavigationFollowState(saved, spawn, viewport, undefined, 1)
          .distance,
      );
      for (const goal of framing.goals) {
        const point = ndc(goal, view, viewport);
        expect(Math.abs(point.x)).toBeLessThanOrEqual(
          PLAY_FRAMING_GOAL_EDGE + 1e-9,
        );
        expect(Math.abs(point.y)).toBeLessThanOrEqual(
          PLAY_FRAMING_GOAL_EDGE + 1e-9,
        );
      }
    }
  });
});

type FramingWorld = {
  name: string;
  spawn: [number, number, number];
  controller?: "grid";
  camera?: "overview";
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

/** Where a gameplay entity reads: a portal by its disc, others by origin. */
function entityFocus(entity: FramingWorld["entities"][number]) {
  const [x, y, z] = entity.position;
  return new THREE.Vector3(
    x,
    entity.behavior === "portal"
      ? y + PORTAL_DISC_CENTER_Y * entity.scale[1]
      : y,
    z,
  );
}

function worldFraming(world: FramingWorld): WorldNavigationPlayFraming {
  return worldNavigationPlayFraming(
    {
      entities: world.entities.map(({ behavior, ...entity }) => ({
        ...entity,
        behavior: { type: behavior },
      })),
      ...(world.controller && {
        game: { controller: { type: world.controller } },
      }),
      environment: world.camera
        ? { artDirection: { camera: world.camera } }
        : {},
    },
    world.spawn,
  );
}

/**
 * Where Play starts each world: at the default movement heading, the
 * editor's elevation and the overview's play distance, or at the authored
 * composition the world sets.
 */
function startingView(world: FramingWorld) {
  return createWorldNavigationState(
    authoredCameraComposition(world.camera) ?? {
      heading: DEFAULT_MOVEMENT_HEADING,
      distance: WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
    },
  );
}

describe("play-start framing on the acceptance worlds", () => {
  it("covers the three named worlds and the exported grid puzzle", () => {
    expect(worlds.map(({ name }) => name)).toEqual([
      "solid-wall-browser",
      "moving-bounce-browser-ready",
      "gateway-flagship-20260929-r5",
      "astra-courier-grid",
    ]);
  });

  for (const world of worlds)
    for (const [label, viewport] of [
      ["desktop", desktop],
      ["phone", phone],
    ] as const)
      it(`${world.name} on ${label}: every collect, portal and bounce entity within 12 m of spawn is in the play-start frustum`, () => {
        const saved = startingView(world);
        const framing = worldFraming(world);
        const view = worldNavigationFollowState(
          saved,
          world.spawn,
          viewport,
          framing,
        );
        expect(
          view.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
        ).toBe(saved.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS);
        // Never farther than model 1, nor closer than the close frame.
        const model1 = worldNavigationFollowState(
          saved,
          world.spawn,
          viewport,
          undefined,
          1,
        ).distance;
        expect(view.distance).toBeLessThanOrEqual(model1);
        expect(view.distance).toBeGreaterThanOrEqual(
          worldNavigationPlayFramingDistance(viewport),
        );
        const frustum = playFrustum(view, viewport);
        const spawn = new THREE.Vector3(...world.spawn);
        const near = world.entities.filter(
          (entity) =>
            entityFocus(entity).distanceTo(spawn) <= PLAY_FRAMING_GOAL_RADIUS,
        );
        expect(near.length).toBeGreaterThan(0);
        const outside = near
          .filter((entity) => !frustum.containsPoint(entityFocus(entity)))
          .map(({ id }) => id);
        expect(outside).toEqual([]);
        // Fitted goals read inside the frame's inset, not on its edge.
        for (const entity of near)
          if (entity.behavior !== "bounce") {
            const point = ndc(
              entityFocus(entity).toArray() as [number, number, number],
              view,
              viewport,
            );
            expect(Math.abs(point.x)).toBeLessThanOrEqual(
              PLAY_FRAMING_GOAL_EDGE + 1e-9,
            );
            expect(Math.abs(point.y)).toBeLessThanOrEqual(
              PLAY_FRAMING_GOAL_EDGE + 1e-9,
            );
          }
        // The avatar itself, feet to antenna, is in view.
        for (const dy of [-0.4, 0.4])
          expect(
            frustum.containsPoint(spawn.clone().add(new THREE.Vector3(0, dy, 0))),
          ).toBe(true);
      });

  it("fits each world's play distance between the close frame and model 1", () => {
    const distances = Object.fromEntries(
      worlds.map((world) => {
        const saved = startingView(world);
        const framing = worldFraming(world);
        return [
          world.name,
          [desktop, phone].map(
            (viewport) =>
              Math.round(
                worldNavigationPlayDistance(saved, viewport, framing) * 100,
              ) / 100,
          ),
        ];
      }),
    );
    // Closer than model 1 (12 m and 26 m) where the goals allow: the
    // gateway route runs diagonally away from the camera, so on a phone
    // held upright its crystals 8 and 11 m out need more than 15 m. The
    // grid puzzle comes in from the overview composition's 25 m (26 m on a
    // phone) to where its avatar reads 55 px (40 on a phone) at that
    // composition's 45° elevation, and on a phone backs off again for its
    // goals.
    expect(distances).toMatchInlineSnapshot(`
      {
        "astra-courier-grid": [
          14.22,
          20.17,
        ],
        "gateway-flagship-20260929-r5": [
          11,
          23.95,
        ],
        "moving-bounce-browser-ready": [
          11,
          15,
        ],
        "solid-wall-browser": [
          11,
          15,
        ],
      }
    `);
  });
});
