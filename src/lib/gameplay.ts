import { Matrix4 } from "three";
import {
  GAME_PROGRAM_LIMITS,
  PLAYER_GROUND_CENTER_Y,
  type GridPlayerController,
} from "./game-program";
import type { GameSessionInput } from "./game-session";
import {
  composeTransformMatrix,
  resolveSceneTransforms,
  transformBounds,
  type WorldBounds,
} from "./scene-transform";
import { carrySupportContact, supportSurfaceHeight } from "./scene-support";
import { entityGeometry } from "./geometry";
import { rampSupportSurface } from "./walkable-ramp";
import type { Entity, Project } from "./protocol";
import { requirePlaybackAsset } from "./asset-playback-catalog";

export type Vec3 = [number, number, number];

export type GridDirection = [number, number];

/** Integer board coordinates and input timing carried between grid frames. */
export type GridPlayerState = {
  origin: Vec3;
  cell: [number, number];
  cooldown: number;
  bufferedPresses?: GridDirection[];
  pendingDirection?: GridDirection;
  lastDirection?: GridDirection;
  heldDirection?: GridDirection;
};

export type PlayerState = {
  position: Vec3;
  velocityY: number;
  groundedOn?: string;
  supportPosition?: Vec3;
  supportTop?: number;
  supportMatrix?: number[];
  grid?: GridPlayerState;
};

export type PlayerInput = {
  x: number;
  z: number;
  jump: boolean;
  pressed?: readonly GameSessionInput[];
};

export type GameplayStep = PlayerState & {
  collected: string[];
  contacts: string[];
  /** A jump was launched from player input and a valid support this frame. */
  jumped?: true;
  /** Events from the selected descending top-surface platform contact. */
  platformContactId?: string;
  bounceContactId?: string;
  won: boolean;
};

export function clearGridPressBuffer(state: PlayerState): PlayerState {
  if (!state.grid?.bufferedPresses) return state;
  return { ...state, grid: { ...state.grid, bufferedPresses: undefined } };
}

export function settledGameplayFrame(
  state: PlayerState,
  collected: readonly string[],
): GameplayStep {
  return {
    ...state,
    collected: [...collected],
    contacts: [],
    jumped: undefined,
    platformContactId: undefined,
    bounceContactId: undefined,
    won: false,
  };
}

function recipeHasCommittedContactBounds(recipe: Entity["geometry"]): boolean {
  if (!recipe) return false;
  if (recipe.kind === "asset")
    return Boolean(requirePlaybackAsset(recipe.assetId).bounds);
  if (recipe.kind === "generated") return Boolean(recipe.model?.bounds);
  return true;
}

/**
 * Keep gameplay authority independent of whether a renderer currently owns a
 * decoded asset lease. A ready displayed replacement remains authoritative
 * while a newer recipe is loading; otherwise validated recipe bounds allow a
 * ready first-load or evicted model to keep its contacts and platform support.
 */
export function gameplayEntityForVisualState(
  entity: Entity,
  visualReady: boolean,
  displayed?: Pick<Entity, "geometry" | "stage">,
): Entity {
  const recipe = entity.geometry;
  if (recipe?.kind !== "asset" && recipe?.kind !== "generated") return entity;

  const currentHasBounds = recipeHasCommittedContactBounds(recipe);
  const displayedReady =
    displayed?.stage === "ready" &&
    recipeHasCommittedContactBounds(displayed.geometry);
  if (displayedReady && (!visualReady || !currentHasBounds))
    return {
      ...entity,
      geometry: displayed.geometry,
      stage: displayed.stage,
    };

  if (!currentHasBounds) return { ...entity, stage: "seed" };
  if (visualReady) {
    if (
      displayed?.geometry &&
      recipeHasCommittedContactBounds(displayed.geometry)
    )
      return {
        ...entity,
        geometry: displayed.geometry,
        stage: displayed.stage,
      };
    return entity;
  }
  if (entity.stage === "ready") return entity;
  return { ...entity, stage: "seed" };
}

export const GROUND_CENTER_Y = PLAYER_GROUND_CENTER_Y;
export const PLAYER_HALF_HEIGHT = 0.42;
const MOVE_SPEED = 4;
export const JUMP_SPEED = 6;
export const GRAVITY = 15;
export const GROUND_SUPPORT_TOLERANCE = 0.04;
const DEFAULT_PLAYER_START: Vec3 = [0, 0.5, 5];
const FAR_CONTENT_START_THRESHOLD = 32;
const FAR_CONTENT_START_OFFSET = 5;
// Gameplay contact treats the avatar as a small capsule: 0.22 units of
// horizontal reach and its 0.42-unit half-height. Pickups and portals use
// this same geometry-aware tolerance, so an object must touch the avatar in
// 3D rather than merely sharing its ground-plane X/Z position.
const CONTACT_HORIZONTAL_TOLERANCE = 0.22;

export function movingEntityPosition(entity: Entity, time: number): Vec3 {
  const position: Vec3 = [...entity.position];
  if (entity.stage === "ready" && entity.behavior?.type === "move") {
    const axis = entity.behavior.axis ?? "y";
    const index = axis === "x" ? 0 : axis === "y" ? 1 : 2;
    position[index] +=
      Math.sin(time * (entity.behavior.speed ?? 1)) *
      (entity.behavior.amplitude ?? 0.5);
  }
  return position;
}

