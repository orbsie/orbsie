import { Matrix4, Vector3 } from "three";
import {
  GAME_PROGRAM_LIMITS,
  PLAYER_GROUND_CENTER_Y,
  type GridPlayerController,
  type PlanetPlayerController,
  type PlayerController,
} from "./game-program";
import type { GameSessionInput } from "./game-session";
import {
  planetPlayerFrame,
  planetSurfaceSpawn,
  traversePlanetArc,
  type PlanetMotionFrame,
  type PlanetPlayerState,
} from "./planet-controller";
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

/**
 * Interactive-only jump timing. Live play passes it; verification (level
 * connectivity, the authoring playtest, traversal witnesses and review
 * observations) never does, so a verified route never depends on it.
 */
export type JumpForgiveness = {
  /** Seconds after walking off a support in which a jump still launches. */
  coyoteTime: number;
  /** Seconds an airborne jump press waits for the next support. */
  jumpBuffer: number;
};

/** Timers carried between interactive frames. */
export type JumpForgivenessState = {
  /** Coyote seconds left; refilled whenever a step ends supported. */
  coyote: number;
  /** Seconds left on a jump pressed in the air. */
  buffer: number;
  /** Jump input of the previous step, so only a new press is buffered. */
  held: boolean;
};

export type GameplayStepOptions = {
  jumpForgiveness?: JumpForgiveness;
};

export const INTERACTIVE_JUMP_FORGIVENESS: Readonly<JumpForgiveness> =
  Object.freeze({ coyoteTime: 0.1, jumpBuffer: 0.12 });

/** Step options for a person playing: the editor and the standalone player. */
export const INTERACTIVE_GAMEPLAY_OPTIONS: Readonly<GameplayStepOptions> =
  Object.freeze({ jumpForgiveness: INTERACTIVE_JUMP_FORGIVENESS });

