import { Matrix4 } from "three";
import {
  GRAVITY,
  GROUND_CENTER_Y,
  GROUND_SUPPORT_TOLERANCE,
  JUMP_SPEED,
  PLAYER_HALF_HEIGHT,
  isGameplayPlatform,
  solidCollisionBounds,
} from "./gameplay";
import type { Entity, Group } from "./protocol";
import { supportSurfaceHeight } from "./scene-support";
import {
  resolveSceneTransforms,
  transformBounds,
  type LocalBounds,
  type ResolvedScene,
  type WorldBounds,
} from "./scene-transform";

/**
 * Shared physics and collider constants derived directly from `gameplay.ts`
 * and `geometry.ts` so level playability validation matches WebGL, Canvas2D,
 * the authoring playtest verifier, and offline exports.
 */
const PLAYER_HORIZONTAL_RADIUS = 0.22;
const PLAYER_MOVE_SPEED = 4;
const PLAYER_HEIGHT = PLAYER_HALF_HEIGHT * 2;
/** Slightly below gameplay.ts's 0.08 m landing tolerance for floating-point safety. */
const WALK_STEP_UP_MAX = 0.075;
/** Exceeds max single-frame horizontal displacement (4 m/s * 0.04 s = 0.16 m). */
const WALK_STEP_MIN_TREAD = 0.2;
/** Safely below both 60 Hz (1.15 m) and 25 Hz (1.08 m) discrete jump apexes. */
const JUMP_STEP_UP_MAX = 1.0;
/** Comfortable landing/re-jump tread for a 0.44 m diameter player capsule. */
const JUMP_STEP_MIN_TREAD = 0.7;
/** Bounce impulse is JUMP_SPEED * 1.18 (7.08 m/s -> ~1.61 m at 60 Hz). */
const BOUNCE_SPEED = JUMP_SPEED * 1.18;
const BOUNCE_STEP_UP_MAX = 1.45;
/** Minimum horizontal clearance width for doorways, stairs, and bridges. */
const MIN_CORRIDOR_WIDTH = 0.8;
/** Minimum vertical clearance under stacked floors or overhead lintels. */
const MIN_HEADROOM = 1.2;
/** Ground-level pad clearance above the y = 0 world terrain plane (<= GROUND_SUPPORT_TOLERANCE). */
const FLOOR_GROUND_CLEARANCE = GROUND_SUPPORT_TOLERANCE;
/** Platform local bounds matching `geometry.ts` visual box and `gameplay.ts` support box. */
const PLATFORM_VISUAL_LOCAL_BOUNDS: LocalBounds = Object.freeze({
  min: [-0.5, -0.025, -0.5] as const,
  max: [0.5, 0.52, 0.5] as const,
});
const PLATFORM_SUPPORT_LOCAL_BOUNDS: LocalBounds = Object.freeze({
  min: [-0.55, -0.025, -0.55] as const,
  max: [0.55, 0.52, 0.55] as const,
});
const PLATFORM_TOP_LOCAL_Y = 0.52;
const PLATFORM_BOTTOM_LOCAL_Y = -0.025;
const PLATFORM_LOCAL_HEIGHT = PLATFORM_TOP_LOCAL_Y - PLATFORM_BOTTOM_LOCAL_Y;
const JUMP_HORIZONTAL_SAFETY_FACTOR = 0.78;
const CAPSULE_CLEARANCE_EPS = 0.02;
const VERTICAL_CLEARANCE_EPS = 0.03;

/** Conservative horizontal jump gap limit for a given vertical elevation change. */
export function maxSafeJumpGap(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY > JUMP_STEP_UP_MAX) return -1;
  const discriminant = JUMP_SPEED * JUMP_SPEED - 2 * GRAVITY * deltaY;
  if (discriminant < 0) return -1;
  const flightTime = (JUMP_SPEED + Math.sqrt(discriminant)) / GRAVITY;
  return Number(
    (PLAYER_MOVE_SPEED * flightTime * JUMP_HORIZONTAL_SAFETY_FACTOR).toFixed(4),
  );
}

/** Conservative horizontal bounce gap limit for a given vertical elevation change. */
export function maxSafeBounceGap(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY > BOUNCE_STEP_UP_MAX) return -1;
  const discriminant = BOUNCE_SPEED * BOUNCE_SPEED - 2 * GRAVITY * deltaY;
  if (discriminant < 0) return -1;
  const flightTime = (BOUNCE_SPEED + Math.sqrt(discriminant)) / GRAVITY;
  return Number(
    (PLAYER_MOVE_SPEED * flightTime * JUMP_HORIZONTAL_SAFETY_FACTOR).toFixed(4),
  );
}

/** Conservative horizontal drop distance when walking off a ledge (`deltaY < 0`). */
export function maxSafeWalkDropGap(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY >= 0) return 0;
  const fallTime = Math.sqrt((2 * Math.abs(deltaY)) / GRAVITY);
  return Number(
    (PLAYER_MOVE_SPEED * fallTime * JUMP_HORIZONTAL_SAFETY_FACTOR).toFixed(4),
  );
}

export const LEVEL_PHYSICS = Object.freeze({
  playerHalfHeight: PLAYER_HALF_HEIGHT,
  playerHeight: PLAYER_HEIGHT,
  playerRadius: PLAYER_HORIZONTAL_RADIUS,
  moveSpeed: PLAYER_MOVE_SPEED,
  jumpSpeed: JUMP_SPEED,
  bounceSpeed: BOUNCE_SPEED,
  gravity: GRAVITY,
  groundCenterY: GROUND_CENTER_Y,
  groundSupportTolerance: GROUND_SUPPORT_TOLERANCE,
  floorGroundClearance: FLOOR_GROUND_CLEARANCE,
  walkStepUpMax: WALK_STEP_UP_MAX,
  walkStepMinTread: WALK_STEP_MIN_TREAD,
  jumpStepUpMax: JUMP_STEP_UP_MAX,
  jumpStepMinTread: JUMP_STEP_MIN_TREAD,
  bounceStepUpMax: BOUNCE_STEP_UP_MAX,
  minCorridorWidth: MIN_CORRIDOR_WIDTH,
  minHeadroom: MIN_HEADROOM,
  platformTopLocalY: PLATFORM_TOP_LOCAL_Y,
  platformBottomLocalY: PLATFORM_BOTTOM_LOCAL_Y,
  platformLocalHeight: PLATFORM_LOCAL_HEIGHT,
  platformVisualLocalBounds: PLATFORM_VISUAL_LOCAL_BOUNDS,
  platformSupportLocalBounds: PLATFORM_SUPPORT_LOCAL_BOUNDS,
  maxSafeJumpGap,
  maxSafeBounceGap,
  maxSafeWalkDropGap,
});

import { type LevelLayoutIssue } from "./level-layout-errors";
export {
  LevelLayoutError,
  levelLayoutErrorCodes,
  type LevelLayoutErrorCode,
  type LevelLayoutIssue,
} from "./level-layout-errors";

export type LevelTraversalMode = "walk" | "jump";

export type LevelEndpointRole =
  "spawn" | "goal" | "checkpoint" | "waypoint" | "portal";

export interface ConnectivityZoneDescriptor {
  readonly zoneId: string;
  readonly groupId: string;
  readonly worldCenter: readonly [number, number];
  readonly width: number;
  readonly depth: number;
  readonly rotationY: number;
  readonly floorEntityIds: readonly string[];
  readonly minSurfaceY: number;
  readonly maxSurfaceY: number;
  readonly internalTraversal: LevelTraversalMode;
  readonly minStepTread?: number;
  readonly allowDeadEnd?: boolean;
}