export function isTextEntryTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest("input,textarea,select,[contenteditable]"))
  );
}

function platformTop(
  entity: Entity,
  time: number,
  positionOverride?: Vec3,
  matrix?: Matrix4,
  query?: Vec3,
) {
  const position = positionOverride ?? movingEntityPosition(entity, time);
  const bounds =
    entity.geometry?.kind === "asset"
      ? requirePlaybackAsset(entity.geometry.assetId).bounds
      : entity.geometry?.kind === "generated"
        ? entity.geometry.model?.bounds
        : undefined;
  if (matrix && query) {
    const local = bounds
      ? normalizeContactBounds(bounds)
      : {
          min: [-0.55, -0.025, -0.55] as const,
          max: [0.55, 0.52, 0.55] as const,
        };
    const height = supportSurfaceHeight(matrix, local, query[0], query[2]);
    const world = transformBounds(matrix, local);
    return {
      id: entity.id,
      x: (world.min[0] + world.max[0]) / 2,
      z: (world.min[2] + world.max[2]) / 2,
      y: height === undefined ? -Infinity : height + PLAYER_HALF_HEIGHT,
      halfX: (world.max[0] - world.min[0]) / 2,
      halfZ: (world.max[2] - world.min[2]) / 2,
      bounce: entity.behavior?.type === "bounce",
    };
  }
  if (bounds) {
    const { min, max } = bounds;
    const low = min.map((value, i) =>
      Math.min(value * entity.scale[i], max[i] * entity.scale[i]),
    );
    const high = max.map((value, i) =>
      Math.max(value * entity.scale[i], min[i] * entity.scale[i]),
    );
    return {
      id: entity.id,
      x: position[0] + (low[0] + high[0]) / 2,
      z: position[2] + (low[2] + high[2]) / 2,
      y: position[1] + high[1] + PLAYER_HALF_HEIGHT,
      halfX: (high[0] - low[0]) / 2,
      halfZ: (high[2] - low[2]) / 2,
      bounce: entity.behavior?.type === "bounce",
    };
  }
  return {
    id: entity.id,
    x: position[0],
    z: position[2],
    // Reflect both vertical endpoints of the procedural platform mesh.
    y:
      position[1] +
      Math.max(-0.025 * entity.scale[1], 0.52 * entity.scale[1]) +
      PLAYER_HALF_HEIGHT,
    halfX: Math.abs(entity.scale[0]) * 0.55,
    halfZ: Math.abs(entity.scale[2]) * 0.55,
    bounce: entity.behavior?.type === "bounce",
  };
}

/** Return the untransformed support plane for the legacy flat platform check. */
export function gameplayPlatformContactSurface(
  entity: Entity,
  position: Vec3 = movingEntityPosition(entity, 0),
) {
  return platformTop(entity, 0, position);
}

function isInsidePlatform(
  platform: ReturnType<typeof platformTop>,
  position: Vec3,
) {
  return (
    Number.isFinite(platform.y) &&
    Math.abs(position[0] - platform.x) <= platform.halfX &&
    Math.abs(position[2] - platform.z) <= platform.halfZ
  );
}

export type ContactBounds = {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
};
export type ContactBoundsInput = {
  readonly min: readonly number[];
  readonly max: readonly number[];
};
const contactBounds = new WeakMap<object, ContactBounds>();

function normalizeContactBounds(bounds: ContactBoundsInput): ContactBounds {
  const min = [...bounds.min];
  const max = [...bounds.max];
  if (
    min.length !== 3 ||
    max.length !== 3 ||
    !min.every(Number.isFinite) ||
    !max.every(Number.isFinite) ||
    min.some((value, index) => value > max[index])
  )
    throw new Error("Contact bounds must be finite, ordered 3D extents.");
  return {
    min: min as [number, number, number],
    max: max as [number, number, number],
  };
}

/**
 * Shared start/reset location for both renderers. Explicit game spawns are
 * player-center positions in world space. Legacy authored games keep their
 * historical start; distant projects without a game program get a start just
 * beyond the positive-Z edge of their ready content.
 */
