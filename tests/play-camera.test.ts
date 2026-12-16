import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  AVATAR_HALF_HEIGHT,
  AVATAR_VISUAL_HEIGHT,
  AVATAR_VISUAL_SCALE,
  buildAvatarGeometry,
} from "../src/lib/avatar-model";
import { avatarSquashBaseOffset } from "../src/lib/avatar-squash";
import { editorFrameViewport } from "../src/lib/editor-frame-viewport";
import { playerSpawnForProject } from "../src/lib/gameplay";
import { DEFAULT_MOVEMENT_HEADING } from "../src/lib/player-input";
import {
  PlayCamera,
  PLAY_OBJECTIVE_RADIUS,
  PLAY_OCCLUSION_SIGHT_HEIGHTS,
  playCameraObjective,
  playCameraOccluders,
  playCameraSightClear,
  type PlayCameraOccluders,
} from "../src/lib/play-camera";
import type { Entity } from "../src/lib/protocol";
import { entityMovesContinuously } from "../src/lib/render-budget";
import {
  PLAY_AVATAR_HEIGHT,
  PLAY_AVATAR_MIN_PIXELS,
  PLAY_AVATAR_MIN_PIXELS_PHONE,
  PLAY_FRAMING_GOAL_EDGE,
  PLAY_PORTRAIT_ANCHOR,
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS,
  createWorldNavigationState,
  worldNavigationCameraPose,
  worldNavigationFollowState,
  worldNavigationPlayAnchor,
  worldNavigationPlayAvatarDistance,
  worldNavigationPlayFraming,
  type WorldNavigationFrameViewport,
  type WorldNavigationState,
  type WorldNavigationVec3,
  type WorldNavigationViewportSize,
} from "../src/lib/world-navigation";
import { worldNavigationBoundsByEntity } from "../src/lib/world-navigation-bounds";

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };

/**
 * The frame viewports the editor measures in Play (editor-frame-viewport's
 * play overlays, from the bench layout probe on flagship-openrouter): the
 * desktop chat panel on the left, the toolbar and the HUD above; on a
 * phone the stacked chrome and HUD above and the chat sheet below.
 */
const desktopFrame = editorFrameViewport(
  { left: 0, top: 0, right: 1440, bottom: 900 },
  { left: 0, top: 0, right: 1440, bottom: 900 },
  [
    { left: 20, top: 88, right: 366, bottom: 878 },
    { left: 394, top: 91, right: 1050, bottom: 123 },
    { left: 1050, top: 91, right: 1413, bottom: 138 },
    { left: 27, top: 27, right: 55, bottom: 54 },
    { left: 1165, top: 22, right: 1413, bottom: 58 },
    { left: 1238, top: 158, right: 1413, bottom: 218 },
  ],
)!.frameViewport;
const phoneFrame = editorFrameViewport(
  { left: 0, top: 0, right: 390, bottom: 844 },
  { left: 0, top: 0, right: 390, bottom: 844 },
  [
    { left: 10, top: 790, right: 380, bottom: 1153 },
    { left: 20, top: 80, right: 370, bottom: 124 },
    { left: 40, top: 126, right: 373, bottom: 180 },
    { left: 20, top: 20, right: 64, bottom: 64 },
    { left: 169, top: 20, right: 370, bottom: 64 },
    { left: 196, top: 186, right: 373, bottom: 246 },
  ],
)!.frameViewport;
const desktopPlay = { ...desktop, frameViewport: desktopFrame };
const phonePlay = { ...phone, frameViewport: phoneFrame };