export interface ConnectivityEndpointDescriptor {
  readonly id: string;
  readonly zoneId: string;
  readonly role: LevelEndpointRole;
  readonly worldPosition: readonly [number, number, number];
  readonly playerSpawn: readonly [number, number, number];
}

export interface ConnectivityConnectorStep {
  readonly entityId?: string;
  readonly worldPoint: readonly [number, number, number];
  readonly length: number;
  readonly width: number;
  readonly bounce?: boolean;
}

export interface ConnectivityConnectorDescriptor {
  readonly connectorId: string;
  readonly groupId: string;
  readonly kind:
    "walkway" | "bridge" | "stairs" | "stepping-stones" | "drop" | "threshold";
  readonly fromZoneId: string;
  readonly toZoneId: string;
  readonly fromLanding: readonly [number, number, number];
  readonly toLanding: readonly [number, number, number];
  readonly fromEdge: readonly [number, number, number];
  readonly toEdge: readonly [number, number, number];
  readonly width: number;
  readonly traversal: LevelTraversalMode;
  readonly bidirectional: boolean;
  readonly steps: readonly ConnectivityConnectorStep[];
}

export interface ConnectivityRouteDescriptor {
  readonly id: string;
  readonly fromEndpointId: string;
  readonly toEndpointId: string;
  readonly waypointEndpointIds: readonly string[];
  readonly mode: LevelTraversalMode;
  readonly requireReturn: boolean;
}

export interface MaterializedLevelConnectivityInput {
  readonly groups: readonly Group[];
  readonly entities: readonly Entity[];
  readonly zones: readonly ConnectivityZoneDescriptor[];
  readonly endpoints: readonly ConnectivityEndpointDescriptor[];
  readonly connectors: readonly ConnectivityConnectorDescriptor[];
  readonly routes: readonly ConnectivityRouteDescriptor[];
  readonly isRevision?: boolean;
}

export interface LevelZoneReport {
  readonly zoneId: string;
  readonly groupId: string;
  readonly reachable: boolean;
  readonly surfaceYRange: readonly [number, number];
  readonly floorEntityIds: readonly string[];
  readonly worldBounds: WorldBounds;
}

export interface LevelConnectorReport {
  readonly connectorId: string;
  readonly fromZoneId: string;
  readonly toZoneId: string;
  readonly forwardTraversable: boolean;
  readonly reverseTraversable: boolean;
  readonly mode: LevelTraversalMode;
  readonly blockingEntityIds: readonly string[];
}

export interface LevelRouteReport {
  readonly id: string;
  readonly fromEndpointId: string;
  readonly toEndpointId: string;
  readonly mode: LevelTraversalMode;
  readonly reachable: boolean;
  readonly returnReachable?: boolean;
  readonly traversedZones: readonly string[];
  readonly traversedConnectors: readonly string[];
  readonly blockingEntityIds: readonly string[];
}

export interface LevelEndpointReport {
  readonly id: string;
  readonly zoneId: string;
  readonly role: LevelEndpointRole;
  readonly worldPosition: readonly [number, number, number];
  readonly playerSpawn: readonly [number, number, number];
  readonly clear: boolean;
}

export interface LevelConnectivityReport {
  readonly ok: boolean;
  readonly reachableZones: readonly string[];
  readonly unreachableZones: readonly string[];
  readonly zones: Readonly<Record<string, LevelZoneReport>>;
  readonly connectors: Readonly<Record<string, LevelConnectorReport>>;
  readonly routes: readonly LevelRouteReport[];
  readonly endpoints: Readonly<Record<string, LevelEndpointReport>>;
  readonly issues: readonly LevelLayoutIssue[];
}

type SolidBox = WorldBounds & { readonly id: string };

interface SupportPlatform {
  readonly id: string;
  readonly matrix: Matrix4;
  readonly worldVisualBounds: WorldBounds;
  readonly worldSupportBounds: WorldBounds;
  readonly bounce: boolean;
}

function roundMetric(value: number): number {
  return Number(value.toFixed(4));
}

function worldToLocalXZ(
  worldX: number,
  worldZ: number,
  centerX: number,
  centerZ: number,
  rotationY: number,
): [number, number] {
  const dx = worldX - centerX;
  const dz = worldZ - centerZ;
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  // Inverse of Ry(rotationY):
  // worldX = cx + lx * cos + lz * sin
  // worldZ = cz - lx * sin + lz * cos
  return [dx * cos - dz * sin, dx * sin + dz * cos];
}

function localToWorldXZ(
  localX: number,
  localZ: number,
  centerX: number,
  centerZ: number,
  rotationY: number,
): [number, number] {
  const cos = Math.cos(rotationY);
  const sin = Math.sin(rotationY);
  return [
    centerX + localX * cos + localZ * sin,
    centerZ - localX * sin + localZ * cos,
  ];
}

function collectSolids(
  entities: readonly Entity[],
  scene: ResolvedScene,
): SolidBox[] {
  const solids: SolidBox[] = [];
  for (const entity of entities) {
    const resolved = scene.entities.get(entity.id);
    if (!resolved) continue;
    const solid = solidCollisionBounds(entity, resolved.worldMatrix);
    if (solid) solids.push(solid);
  }
  return solids;
}

function collectPlatforms(
  entities: readonly Entity[],
  scene: ResolvedScene,
): SupportPlatform[] {
  const platforms: SupportPlatform[] = [];
  for (const entity of entities) {
    if (entity.geometry?.kind !== "platform" || !isGameplayPlatform(entity))
      continue;
    const resolved = scene.entities.get(entity.id);
    if (!resolved) continue;
    // Built-in `kind: "platform"` entities use fixed visual & support boxes.
    const visualBounds = transformBounds(
      resolved.worldMatrix,
      PLATFORM_VISUAL_LOCAL_BOUNDS,
    );
    const supportBounds = transformBounds(
      resolved.worldMatrix,
      PLATFORM_SUPPORT_LOCAL_BOUNDS,
    );
    platforms.push({
      id: entity.id,
      matrix: resolved.worldMatrix,
      worldVisualBounds: visualBounds,
      worldSupportBounds: supportBounds,
      bounce: entity.behavior?.type === "bounce",
    });
  }
  return platforms;
}

/** Query exact highest walkable support height at world (x, z), matching `gameplay.ts`. */
function querySupportHeight(
  x: number,
  z: number,
  platforms: readonly SupportPlatform[],
  preferVisualBounds = true,
  maxExpectedY?: number,
): { y: number; entityId?: string; bounce: boolean } | undefined {
  let bestY = -Infinity;
  let bestId: string | undefined;
  let bestBounce = false;

  for (const platform of platforms) {
    const bounds = preferVisualBounds
      ? platform.worldVisualBounds
      : platform.worldSupportBounds;
    if (
      x < bounds.min[0] - 1e-4 ||
      x > bounds.max[0] + 1e-4 ||
      z < bounds.min[2] - 1e-4 ||
      z > bounds.max[2] + 1e-4
    ) {
      continue;
    }
    const localBounds = preferVisualBounds
      ? PLATFORM_VISUAL_LOCAL_BOUNDS
      : PLATFORM_SUPPORT_LOCAL_BOUNDS;
    const height = supportSurfaceHeight(platform.matrix, localBounds, x, z);
    if (height === undefined) continue;
    if (maxExpectedY !== undefined && height > maxExpectedY + 1e-4) continue;
    if (height > bestY) {
      bestY = height;
      bestId = platform.id;
      bestBounce = platform.bounce;
    }
  }

  if (Number.isFinite(bestY) && bestY >= 0) {
    return { y: bestY, entityId: bestId, bounce: bestBounce };
  }
  return undefined;
}