export function playerSpawnForProject(
  project: Pick<Project, "entities" | "groups" | "game">,
): Vec3 {
  if (project.game)
    return project.game.spawn
      ? [...project.game.spawn]
      : [...DEFAULT_PLAYER_START];

  const readyEntities = project.entities.filter(
    (entity) => entity.stage === "ready",
  );
  if (readyEntities.length === 0) return [...DEFAULT_PLAYER_START];

  const scene = resolveSceneTransforms({
    groups: project.groups,
    entities: project.entities,
  });
  let nearestBounds: WorldBounds | undefined;
  let nearestEntityId: string | undefined;
  let nearestDistanceSquared = Infinity;
  for (const entity of readyEntities) {
    const recipe = entity.geometry;
    let localBounds: ContactBoundsInput | undefined;
    if (recipe?.kind === "asset") {
      localBounds = requirePlaybackAsset(recipe.assetId).bounds;
    } else if (recipe?.kind === "generated") {
      localBounds = recipe.model?.bounds;
    } else {
      const geometry = entityGeometry(entity);
      try {
        geometry.computeBoundingBox();
        const box = geometry.boundingBox;
        if (box)
          localBounds = {
            min: box.min.toArray(),
            max: box.max.toArray(),
          };
      } finally {
        geometry.dispose();
      }
    }
    if (!localBounds) return [...DEFAULT_PLAYER_START];

    const resolved = scene.entities.get(entity.id);
    if (!resolved) return [...DEFAULT_PLAYER_START];
    const bounds = transformBounds(
      resolved.worldMatrix,
      normalizeContactBounds(localBounds),
    );
    const dx = Math.max(
      bounds.min[0] - DEFAULT_PLAYER_START[0],
      0,
      DEFAULT_PLAYER_START[0] - bounds.max[0],
    );
    const dz = Math.max(
      bounds.min[2] - DEFAULT_PLAYER_START[2],
      0,
      DEFAULT_PLAYER_START[2] - bounds.max[2],
    );
    const distanceSquared = dx * dx + dz * dz;
    if (distanceSquared <= FAR_CONTENT_START_THRESHOLD ** 2)
      return [...DEFAULT_PLAYER_START];

    if (
      distanceSquared < nearestDistanceSquared ||
      (distanceSquared === nearestDistanceSquared &&
        (!nearestEntityId || entity.id < nearestEntityId))
    ) {
      nearestBounds = bounds;
      nearestEntityId = entity.id;
      nearestDistanceSquared = distanceSquared;
    }
  }

  if (!nearestBounds) return [...DEFAULT_PLAYER_START];
  return [
    (nearestBounds.min[0] + nearestBounds.max[0]) / 2,
    DEFAULT_PLAYER_START[1],
    Math.min(
      GAME_PROGRAM_LIMITS.maxNumericValue,
      nearestBounds.max[2] + FAR_CONTENT_START_OFFSET,
    ),
  ];
}

/** Bind renderer-prepared bounds to one immutable geometry recipe identity. */
export function registerContactBounds(
  recipe: object,
  bounds: ContactBoundsInput,
): ContactBounds {
  if (!recipe || typeof recipe !== "object")
    throw new Error("Contact bounds require an object recipe identity.");
  const normalized = normalizeContactBounds(bounds);
  contactBounds.set(recipe, normalized);
  return normalized;
}

function committedContactBounds(entity: Entity): ContactBounds | undefined {
  const recipe = entity.geometry;
  if (entity.stage !== "ready" || !recipe || recipe.kind === "decal")
    return undefined;
  let bounds = contactBounds.get(recipe);
  if (bounds) return bounds;

  if (recipe.kind === "asset") {
    const assetBounds = requirePlaybackAsset(recipe.assetId).bounds;
    if (assetBounds) bounds = registerContactBounds(recipe, assetBounds);
  } else if (recipe.kind === "generated") {
    if (recipe.model?.bounds)
      bounds = registerContactBounds(recipe, recipe.model.bounds);
  } else {
    const geometry = entityGeometry(entity);
    try {
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      if (box)
        bounds = registerContactBounds(recipe, {
          min: box.min.toArray(),
          max: box.max.toArray(),
        });
    } finally {
      geometry.dispose();
    }
  }
  return bounds;
}

export function worldContactBoundsForEntity(
  entity: Entity,
  matrix: Matrix4,
): WorldBounds | undefined {
  const bounds = committedContactBounds(entity);
  return bounds && transformBounds(matrix, bounds);
}

/** Contacts use rendered bounds. A grid step also tests its cardinal path. */
export function touchesEntity(
  entity: Entity,
  player: Vec3,
  time: number,
  matrix?: Matrix4,
  gridStepOrigin?: Vec3,
): boolean {
  const bounds = committedContactBounds(entity);
  if (!bounds) return false;
  const worldBounds = matrix ? transformBounds(matrix, bounds) : undefined;
  const origin = movingEntityPosition(entity, time);
  return [0, 1, 2].every((axis) => {
    const low =
      worldBounds?.min[axis] ??
      origin[axis] +
        Math.min(
          bounds.min[axis] * entity.scale[axis],
          bounds.max[axis] * entity.scale[axis],
        );
    const high =
      worldBounds?.max[axis] ??
      origin[axis] +
        Math.max(
          bounds.min[axis] * entity.scale[axis],
          bounds.max[axis] * entity.scale[axis],
        );
    const radius =
      (axis === 1 ? PLAYER_HALF_HEIGHT : CONTACT_HORIZONTAL_TOLERANCE) + 1e-5;
    if (!gridStepOrigin)
      return player[axis] + radius >= low && player[axis] - radius <= high;
    const start = gridStepOrigin[axis];
    return (
      Math.max(start, player[axis]) + radius >= low &&
      Math.min(start, player[axis]) - radius <= high
    );
  });
}

type SolidCollisionBounds = WorldBounds & { id: string };

export function solidCollisionBounds(
  entity: Entity,
  matrix?: Matrix4,
): SolidCollisionBounds | undefined {
  if (
    entity.stage !== "ready" ||
    entity.behavior?.type !== "solid" ||
    !entity.geometry ||
    entity.geometry.detail === "coarse"
  )
    return undefined;
  const bounds = committedContactBounds(entity);
  if (!bounds) return undefined;
  return {
    ...transformBounds(matrix ?? composeTransformMatrix(entity), bounds),
    id: entity.id,
  };
}