export type PlayerState = {
  position: Vec3;
  velocityY: number;
  groundedOn?: string;
  supportPosition?: Vec3;
  supportTop?: number;
  supportMatrix?: number[];
  grid?: GridPlayerState;
  planet?: PlanetPlayerState;
  /** Present only while stepping with jump forgiveness. */
  jumpForgiveness?: JumpForgivenessState;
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

/** Forgiveness time within float noise of zero counts as spent. */
const FORGIVENESS_EPSILON = 1e-6;

/**
 * Which forgiving launches this step allows. Neither ever replaces a strict
 * jump: coyote time applies only off support, a buffer only on support.
 */
function jumpForgivenessFrame(
  forgiveness: JumpForgiveness | undefined,
  timers: JumpForgivenessState | undefined,
  input: PlayerInput,
  verticalVelocity: number,
  dt: number,
) {
  if (!forgiveness || !(dt > 0)) return undefined;
  return {
    // Only after walking or being carried off a support: a jump or a spring
    // spends the coyote time, and a rising player is never relaunched.
    coyote:
      input.jump &&
      verticalVelocity <= 0 &&
      (timers?.coyote ?? 0) > FORGIVENESS_EPSILON,
    buffered: (timers?.buffer ?? 0) > FORGIVENESS_EPSILON,
  };
}

function nextJumpForgiveness(
  forgiveness: JumpForgiveness,
  timers: JumpForgivenessState | undefined,
  jumpDown: boolean,
  dt: number,
  launched: boolean,
  supported: boolean,
): JumpForgivenessState {
  const previous = timers ?? { coyote: 0, buffer: 0, held: false };
  if (!(dt > 0)) return { ...previous };
  // Only a new press is buffered. A held jump keeps today's behaviour: it
  // launches again on each landing through the strict path.
  const pressed = jumpDown && !previous.held;
  return {
    coyote: launched
      ? 0
      : supported
        ? forgiveness.coyoteTime
        : Math.max(0, previous.coyote - dt),
    buffer: launched
      ? 0
      : Math.max(0, (pressed ? forgiveness.jumpBuffer : previous.buffer) - dt),
    held: jumpDown,
  };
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
 * Shared start/reset location for both renderers. Planet spawns select a
 * surface direction. Other explicit spawns set the world-space player center.
 * Distant projects without a game program start just beyond the positive-Z
 * edge of their ready content.
 */
export function playerSpawnForProject(
  project: Pick<Project, "entities" | "groups" | "game">,
): Vec3 {
  if (project.game?.controller?.type === "planet")
    return planetSurfaceSpawn(project.game.controller, project.game.spawn);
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

type PlanetCollider = {
  entity: Entity;
  world: WorldBounds;
  inverse: Matrix4;
  min: Vec3;
  max: Vec3;
};

type PlanetPose = {
  position: Vector3;
  frame: PlanetMotionFrame;
};

// Each frame advances less than the capsule diameter, even on a long fall.
// This keeps thin, stationary bound faces from being skipped by one step.
const MAX_PLANET_RADIAL_SPEED = 9;
const PLANET_COLLISION_SEARCH_STEPS = 9;
const CONTACT_AXIS_HALF_LENGTH =
  PLAYER_HALF_HEIGHT - CONTACT_HORIZONTAL_TOLERANCE;
// A planet's walking arc rises above a flat solid top toward the top's center
// and dips into it beyond. A walk that starts on a solid therefore follows
// that support: it lifts back out of it, or settles onto what lies below,
// within this rise per meter walked (about 50 degrees from the local
// horizon). Box sides are steeper, so they still block.
const PLANET_WALKABLE_RISE_PER_METER = 1.2;
const PLANET_SUPPORT_PROBE = 0.002;
const PLANET_SUPPORT_SEARCH_STEPS = 16;

function planetCollider(
  entity: Entity,
  time: number,
  matrix?: Matrix4,
): PlanetCollider | undefined {
  const bounds = committedContactBounds(entity);
  if (!bounds) return undefined;
  const pose =
    matrix ??
    composeTransformMatrix({
      ...entity,
      position: movingEntityPosition(entity, time),
    });
  if (pose.determinant() === 0) return undefined;
  const inverse = pose.clone().invert();
  const m = inverse.elements;
  const reach = [0, 1, 2].map(
    (axis) =>
      Math.hypot(m[axis], m[axis + 4], m[axis + 8]) *
      CONTACT_HORIZONTAL_TOLERANCE,
  );
  return {
    entity,
    world: transformBounds(pose, bounds),
    inverse,
    min: bounds.min.map((value, axis) => value - reach[axis]) as Vec3,
    max: bounds.max.map((value, axis) => value + reach[axis]) as Vec3,
  };
}

function planetCapsuleTouches(collider: PlanetCollider, pose: PlanetPose) {
  const { position, frame } = pose;
  for (let axis = 0; axis < 3; axis++) {
    const center = position.getComponent(axis);
    if (
      center + PLAYER_HALF_HEIGHT < collider.world.min[axis] ||
      center - PLAYER_HALF_HEIGHT > collider.world.max[axis]
    )
      return false;
  }

  // Clip the radial capsule axis against a conservatively inflated local box.
  // The transform preserves authored rotations and affine parent transforms.
  const start = position
    .clone()
    .addScaledVector(frame.up, -CONTACT_AXIS_HALF_LENGTH)
    .applyMatrix4(collider.inverse);
  const end = position
    .clone()
    .addScaledVector(frame.up, CONTACT_AXIS_HALF_LENGTH)
    .applyMatrix4(collider.inverse);
  let enter = 0;
  let exit = 1;
  for (let axis = 0; axis < 3; axis++) {
    const origin = start.getComponent(axis);
    const direction = end.getComponent(axis) - origin;
    const low = collider.min[axis];
    const high = collider.max[axis];
    if (Math.abs(direction) < 1e-12) {
      if (origin < low || origin > high) return false;
      continue;
    }
    const first = (low - origin) / direction;
    const second = (high - origin) / direction;
    enter = Math.max(enter, Math.min(first, second));
    exit = Math.min(exit, Math.max(first, second));
    if (enter > exit) return false;
  }
  return true;
}

function advancePlanetPose(
  start: PlanetPose,
  poseAt: (fraction: number) => PlanetPose,
  solids: readonly PlanetCollider[],
): { pose: PlanetPose; blockedBy?: string } {
  const target = poseAt(1);
  // A prop may be edited or animated into the avatar. Let it exit the
  // existing overlap, while still preventing entry into any other blocker.
  const entered = solids.filter(
    (solid) =>
      planetCapsuleTouches(solid, target) &&
      !planetCapsuleTouches(solid, start),
  );
  if (entered.length === 0) return { pose: target };

  let low = 0;
  let high = 1;
  let pose = start;
  let hit = entered[0];
  for (let i = 0; i < PLANET_COLLISION_SEARCH_STEPS; i++) {
    const mid = (low + high) / 2;
    const candidate = poseAt(mid);
    const blocker = entered.find((solid) =>
      planetCapsuleTouches(solid, candidate),
    );
    if (blocker) {
      high = mid;
      hit = blocker;
    } else {
      low = mid;
      pose = candidate;
    }
  }
  return { pose, blockedBy: hit.entity.id };
}

function planetPoseAt(
  center: Vector3,
  frame: PlanetMotionFrame,
  radius: number,
): PlanetPose {
  return { position: center.clone().addScaledVector(frame.up, radius), frame };
}

function planetPoseBelow(pose: PlanetPose, distance: number): PlanetPose {
  return {
    position: pose.position.clone().addScaledVector(pose.frame.up, -distance),
    frame: pose.frame,
  };
}

/**
 * The lowest pose on the same radial line, at most `limit` higher, that
 * clears the support the walk dipped into. Undefined when the support is too
 * steep to clear or the lift would push the avatar into another solid.
 */
function liftOutOfPlanetSupport(
  pose: PlanetPose,
  center: Vector3,
  support: PlanetCollider,
  limit: number,
  others: readonly PlanetCollider[],
): PlanetPose | undefined {
  const radius = pose.position.distanceTo(center);
  const lifted = (lift: number) =>
    planetPoseAt(center, pose.frame, radius + lift);
  if (planetCapsuleTouches(support, lifted(limit))) return undefined;
  let low = 0;
  let high = limit;
  for (let i = 0; i < PLANET_SUPPORT_SEARCH_STEPS; i++) {
    const mid = (low + high) / 2;
    if (planetCapsuleTouches(support, lifted(mid))) low = mid;
    else high = mid;
  }
  const path = advancePlanetPose(
    pose,
    (fraction) => lifted(high * fraction),
    others,
  );
  return path.blockedBy ? undefined : path.pose;
}

function stepPlanetGameplay(
  state: PlayerState,
  input: PlayerInput,
  entities: Entity[],
  collectedBefore: readonly string[],
  time: number,
  delta: number,
  collisionTargets: ReadonlySet<string> | undefined,
  worldMatrices: ReadonlyMap<string, Matrix4> | undefined,
  controller: PlanetPlayerController,
  options: GameplayStepOptions | undefined,
): GameplayStep {
  const dt = Math.min(Math.max(delta, 0), 0.04);
  const center = new Vector3(...controller.center);
  const floor = controller.radius + PLAYER_HALF_HEIGHT;
  const radius = Math.max(
    floor,
    new Vector3(...state.position).distanceTo(center),
  );
  const frame = planetPlayerFrame(state, controller);
  const motionFrame = {
    up: new Vector3(...frame.up),
    forward: new Vector3(...frame.forward),
    facing: new Vector3(...frame.facing),
  };
  const radialPose = (at: number): PlanetPose => ({
    position: center.clone().addScaledVector(motionFrame.up, at),
    frame: motionFrame,
  });
  const start = radialPose(radius);
  const collect = entities.filter(
    (entity) => entity.stage === "ready" && entity.behavior?.type === "collect",
  );
  const contactsTarget = (id: string) =>
    collisionTargets === undefined || collisionTargets.has(id);
  const isSolid = (entity: Entity) =>
    entity.behavior?.type === "solid" && entity.geometry?.detail !== "coarse";
  const colliders = entities.flatMap((entity) => {
    const behavior = entity.behavior?.type;
    if (
      !isSolid(entity) &&
      behavior !== "collect" &&
      behavior !== "portal" &&
      !contactsTarget(entity.id)
    )
      return [];
    const collider = planetCollider(
      entity,
      time,
      worldMatrices?.get(entity.id),
    );
    return collider ? [collider] : [];
  });
  const solids = colliders.filter(({ entity }) => isSolid(entity));

  let radialVelocity = state.planet?.radialVelocity ?? 0;
  const support = state.groundedOn
    ? solids.find(({ entity }) => entity.id === state.groundedOn)
    : undefined;
  const grounded =
    (radius <= floor + 1e-7 && radialVelocity <= 0) ||
    (support !== undefined &&
      planetCapsuleTouches(support, radialPose(radius - 0.002)));
  const forgiveness = options?.jumpForgiveness;
  const forgivenessTimers = forgiveness ? state.jumpForgiveness : undefined;
  const forgiven = jumpForgivenessFrame(
    forgiveness,
    forgivenessTimers,
    input,
    radialVelocity,
    dt,
  );
  const jumped =
    (dt > 0 && (input.jump || Boolean(forgiven?.buffered)) && grounded) ||
    Boolean(forgiven?.coyote);
  radialVelocity = Math.max(
    -MAX_PLANET_RADIAL_SPEED,
    (jumped ? JUMP_SPEED : radialVelocity) - GRAVITY * dt,
  );
  const desiredRadius = Math.max(floor, radius + radialVelocity * dt);
  const radial =
    desiredRadius === radius
      ? { pose: start }
      : advancePlanetPose(
          start,
          (fraction) =>
            radialPose(radius + (desiredRadius - radius) * fraction),
          solids,
        );
  const newRadius = radial.pose.position.distanceTo(center);
  const angle = (MOVE_SPEED * dt) / newRadius;
  const walkArc =
    (arcRadius: number) =>
    (fraction: number): PlanetPose => {
      const frame = traversePlanetArc(
        motionFrame,
        input.x,
        input.z,
        angle * fraction,
      );
      return {
        position: center.clone().addScaledVector(frame.up, arcRadius),
        frame,
      };
    };
  const moving = Boolean(angle && (input.x || input.z));

  const descending = radialVelocity <= 0;
  const landedOn =
    descending && radial.blockedBy
      ? solids.find(({ entity }) => entity.id === radial.blockedBy)
      : undefined;
  // Landed this frame, or still resting within the probe of last frame's top.
  const restingOn =
    landedOn ??
    (descending &&
    support &&
    planetCapsuleTouches(
      support,
      planetPoseBelow(radial.pose, PLANET_SUPPORT_PROBE),
    )
      ? support
      : undefined);
  let walk: { pose: PlanetPose; blockedBy?: string } = { pose: radial.pose };
  let supportedBy = restingOn;
  let followedSupport = false;
  if (moving && restingOn) {
    followedSupport = true;
    const others = solids.filter((solid) => solid !== restingOn);
    const across = advancePlanetPose(radial.pose, walkArc(newRadius), others);
    const limit = PLANET_WALKABLE_RISE_PER_METER * MOVE_SPEED * dt;
    if (planetCapsuleTouches(restingOn, across.pose)) {
      const lifted = liftOutOfPlanetSupport(
        across.pose,
        center,
        restingOn,
        limit,
        others,
      );
      // Too steep to follow: the support blocks this walk like a wall.
      walk = lifted
        ? { pose: lifted, blockedBy: across.blockedBy }
        : advancePlanetPose(radial.pose, walkArc(newRadius), solids);
    } else {
      const lowest = Math.max(floor, newRadius - limit);
      const settle = advancePlanetPose(
        across.pose,
        (fraction) =>
          planetPoseAt(
            center,
            across.pose.frame,
            newRadius + (lowest - newRadius) * fraction,
          ),
        solids,
      );
      // Settle onto a top or the ground within reach; otherwise walk off it.
      walk = {
        pose:
          settle.blockedBy || lowest <= floor + 1e-7
            ? settle.pose
            : across.pose,
        blockedBy: across.blockedBy,
      };
      supportedBy = settle.blockedBy
        ? solids.find(({ entity }) => entity.id === settle.blockedBy)
        : undefined;
    }
  } else if (moving)
    walk = advancePlanetPose(radial.pose, walkArc(newRadius), solids);

  const standingOn =
    supportedBy &&
    planetCapsuleTouches(
      supportedBy,
      planetPoseBelow(walk.pose, PLANET_SUPPORT_PROBE),
    )
      ? supportedBy.entity.id
      : undefined;
  const finalRadius = followedSupport
    ? walk.pose.position.distanceTo(center)
    : newRadius;
  const onSurface = descending && finalRadius <= floor + 1e-7;
  if (radial.blockedBy || onSurface || standingOn) radialVelocity = 0;

  const collected = new Set(collectedBefore);
  const contacts = new Set<string>();
  let touchingPortal = false;
  for (const collider of colliders) {
    const { id, behavior } = collider.entity;
    if (collectedBefore.includes(id)) continue;
    const atEnd = planetCapsuleTouches(collider, walk.pose);
    const touched =
      atEnd ||
      radial.blockedBy === id ||
      walk.blockedBy === id ||
      planetCapsuleTouches(collider, radial.pose) ||
      planetCapsuleTouches(collider, start);
    if (touched && contactsTarget(id)) contacts.add(id);
    if (touched && behavior?.type === "collect") collected.add(id);
    if (atEnd && behavior?.type === "portal") touchingPortal = true;
  }

  return {
    position: walk.pose.position.toArray(),
    velocityY: 0,
    groundedOn: standingOn,
    planet: {
      up: walk.pose.frame.up.toArray(),
      forward: walk.pose.frame.forward.toArray(),
      facing: walk.pose.frame.facing.toArray(),
      radialVelocity,
      grounded: onSurface || standingOn !== undefined,
    },
    collected: [...collected],
    contacts: [...contacts],
    ...(jumped ? { jumped: true } : {}),
    ...(forgiveness
      ? {
          jumpForgiveness: nextJumpForgiveness(
            forgiveness,
            forgivenessTimers,
            input.jump,
            dt,
            jumped,
            onSurface || standingOn !== undefined,
          ),
        }
      : {}),
    won: touchingPortal && collect.every(({ id }) => collected.has(id)),
  };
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
  controller?: PlayerController,
  /** Interactive play only; verification steps the strict rules. */
  options?: GameplayStepOptions,
): GameplayStep {
  if (controller?.type === "planet")
    return stepPlanetGameplay(
      state,
      input,
      entities,
      collectedBefore,
      time,
      delta,
      collisionTargets,
      worldMatrices,
      controller,
      options,
    );
  if (controller?.type === "grid")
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

  const forgiveness = options?.jumpForgiveness;
  const forgivenessTimers = forgiveness ? state.jumpForgiveness : undefined;
  const forgiven = jumpForgivenessFrame(
    forgiveness,
    forgivenessTimers,
    input,
    state.velocityY,
    dt,
  );
  const jumpRequested = input.jump || Boolean(forgiven?.buffered);
  const jumpForSweep = Boolean(
    (jumpRequested &&
      ((support && supportedBeforeDisplacement) ||
        position[1] <= GROUND_CENTER_Y + GROUND_SUPPORT_TOLERANCE)) ||
    forgiven?.coyote,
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
  // A coyote jump starts from the air: like any jump after leaving a moving
  // support, it keeps no platform motion beyond the carry already applied.
  const jumped = (jumpRequested && wasSupported) || Boolean(forgiven?.coyote);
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
  } else if (supportedAfterDisplacement && supportPose && support && !jumped) {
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
  let supportedAtEnd = false;
  if (floorIsRamp || position[1] <= floor) {
    supportedAtEnd = !bounce;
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
    ...(forgiveness
      ? {
          jumpForgiveness: nextJumpForgiveness(
            forgiveness,
            forgivenessTimers,
            input.jump,
            dt,
            jumped || bounce,
            supportedAtEnd,
          ),
        }
      : {}),
    won,
  };
}