/** Return every solid entity ID overlapping a player capsule standing on `surfaceY`. */
function blockingSolidsAtPoint(
  x: number,
  surfaceY: number,
  z: number,
  solids: readonly SolidBox[],
  radius = PLAYER_HORIZONTAL_RADIUS + CAPSULE_CLEARANCE_EPS,
): string[] {
  const bottom = surfaceY + VERTICAL_CLEARANCE_EPS;
  const top = surfaceY + PLAYER_HEIGHT - VERTICAL_CLEARANCE_EPS;
  const blocked: string[] = [];
  for (const solid of solids) {
    if (top <= solid.min[1] || bottom >= solid.max[1]) continue;
    if (
      x + radius > solid.min[0] &&
      x - radius < solid.max[0] &&
      z + radius > solid.min[2] &&
      z - radius < solid.max[2]
    ) {
      blocked.push(solid.id);
    }
  }
  return blocked;
}

/** Sample along a 3D segment to check swept player-capsule clearance against all solid AABBs. */
function blockingSolidsAlongSegment(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  solids: readonly SolidBox[],
  radius = PLAYER_HORIZONTAL_RADIUS + CAPSULE_CLEARANCE_EPS,
): string[] {
  const distance = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const sampleCount = Math.max(2, Math.ceil(distance / 0.18) + 1);
  const blocked = new Set<string>();
  for (let index = 0; index < sampleCount; index += 1) {
    const t = sampleCount === 1 ? 0 : index / (sampleCount - 1);
    const x = from[0] + (to[0] - from[0]) * t;
    const y = from[1] + (to[1] - from[1]) * t;
    const z = from[2] + (to[2] - from[2]) * t;
    for (const id of blockingSolidsAtPoint(x, y, z, solids, radius)) {
      blocked.add(id);
    }
  }
  return [...blocked].sort();
}

function canStepElevation(
  fromY: number,
  toY: number,
  horizontalGap: number,
  mode: LevelTraversalMode,
  fromBounce = false,
): boolean {
  const deltaY = toY - fromY;
  if (mode === "walk") {
    if (horizontalGap > 0.12) return false;
    return deltaY <= WALK_STEP_UP_MAX + 1e-4;
  }
  if (fromBounce) {
    if (deltaY > BOUNCE_STEP_UP_MAX + 1e-4) return false;
    return horizontalGap <= maxSafeBounceGap(deltaY) + 1e-4;
  }
  if (deltaY > JUMP_STEP_UP_MAX + 1e-4) return false;
  return horizontalGap <= maxSafeJumpGap(deltaY) + 1e-4;
}

interface NavEdge {
  readonly to: string;
  readonly mode: LevelTraversalMode;
  readonly connectorId?: string;
}

interface ZoneNavAnchor {
  readonly nodeId: string;
  readonly worldPoint: readonly [number, number, number];
}

/**
 * Build a real collider-aware navigation mesh inside one zone using its exact
 * materialized platforms and all scene solid AABBs, then connect every anchor
 * (endpoints and connector landings) that has a clear physical path.
 */
function buildIntraZoneNavEdges(
  zone: ConnectivityZoneDescriptor,
  anchors: readonly ZoneNavAnchor[],
  zonePlatforms: readonly SupportPlatform[],
  solids: readonly SolidBox[],
): {
  edges: Map<string, NavEdge[]>;
  anchorBlockedBy: Map<string, readonly string[]>;
  anchorUnsupported: Set<string>;
} {
  const edges = new Map<string, NavEdge[]>();
  const anchorBlockedBy = new Map<string, readonly string[]>();
  const anchorUnsupported = new Set<string>();

  const addEdge = (from: string, to: string, mode: LevelTraversalMode) => {
    const list = edges.get(from) ?? [];
    if (!list.some((edge) => edge.to === to && edge.mode === mode)) {
      list.push({ to, mode });
      edges.set(from, list);
    }
  };

  for (const anchor of anchors) {
    const support = querySupportHeight(
      anchor.worldPoint[0],
      anchor.worldPoint[2],
      zonePlatforms,
      false,
      zone.maxSurfaceY + 0.1,
    );
    if (!support || Math.abs(support.y - anchor.worldPoint[1]) > 0.15) {
      anchorUnsupported.add(anchor.nodeId);
    }
    const blockers = blockingSolidsAtPoint(
      anchor.worldPoint[0],
      anchor.worldPoint[1],
      anchor.worldPoint[2],
      solids,
    );
    if (blockers.length > 0) {
      anchorBlockedBy.set(anchor.nodeId, blockers);
    }
  }

  if (anchors.length <= 1) {
    return { edges, anchorBlockedBy, anchorUnsupported };
  }

  // Generate a bounded sample grid inside the zone's local rectangle.
  // For stepped terrain, keep cell spacing below the step tread so adjacent
  // samples never skip across two risers in one hop.
  const margin = Math.min(0.28, Math.min(zone.width, zone.depth) * 0.2);
  const usableW = Math.max(0.1, zone.width - margin * 2);
  const usableD = Math.max(0.1, zone.depth - margin * 2);
  const targetSpacing = zone.minStepTread
    ? Math.max(0.14, Math.min(0.55, zone.minStepTread * 0.75))
    : 0.55;
  const maxCells = zone.minStepTread ? 38 : 22;
  const cols = Math.min(
    maxCells,
    Math.max(3, Math.ceil(usableW / targetSpacing) + 1),
  );
  const rows = Math.min(
    maxCells,
    Math.max(3, Math.ceil(usableD / targetSpacing) + 1),
  );
  const stepX = cols > 1 ? usableW / (cols - 1) : 0;
  const stepZ = rows > 1 ? usableD / (rows - 1) : 0;

  interface GridNode {
    readonly key: number;
    readonly point: readonly [number, number, number];
    readonly clear: boolean;
  }

  const grid: (GridNode | undefined)[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => undefined),
  );
  const validGridNodes: GridNode[] = [];

  for (let row = 0; row < rows; row += 1) {
    const localZ = -usableD / 2 + row * stepZ;
    for (let col = 0; col < cols; col += 1) {
      const localX = -usableW / 2 + col * stepX;
      const [wx, wz] = localToWorldXZ(
        localX,
        localZ,
        zone.worldCenter[0],
        zone.worldCenter[1],
        zone.rotationY,
      );
      const support = querySupportHeight(
        wx,
        wz,
        zonePlatforms,
        true,
        zone.maxSurfaceY + 0.1,
      );
      if (!support) continue;
      const blockers = blockingSolidsAtPoint(wx, support.y, wz, solids);
      const node: GridNode = {
        key: row * cols + col,
        point: [wx, support.y, wz],
        clear: blockers.length === 0,
      };
      grid[row][col] = node;
      if (node.clear) validGridNodes.push(node);
    }
  }

  // Build adjacency for walk and jump traversal separately inside the zone.
  for (const mode of ["walk", "jump"] as const) {
    const adj = new Map<string, string[]>();
    const link = (a: string, b: string) => {
      const list = adj.get(a) ?? [];
      list.push(b);
      adj.set(a, list);
    };
    const gridId = (key: number) => `g:${key}`;

    // Connect 8-connected grid neighbors.
    const offsets: readonly (readonly [number, number])[] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const current = grid[row][col];
        if (!current?.clear) continue;
        for (const [dc, dr] of offsets) {
          const nr = row + dr;
          const nc = col + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const next = grid[nr][nc];
          if (!next?.clear) continue;
          if (!canStepElevation(current.point[1], next.point[1], 0, mode)) {
            continue;
          }
          if (
            blockingSolidsAlongSegment(current.point, next.point, solids)
              .length > 0
          ) {
            continue;
          }
          link(gridId(current.key), gridId(next.key));
        }
      }
    }

    // Attach every clear anchor to nearby clear grid cells and directly to each
    // other if line-of-sight is clear and elevation is traversable.
    const clearAnchors = anchors.filter(
      (anchor) =>
        !anchorBlockedBy.has(anchor.nodeId) &&
        !anchorUnsupported.has(anchor.nodeId),
    );
    const maxAttachDist = Math.max(0.85, Math.hypot(stepX, stepZ) * 1.45);
    for (const anchor of clearAnchors) {
      for (const cell of validGridNodes) {
        const dist = Math.hypot(
          cell.point[0] - anchor.worldPoint[0],
          cell.point[2] - anchor.worldPoint[2],
        );
        if (dist > maxAttachDist) continue;
        if (
          blockingSolidsAlongSegment(anchor.worldPoint, cell.point, solids)
            .length > 0
        ) {
          continue;
        }
        if (canStepElevation(anchor.worldPoint[1], cell.point[1], 0, mode)) {
          link(anchor.nodeId, gridId(cell.key));
        }
        if (canStepElevation(cell.point[1], anchor.worldPoint[1], 0, mode)) {
          link(gridId(cell.key), anchor.nodeId);
        }
      }
      // Direct short-range connection between anchors (covers very small rooms).
      for (const other of clearAnchors) {
        if (other.nodeId === anchor.nodeId) continue;
        const dist = Math.hypot(
          other.worldPoint[0] - anchor.worldPoint[0],
          other.worldPoint[2] - anchor.worldPoint[2],
        );
        if (dist > 1.2) continue;
        if (
          blockingSolidsAlongSegment(
            anchor.worldPoint,
            other.worldPoint,
            solids,
          ).length > 0
        ) {
          continue;
        }
        if (
          canStepElevation(anchor.worldPoint[1], other.worldPoint[1], 0, mode)
        ) {
          link(anchor.nodeId, other.nodeId);
        }
      }
    }

    // Run BFS from each anchor to find all reachable sibling anchors in this zone.
    for (const source of clearAnchors) {
      const visited = new Set<string>([source.nodeId]);
      const queue: string[] = [source.nodeId];
      while (queue.length > 0) {
        const current = queue.shift()!;
        for (const neighbor of adj.get(current) ?? []) {
          if (visited.has(neighbor)) continue;
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
      for (const target of clearAnchors) {
        if (target.nodeId !== source.nodeId && visited.has(target.nodeId)) {
          addEdge(source.nodeId, target.nodeId, mode);
        }
      }
    }
  }

  return { edges, anchorBlockedBy, anchorUnsupported };
}