function resolveSolidHorizontalMovement(
  startX: number,
  startZ: number,
  targetX: number,
  targetZ: number,
  bottom: number,
  top: number,
  solids: readonly SolidCollisionBounds[],
): [number, number] {
  let x = startX;
  let z = startZ;
  let desiredX = targetX;
  let desiredZ = targetZ;
  const overlapsVertically = (solid: SolidCollisionBounds) =>
    top > solid.min[1] && bottom < solid.max[1];

  // If a new wall appears around the avatar, move to its nearest clear face
  // once, then preserve this correction through the user's requested motion.
  for (let pass = 0; pass <= solids.length; pass++) {
    let corrected = false;
    for (const solid of solids) {
      if (!overlapsVertically(solid)) continue;
      const minX = solid.min[0] - CONTACT_HORIZONTAL_TOLERANCE;
      const maxX = solid.max[0] + CONTACT_HORIZONTAL_TOLERANCE;
      const minZ = solid.min[2] - CONTACT_HORIZONTAL_TOLERANCE;
      const maxZ = solid.max[2] + CONTACT_HORIZONTAL_TOLERANCE;
      if (!(x > minX && x < maxX && z > minZ && z < maxZ)) continue;
      const exits = [
        { distance: x - minX, axis: "x" as const, value: minX },
        { distance: maxX - x, axis: "x" as const, value: maxX },
        { distance: z - minZ, axis: "z" as const, value: minZ },
        { distance: maxZ - z, axis: "z" as const, value: maxZ },
      ].sort((a, b) => a.distance - b.distance);
      const exit = exits[0];
      if (exit.axis === "x") {
        const correction = exit.value - x;
        x = exit.value;
        desiredX += correction;
      } else {
        const correction = exit.value - z;
        z = exit.value;
        desiredZ += correction;
      }
      corrected = true;
      break;
    }
    if (!corrected) break;
  }

  const deltaX = desiredX - x;
  if (deltaX > 0) {
    let allowedX = desiredX;
    for (const solid of solids) {
      if (!overlapsVertically(solid)) continue;
      const minX = solid.min[0] - CONTACT_HORIZONTAL_TOLERANCE;
      const minZ = solid.min[2] - CONTACT_HORIZONTAL_TOLERANCE;
      const maxZ = solid.max[2] + CONTACT_HORIZONTAL_TOLERANCE;
      if (z > minZ && z < maxZ && x <= minX && desiredX > minX)
        allowedX = Math.min(allowedX, minX);
    }
    x = allowedX;
  } else if (deltaX < 0) {
    let allowedX = desiredX;
    for (const solid of solids) {
      if (!overlapsVertically(solid)) continue;
      const maxX = solid.max[0] + CONTACT_HORIZONTAL_TOLERANCE;
      const minZ = solid.min[2] - CONTACT_HORIZONTAL_TOLERANCE;
      const maxZ = solid.max[2] + CONTACT_HORIZONTAL_TOLERANCE;
      if (z > minZ && z < maxZ && x >= maxX && desiredX < maxX)
        allowedX = Math.max(allowedX, maxX);
    }
    x = allowedX;
  }

  const deltaZ = desiredZ - z;
  if (deltaZ > 0) {
    let allowedZ = desiredZ;
    for (const solid of solids) {
      if (!overlapsVertically(solid)) continue;
      const minX = solid.min[0] - CONTACT_HORIZONTAL_TOLERANCE;
      const maxX = solid.max[0] + CONTACT_HORIZONTAL_TOLERANCE;
      const minZ = solid.min[2] - CONTACT_HORIZONTAL_TOLERANCE;
      if (x > minX && x < maxX && z <= minZ && desiredZ > minZ)
        allowedZ = Math.min(allowedZ, minZ);
    }
    z = allowedZ;
  } else if (deltaZ < 0) {
    let allowedZ = desiredZ;
    for (const solid of solids) {
      if (!overlapsVertically(solid)) continue;
      const minX = solid.min[0] - CONTACT_HORIZONTAL_TOLERANCE;
      const maxX = solid.max[0] + CONTACT_HORIZONTAL_TOLERANCE;
      const maxZ = solid.max[2] + CONTACT_HORIZONTAL_TOLERANCE;
      if (x > minX && x < maxX && z >= maxZ && desiredZ < maxZ)
        allowedZ = Math.max(allowedZ, maxZ);
    }
    z = allowedZ;
  }
  return [x, z];
}

function gridDirectionForInput(
  action: GameSessionInput,
): GridDirection | undefined {
  switch (action) {
    case "left":
      return [-1, 0];
    case "right":
      return [1, 0];
    case "up":
      return [0, -1];
    case "down":
      return [0, 1];
    default:
      return undefined;
  }
}

function sameGridDirection(
  first: GridDirection | undefined,
  second: GridDirection | undefined,
): boolean {
  return Boolean(
    first && second && first[0] === second[0] && first[1] === second[1],
  );
}

function directionIsHeld(direction: GridDirection, x: number, z: number) {
  return direction[0] !== 0 ? x === direction[0] : z === direction[1];
}