function playCamera(
  navigation: WorldNavigationState,
  viewport: { width: number; height: number },
) {
  // Both renderers' play camera: a 43° vertical field of view.
  const camera = new THREE.PerspectiveCamera(
    43,
    viewport.width / viewport.height,
    0.1,
    1000,
  );
  const pose = worldNavigationCameraPose(
    navigation,
    WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS,
  );
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

function ndc(
  point: WorldNavigationVec3,
  navigation: WorldNavigationState,
  viewport: { width: number; height: number },
) {
  return new THREE.Vector3(...point).project(playCamera(navigation, viewport));
}

/** Projected height in CSS px of the drawn avatar standing at `player`. */
function avatarPixels(
  player: WorldNavigationVec3,
  navigation: WorldNavigationState,
  viewport: { width: number; height: number },
) {
  const feet = ndc(
    [player[0], player[1] - AVATAR_HALF_HEIGHT, player[2]],
    navigation,
    viewport,
  );
  const head = ndc(
    [
      player[0],
      player[1] - AVATAR_HALF_HEIGHT + AVATAR_VISUAL_HEIGHT,
      player[2],
    ],
    navigation,
    viewport,
  );
  return ((head.y - feet.y) / 2) * viewport.height;
}

const saved = createWorldNavigationState({
  heading: DEFAULT_MOVEMENT_HEADING,
  distance: 24,
});
const spawn: WorldNavigationVec3 = [0, 0.5, 5];

describe("the drawn avatar", () => {
  it("stands 0.96 m tall on the capsule's feet; only the mesh scales", () => {
    expect(AVATAR_VISUAL_SCALE).toBe(1.2);
    expect(AVATAR_VISUAL_HEIGHT).toBeCloseTo(0.96, 10);
    expect(PLAY_AVATAR_HEIGHT).toBeCloseTo(AVATAR_VISUAL_HEIGHT, 10);
    // world.tsx squashes the mesh at AVATAR_VISUAL_SCALE about its feet.
    const { geometry } = buildAvatarGeometry();
    geometry.computeBoundingBox();
    for (const squash of [1, 0.8, 1.15]) {
      const height = squash * AVATAR_VISUAL_SCALE;
      const offset = avatarSquashBaseOffset(height, AVATAR_HALF_HEIGHT);
      const feet = geometry.boundingBox!.min.y * height + offset;
      expect(feet).toBeCloseTo(-AVATAR_HALF_HEIGHT, 2);
    }
    const drawn =
      (geometry.boundingBox!.max.y - geometry.boundingBox!.min.y) *
      AVATAR_VISUAL_SCALE;
    expect(drawn).toBeGreaterThanOrEqual(0.95);
    expect(drawn).toBeLessThanOrEqual(1);
  });
});

describe("play anchor and the unobscured frame", () => {
  it("centres the avatar in a landscape frame and puts it in the lower third of a portrait one", () => {
    expect(worldNavigationPlayAnchor(desktop)).toEqual([0, 0]);
    expect(worldNavigationPlayAnchor(undefined)).toEqual([0, 0]);
    const [x, y] = worldNavigationPlayAnchor(phone);
    expect(x).toBe(0);
    expect(y).toBeCloseTo(-1 + 2 * PLAY_PORTRAIT_ANCHOR, 10);
    // A measured frame moves the anchor into it.
    const [dx, dy] = worldNavigationPlayAnchor(desktopPlay);
    expect(dx).toBeCloseTo((desktopFrame.left + desktopFrame.right) / 2, 10);
    expect(dy).toBeCloseTo((desktopFrame.bottom + desktopFrame.top) / 2, 10);
    const [, py] = worldNavigationPlayAnchor(phonePlay);
    expect(py).toBeCloseTo(
      phoneFrame.bottom + (phoneFrame.top - phoneFrame.bottom) / 3,
      10,
    );
    // A sliver or an invalid frame is ignored.
    for (const frameViewport of [
      { left: 0.9, right: 1, bottom: -1, top: 1 },
      { left: Number.NaN, right: 1, bottom: -1, top: 1 },
      { left: -2, right: 1, bottom: -1, top: 1 },
    ] as WorldNavigationFrameViewport[])
      expect(worldNavigationPlayAnchor({ ...desktop, frameViewport })).toEqual([
        0, 0,
      ]);
  });

  it("shows the avatar at the anchor: on desktop within 8% of the visible scene's centre", () => {
    const view = worldNavigationFollowState(saved, spawn, desktopPlay);
    const point = ndc(spawn, view, desktop);
    const centre = (desktopFrame.left + desktopFrame.right) / 2;
    // In CSS px of the visible scene's width.
    const offset =
      (Math.abs(point.x - centre) / (desktopFrame.right - desktopFrame.left)) *
      2;
    expect(offset).toBeLessThan(0.08 * 2);
    expect(point.x).toBeCloseTo(centre, 6);
    // The chat panel covers x < 366 of 1440: the avatar is right of it.
    expect(((point.x + 1) / 2) * 1440).toBeGreaterThan(800);
  });

  it("keeps a portrait avatar in the lower 45% of the screen, clear of the chrome", () => {
    const view = worldNavigationFollowState(saved, spawn, phonePlay);
    const point = ndc(spawn, view, phone);
    const fromTop = ((1 - point.y) / 2) * 844;
    expect(fromTop).toBeGreaterThan(0.55 * 844);
    // Above the chat sheet's peek at 790.
    expect(fromTop).toBeLessThan(790);
  });

  it("fits nearby goals inside the measured frame, not under the panel", () => {
    const framing = worldNavigationPlayFraming(
      {
        entities: [
          {
            id: "coin",
            position: [-7, 0.5, 4],
            scale: [1, 1, 1],
            behavior: { type: "collect" },
          },
        ],
        environment: {},
      },
      spawn,
    );
    const view = worldNavigationFollowState(saved, spawn, desktopPlay, framing);
    const point = ndc(framing.goals[0], view, desktop);
    const centre = (desktopFrame.left + desktopFrame.right) / 2;
    expect(point.x).toBeGreaterThanOrEqual(
      centre + PLAY_FRAMING_GOAL_EDGE * (desktopFrame.left - centre) - 1e-9,
    );
  });
});

describe("the avatar's play-start size", () => {
  it("is the farthest distance that keeps 55 px on desktop and 40 CSS px on a phone", () => {
    for (const [viewport, pixels] of [
      [desktop, PLAY_AVATAR_MIN_PIXELS],
      [phone, PLAY_AVATAR_MIN_PIXELS_PHONE],
      [{ width: 844, height: 390 }, PLAY_AVATAR_MIN_PIXELS_PHONE],
    ] as const) {
      const distance = worldNavigationPlayAvatarDistance(viewport);
      const view = createWorldNavigationState({
        ...saved,
        target: spawn,
        distance,
      });
      // The estimate leaves out the depth and the perspective at the
      // avatar's height, so the drawn avatar reads at least that tall.
      const drawn = avatarPixels(spawn, view, viewport);
      expect(drawn).toBeGreaterThanOrEqual(pixels * 0.98);
      expect(drawn).toBeLessThanOrEqual(pixels * 1.1);
    }
    expect(worldNavigationPlayAvatarDistance(undefined)).toBe(Infinity);
  });

  it("keeps a grid board's avatar readable", () => {
    const board = worldNavigationPlayFraming(
      {
        entities: [
          {
            id: "gem",
            position: [2, 0.5, 2],
            scale: [1, 1, 1],
            behavior: { type: "collect" },
          },
        ],
        game: { controller: { type: "grid" } },
        environment: {},
      },
      spawn,
    );
    for (const [viewport, pixels] of [
      [desktopPlay, PLAY_AVATAR_MIN_PIXELS],
      [phonePlay, PLAY_AVATAR_MIN_PIXELS_PHONE],
    ] as const) {
      const view = worldNavigationFollowState(saved, spawn, viewport, board);
      expect(avatarPixels(spawn, view, viewport)).toBeGreaterThanOrEqual(
        pixels * 0.98,
      );
    }
  });
});

/** A 2 m wide, 5 m tall tree trunk-and-canopy box standing at (x, z). */
function treeBox(x: number, z: number) {
  return { min: [x - 1, 0, z - 1], max: [x + 1, 5, z + 1] } as const;
}

function sightClear(
  occluders: PlayCameraOccluders,
  view: WorldNavigationState,
  player: WorldNavigationVec3,
) {
  const [cx, cy, cz] = worldNavigationCameraPose(
    view,
    WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS,
  ).position;
  return PLAY_OCCLUSION_SIGHT_HEIGHTS.every((height) =>
    playCameraSightClear(
      occluders,
      cx,
      cy,
      cz,
      player[0],
      player[1] + height,
      player[2],
    ),
  );
}

describe("line of sight to the avatar", () => {
  it("packs only boxes thick enough to hide the avatar", () => {
    const occluders = playCameraOccluders([
      treeBox(0, 0),
      undefined,
      { min: [0, 0, 0], max: [0.1, 0.1, 0.1] },
      { min: [0, 0, 0], max: [Number.NaN, 1, 1] },
      { min: [2, 0, 0], max: [1, 1, 1] },
    ]);
    expect(occluders.count).toBe(1);
    expect([...occluders.boxes]).toEqual([-1, 0, -1, 1, 5, 1]);
  });

  it("is blocked by a box in between, and not by one the avatar stands in or on", () => {
    const occluders = playCameraOccluders([
      treeBox(0, 0),
      // A floor under the avatar and a room around it.
      { min: [-20, -1, -20], max: [20, 0, 20] },
      { min: [8, 0, -2], max: [12, 3, 2] },
    ]);
    expect(playCameraSightClear(occluders, 0, 4, 6, 0, 0.5, -3)).toBe(false);
    expect(playCameraSightClear(occluders, 6, 4, 6, 0, 0.5, -3)).toBe(true);
    expect(playCameraSightClear(occluders, 10, 8, 10, 10, 0.5, 0)).toBe(true);
  });

  const walkBehindTree = (viewport: WorldNavigationViewportSize) => {
    // The camera looks along -z (heading 0). A tree's 2 m by 4 m box stands
    // at the origin, and the avatar walks across the view 2 m behind it.
    const north = createWorldNavigationState({ distance: 24 });
    const occluders = playCameraOccluders([treeBox(0, 0)]);
    const camera = new PlayCamera();
    let hidden = 0;
    let longest = 0;
    let blockedWithout = 0;
    for (let frame = 0; frame <= 300; frame++) {
      const player: WorldNavigationVec3 = [-6 + frame * 0.04, 0.4, -3];
      const view = camera.update({
        saved: north,
        player,
        viewport,
        occluders,
        delta: 1 / 60,
      });
      if (
        !sightClear(
          occluders,
          worldNavigationFollowState(north, player, viewport),
          player,
        )
      )
        blockedWithout += 1 / 60;
      hidden = sightClear(occluders, view, player) ? 0 : hidden + 1 / 60;
      longest = Math.max(longest, hidden);
    }
    return { longest, blockedWithout };
  };

  it("never hides the avatar behind a tree for more than 0.3 s", () => {
    for (const viewport of [desktopPlay, phonePlay]) {
      const { longest, blockedWithout } = walkBehindTree(viewport);
      // Without the adjustment the tree hides it for most of a second.
      expect(blockedWithout).toBeGreaterThan(0.5);
      expect(longest).toBeLessThanOrEqual(0.3);
    }
  });

  it("starts Play with the avatar in sight", () => {
    // The avatar spawns right behind a wall.
    const occluders = playCameraOccluders([
      { min: [-6, 0, 2], max: [6, 3, 3] },
    ]);
    const player: WorldNavigationVec3 = [0, 0.4, 0];
    const blocked = worldNavigationFollowState(
      createWorldNavigationState({ distance: 24 }),
      player,
      phonePlay,
    );
    expect(sightClear(occluders, blocked, player)).toBe(false);
    const view = new PlayCamera().update({
      saved: createWorldNavigationState({ distance: 24 }),
      player,
      viewport: phonePlay,
      occluders,
      delta: 1 / 60,
    });
    expect(sightClear(occluders, view, player)).toBe(true);
    // The avatar still reads at its anchor.
    const point = ndc(player, view, phone);
    expect(point.y).toBeCloseTo(worldNavigationPlayAnchor(phonePlay)[1], 6);
  });

  it("rises over a low wall the avatar stands against", () => {
    // kind-gallery's slate barrier: 0.65 m tall, its face 0.22 m (the
    // collider's radius) in front of the avatar's centre.
    const occluders = playCameraOccluders([
      { min: [-1.6, 0, 5.2], max: [1.6, 0.65, 6.8] },
    ]);
    const player: WorldNavigationVec3 = [0, 0.42, 4.98];
    const north = createWorldNavigationState({ distance: 24 });
    for (const viewport of [desktopPlay, phonePlay]) {
      const blocked = worldNavigationFollowState(north, player, viewport);
      expect(sightClear(occluders, blocked, player)).toBe(false);
      const view = new PlayCamera().update({
        saved: north,
        player,
        viewport,
        occluders,
        delta: 1 / 60,
      });
      expect(sightClear(occluders, view, player)).toBe(true);
      expect(view.elevation).toBeGreaterThan(
        blocked.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
      );
      // Looking down foreshortens the avatar; the camera comes in along
      // the steeper view so it still reads its minimum size (it used to
      // drop to about two thirds of it).
      const minimum =
        viewport === desktopPlay
          ? PLAY_AVATAR_MIN_PIXELS
          : PLAY_AVATAR_MIN_PIXELS_PHONE;
      expect(avatarPixels(player, view, viewport)).toBeGreaterThanOrEqual(
        Math.min(minimum, avatarPixels(player, blocked, viewport)) * 0.98,
      );
    }
  });

  /** Trees' boxes (canopy included) every `spacing` m along x, `back` m up the screen from the path. */
  const treeRow = (spacing: number, back: number) => {
    const boxes = [];
    for (let x = -30; x <= 30; x += spacing)
      boxes.push({
        min: [x - 1.1, 0, back - 1.1] as WorldNavigationVec3,
        max: [x + 1.1, 4.2, back + 1.1] as WorldNavigationVec3,
      });
    return boxes;
  };
  /** Elevation swings of more than 3 degrees, and the largest step. */
  const elevationTrace = (elevations: number[]) => {
    let swings = 0;
    let reference = elevations[0];
    let direction = 0;
    let largestStep = 0;
    for (const [index, elevation] of elevations.entries()) {
      if (index > 0)
        largestStep = Math.max(
          largestStep,
          Math.abs(elevation - elevations[index - 1]),
        );
      if (direction >= 0 && elevation < reference - 3) {
        swings++;
        direction = -1;
        reference = elevation;
      } else if (direction <= 0 && elevation > reference + 3) {
        swings++;
        direction = 1;
        reference = elevation;
      } else if (
        (direction > 0 && elevation > reference) ||
        (direction < 0 && elevation < reference)
      )
        reference = elevation;
    }
    return { swings, largestStep };
  };
  const walkPastTrees = (
    viewport: WorldNavigationViewportSize,
    occluders: PlayCameraOccluders,
    reducedMotion: boolean,
  ) => {
    const north = createWorldNavigationState({ distance: 24 });
    const camera = new PlayCamera();
    const elevations: number[] = [];
    const distances: number[] = [];
    let hidden = 0;
    let longestHidden = 0;
    for (let frame = 0; frame < 600; frame++) {
      const player: WorldNavigationVec3 = [-15 + frame * 0.0667, 0.4, 0];
      const view = camera.update({
        saved: north,
        player,
        viewport,
        occluders,
        delta: 1 / 60,
        reducedMotion,
      });
      elevations.push(((view.elevation ?? 0) * 180) / Math.PI);
      distances.push(view.distance);
      hidden = sightClear(occluders, view, player) ? 0 : hidden + 1 / 60;
      longestHidden = Math.max(longestHidden, hidden);
    }
    return { ...elevationTrace(elevations), distances, longestHidden };
  };

  it("does not pump the camera up and down past a row of trees", () => {
    // Walking 10 s past trees every 3 to 6 m: the earlier choice, with no
    // hold before letting go, swung the view 13 to 26 times.
    for (const viewport of [desktopPlay, phonePlay])
      for (const spacing of [3, 4, 6])
        for (const back of [2, 3.5]) {
          const trees = playCameraOccluders(treeRow(spacing, back));
          const { swings, longestHidden } = walkPastTrees(
            viewport,
            trees,
            false,
          );
          expect(swings).toBeLessThanOrEqual(2);
          // Trees 2 m up the screen stand too close for any view to see
          // past (the silhouette shows the avatar there).
          if (back > 2) expect(longestHidden).toBeLessThanOrEqual(0.3);
        }
  });

  it("holds the view it starts with under reduced motion, so walking never cuts", () => {
    const north = createWorldNavigationState({ distance: 24 });
    // A wall right in front of the spawn, then a row of trees.
    const occluders = playCameraOccluders([
      { min: [-3, 0, 2], max: [3, 3, 3] },
      ...treeRow(3, 2).filter(({ min }) => min[0] > 3),
    ]);
    for (const viewport of [desktopPlay, phonePlay]) {
      const camera = new PlayCamera();
      const start: WorldNavigationVec3 = [0, 0.4, 0];
      const first = camera.update({
        saved: north,
        player: start,
        viewport,
        occluders,
        delta: 1 / 60,
        reducedMotion: true,
      });
      // The view Play starts with sees the avatar over the wall...
      expect(
        sightClear(
          occluders,
          worldNavigationFollowState(north, start, viewport),
          start,
        ),
      ).toBe(false);
      expect(sightClear(occluders, first, start)).toBe(true);
      // ...and then never moves but with the avatar: no pitch or zoom cut.
      for (let frame = 1; frame < 600; frame++) {
        const view = camera.update({
          saved: north,
          player: [frame * 0.05, 0.4, 0],
          viewport,
          occluders,
          delta: 1 / 60,
          reducedMotion: true,
        });
        expect(view.elevation).toBe(first.elevation);
        expect(view.distance).toBe(first.distance);
      }
    }
  });

  it("draws the follow view when nothing is in the way", () => {
    const camera = new PlayCamera();
    for (const viewport of [desktop, desktopPlay, phonePlay]) {
      camera.reset();
      const view = camera.update({
        saved,
        player: spawn,
        viewport,
        occluders: playCameraOccluders([treeBox(30, 30)]),
        delta: 1 / 60,
      });
      const follow = worldNavigationFollowState(saved, spawn, viewport);
      expect(view.distance).toBeCloseTo(follow.distance, 10);
      expect(view.elevation).toBeCloseTo(
        follow.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
        10,
      );
      for (let axis = 0; axis < 3; axis++)
        expect(view.target[axis]).toBeCloseTo(follow.target[axis], 10);
    }
  });

  it("lets go of a pull-in once the way is clear", () => {
    const occluders = playCameraOccluders([treeBox(0, 2)]);
    const camera = new PlayCamera();
    const step = (player: WorldNavigationVec3) =>
      camera.update({
        saved,
        player,
        viewport: desktop,
        occluders,
        delta: 1 / 60,
      });
    step([0, 0.4, 0]);
    // Behind the tree from the default heading's camera: pulled in.
    const behind: WorldNavigationVec3 = [
      -Math.sin(saved.heading) * 4,
      0.4,
      2 - Math.cos(saved.heading) * 4,
    ];
    for (let frame = 0; frame < 30; frame++) step(behind);
    const pulled = camera.occlusion;
    expect(pulled.pull < 1 || pulled.lift > 0).toBe(true);
    for (let frame = 0; frame < 240; frame++) step([30, 0.4, 30]);
    expect(camera.occlusion.pull).toBeCloseTo(1, 2);
    expect(camera.occlusion.lift).toBeCloseTo(0, 2);
  });
});

describe("portrait look-ahead", () => {
  const world = {
    entities: [
      {
        id: "gem",
        position: [4, 0.5, -12] as WorldNavigationVec3,
        scale: [1, 1, 1] as WorldNavigationVec3,
        behavior: { type: "collect" },
      },
      {
        id: "gate",
        position: [-3, 0, -18] as WorldNavigationVec3,
        scale: [1, 1, 1] as WorldNavigationVec3,
        behavior: { type: "portal" },
      },
    ],
    environment: {},
  };
  const north = createWorldNavigationState({ distance: 24 });
  const framing = worldNavigationPlayFraming(world, spawn);

  it("looks to the nearest collectible left, then the portal", () => {
    expect(playCameraObjective(framing, spawn)).toEqual([4, 0.5, -12]);
    expect(playCameraObjective(framing, spawn, ["gem"])).toEqual([
      -3, 1.2, -18,
    ]);
    expect(playCameraObjective(framing, [0, 0.5, 40], ["gem"])).toBeUndefined();
    expect(PLAY_OBJECTIVE_RADIUS).toBe(25);
  });

  it("brings the current objective on screen and keeps the avatar in the lower band", () => {
    const camera = new PlayCamera();
    let view = camera.update({
      saved: north,
      player: spawn,
      viewport: phonePlay,
      framing,
      delta: 1 / 60,
    });
    for (let frame = 0; frame < 120; frame++)
      view = camera.update({
        saved: north,
        player: spawn,
        viewport: phonePlay,
        framing,
        delta: 1 / 60,
      });
    const gem = ndc([4, 0.5, -12], view, phone);
    expect(Math.abs(gem.x)).toBeLessThanOrEqual(1);
    expect(gem.y).toBeLessThanOrEqual(phoneFrame.top);
    const avatar = ndc(spawn, view, phone);
    const fromTop = ((1 - avatar.y) / 2) * 844;
    expect(fromTop).toBeGreaterThan(0.55 * 844);
    expect(fromTop).toBeLessThan(790);
    // The avatar keeps its minimum size.
    expect(avatarPixels(spawn, view, phone)).toBeGreaterThanOrEqual(
      PLAY_AVATAR_MIN_PIXELS_PHONE * 0.98,
    );
  });

  it("fits the objective in the view as drawn, risen over what is in the way", () => {
    // A crystal behind the avatar, toward the camera, and a wall between:
    // the camera rises over the wall, which drops the crystal down the
    // screen, so the look-ahead has to place the avatar for the risen view.
    const near = {
      entities: [
        {
          id: "near",
          position: [1, 0.5, 9] as WorldNavigationVec3,
          scale: [1, 1, 1] as WorldNavigationVec3,
          behavior: { type: "collect" },
        },
      ],
      environment: {},
    };
    const nearFraming = worldNavigationPlayFraming(near, spawn);
    const occluders = playCameraOccluders([
      { min: [-4, 0, 6], max: [4, 2.2, 6.6] },
    ]);
    const camera = new PlayCamera();
    let view = camera.update({
      saved: north,
      player: spawn,
      viewport: phonePlay,
      framing: nearFraming,
      occluders,
      delta: 1 / 60,
    });
    expect(view.elevation).toBeGreaterThan(
      north.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
    );
    for (let frame = 0; frame < 120; frame++)
      view = camera.update({
        saved: north,
        player: spawn,
        viewport: phonePlay,
        framing: nearFraming,
        occluders,
        delta: 1 / 60,
      });
    expect(sightClear(occluders, view, spawn)).toBe(true);
    const crystal = ndc([1, 0.5, 9], view, phone);
    const centreY = (phoneFrame.bottom + phoneFrame.top) / 2;
    expect(crystal.y).toBeGreaterThanOrEqual(
      centreY + PLAY_FRAMING_GOAL_EDGE * (phoneFrame.bottom - centreY) - 1e-6,
    );
    expect(Math.abs(crystal.x)).toBeLessThanOrEqual(1);
    const fromTop = ((1 - ndc(spawn, view, phone).y) / 2) * 844;
    expect(fromTop).toBeGreaterThan(0.55 * 844);
  });

  it("holds still while the avatar does, among many boxes", () => {
    // The stress bench world: a field of boxes around the spawn and a
    // crystal to the side. Choosing the look-ahead and the rise apart let
    // each undo the other, and the camera bobbed up and down every 1.6 s.
    const project = JSON.parse(
      readFileSync(
        "tests/fixtures/detail-bench/worlds/stress-96/project.json",
        "utf8",
      ),
    );
    const player = playerSpawnForProject(project);
    const stressFraming = worldNavigationPlayFraming(project, player);
    const bounds = worldNavigationBoundsByEntity(project, {
      includeMotion: false,
    });
    const occluders = playCameraOccluders(
      project.entities.flatMap((entity: Entity) =>
        entity.behavior?.type === "collect" || entityMovesContinuously(entity)
          ? []
          : [bounds.get(entity.id)],
      ),
    );
    for (const distance of [16, 24, 40])
      for (const elevation of [Math.PI / 6, 0.7, Math.PI / 4]) {
        const savedView = createWorldNavigationState({
          distance,
          heading: 0.5,
          elevation,
        });
        const camera = new PlayCamera();
        const views: WorldNavigationState[] = [];
        for (let frame = 0; frame < 600; frame++)
          views.push(
            camera.update({
              saved: savedView,
              player,
              viewport: phonePlay,
              framing: stressFraming,
              occluders,
              delta: 1 / 60,
            }),
          );
        const settled = views.slice(300);
        const spread = (pick: (view: WorldNavigationState) => number) =>
          Math.max(...settled.map(pick)) - Math.min(...settled.map(pick));
        expect(spread((view) => view.elevation ?? 0)).toBeLessThan(1e-3);
        expect(spread((view) => view.distance)).toBeLessThan(1e-3);
        expect(spread((view) => view.target[0])).toBeLessThan(1e-3);
        expect(sightClear(occluders, settled[0], player)).toBe(true);
      }
  });

  it("keeps a look-ahead avatar out from under the touch controls", () => {
    // The editor's phone layout in Play: the stick pad and the Jump button
    // (CSS px), measured into the frame as the canvas's NDC.
    const stick = { left: 20, top: 649, right: 148, bottom: 777 };
    const jump = { left: 298, top: 705, right: 370, bottom: 777 };
    const toNdc = ({ left, top, right, bottom }: typeof stick) => ({
      left: (left / 390) * 2 - 1,
      right: (right / 390) * 2 - 1,
      top: 1 - (top / 844) * 2,
      bottom: 1 - (bottom / 844) * 2,
    });
    const withControls = {
      ...phone,
      frameViewport: { ...phoneFrame, controls: [stick, jump].map(toNdc) },
    };
    /** The drawn avatar's screen box in CSS px: feet to head, 0.3 m aside. */
    const avatarBox = (view: WorldNavigationState) => {
      const points = [-AVATAR_HALF_HEIGHT, 0.56].flatMap((up) =>
        [-0.3, 0.3].map((side) => {
          const right = [Math.cos(view.heading), 0, -Math.sin(view.heading)];
          return ndc(
            [
              spawn[0] + right[0] * side,
              spawn[1] + up,
              spawn[2] + right[2] * side,
            ],
            view,
            phone,
          );
        }),
      );
      const xs = points.map((point) => ((point.x + 1) / 2) * 390);
      const ys = points.map((point) => ((1 - point.y) / 2) * 844);
      return {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
      };
    };
    const under = (box: ReturnType<typeof avatarBox>) =>
      [stick, jump].some(
        (control) =>
          box.left < control.right &&
          box.right > control.left &&
          box.top < control.bottom &&
          box.bottom > control.top,
      );
    let placements = 0;
    let underBefore = 0;
    let lookedAhead = 0;
    let lookedAheadClear = 0;
    for (const heading of [0, DEFAULT_MOVEMENT_HEADING])
      for (let x = -24; x <= 24; x += 2)
        for (let z = -24; z <= 24; z += 2) {
          const reach = Math.hypot(x, z);
          if (reach > 24 || reach < 3) continue;
          const objectiveFraming = worldNavigationPlayFraming(
            {
              entities: [
                {
                  id: "gem",
                  position: [spawn[0] + x, 0.5, spawn[2] + z],
                  scale: [1, 1, 1],
                  behavior: { type: "collect" },
                },
              ],
              environment: {},
            },
            spawn,
          );
          const view = (viewport: WorldNavigationViewportSize) =>
            new PlayCamera().update({
              saved: createWorldNavigationState({ distance: 24, heading }),
              player: spawn,
              viewport,
              framing: objectiveFraming,
              delta: 1 / 60,
            });
          placements++;
          const plain = worldNavigationFollowState(
            createWorldNavigationState({ distance: 24, heading }),
            spawn,
            phonePlay,
            objectiveFraming,
          );
          const moved = (view: WorldNavigationState) =>
            view.target.some(
              (value, axis) => Math.abs(value - plain.target[axis]) > 1e-6,
            );
          const before = view(phonePlay);
          if (moved(before)) lookedAhead++;
          if (under(avatarBox(before))) underBefore++;
          const clear = view(withControls);
          expect(under(avatarBox(clear))).toBe(false);
          if (moved(clear)) lookedAheadClear++;
        }
    // Without the controls in the frame some placements sat under them.
    // Keeping clear of them still looks ahead for nearly every objective
    // that needed it.
    expect(placements).toBeGreaterThan(800);
    expect(underBefore).toBeGreaterThan(0);
    expect(lookedAheadClear).toBeGreaterThanOrEqual(0.9 * lookedAhead);
  });

  it("keeps the plain anchor with reduced motion", () => {
    const view = new PlayCamera().update({
      saved: north,
      player: spawn,
      viewport: phonePlay,
      framing,
      delta: 1 / 60,
      reducedMotion: true,
    });
    const follow = worldNavigationFollowState(north, spawn, phonePlay, framing);
    expect(view.distance).toBeCloseTo(follow.distance, 10);
    for (let axis = 0; axis < 3; axis++)
      expect(view.target[axis]).toBeCloseTo(follow.target[axis], 10);
  });

  it("leaves a landscape view centred", () => {
    const view = new PlayCamera().update({
      saved: north,
      player: spawn,
      viewport: desktopPlay,
      framing,
      delta: 1 / 60,
    });
    const follow = worldNavigationFollowState(
      north,
      spawn,
      desktopPlay,
      framing,
    );
    expect(view.distance).toBeCloseTo(follow.distance, 10);
    for (let axis = 0; axis < 3; axis++)
      expect(view.target[axis]).toBeCloseTo(follow.target[axis], 10);
  });
});