/** Verify one directional traversal along a connector against real colliders and physics. */
function verifyConnectorDirection(
  connector: ConnectivityConnectorDescriptor,
  forward: boolean,
  platforms: readonly SupportPlatform[],
  solids: readonly SolidBox[],
): { ok: boolean; blockingEntityIds: string[]; issue?: LevelLayoutIssue } {
  const startLanding = forward ? connector.fromLanding : connector.toLanding;
  const endLanding = forward ? connector.toLanding : connector.fromLanding;
  const startEdge = forward ? connector.fromEdge : connector.toEdge;
  const endEdge = forward ? connector.toEdge : connector.fromEdge;
  const orderedSteps = forward
    ? connector.steps
    : [...connector.steps].reverse();
  const blockers = new Set<string>();

  // Verify both landing points actually sit on a matching walkable floor surface.
  // This catches isolated zone revisions that raised/moved a zone away from an
  // untouched connector without updating the connector!
  const startSupport = querySupportHeight(
    startLanding[0],
    startLanding[2],
    platforms,
    false,
    startLanding[1] + 0.15,
  );
  const endSupport = querySupportHeight(
    endLanding[0],
    endLanding[2],
    platforms,
    false,
    endLanding[1] + 0.15,
  );
  if (
    !startSupport ||
    Math.abs(startSupport.y - startLanding[1]) > 0.15 ||
    !endSupport ||
    Math.abs(endSupport.y - endLanding[1]) > 0.15
  ) {
    return {
      ok: false,
      blockingEntityIds: [...blockers].sort(),
      issue: {
        code: "unreachable-elevation",
        connectorId: connector.connectorId,
        message: `Connector '${connector.connectorId}' no longer meets a matching walkable floor surface at its attached zone(s).`,
        remediation:
          "Update the incident connector to match the zone's current position and elevation.",
      },
    };
  }

  // Check doorway threshold approach clearance on both ends.
  for (const [fromPt, toPt] of [
    [startLanding, startEdge],
    [endEdge, endLanding],
  ] as const) {
    for (const id of blockingSolidsAlongSegment(fromPt, toPt, solids)) {
      blockers.add(id);
    }
  }

  // Check landing-to-edge elevation step.
  if (
    !canStepElevation(
      startLanding[1],
      startEdge[1],
      0,
      connector.traversal,
      false,
    ) ||
    !canStepElevation(endEdge[1], endLanding[1], 0, connector.traversal, false)
  ) {
    return {
      ok: false,
      blockingEntityIds: [...blockers].sort(),
      issue: {
        code: "unreachable-elevation",
        connectorId: connector.connectorId,
        message: `Connector '${connector.connectorId}' cannot step smoothly onto its attached zone floor.`,
        remediation:
          "Align the connector attachment elevation with the zone floor surface or use a stepped connector.",
      },
    };
  }

  if (orderedSteps.length === 0) {
    // Threshold or drop directly between edge points.
    const horizontalGap = Math.hypot(
      endEdge[0] - startEdge[0],
      endEdge[2] - startEdge[2],
    );
    const deltaY = endEdge[1] - startEdge[1];
    for (const id of blockingSolidsAlongSegment(startEdge, endEdge, solids)) {
      blockers.add(id);
    }
    if (blockers.size > 0) {
      return {
        ok: false,
        blockingEntityIds: [...blockers].sort(),
        issue: {
          code: "connector-obstructed",
          connectorId: connector.connectorId,
          entityIds: [...blockers].sort(),
          message: `Connector '${connector.connectorId}' is blocked by solid collider(s): ${[...blockers].sort().join(", ")}.`,
          remediation:
            "Move the blocking object or widen/relocate the doorway and connector corridor.",
        },
      };
    }
    if (connector.kind === "drop") {
      if (!forward) {
        return { ok: false, blockingEntityIds: [] };
      }
      if (deltaY >= -0.01) {
        return {
          ok: false,
          blockingEntityIds: [],
          issue: {
            code: "invalid-drop-direction",
            connectorId: connector.connectorId,
            message: `Drop connector '${connector.connectorId}' must descend from a higher zone to a lower zone.`,
            remediation:
              "Lower the destination zone, raise the source zone, or change the connector kind to 'stairs' or 'walkway'.",
            measured: { deltaY: roundMetric(deltaY) },
          },
        };
      }
      const allowedGap =
        connector.traversal === "walk"
          ? Math.max(0.12, maxSafeWalkDropGap(deltaY))
          : maxSafeJumpGap(deltaY);
      if (horizontalGap > allowedGap + 1e-4) {
        return {
          ok: false,
          blockingEntityIds: [],
          issue: {
            code: "unreachable-gap",
            connectorId: connector.connectorId,
            message: `Drop connector '${connector.connectorId}' horizontal gap (${roundMetric(horizontalGap)} m) exceeds safe landing distance (${roundMetric(allowedGap)} m).`,
            remediation:
              "Bring the zones closer together or add an intermediate landing platform.",
            measured: {
              gap: roundMetric(horizontalGap),
              maxGap: roundMetric(allowedGap),
            },
          },
        };
      }
      return { ok: true, blockingEntityIds: [] };
    }

    if (
      !canStepElevation(
        startEdge[1],
        endEdge[1],
        horizontalGap,
        connector.traversal,
      )
    ) {
      return {
        ok: false,
        blockingEntityIds: [],
        issue: {
          code:
            connector.kind === "threshold"
              ? "disconnected-threshold"
              : "unreachable-gap",
          connectorId: connector.connectorId,
          message: `Connector '${connector.connectorId}' cannot traverse gap ${roundMetric(horizontalGap)} m with elevation delta ${roundMetric(deltaY)} m in '${connector.traversal}' mode.`,
          remediation:
            "Place adjacent zones flush for a threshold, switch to 'stairs'/'stepping-stones', or reduce the elevation gap.",
          measured: {
            gap: roundMetric(horizontalGap),
            deltaY: roundMetric(deltaY),
          },
        },
      };
    }
    return { ok: true, blockingEntityIds: [] };
  }

  // Step through every materialized deck/stair/stepping-stone entity.
  const travelDx = endEdge[0] - startEdge[0];
  const travelDz = endEdge[2] - startEdge[2];
  const travelLen = Math.hypot(travelDx, travelDz);
  const dirX = travelLen > 1e-6 ? travelDx / travelLen : 0;
  const dirZ = travelLen > 1e-6 ? travelDz / travelLen : 0;

  let prevPoint = startEdge;
  let prevHalfLen = 0;
  let prevBounce = false;

  for (let index = 0; index < orderedSteps.length; index += 1) {
    const step = orderedSteps[index];
    if (connector.kind === "stairs") {
      const minTread =
        connector.traversal === "walk"
          ? WALK_STEP_MIN_TREAD
          : JUMP_STEP_MIN_TREAD;
      if (step.length + 1e-4 < minTread) {
        return {
          ok: false,
          blockingEntityIds: [...blockers].sort(),
          issue: {
            code: "steep-connector",
            connectorId: connector.connectorId,
            entityIds: step.entityId ? [step.entityId] : undefined,
            message: `Stair connector '${connector.connectorId}' tread depth (${roundMetric(step.length)} m) is below the ${minTread} m minimum for '${connector.traversal}' traversal.`,
            remediation:
              "Increase the horizontal distance between connected zones or switch to jump traversal.",
            measured: { tread: roundMetric(step.length), minTread },
          },
        };
      }
    }
    // Verify real platform support exists at the materialized step center.
    const stepPlatform = step.entityId
      ? platforms.find((p) => p.id === step.entityId)
      : undefined;
    const stepHeight = stepPlatform
      ? supportSurfaceHeight(
          stepPlatform.matrix,
          PLATFORM_VISUAL_LOCAL_BOUNDS,
          step.worldPoint[0],
          step.worldPoint[2],
        )
      : querySupportHeight(
          step.worldPoint[0],
          step.worldPoint[2],
          platforms,
          true,
          step.worldPoint[1] + 0.08,
        )?.y;
    if (
      stepHeight === undefined ||
      Math.abs(stepHeight - step.worldPoint[1]) > 0.12
    ) {
      return {
        ok: false,
        blockingEntityIds: [...blockers].sort(),
        issue: {
          code: "incompatible-collider",
          connectorId: connector.connectorId,
          entityIds: step.entityId ? [step.entityId] : undefined,
          message: `Connector '${connector.connectorId}' step ${index} has no matching walkable platform collider at its top surface.`,
          remediation:
            "Ensure every connector deck/step uses a ready walkable platform collider.",
        },
      };
    }

    const halfLen = step.length / 2;
    const centerDist = Math.hypot(
      step.worldPoint[0] - prevPoint[0],
      step.worldPoint[2] - prevPoint[2],
    );
    const edgeGap = Math.max(0, centerDist - prevHalfLen - halfLen);
    const deltaY = step.worldPoint[1] - prevPoint[1];

    // Check swept corridor clearance across the step and across the hop.
    const stepEntry: [number, number, number] = [
      step.worldPoint[0] - dirX * Math.max(0, halfLen - 0.05),
      step.worldPoint[1],
      step.worldPoint[2] - dirZ * Math.max(0, halfLen - 0.05),
    ];
    const stepExit: [number, number, number] = [
      step.worldPoint[0] + dirX * Math.max(0, halfLen - 0.05),
      step.worldPoint[1],
      step.worldPoint[2] + dirZ * Math.max(0, halfLen - 0.05),
    ];
    for (const id of blockingSolidsAlongSegment(prevPoint, stepEntry, solids)) {
      blockers.add(id);
    }
    for (const id of blockingSolidsAlongSegment(stepEntry, stepExit, solids)) {
      blockers.add(id);
    }

    if (
      !canStepElevation(
        prevPoint[1],
        step.worldPoint[1],
        edgeGap,
        connector.traversal,
        prevBounce,
      )
    ) {
      const maxRise =
        connector.traversal === "walk"
          ? WALK_STEP_UP_MAX
          : prevBounce
            ? BOUNCE_STEP_UP_MAX
            : JUMP_STEP_UP_MAX;
      const maxGap =
        connector.traversal === "walk"
          ? 0.12
          : prevBounce
            ? maxSafeBounceGap(deltaY)
            : maxSafeJumpGap(deltaY);
      const isRiseIssue = deltaY > maxRise + 1e-4;
      return {
        ok: false,
        blockingEntityIds: [...blockers].sort(),
        issue: {
          code: isRiseIssue ? "unreachable-elevation" : "unreachable-gap",
          connectorId: connector.connectorId,
          entityIds: step.entityId ? [step.entityId] : undefined,
          message: isRiseIssue
            ? `Connector '${connector.connectorId}' hop ${index} rises ${roundMetric(deltaY)} m, exceeding the ${roundMetric(maxRise)} m '${connector.traversal}' limit.`
            : `Connector '${connector.connectorId}' hop ${index} gap (${roundMetric(edgeGap)} m) exceeds the ${roundMetric(maxGap)} m limit for deltaY ${roundMetric(deltaY)} m.`,
          remediation: isRiseIssue
            ? "Add more steps, reduce the zone elevation difference, or enable jump/bounce traversal."
            : "Add more stepping stones, widen pad lengths, or shorten the span between zones.",
          measured: {
            deltaY: roundMetric(deltaY),
            gap: roundMetric(edgeGap),
            maxRise: roundMetric(maxRise),
            maxGap: roundMetric(maxGap),
          },
        },
      };
    }

    prevPoint = step.worldPoint;
    prevHalfLen = halfLen;
    prevBounce = Boolean(step.bounce);
  }

  // Final hop from last step onto destination edge.
  const finalCenterDist = Math.hypot(
    endEdge[0] - prevPoint[0],
    endEdge[2] - prevPoint[2],
  );
  const finalGap = Math.max(0, finalCenterDist - prevHalfLen);
  const finalDeltaY = endEdge[1] - prevPoint[1];
  for (const id of blockingSolidsAlongSegment(prevPoint, endEdge, solids)) {
    blockers.add(id);
  }
  if (blockers.size > 0) {
    return {
      ok: false,
      blockingEntityIds: [...blockers].sort(),
      issue: {
        code: "connector-obstructed",
        connectorId: connector.connectorId,
        entityIds: [...blockers].sort(),
        message: `Connector '${connector.connectorId}' corridor is blocked by solid collider(s): ${[...blockers].sort().join(", ")}.`,
        remediation:
          "Clear solid walls, dressing props, or authored obstacles out of the connector path.",
      },
    };
  }
  if (
    !canStepElevation(
      prevPoint[1],
      endEdge[1],
      finalGap,
      connector.traversal,
      prevBounce,
    )
  ) {
    return {
      ok: false,
      blockingEntityIds: [],
      issue: {
        code:
          finalDeltaY >
          (connector.traversal === "walk"
            ? WALK_STEP_UP_MAX
            : prevBounce
              ? BOUNCE_STEP_UP_MAX
              : JUMP_STEP_UP_MAX) +
            1e-4
            ? "unreachable-elevation"
            : "unreachable-gap",
        connectorId: connector.connectorId,
        message: `Connector '${connector.connectorId}' final landing onto destination zone exceeds '${connector.traversal}' limits (gap ${roundMetric(finalGap)} m, deltaY ${roundMetric(finalDeltaY)} m).`,
        remediation:
          "Add steps or stepping stones, or move the connected zones closer together.",
        measured: {
          gap: roundMetric(finalGap),
          deltaY: roundMetric(finalDeltaY),
        },
      },
    };
  }

  return { ok: true, blockingEntityIds: [] };
}