/** Select one cardinal held direction, using ordered edges to resolve both axes. */
function heldGridDirection(
  input: PlayerInput,
  preferred?: GridDirection,
): GridDirection | undefined {
  const x = Number.isFinite(input.x) ? Math.sign(input.x) : 0;
  const z = Number.isFinite(input.z) ? Math.sign(input.z) : 0;
  if (x === 0 && z === 0) return undefined;
  if (x !== 0 && z !== 0) {
    if (preferred && directionIsHeld(preferred, x, z)) return [...preferred];
    return [x, 0];
  }
  return x !== 0 ? [x, 0] : [0, z];
}

export function blockedGridStep(
  startX: number,
  startZ: number,
  targetX: number,
  targetZ: number,
  y: number,
  solids: readonly SolidCollisionBounds[],
): string[] {
  const blocked: { id: string; distance: number }[] = [];
  const movingX = startX !== targetX;
  for (const solid of solids) {
    if (
      y + PLAYER_HALF_HEIGHT <= solid.min[1] ||
      y - PLAYER_HALF_HEIGHT >= solid.max[1]
    )
      continue;
    const minX = solid.min[0] - CONTACT_HORIZONTAL_TOLERANCE;
    const maxX = solid.max[0] + CONTACT_HORIZONTAL_TOLERANCE;
    const minZ = solid.min[2] - CONTACT_HORIZONTAL_TOLERANCE;
    const maxZ = solid.max[2] + CONTACT_HORIZONTAL_TOLERANCE;
    const startInside =
      startX > minX && startX < maxX && startZ > minZ && startZ < maxZ;
    const targetInside =
      targetX > minX && targetX < maxX && targetZ > minZ && targetZ < maxZ;

    // Let a player already overlapping a newly appeared wall escape. All
    // ordinary moves still sweep the full center-to-center path.
    if (startInside) {
      if (targetInside) blocked.push({ id: solid.id, distance: 0 });
      continue;
    }

    let entryDistance: number | undefined;
    if (movingX && startZ > minZ && startZ < maxZ) {
      const deltaX = targetX - startX;
      const intersects =
        deltaX > 0
          ? targetX > minX && startX < maxX
          : targetX < maxX && startX > minX;
      if (intersects)
        entryDistance = Math.abs(
          (deltaX > 0 ? Math.max(startX, minX) : Math.min(startX, maxX)) -
            startX,
        );
    } else if (!movingX && startX > minX && startX < maxX) {
      const deltaZ = targetZ - startZ;
      const intersects =
        deltaZ > 0
          ? targetZ > minZ && startZ < maxZ
          : targetZ < maxZ && startZ > minZ;
      if (intersects)
        entryDistance = Math.abs(
          (deltaZ > 0 ? Math.max(startZ, minZ) : Math.min(startZ, maxZ)) -
            startZ,
        );
    }
    if (entryDistance !== undefined)
      blocked.push({ id: solid.id, distance: entryDistance });
  }
  if (blocked.length === 0) return [];
  const nearest = Math.min(...blocked.map((entry) => entry.distance));
  const tieTolerance = Math.max(1e-9, Math.abs(nearest) * Number.EPSILON * 4);
  return blocked
    .filter((entry) => Math.abs(entry.distance - nearest) <= tieTolerance)
    .map((entry) => entry.id)
    .sort();
}

const MAX_BUFFERED_GRID_PRESSES = 3;