function findShortestNodePath(
  startNode: string,
  targetNode: string,
  graph: ReadonlyMap<string, readonly NavEdge[]>,
  allowedMode: LevelTraversalMode,
): { found: boolean; nodes: string[]; connectors: string[] } {
  if (startNode === targetNode) {
    return { found: true, nodes: [startNode], connectors: [] };
  }
  const visited = new Set<string>([startNode]);
  const parent = new Map<string, { prev: string; connectorId?: string }>();
  const queue: string[] = [startNode];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of graph.get(current) ?? []) {
      if (allowedMode === "walk" && edge.mode !== "walk") continue;
      if (visited.has(edge.to)) continue;
      visited.add(edge.to);
      parent.set(edge.to, { prev: current, connectorId: edge.connectorId });
      if (edge.to === targetNode) {
        const nodes: string[] = [];
        const connectors: string[] = [];
        let cursor: string | undefined = targetNode;
        while (cursor !== undefined) {
          nodes.push(cursor);
          const step = parent.get(cursor);
          if (step?.connectorId) connectors.push(step.connectorId);
          cursor = step?.prev;
        }
        nodes.reverse();
        connectors.reverse();
        return { found: true, nodes, connectors };
      }
      queue.push(edge.to);
    }
  }
  return { found: false, nodes: [], connectors: [] };
}

/**
 * Run real materialized-scene connectivity, collider clearance, and route
 * playability checks over a candidate Orbsie scene graph.
 */
export function verifyMaterializedLevelConnectivity(
  input: MaterializedLevelConnectivityInput,
): LevelConnectivityReport {
  const issues: LevelLayoutIssue[] = [];
  let scene: ResolvedScene;
  try {
    scene = resolveSceneTransforms({
      groups: input.groups,
      entities: input.entities,
    });
  } catch (error) {
    const issue: LevelLayoutIssue = {
      code: "scene-graph-invalid",
      message:
        error instanceof Error
          ? error.message
          : "Materialized level failed scene-graph transform resolution.",
      remediation:
        "Ensure all level groups and entities have unique IDs, valid parent links, and finite transforms.",
    };
    return {
      ok: false,
      reachableZones: [],
      unreachableZones: input.zones.map((zone) => zone.zoneId),
      zones: {},
      connectors: {},
      routes: [],
      endpoints: {},
      issues: [issue],
    };
  }

  // Reject any walkable platform entity mistakenly marked solid (causes horizontal ejection).
  for (const entity of input.entities) {
    if (isGameplayPlatform(entity) && entity.behavior?.type === "solid") {
      issues.push({
        code: "incompatible-collider",
        entityIds: [entity.id],
        message: `Platform entity '${entity.id}' cannot use solid behavior because gameplay ejects standing players from solid boxes.`,
        remediation:
          "Use behavior 'static' (or 'bounce'/'move') on walkable platforms.",
      });
    }
  }

  const solids = collectSolids(input.entities, scene);
  const platforms = collectPlatforms(input.entities, scene);
  const platformsById = new Map(
    platforms.map((platform) => [platform.id, platform]),
  );

  const graph = new Map<string, NavEdge[]>();
  const addGraphEdge = (
    from: string,
    to: string,
    mode: LevelTraversalMode,
    connectorId?: string,
  ) => {
    const list = graph.get(from) ?? [];
    list.push({ to, mode, connectorId });
    graph.set(from, list);
  };

  const nodeZone = new Map<string, string>();
  const zoneAnchorNodes = new Map<string, ZoneNavAnchor[]>();
  for (const zone of input.zones) {
    zoneAnchorNodes.set(zone.zoneId, []);
  }

  const endpointNodeId = (endpointId: string) => `ep:${endpointId}`;
  const connectorFromNodeId = (connectorId: string) =>
    `conn:${connectorId}:from`;
  const connectorToNodeId = (connectorId: string) => `conn:${connectorId}:to`;
  const zoneCenterNodeId = (zoneId: string) => `zone:${zoneId}:center`;

  for (const endpoint of input.endpoints) {
    const nodeId = endpointNodeId(endpoint.id);
    nodeZone.set(nodeId, endpoint.zoneId);
    zoneAnchorNodes.get(endpoint.zoneId)?.push({
      nodeId,
      worldPoint: endpoint.worldPosition,
    });
  }

  for (const connector of input.connectors) {
    const fromId = connectorFromNodeId(connector.connectorId);
    const toId = connectorToNodeId(connector.connectorId);
    nodeZone.set(fromId, connector.fromZoneId);
    nodeZone.set(toId, connector.toZoneId);
    zoneAnchorNodes.get(connector.fromZoneId)?.push({
      nodeId: fromId,
      worldPoint: connector.fromLanding,
    });
    zoneAnchorNodes.get(connector.toZoneId)?.push({
      nodeId: toId,
      worldPoint: connector.toLanding,
    });
  }

  // Ensure every zone has at least one interior reference anchor even if it has
  // no explicit endpoints (e.g. a transitional hub room).
  for (const zone of input.zones) {
    const list = zoneAnchorNodes.get(zone.zoneId)!;
    const zonePlatforms = zone.floorEntityIds
      .map((id) => platformsById.get(id))
      .filter(
        (platform): platform is SupportPlatform => platform !== undefined,
      );
    const centerSupport = querySupportHeight(
      zone.worldCenter[0],
      zone.worldCenter[1],
      zonePlatforms,
      false,
      zone.maxSurfaceY + 0.1,
    );
    const centerId = zoneCenterNodeId(zone.zoneId);
    nodeZone.set(centerId, zone.zoneId);
    list.push({
      nodeId: centerId,
      worldPoint: [
        zone.worldCenter[0],
        centerSupport?.y ?? zone.minSurfaceY,
        zone.worldCenter[1],
      ],
    });
  }

  // Build collider-aware intra-zone connectivity for every zone.
  const endpointReports: Record<string, LevelEndpointReport> = {};
  const zoneWorldBounds = new Map<string, WorldBounds>();
  const zoneIntraBlockers = new Map<string, Set<string>>();

  for (const zone of input.zones) {
    const zonePlatforms = zone.floorEntityIds
      .map((id) => platformsById.get(id))
      .filter(
        (platform): platform is SupportPlatform => platform !== undefined,
      );

    if (zonePlatforms.length === 0) {
      issues.push({
        code: "incompatible-collider",
        zoneId: zone.zoneId,
        message: `Zone '${zone.zoneId}' has no walkable platform collider entities.`,
        remediation:
          "Ensure every zone materializes at least one ready walkable floor platform.",
      });
    }

    // Compute world bounds from materialized floor platforms.
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (const platform of zonePlatforms) {
      minX = Math.min(minX, platform.worldVisualBounds.min[0]);
      minY = Math.min(minY, platform.worldVisualBounds.min[1]);
      minZ = Math.min(minZ, platform.worldVisualBounds.min[2]);
      maxX = Math.max(maxX, platform.worldVisualBounds.max[0]);
      maxY = Math.max(maxY, platform.worldVisualBounds.max[1]);
      maxZ = Math.max(maxZ, platform.worldVisualBounds.max[2]);
    }
    if (!Number.isFinite(minX)) {
      minX = zone.worldCenter[0] - zone.width / 2;
      maxX = zone.worldCenter[0] + zone.width / 2;
      minZ = zone.worldCenter[1] - zone.depth / 2;
      maxZ = zone.worldCenter[1] + zone.depth / 2;
      minY = zone.minSurfaceY;
      maxY = zone.maxSurfaceY;
    }
    zoneWorldBounds.set(zone.zoneId, {
      min: [roundMetric(minX), roundMetric(minY), roundMetric(minZ)],
      max: [roundMetric(maxX), roundMetric(maxY), roundMetric(maxZ)],
    });

    const anchors = zoneAnchorNodes.get(zone.zoneId) ?? [];
    const intra = buildIntraZoneNavEdges(zone, anchors, zonePlatforms, solids);
    const blockersForZone = new Set<string>();
    for (const [nodeId, edgeList] of intra.edges) {
      for (const edge of edgeList) {
        addGraphEdge(nodeId, edge.to, edge.mode);
      }
    }
    for (const [nodeId, blockerIds] of intra.anchorBlockedBy) {
      for (const id of blockerIds) blockersForZone.add(id);
      if (nodeId.startsWith("ep:")) {
        const epId = nodeId.slice(3);
        issues.push({
          code: "blocked-endpoint",
          zoneId: zone.zoneId,
          endpointId: epId,
          entityIds: blockerIds,
          message: `Route endpoint '${epId}' in zone '${zone.zoneId}' is obstructed by solid collider(s): ${blockerIds.join(", ")}.`,
          remediation:
            "Move the endpoint offset away from walls/obstacles or relocate the blocking solid entity.",
        });
      } else if (nodeId.startsWith("conn:")) {
        const connectorId = nodeId.split(":")[1];
        issues.push({
          code: "blocked-doorway",
          zoneId: zone.zoneId,
          connectorId,
          entityIds: blockerIds,
          message: `Doorway landing for connector '${connectorId}' in zone '${zone.zoneId}' is blocked by solid collider(s): ${blockerIds.join(", ")}.`,
          remediation:
            "Remove or move solid obstacles near the doorway landing pad.",
        });
      }
    }
    for (const nodeId of intra.anchorUnsupported) {
      if (nodeId.startsWith("ep:")) {
        const epId = nodeId.slice(3);
        issues.push({
          code: "endpoint-out-of-bounds",
          zoneId: zone.zoneId,
          endpointId: epId,
          message: `Route endpoint '${epId}' in zone '${zone.zoneId}' does not rest on a walkable platform surface.`,
          remediation:
            "Place the endpoint within the zone's walkable floor footprint.",
        });
      }
    }
    zoneIntraBlockers.set(zone.zoneId, blockersForZone);
  }

  for (const endpoint of input.endpoints) {
    const nodeId = endpointNodeId(endpoint.id);
    const blocked = issues.some(
      (issue) =>
        (issue.code === "blocked-endpoint" ||
          issue.code === "endpoint-out-of-bounds") &&
        issue.endpointId === endpoint.id,
    );
    endpointReports[endpoint.id] = {
      id: endpoint.id,
      zoneId: endpoint.zoneId,
      role: endpoint.role,
      worldPosition: endpoint.worldPosition,
      playerSpawn: endpoint.playerSpawn,
      clear: !blocked && nodeZone.has(nodeId),
    };
  }

  // Check that every connector actually lands on clear, supported anchors before adding edges.
  const connectorReports: Record<string, LevelConnectorReport> = {};
  for (const connector of input.connectors) {
    const forward = verifyConnectorDirection(
      connector,
      true,
      platforms,
      solids,
    );
    const reverse = connector.bidirectional
      ? verifyConnectorDirection(connector, false, platforms, solids)
      : { ok: false, blockingEntityIds: [] as string[], issue: undefined };

    if (!forward.ok && forward.issue) {
      issues.push(
        input.isRevision && forward.issue.code === "unreachable-elevation"
          ? { ...forward.issue, code: "route-broken-by-revision" }
          : forward.issue,
      );
    }
    if (connector.bidirectional && !reverse.ok && reverse.issue) {
      issues.push(
        input.isRevision && reverse.issue.code === "unreachable-elevation"
          ? { ...reverse.issue, code: "route-broken-by-revision" }
          : reverse.issue,
      );
    }

    const fromId = connectorFromNodeId(connector.connectorId);
    const toId = connectorToNodeId(connector.connectorId);
    if (forward.ok) {
      addGraphEdge(fromId, toId, connector.traversal, connector.connectorId);
    }
    if (connector.bidirectional && reverse.ok) {
      addGraphEdge(toId, fromId, connector.traversal, connector.connectorId);
    }

    const combinedBlockers = [
      ...new Set([...forward.blockingEntityIds, ...reverse.blockingEntityIds]),
    ].sort();
    connectorReports[connector.connectorId] = {
      connectorId: connector.connectorId,
      fromZoneId: connector.fromZoneId,
      toZoneId: connector.toZoneId,
      forwardTraversable: forward.ok,
      reverseTraversable: connector.bidirectional ? reverse.ok : false,
      mode: connector.traversal,
      blockingEntityIds: combinedBlockers,
    };
  }

  // Determine the starting anchor for global zone reachability.
  const spawnEndpoint = input.endpoints.find((ep) => ep.role === "spawn");
  const primaryRouteStart = input.routes[0]?.fromEndpointId;
  const startNode =
    (spawnEndpoint ? endpointNodeId(spawnEndpoint.id) : undefined) ??
    (primaryRouteStart ? endpointNodeId(primaryRouteStart) : undefined) ??
    (input.zones[0] ? zoneCenterNodeId(input.zones[0].zoneId) : undefined);

  const reachableZoneSet = new Set<string>();
  const reachableNodes = new Set<string>();
  if (startNode) {
    const queue: string[] = [startNode];
    reachableNodes.add(startNode);
    const startZone = nodeZone.get(startNode);
    if (startZone) reachableZoneSet.add(startZone);

    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const edge of graph.get(current) ?? []) {
        if (reachableNodes.has(edge.to)) continue;
        reachableNodes.add(edge.to);
        const z = nodeZone.get(edge.to);
        if (z) reachableZoneSet.add(z);
        queue.push(edge.to);
      }
    }
  }

  const reachableZones: string[] = [];
  const unreachableZones: string[] = [];
  const zoneReports: Record<string, LevelZoneReport> = {};

  for (const zone of input.zones) {
    const isReachable = reachableZoneSet.has(zone.zoneId);
    if (isReachable) reachableZones.push(zone.zoneId);
    else unreachableZones.push(zone.zoneId);
    zoneReports[zone.zoneId] = {
      zoneId: zone.zoneId,
      groupId: zone.groupId,
      reachable: isReachable,
      surfaceYRange: [
        roundMetric(zone.minSurfaceY),
        roundMetric(zone.maxSurfaceY),
      ],
      floorEntityIds: zone.floorEntityIds,
      worldBounds: zoneWorldBounds.get(zone.zoneId)!,
    };
  }

  if (unreachableZones.length > 0) {
    issues.push({
      code: input.isRevision ? "route-broken-by-revision" : "disconnected-zone",
      zoneId: unreachableZones[0],
      message: `Zone(s) unreachable from level start: ${unreachableZones.join(", ")}.`,
      remediation:
        "Add a traversable connector (walkway, bridge, stairs, stepping-stones, or threshold) and ensure doorways and room interiors are clear of solid blockers.",
    });
  }

  // Check for softlock dead-end zones entered only via one-way drops.
  const goalEndpointIds = input.endpoints
    .filter((ep) => ep.role === "goal" || ep.role === "portal")
    .map((ep) => ep.id);
  const goalZoneIds = new Set(
    input.endpoints
      .filter((ep) => ep.role === "goal" || ep.role === "portal")
      .map((ep) => ep.zoneId),
  );
  if (input.zones.length > 1 && startNode) {
    for (const zone of input.zones) {
      if (zone.allowDeadEnd || !reachableZoneSet.has(zone.zoneId)) continue;
      if (goalZoneIds.has(zone.zoneId)) continue;
      // Check if any anchor in this zone can reach either the start node or a goal endpoint.
      const zoneNodes = (zoneAnchorNodes.get(zone.zoneId) ?? [])
        .map((a) => a.nodeId)
        .filter((id) => reachableNodes.has(id));
      const targets =
        goalEndpointIds.length > 0
          ? goalEndpointIds.map(endpointNodeId)
          : [startNode];
      const canEscape = zoneNodes.some((node) =>
        targets.some(
          (target) => findShortestNodePath(node, target, graph, "jump").found,
        ),
      );
      if (!canEscape) {
        issues.push({
          code: "softlock-zone",
          zoneId: zone.zoneId,
          message: `Zone '${zone.zoneId}' is a one-way softlock with no traversable exit toward the goal or start.`,
          remediation:
            "Add a return connector out of this zone, place a goal/portal inside it, or set allowDeadEnd: true.",
        });
      }
    }
  }

  // Verify every explicit route plus implicit spawn -> goal/checkpoint/portal routes.
  const effectiveRoutes: ConnectivityRouteDescriptor[] = [...input.routes];
  if (effectiveRoutes.length === 0 && spawnEndpoint) {
    for (const endpoint of input.endpoints) {
      if (
        endpoint.id === spawnEndpoint.id ||
        (endpoint.role !== "goal" &&
          endpoint.role !== "portal" &&
          endpoint.role !== "checkpoint")
      ) {
        continue;
      }
      effectiveRoutes.push({
        id: `auto-${spawnEndpoint.id}-to-${endpoint.id}`,
        fromEndpointId: spawnEndpoint.id,
        toEndpointId: endpoint.id,
        waypointEndpointIds: [],
        mode: "jump",
        requireReturn: false,
      });
    }
  }

  const routeReports: LevelRouteReport[] = [];
  for (const route of effectiveRoutes) {
    const legEndpoints = [
      route.fromEndpointId,
      ...route.waypointEndpointIds,
      route.toEndpointId,
    ];
    let reachable = true;
    const traversedZones: string[] = [];
    const traversedConnectors: string[] = [];
    const blockingIds = new Set<string>();
    let failedLeg: readonly [string, string] | undefined;

    for (let legIndex = 0; legIndex < legEndpoints.length - 1; legIndex += 1) {
      const fromEp = legEndpoints[legIndex];
      const toEp = legEndpoints[legIndex + 1];
      const path = findShortestNodePath(
        endpointNodeId(fromEp),
        endpointNodeId(toEp),
        graph,
        route.mode,
      );
      if (!path.found) {
        reachable = false;
        failedLeg = [fromEp, toEp];
        // Collect any known blockers from involved zones/connectors.
        const fromZone = nodeZone.get(endpointNodeId(fromEp));
        const toZone = nodeZone.get(endpointNodeId(toEp));
        for (const z of [fromZone, toZone]) {
          if (!z) continue;
          for (const id of zoneIntraBlockers.get(z) ?? []) blockingIds.add(id);
        }
        for (const conn of Object.values(connectorReports)) {
          for (const id of conn.blockingEntityIds) blockingIds.add(id);
        }
        break;
      }
      for (const node of path.nodes) {
        const z = nodeZone.get(node);
        if (z && traversedZones.at(-1) !== z) traversedZones.push(z);
      }
      for (const connId of path.connectors) {
        if (traversedConnectors.at(-1) !== connId) {
          traversedConnectors.push(connId);
        }
      }
    }

    let returnReachable: boolean | undefined;
    if (route.requireReturn) {
      const returnPath = findShortestNodePath(
        endpointNodeId(route.toEndpointId),
        endpointNodeId(route.fromEndpointId),
        graph,
        route.mode,
      );
      returnReachable = returnPath.found;
      if (!returnPath.found) {
        reachable = false;
        failedLeg ??= [route.toEndpointId, route.fromEndpointId];
      }
    }

    if (!reachable) {
      // Check if switching from walk -> jump would make it pass for a sharper remediation message.
      const jumpFallbackPossible =
        route.mode === "walk" &&
        failedLeg !== undefined &&
        findShortestNodePath(
          endpointNodeId(failedLeg[0]),
          endpointNodeId(failedLeg[1]),
          graph,
          "jump",
        ).found;
      issues.push({
        code: input.isRevision
          ? "route-broken-by-revision"
          : "unreachable-route",
        routeId: route.id,
        entityIds: blockingIds.size > 0 ? [...blockingIds].sort() : undefined,
        message: `Route '${route.id}' (${route.mode}) cannot traverse from '${failedLeg?.[0] ?? route.fromEndpointId}' to '${failedLeg?.[1] ?? route.toEndpointId}'.`,
        remediation: jumpFallbackPossible
          ? "A jump-only step or connector lies on this walk-only route. Switch those connectors/terraces to 'walk' steps or allow 'jump' on the route."
          : "Ensure connected walkable surfaces link every waypoint on the route without solid obstructions.",
      });
    }

    routeReports.push({
      id: route.id,
      fromEndpointId: route.fromEndpointId,
      toEndpointId: route.toEndpointId,
      mode: route.mode,
      reachable,
      ...(returnReachable === undefined ? {} : { returnReachable }),
      traversedZones,
      traversedConnectors,
      blockingEntityIds: [...blockingIds].sort(),
    });
  }

  return {
    ok: issues.length === 0,
    reachableZones,
    unreachableZones,
    zones: zoneReports,
    connectors: connectorReports,
    routes: routeReports,
    endpoints: endpointReports,
    issues,
  };
}

/** Check if an angle in radians is orthogonal (within tolerance of a multiple of pi/2). */
export function isOrthogonalYaw(rotationY: number, tolerance = 1e-6): boolean {
  if (!Number.isFinite(rotationY)) return false;
  const quarterTurns = rotationY / (Math.PI / 2);
  return Math.abs(quarterTurns - Math.round(quarterTurns)) <= tolerance;
}

export { localToWorldXZ, worldToLocalXZ };