function stepGridGameplay(
  state: PlayerState,
  input: PlayerInput,
  entities: Entity[],
  collectedBefore: readonly string[],
  time: number,
  delta: number,
  collisionTargets: ReadonlySet<string> | undefined,
  worldMatrices: ReadonlyMap<string, Matrix4> | undefined,
  controller: GridPlayerController,
): GameplayStep {
  const dt = Math.min(Math.max(delta, 0), 0.04);
  const cellSize =
    Number.isFinite(controller.cellSize) && controller.cellSize > 0
      ? controller.cellSize
      : 1;
  const stepSeconds =
    Number.isFinite(controller.stepSeconds) && controller.stepSeconds > 0
      ? controller.stepSeconds
      : 0.2;
  const pressMode = controller.repeat === "press";
  const oldGrid = state.grid;
  const grid: GridPlayerState = oldGrid
    ? {
        origin: [...oldGrid.origin],
        cell: [...oldGrid.cell],
        cooldown: Math.max(0, oldGrid.cooldown),
        ...(!pressMode && oldGrid.pendingDirection
          ? { pendingDirection: [...oldGrid.pendingDirection] as GridDirection }
          : {}),
        ...(oldGrid.lastDirection
          ? { lastDirection: [...oldGrid.lastDirection] as GridDirection }
          : {}),
        ...(!pressMode && oldGrid.heldDirection
          ? { heldDirection: [...oldGrid.heldDirection] as GridDirection }
          : {}),
      }
    : {
        origin: [...state.position],
        cell: [0, 0],
        cooldown: 0,
      };
  const pressDirections = (input.pressed ?? [])
    .map(gridDirectionForInput)
    .filter((direction): direction is GridDirection => direction !== undefined);
  if (pressMode) {
    const buffered = oldGrid?.bufferedPresses ?? [];
    // Preserve earlier taps when the buffer fills, including repeated taps.
    const available = MAX_BUFFERED_GRID_PRESSES - buffered.length;
    if (buffered.length || pressDirections.length)
      grid.bufferedPresses = [
        ...buffered,
        ...pressDirections.slice(0, available),
      ];
  } else {
    const lastPressed = pressDirections.at(-1);
    const heldDirection = heldGridDirection(
      input,
      lastPressed ?? grid.lastDirection ?? grid.heldDirection,
    );
    if (lastPressed) grid.pendingDirection = [...lastPressed];
    else if (
      heldDirection &&
      !sameGridDirection(heldDirection, grid.heldDirection)
    )
      // Fallback edge detection keeps a new held direction responsive for
      // callers that have not started forwarding the optional pressed list.
      grid.pendingDirection = [...heldDirection];
    grid.heldDirection = heldDirection;
  }

  const cooldownBeforeFrame = grid.cooldown;
  const cadenceOvershoot =
    cooldownBeforeFrame > 0 ? Math.max(0, dt - cooldownBeforeFrame) : 0;
  if (dt > 0) grid.cooldown = Math.max(0, grid.cooldown - dt);

  const position: Vec3 = [
    grid.origin[0] + grid.cell[0] * cellSize,
    grid.origin[1],
    grid.origin[2] + grid.cell[1] * cellSize,
  ];
  let movedStart: Vec3 | undefined;
  let blockedIds: string[] = [];
  if (dt > 0 && grid.cooldown <= 0) {
    const direction = pressMode
      ? grid.bufferedPresses?.shift()
      : (grid.pendingDirection ?? grid.heldDirection);
    if (direction) {
      const targetCell: [number, number] = [
        grid.cell[0] + direction[0],
        grid.cell[1] + direction[1],
      ];
      const targetX = grid.origin[0] + targetCell[0] * cellSize;
      const targetZ = grid.origin[2] + targetCell[1] * cellSize;
      const solids = entities.flatMap((entity) => {
        const bounds = solidCollisionBounds(
          entity,
          worldMatrices?.get(entity.id),
        );
        return bounds ? [bounds] : [];
      });
      blockedIds = blockedGridStep(
        position[0],
        position[2],
        targetX,
        targetZ,
        position[1],
        solids,
      );
      if (blockedIds.length === 0) {
        movedStart = [...position];
        grid.cell = targetCell;
        position[0] = targetX;
        position[2] = targetZ;
        grid.lastDirection = [...direction];
      }
      grid.pendingDirection = undefined;
      if (grid.bufferedPresses?.length === 0) grid.bufferedPresses = undefined;
      // Carry time past the cadence boundary so 30 and 60 Hz frames do not
      // repeatedly round each hold interval up to the next frame.
      grid.cooldown = Math.max(0, stepSeconds - cadenceOvershoot);
    }
  }

  const touched = (entity: Entity) =>
    touchesEntity(
      entity,
      position,
      time,
      worldMatrices?.get(entity.id),
      movedStart,
    );
  const collected = [...collectedBefore];
  for (const entity of entities)
    if (
      entity.behavior?.type === "collect" &&
      touched(entity) &&
      !collected.includes(entity.id)
    )
      collected.push(entity.id);

  const collectibleIds = entities
    .filter(
      (entity) =>
        entity.stage === "ready" && entity.behavior?.type === "collect",
    )
    .map((entity) => entity.id);
  const won = entities.some(
    (entity) =>
      entity.stage === "ready" &&
      entity.behavior?.type === "portal" &&
      collectibleIds.every((id) => collected.includes(id)) &&
      touched(entity),
  );
  const contactIds = new Set(
    entities
      .filter(
        (entity) =>
          (collisionTargets === undefined || collisionTargets.has(entity.id)) &&
          !collectedBefore.includes(entity.id) &&
          touched(entity),
      )
      .map((entity) => entity.id),
  );
  for (const id of blockedIds)
    if (collisionTargets === undefined || collisionTargets.has(id))
      contactIds.add(id);

  return {
    position,
    velocityY: 0,
    groundedOn: undefined,
    supportPosition: undefined,
    supportTop: undefined,
    supportMatrix: undefined,
    grid,
    collected,
    contacts: [...contactIds],
    won,
  };
}

export function isGameplayPlatform(entity: Entity) {
  return (
    entity.stage === "ready" &&
    (entity.geometry?.kind === "platform" ||
      entity.geometry?.kind === "ramp" ||
      (entity.geometry?.kind === "generated" &&
        entity.geometry.collision === "platform" &&
        !!entity.geometry.model) ||
      (entity.geometry?.kind === "asset" &&
        requirePlaybackAsset(entity.geometry.assetId).tags.some(
          (tag) => tag === "platform" || tag === "bridge",
        )))
  );
}

const RAMP_SEAM_TOLERANCE = 1e-6;

export function stepGameplay(
  state: PlayerState,
  input: PlayerInput,
  entities: Entity[],
  collectedBefore: readonly string[],
  time: number,
  delta: number,
  collisionTargets?: ReadonlySet<string>,
  worldMatrices?: ReadonlyMap<string, Matrix4>,
  controller?: GridPlayerController,
): GameplayStep {
  if (controller)
    return stepGridGameplay(
      state,
      input,
      entities,
      collectedBefore,
      time,
      delta,
      collisionTargets,
      worldMatrices,
      controller,
    );
  const dt = Math.min(Math.max(delta, 0), 0.04);
  const position: Vec3 = [...state.position];
  const movementStartX = position[0];
  const movementStartZ = position[2];
  const readyPlatforms = entities.filter(isGameplayPlatform);
  const ramps = new Map(
    readyPlatforms
      .filter((entity) => entity.geometry?.kind === "ramp")
      .map((entity) => {
        const pose =
          worldMatrices?.get(entity.id) ??
          composeTransformMatrix({
            ...entity,
            position: movingEntityPosition(entity, time),
          });
        return [entity.id, { pose, surface: rampSupportSurface(pose) }];
      }),
  );

  // A grounded player inherits the exact displacement of a moving platform.
  // This also makes compatible speed/amplitude edits reconcile without a reset.
  const support = state.groundedOn
    ? readyPlatforms.find((entity) => entity.id === state.groundedOn)
    : undefined;
  const supportRamp = support ? ramps.get(support.id) : undefined;
  const supportPose =
    supportRamp?.pose ?? (support ? worldMatrices?.get(support.id) : undefined);
  const previousSupportPose =
    supportPose && state.supportMatrix?.length === 16
      ? new Matrix4().fromArray(state.supportMatrix)
      : supportPose;
  const beforePosition = support
    ? (state.supportPosition ?? movingEntityPosition(support, time - dt))
    : undefined;
  const supportedBeforeDisplacement = Boolean(
    support &&
    beforePosition &&
    (supportRamp && previousSupportPose
      ? rampSupportSurface(previousSupportPose)?.heightAt(position) !==
        undefined
      : isInsidePlatform(
          platformTop(
            support,
            time,
            beforePosition,
            previousSupportPose,
            position,
          ),
          position,
        )),
  );
  if (support && beforePosition && supportedBeforeDisplacement) {
    const contact: Vec3 = [
      position[0],
      position[1] - PLAYER_HALF_HEIGHT,
      position[2],
    ];
    const carried =
      supportPose && previousSupportPose
        ? carrySupportContact(previousSupportPose, supportPose, contact)
        : undefined;
    if (carried) {
      position[0] = carried[0];
      position[1] = carried[1] + PLAYER_HALF_HEIGHT;
      position[2] = carried[2];
    } else if (!supportPose) {
      const before = beforePosition;
      const after = movingEntityPosition(support, time);
      position[0] += after[0] - before[0];
      const afterTop = platformTop(support, time).y;
      const beforeTop =
        state.supportTop ?? platformTop(support, time, before).y;
      position[1] += afterTop - beforeTop;
      position[2] += after[2] - before[2];
    }
  }

  const walkStart: Vec3 = [...position];
  const magnitude = Math.hypot(input.x, input.z);
  if (magnitude) {
    position[0] += (input.x / magnitude) * MOVE_SPEED * dt;
    position[2] += (input.z / magnitude) * MOVE_SPEED * dt;
  }

  const jumpForSweep = Boolean(
    input.jump &&
    ((support && supportedBeforeDisplacement) ||
      position[1] <= GROUND_CENTER_Y + GROUND_SUPPORT_TOLERANCE),
  );
  let sweepVelocityY = jumpForSweep ? JUMP_SPEED : state.velocityY;
  sweepVelocityY -= GRAVITY * dt;
  const sweepEndY = position[1] + sweepVelocityY * dt;
  const solids = entities.flatMap((entity) => {
    const bounds = solidCollisionBounds(entity, worldMatrices?.get(entity.id));
    return bounds ? [bounds] : [];
  });
  [position[0], position[2]] = resolveSolidHorizontalMovement(
    movementStartX,
    movementStartZ,
    position[0],
    position[2],
    Math.min(position[1], sweepEndY) - PLAYER_HALF_HEIGHT,
    Math.max(position[1], sweepEndY) + PLAYER_HALF_HEIGHT,
    solids,
  );

  let velocityY = state.velocityY;
  const supportedAfterDisplacement = Boolean(
    support &&
    supportedBeforeDisplacement &&
    (supportRamp
      ? supportRamp.surface?.heightAt(position) !== undefined
      : isInsidePlatform(
          platformTop(support, time, undefined, supportPose, position),
          position,
        )),
  );
  let groundedOn = supportedAfterDisplacement ? support?.id : undefined;
  let supportPosition = supportedAfterDisplacement
    ? state.supportPosition
    : undefined;
  let supportTop = supportedAfterDisplacement ? state.supportTop : undefined;
  const wasSupported =
    supportedAfterDisplacement ||
    (supportRamp && supportedBeforeDisplacement) ||
    position[1] <= GROUND_CENTER_Y + GROUND_SUPPORT_TOLERANCE;
  const jumped = input.jump && wasSupported;
  if (jumped) {
    velocityY = JUMP_SPEED;
    groundedOn = undefined;
    supportPosition = undefined;
    supportTop = undefined;
  }
  velocityY -= GRAVITY * dt;
  if (!jumped && supportRamp && supportedBeforeDisplacement) {
    const path = supportRamp.surface?.trace(walkStart, position);
    if (path) position[1] = path.exitHeight + PLAYER_HALF_HEIGHT;
  } else if (
    supportedAfterDisplacement &&
    supportPose &&
    support &&
    !input.jump
  ) {
    position[1] = platformTop(
      support,
      time,
      undefined,
      supportPose,
      position,
    ).y;
  }
  const previousY = position[1];
  position[1] += velocityY * dt;

  const rampFloors = new Map<string, number>();
  if (velocityY <= 0) {
    for (const [id, { surface }] of ramps) {
      const path = surface?.trace(walkStart, position);
      if (path?.endHeight === undefined) continue;
      const rampY = path.endHeight + PLAYER_HALF_HEIGHT;
      const entryY = path.entryHeight + PLAYER_HALF_HEIGHT;
      const entryPlayerY = previousY + (position[1] - previousY) * path.entry;
      const walkingAcrossSeam =
        (supportedBeforeDisplacement ||
          walkStart[1] <= GROUND_CENTER_Y + GROUND_SUPPORT_TOLERANCE) &&
        Math.abs(walkStart[1] - entryY) <= RAMP_SEAM_TOLERANCE;
      if (
        (entryPlayerY >= entryY - RAMP_SEAM_TOLERANCE &&
          position[1] <= rampY) ||
        walkingAcrossSeam ||
        (supportRamp && supportedBeforeDisplacement && id === support?.id)
      )
        rampFloors.set(id, rampY);
    }
  }
  let floor = GROUND_CENTER_Y;
  let floorId: string | undefined;
  let floorIsRamp = false;
  let bounce = false;
  for (const entity of readyPlatforms) {
    if (entity.geometry?.kind === "ramp") {
      const height = rampFloors.get(entity.id);
      if (height !== undefined && height >= floor - RAMP_SEAM_TOLERANCE) {
        floor = Math.max(floor, height);
        floorId = entity.id;
        floorIsRamp = true;
        bounce = entity.behavior?.type === "bounce";
      }
      continue;
    }
    const platform = platformTop(
      entity,
      time,
      undefined,
      worldMatrices?.get(entity.id),
      position,
    );
    const inside = isInsidePlatform(platform, position);
    // Flat procedural platforms extend their collision footprint to 0.55
    // local units. Keep that walking tolerance away from ramps, where it
    // would suspend the player above the adjacent visible slope.
    const pose = worldMatrices?.get(entity.id);
    const overDeck =
      !inside ||
      !rampFloors.size ||
      entity.geometry?.kind !== "platform" ||
      supportSurfaceHeight(
        pose ??
          composeTransformMatrix({
            ...entity,
            position: movingEntityPosition(entity, time),
          }),
        { min: [-0.5, -0.025, -0.5], max: [0.5, 0.52, 0.5] },
        position[0],
        position[2],
      ) !== undefined;
    // Only land while descending and crossing a top surface. This avoids
    // teleporting onto a platform when walking below or beside it.
    if (
      inside &&
      overDeck &&
      velocityY <= 0 &&
      previousY >= platform.y - 0.08 &&
      position[1] <= platform.y &&
      platform.y >= floor
    ) {
      floor = platform.y;
      floorId = platform.id;
      floorIsRamp = false;
      bounce = platform.bounce;
    }
  }
  if (floorIsRamp || position[1] <= floor) {
    position[1] = floor;
    velocityY = bounce ? JUMP_SPEED * 1.18 : 0;
    groundedOn = bounce ? undefined : floorId;
    supportPosition = floorId
      ? movingEntityPosition(
          readyPlatforms.find((entity) => entity.id === floorId)!,
          time,
        )
      : undefined;
    supportTop = floorId ? floor : undefined;
  } else if (!floorId) {
    groundedOn = undefined;
    supportPosition = undefined;
    supportTop = undefined;
  }

  const collected = [...collectedBefore];
  for (const entity of entities) {
    if (
      entity.behavior?.type === "collect" &&
      touchesEntity(entity, position, time, worldMatrices?.get(entity.id)) &&
      !collected.includes(entity.id)
    )
      collected.push(entity.id);
  }
  const collectibleIds = entities
    .filter(
      (entity) =>
        entity.stage === "ready" && entity.behavior?.type === "collect",
    )
    .map((entity) => entity.id);
  const won = entities.some((entity) => {
    if (entity.stage !== "ready" || entity.behavior?.type !== "portal")
      return false;
    return (
      collectibleIds.every((id) => collected.includes(id)) &&
      touchesEntity(entity, position, time, worldMatrices?.get(entity.id))
    );
  });
  return {
    position,
    velocityY,
    groundedOn,
    supportPosition,
    supportTop,
    supportMatrix: groundedOn
      ? (
          ramps.get(groundedOn)?.pose ?? worldMatrices?.get(groundedOn)
        )?.toArray()
      : undefined,
    collected,
    contacts: entities
      .filter(
        (entity) =>
          (collisionTargets === undefined || collisionTargets.has(entity.id)) &&
          !collectedBefore.includes(entity.id) &&
          touchesEntity(entity, position, time, worldMatrices?.get(entity.id)),
      )
      .map((entity) => entity.id),
    ...(floorId ? { platformContactId: floorId } : {}),
    ...(floorId && bounce ? { bounceContactId: floorId } : {}),
    ...(jumped ? { jumped: true as const } : {}),
    won,
  };
}
