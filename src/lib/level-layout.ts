import { keepAttachedSurfaceDecals } from "./surface-decals";
import { z } from "zod";
import { assetRequestPolicySchema } from "./asset-policy";
import {
  GAME_PROGRAM_LIMITS,
  collectGameProgramEntityIds,
} from "./game-program";
import { isGameplayPlatform } from "./gameplay";
import { supportSurfaceHeight } from "./scene-support";
import {
  LEVEL_PHYSICS,
  LevelLayoutError,
  isOrthogonalYaw,
  levelLayoutErrorCodes,
  localToWorldXZ,
  maxSafeBounceGap,
  maxSafeJumpGap,
  maxSafeWalkDropGap,
  verifyMaterializedLevelConnectivity,
  worldToLocalXZ,
  type ConnectivityConnectorDescriptor,
  type ConnectivityConnectorStep,
  type ConnectivityEndpointDescriptor,
  type ConnectivityRouteDescriptor,
  type ConnectivityZoneDescriptor,
  type LevelConnectivityReport,
  type LevelEndpointReport,
  type LevelEndpointRole,
  type LevelLayoutErrorCode,
  type LevelLayoutIssue,
  type LevelRouteReport,
  type LevelTraversalMode,
  type LevelZoneReport,
} from "./level-connectivity";
import type { Entity, Group, Project } from "./protocol";
import {
  MAX_SCENE_ENTITIES,
  MAX_SCENE_GROUPS,
  resolveSceneTransforms,
  transformBounds,
} from "./scene-transform";
import { layoutSurfaceAssignmentSchema } from "./surface-materials";

export {
  LEVEL_PHYSICS,
  LevelLayoutError,
  levelLayoutErrorCodes,
  verifyMaterializedLevelConnectivity,
  type LevelConnectivityReport,
  type LevelEndpointReport,
  type LevelEndpointRole,
  type LevelLayoutErrorCode,
  type LevelLayoutIssue,
  type LevelRouteReport,
  type LevelTraversalMode,
  type LevelZoneReport,
};

const MAX_GROUP_ANCHORS = 16;

export const LEVEL_LAYOUT_LIMITS = Object.freeze({
  maxLevelIdLength: 24,
  maxSlugLength: 20,
  maxZones: 16,
  maxConnectors: 24,
  maxIncidentConnectorsPerZone: 8,
  maxRoutes: 16,
  maxWaypointsPerRoute: 8,
  maxEndpointsPerZone: 6,
  maxDressingPerZone: 12,
  maxTerraceSteps: 12,
  maxConnectorSteps: 28,
  maxSteppingStones: 12,
  minZoneExtent: 1.2,
  maxZoneExtent: 48,
  minWallHeight: 0.5,
  maxWallHeight: 16,
  minWallThickness: 0.2,
  maxWallThickness: 2,
  minFloorThickness: 0.04,
  maxFloorThickness: 16,
  maxElevationDelta: 24,
  maxZoneOffsetFromOrigin: 500,
  maxConnectorSpan: 80,
  minCorridorWidth: LEVEL_PHYSICS.minCorridorWidth,
  maxCorridorWidth: 16,
  minInteriorDimension: 1,
});

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const labelSchema = z.string().max(100).regex(/\S/, "Label cannot be blank.");
const worldCoordSchema = z
  .number()
  .finite()
  .min(-GAME_PROGRAM_LIMITS.maxNumericValue)
  .max(GAME_PROGRAM_LIMITS.maxNumericValue);
const localOffsetCoordSchema = z
  .number()
  .finite()
  .min(-LEVEL_LAYOUT_LIMITS.maxZoneOffsetFromOrigin)
  .max(LEVEL_LAYOUT_LIMITS.maxZoneOffsetFromOrigin);

const levelIdSchema = z
  .string()
  .min(1)
  .max(LEVEL_LAYOUT_LIMITS.maxLevelIdLength)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
  .refine((id) => !id.includes("--"), "Level ID cannot contain '--'.");

const slugIdSchema = z
  .string()
  .min(1)
  .max(LEVEL_LAYOUT_LIMITS.maxSlugLength)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
  .refine((id) => !id.includes("--"), "Identifier cannot contain '--'.");

export const levelZoneEdgeSchema = z.enum(["north", "south", "east", "west"]);
export type LevelZoneEdge = z.infer<typeof levelZoneEdgeSchema>;

export const levelTraversalModeSchema = z.enum(["walk", "jump"]);

export const levelEndpointRoleSchema = z.enum([
  "spawn",
  "goal",
  "checkpoint",
  "waypoint",
  "portal",
]);

export const levelDressingKindSchema = z.enum([
  "tree",
  "rock",
  "crystal",
  "flower",
  "mushroom",
  "arch",
  "pillar",
  "crate",
  "lamp",
  "bush",
  "boulder",
]);
export type LevelDressingKind = z.infer<typeof levelDressingKindSchema>;

const flatFloorSchema = z
  .object({
    kind: z.literal("flat"),
    color: hexColorSchema.optional(),
    thickness: z
      .number()
      .finite()
      .min(LEVEL_LAYOUT_LIMITS.minFloorThickness)
      .max(LEVEL_LAYOUT_LIMITS.maxFloorThickness)
      .optional(),
    surface: layoutSurfaceAssignmentSchema.optional(),
  })
  .strict();

const steppedFloorSchema = z
  .object({
    kind: z.literal("stepped"),
    direction: z.enum(["+x", "-x", "+z", "-z", "radial"]),
    topElevation: z.number().finite().min(-64).max(128),
    steps: z
      .number()
      .int()
      .min(2)
      .max(LEVEL_LAYOUT_LIMITS.maxTerraceSteps)
      .optional(),
    traversal: levelTraversalModeSchema.default("jump"),
    color: hexColorSchema.optional(),
    accentColor: hexColorSchema.optional(),
    thickness: z
      .number()
      .finite()
      .min(LEVEL_LAYOUT_LIMITS.minFloorThickness)
      .max(LEVEL_LAYOUT_LIMITS.maxFloorThickness)
      .optional(),
    surface: layoutSurfaceAssignmentSchema.optional(),
  })
  .strict();

export const levelZoneFloorSchema = z.discriminatedUnion("kind", [
  flatFloorSchema,
  steppedFloorSchema,
]);
export type LevelZoneFloorSpec = z.infer<typeof levelZoneFloorSchema>;

const wallOpeningSchema = z
  .object({
    side: levelZoneEdgeSchema,
    offset: z.number().finite().min(-24).max(24).default(0),
    width: z
      .number()
      .finite()
      .min(LEVEL_LAYOUT_LIMITS.minCorridorWidth)
      .max(LEVEL_LAYOUT_LIMITS.maxCorridorWidth),
  })
  .strict();

export const levelZoneWallsSchema = z
  .object({
    sides: z
      .array(levelZoneEdgeSchema)
      .min(1)
      .max(4)
      .refine(
        (sides) => new Set(sides).size === sides.length,
        "Wall sides must be unique.",
      ),
    height: z
      .number()
      .finite()
      .min(LEVEL_LAYOUT_LIMITS.minWallHeight)
      .max(LEVEL_LAYOUT_LIMITS.maxWallHeight)
      .default(2.4),
    thickness: z
      .number()
      .finite()
      .min(LEVEL_LAYOUT_LIMITS.minWallThickness)
      .max(LEVEL_LAYOUT_LIMITS.maxWallThickness)
      .default(0.4),
    color: hexColorSchema.default("#8d96a6"),
    surface: layoutSurfaceAssignmentSchema.optional(),
    collider: z.enum(["solid", "decorative"]).default("solid"),
    lintels: z.boolean().default(true),
    openings: z.array(wallOpeningSchema).max(8).optional(),
  })
  .strict();
export type LevelZoneWallsSpec = z.infer<typeof levelZoneWallsSchema>;

export const levelZoneEndpointSchema = z
  .object({
    id: slugIdSchema,
    role: levelEndpointRoleSchema,
    offset: z
      .tuple([
        z.number().finite().min(-24).max(24),
        z.number().finite().min(-24).max(24),
      ])
      .default([0, 0]),
    marker: z.enum(["none", "pad", "beacon"]).default("none"),
    color: hexColorSchema.optional(),
  })
  .strict();
export type LevelZoneEndpointSpec = z.infer<typeof levelZoneEndpointSchema>;

export const levelZoneDressingSchema = z
  .object({
    seed: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
    density: z.enum(["none", "sparse", "medium", "rich"]).default("sparse"),
    count: z
      .number()
      .int()
      .min(0)
      .max(LEVEL_LAYOUT_LIMITS.maxDressingPerZone)
      .optional(),
    placement: z
      .enum(["perimeter", "corners", "scattered"])
      .default("perimeter"),
    kinds: z.array(levelDressingKindSchema).min(1).max(8).optional(),
    palette: z.array(hexColorSchema).min(1).max(6).optional(),
    scaleRange: z
      .tuple([
        z.number().finite().min(0.3).max(3),
        z.number().finite().min(0.3).max(3),
      ])
      .refine(([min, max]) => min <= max, "scaleRange min must not exceed max.")
      .optional(),
    solid: z.boolean().default(false),
  })
  .strict();
export type LevelZoneDressingSpec = z.infer<typeof levelZoneDressingSchema>;

export const levelZoneSpecSchema = z
  .object({
    id: slugIdSchema,
    label: labelSchema,
    center: z.tuple([localOffsetCoordSchema, localOffsetCoordSchema]),
    elevation: z.number().finite().min(-64).max(128).default(0),
    size: z.tuple([
      z
        .number()
        .finite()
        .min(LEVEL_LAYOUT_LIMITS.minZoneExtent)
        .max(LEVEL_LAYOUT_LIMITS.maxZoneExtent),
      z
        .number()
        .finite()
        .min(LEVEL_LAYOUT_LIMITS.minZoneExtent)
        .max(LEVEL_LAYOUT_LIMITS.maxZoneExtent),
    ]),
    rotationY: z
      .number()
      .finite()
      .min(-Math.PI * 2)
      .max(Math.PI * 2)
      .default(0),
    floor: levelZoneFloorSchema.optional(),
    walls: levelZoneWallsSchema.optional(),
    endpoints: z
      .array(levelZoneEndpointSchema)
      .max(LEVEL_LAYOUT_LIMITS.maxEndpointsPerZone)
      .optional(),
    dressing: levelZoneDressingSchema.optional(),
    allowDeadEnd: z.boolean().optional(),
  })
  .strict();
export type LevelZoneSpec = z.infer<typeof levelZoneSpecSchema>;

export const levelConnectorAttachmentSchema = z
  .object({
    zoneId: slugIdSchema,
    edge: z.enum(["north", "south", "east", "west", "auto"]).default("auto"),
    offset: z.number().finite().min(-24).max(24).default(0),
  })
  .strict();
export type LevelConnectorAttachment = z.infer<
  typeof levelConnectorAttachmentSchema
>;

export const levelConnectorSpecSchema = z
  .object({
    id: slugIdSchema,
    label: labelSchema.optional(),
    from: levelConnectorAttachmentSchema,
    to: levelConnectorAttachmentSchema,
    kind: z.enum([
      "walkway",
      "bridge",
      "stairs",
      "stepping-stones",
      "drop",
      "threshold",
    ]),
    width: z
      .number()
      .finite()
      .min(LEVEL_LAYOUT_LIMITS.minCorridorWidth)
      .max(LEVEL_LAYOUT_LIMITS.maxCorridorWidth)
      .default(2.2),
    traversal: levelTraversalModeSchema.optional(),
    bidirectional: z.boolean().optional(),
    stepCount: z
      .number()
      .int()
      .min(1)
      .max(LEVEL_LAYOUT_LIMITS.maxConnectorSteps)
      .optional(),
    padLength: z.number().finite().min(0.7).max(6).optional(),
    bounce: z.boolean().optional(),
    color: hexColorSchema.optional(),
    surface: layoutSurfaceAssignmentSchema.optional(),
    curbs: z.boolean().optional(),
  })
  .strict()
  .refine(
    (connector) => connector.from.zoneId !== connector.to.zoneId,
    "A connector must link two different zones.",
  );
export type LevelConnectorSpec = z.infer<typeof levelConnectorSpecSchema>;

export const levelRouteSpecSchema = z
  .object({
    id: slugIdSchema,
    from: slugIdSchema,
    to: slugIdSchema,
    waypoints: z
      .array(slugIdSchema)
      .max(LEVEL_LAYOUT_LIMITS.maxWaypointsPerRoute)
      .optional(),
    mode: levelTraversalModeSchema.default("jump"),
    requireReturn: z.boolean().default(false),
  })
  .strict();
export type LevelRouteSpec = z.infer<typeof levelRouteSpecSchema>;

export const levelLayoutSpecSchema = z
  .object({
    id: levelIdSchema,
    label: labelSchema,
    origin: z
      .tuple([worldCoordSchema, worldCoordSchema, worldCoordSchema])
      .default([0, 0, 0]),
    seed: z.number().int().min(-2_147_483_648).max(2_147_483_647).default(1),
    assetPolicy: assetRequestPolicySchema.optional(),
    zones: z
      .array(levelZoneSpecSchema)
      .min(1)
      .max(LEVEL_LAYOUT_LIMITS.maxZones),
    connectors: z
      .array(levelConnectorSpecSchema)
      .max(LEVEL_LAYOUT_LIMITS.maxConnectors)
      .default([]),
    routes: z
      .array(levelRouteSpecSchema)
      .max(LEVEL_LAYOUT_LIMITS.maxRoutes)
      .default([]),
  })
  .strict();
export type LevelLayoutSpec = z.infer<typeof levelLayoutSpecSchema>;
export type LevelLayoutSpecInput = z.input<typeof levelLayoutSpecSchema>;

const buildLevelLayoutSchema = levelLayoutSpecSchema
  .extend({
    type: z.literal("build_level_layout"),
  })
  .strict();

export type BuildLevelLayoutCommand = z.infer<typeof buildLevelLayoutSchema>;
export type BuildLevelLayoutCommandInput = z.input<
  typeof buildLevelLayoutSchema
>;

export function buildLevelLayoutCommandSchema() {
  return buildLevelLayoutSchema;
}

const reviseLevelZoneSchema = z
  .object({
    type: z.literal("revise_level_zone"),
    levelId: levelIdSchema,
    zoneId: slugIdSchema,
    zone: levelZoneSpecSchema,
    /**
     * Optional replacement specs for connectors incident to `zoneId`.
     * When omitted in spec-backed mode, existing incident connectors are
     * re-anchored automatically while untouched zones remain unchanged.
     */
    connectors: z
      .array(levelConnectorSpecSchema)
      .max(LEVEL_LAYOUT_LIMITS.maxIncidentConnectorsPerZone)
      .optional(),
    /** Optional updated route list; when omitted, existing routes are preserved and re-verified. */
    routes: z
      .array(levelRouteSpecSchema)
      .max(LEVEL_LAYOUT_LIMITS.maxRoutes)
      .optional(),
    /** Preserve non-generated authored entities parented inside the revised zone. */
    preserveAuthoredObjects: z.boolean().default(true),
  })
  .strict()
  .superRefine((command, context) => {
    if (command.zone.id !== command.zoneId) {
      context.addIssue({
        code: "custom",
        path: ["zone", "id"],
        message: "Revised zone.id must match command.zoneId.",
      });
    }
    if (command.connectors) {
      for (const [index, connector] of command.connectors.entries()) {
        if (
          connector.from.zoneId !== command.zoneId &&
          connector.to.zoneId !== command.zoneId
        ) {
          context.addIssue({
            code: "custom",
            path: ["connectors", index],
            message:
              "Zone revision connectors must attach to the revised zoneId.",
          });
        }
      }
    }
  });

export type ReviseLevelZoneCommand = z.infer<typeof reviseLevelZoneSchema>;
export type ReviseLevelZoneCommandInput = z.input<typeof reviseLevelZoneSchema>;

export function reviseLevelZoneCommandSchema() {
  return reviseLevelZoneSchema;
}

// ---------------------------------------------------------------------------
// Deterministic ID & ownership helpers
// ---------------------------------------------------------------------------

const SIDE_CODE: Record<LevelZoneEdge, "n" | "s" | "e" | "w"> = {
  north: "n",
  south: "s",
  east: "e",
  west: "w",
};

export function levelRootGroupId(levelId: string): string {
  return levelId;
}

export function levelZoneGroupId(levelId: string, zoneId: string): string {
  return `${levelId}--z-${zoneId}`;
}

export function levelConnectorGroupId(
  levelId: string,
  connectorId: string,
): string {
  return `${levelId}--c-${connectorId}`;
}

function levelZoneEntityPrefix(levelId: string, zoneId: string): string {
  return `${levelId}--z-${zoneId}--`;
}

function levelConnectorEntityPrefix(
  levelId: string,
  connectorId: string,
): string {
  return `${levelId}--c-${connectorId}--`;
}

export function levelZoneFloorEntityId(
  levelId: string,
  zoneId: string,
  stepIndex?: number,
): string {
  return stepIndex === undefined
    ? `${levelZoneEntityPrefix(levelId, zoneId)}floor`
    : `${levelZoneEntityPrefix(levelId, zoneId)}step-${stepIndex}`;
}

export function levelZoneWallEntityId(
  levelId: string,
  zoneId: string,
  side: LevelZoneEdge,
  segmentIndex: number,
): string {
  return `${levelZoneEntityPrefix(levelId, zoneId)}wall-${SIDE_CODE[side]}-${segmentIndex}`;
}

export function levelZoneLintelEntityId(
  levelId: string,
  zoneId: string,
  side: LevelZoneEdge,
  openingIndex: number,
): string {
  return `${levelZoneEntityPrefix(levelId, zoneId)}lintel-${SIDE_CODE[side]}-${openingIndex}`;
}

export function levelZoneEndpointEntityId(
  levelId: string,
  zoneId: string,
  endpointId: string,
): string {
  return `${levelZoneEntityPrefix(levelId, zoneId)}ep-${endpointId}`;
}

export function levelZonePropEntityId(
  levelId: string,
  zoneId: string,
  propIndex: number,
): string {
  return `${levelZoneEntityPrefix(levelId, zoneId)}prop-${propIndex}`;
}

export function levelConnectorEntityId(
  levelId: string,
  connectorId: string,
  part: "span" | "step" | "pad" | "curb-l" | "curb-r",
  index?: number,
): string {
  const prefix = levelConnectorEntityPrefix(levelId, connectorId);
  if (part === "step" || part === "pad") {
    return `${prefix}${part}-${index ?? 0}`;
  }
  return `${prefix}${part}`;
}

export function isOwnedLevelZoneEntityId(
  levelId: string,
  zoneId: string,
  entityId: string,
): boolean {
  return entityId.startsWith(levelZoneEntityPrefix(levelId, zoneId));
}

export function isOwnedLevelConnectorEntityId(
  levelId: string,
  connectorId: string,
  entityId: string,
): boolean {
  return entityId.startsWith(levelConnectorEntityPrefix(levelId, connectorId));
}

export function parseOwnedLevelGroupId(
  levelId: string,
  groupId: string,
):
  | { kind: "zone"; zoneId: string }
  | { kind: "connector"; connectorId: string }
  | undefined {
  const zonePrefix = `${levelId}--z-`;
  if (groupId.startsWith(zonePrefix)) {
    const zoneId = groupId.slice(zonePrefix.length);
    if (zoneId.length > 0 && !zoneId.includes("--")) {
      return { kind: "zone", zoneId };
    }
  }
  const connectorPrefix = `${levelId}--c-`;
  if (groupId.startsWith(connectorPrefix)) {
    const connectorId = groupId.slice(connectorPrefix.length);
    if (connectorId.length > 0 && !connectorId.includes("--")) {
      return { kind: "connector", connectorId };
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Deterministic PRNG & color helpers
// ---------------------------------------------------------------------------

function hashString32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundCoord(value: number): number {
  const rounded = Number(value.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function lerpColorHex(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const parse = (hex: string) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const toHex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r1 + (r2 - r1) * clamped)}${toHex(g1 + (g2 - g1) * clamped)}${toHex(b1 + (b2 - b1) * clamped)}`;
}

// ---------------------------------------------------------------------------
// Platform & geometry math
// ---------------------------------------------------------------------------

function makePlatformPlacement(
  topY: number,
  thickness: number,
): { posY: number; scaleY: number } {
  const clampedThickness = Math.max(
    LEVEL_LAYOUT_LIMITS.minFloorThickness,
    Math.min(
      LEVEL_LAYOUT_LIMITS.maxFloorThickness +
        LEVEL_LAYOUT_LIMITS.maxElevationDelta,
      thickness,
    ),
  );
  const scaleY = clampedThickness / LEVEL_PHYSICS.platformLocalHeight;
  const posY = topY - LEVEL_PHYSICS.platformTopLocalY * scaleY;
  return { posY: roundCoord(posY), scaleY: roundCoord(scaleY) };
}

function resolveWorldSurfaceY(
  originY: number,
  elevation: number,
  zoneId: string,
  issues: LevelLayoutIssue[],
): number {
  const raw = originY + elevation;
  if (raw < -1e-6) {
    issues.push({
      code: "below-ground-plane",
      zoneId,
      message: `Zone '${zoneId}' resolves to world elevation ${roundCoord(raw)} m, below Orbsie's y = 0 ground plane.`,
      remediation:
        "Raise level origin Y or zone elevation so every walkable surface is >= 0 m.",
      measured: { worldY: roundCoord(raw), minWorldY: 0 },
    });
    return 0;
  }
  return raw < LEVEL_PHYSICS.floorGroundClearance
    ? LEVEL_PHYSICS.floorGroundClearance
    : raw;
}

interface ResolvedZoneTier {
  readonly index: number;
  readonly localX: number;
  readonly localZ: number;
  readonly width: number;
  readonly depth: number;
  readonly localTopY: number;
  readonly thickness: number;
  readonly color: string;
}

interface ResolvedZone {
  readonly spec: LevelZoneSpec;
  readonly groupId: string;
  readonly worldCenter: readonly [number, number];
  readonly baseWorldSurfaceY: number;
  readonly topWorldSurfaceY: number;
  readonly localGroupY: number;
  readonly baseThickness: number;
  readonly tiers: readonly ResolvedZoneTier[];
  readonly internalTraversal: LevelTraversalMode;
  readonly minStepTread?: number;
  readonly surfaceLocalYAt: (lx: number, lz: number) => number;
  readonly floorColor: string;
}

function resolveZoneGeometry(
  levelId: string,
  origin: readonly [number, number, number],
  zone: LevelZoneSpec,
  issues: LevelLayoutIssue[],
): ResolvedZone {
  const groupId = levelZoneGroupId(levelId, zone.id);
  const worldCenter: [number, number] = [
    roundCoord(origin[0] + zone.center[0]),
    roundCoord(origin[2] + zone.center[1]),
  ];
  const baseWorldSurfaceY = resolveWorldSurfaceY(
    origin[1],
    zone.elevation,
    zone.id,
    issues,
  );
  const localGroupY = roundCoord(baseWorldSurfaceY - origin[1]);
  const [width, depth] = zone.size;
  const floor = zone.floor ?? { kind: "flat" as const };
  const floorColor = floor.color ?? "#8ca67c";

  // Check world coordinate bounds.
  if (
    Math.abs(worldCenter[0]) + width / 2 >
      GAME_PROGRAM_LIMITS.maxNumericValue ||
    Math.abs(worldCenter[1]) + depth / 2 > GAME_PROGRAM_LIMITS.maxNumericValue
  ) {
    issues.push({
      code: "invalid-level-spec",
      zoneId: zone.id,
      message: `Zone '${zone.id}' extends outside Orbsie's ±${GAME_PROGRAM_LIMITS.maxNumericValue} m world coordinate limit.`,
      remediation: "Keep level origin and zone centers within world limits.",
    });
  }

  // Check solid walls vs non-orthogonal yaw (AABB collider safety).
  if (zone.walls) {
    const wt = zone.walls.thickness;
    const hasE = zone.walls.sides.includes("east");
    const hasW = zone.walls.sides.includes("west");
    const hasN = zone.walls.sides.includes("north");
    const hasS = zone.walls.sides.includes("south");
    const interiorW = width - (hasE ? wt : 0) - (hasW ? wt : 0);
    const interiorD = depth - (hasN ? wt : 0) - (hasS ? wt : 0);
    if (
      interiorW < LEVEL_LAYOUT_LIMITS.minInteriorDimension ||
      interiorD < LEVEL_LAYOUT_LIMITS.minInteriorDimension
    ) {
      issues.push({
        code: "narrow-opening",
        zoneId: zone.id,
        message: `Zone '${zone.id}' interior (${roundCoord(interiorW)} m x ${roundCoord(interiorD)} m) is too narrow after wall thickness ${wt} m.`,
        remediation:
          "Increase zone size or reduce wall thickness so interior width and depth are at least 1.0 m.",
        measured: {
          interiorWidth: roundCoord(interiorW),
          interiorDepth: roundCoord(interiorD),
        },
      });
    }
    if (zone.walls.collider === "solid" && !isOrthogonalYaw(zone.rotationY)) {
      issues.push({
        code: "rotated-solid-collider-unsupported",
        zoneId: zone.id,
        message: `Zone '${zone.id}' has solid perimeter walls with non-orthogonal rotationY (${roundCoord(zone.rotationY)} rad), which inflates world AABB solid colliders across the interior.`,
        remediation:
          "Use an orthogonal rotationY (0, ±pi/2, pi) for rooms with solid walls, or set walls.collider to 'decorative' on angled terraces.",
        measured: { rotationY: roundCoord(zone.rotationY) },
      });
    }
  }

  // Base floor thickness: ground-level pads fit cleanly between y=0 and floorGroundClearance.
  const defaultThickness =
    baseWorldSurfaceY <= LEVEL_PHYSICS.floorGroundClearance + 1e-4
      ? baseWorldSurfaceY
      : Math.min(0.45, baseWorldSurfaceY);
  const baseThickness = Math.min(
    floor.thickness ?? defaultThickness,
    Math.max(LEVEL_LAYOUT_LIMITS.minFloorThickness, baseWorldSurfaceY),
  );

  if (floor.kind === "flat") {
    return {
      spec: zone,
      groupId,
      worldCenter,
      baseWorldSurfaceY,
      topWorldSurfaceY: baseWorldSurfaceY,
      localGroupY,
      baseThickness,
      tiers: [
        {
          index: 0,
          localX: 0,
          localZ: 0,
          width,
          depth,
          localTopY: 0,
          thickness: baseThickness,
          color: floorColor,
        },
      ],
      internalTraversal: "walk",
      surfaceLocalYAt: () => 0,
      floorColor,
    };
  }

  // Stepped terrain inside the zone.
  const topWorldSurfaceY = resolveWorldSurfaceY(
    origin[1],
    floor.topElevation,
    zone.id,
    issues,
  );
  const deltaY = topWorldSurfaceY - baseWorldSurfaceY;
  if (deltaY <= 0.01) {
    issues.push({
      code: "steep-terrain",
      zoneId: zone.id,
      message: `Stepped zone '${zone.id}' topElevation (${floor.topElevation}) must exceed base elevation (${zone.elevation}).`,
      remediation:
        "Set floor.topElevation above zone.elevation, or use floor.kind = 'flat'.",
      measured: { deltaY: roundCoord(deltaY) },
    });
  } else if (deltaY > LEVEL_LAYOUT_LIMITS.maxElevationDelta) {
    issues.push({
      code: "steep-terrain",
      zoneId: zone.id,
      message: `Stepped zone '${zone.id}' height delta (${roundCoord(deltaY)} m) exceeds the ${LEVEL_LAYOUT_LIMITS.maxElevationDelta} m limit.`,
      remediation:
        "Split tall ascents across multiple connected terraced zones.",
      measured: { deltaY: roundCoord(deltaY) },
    });
  }

  const traversal = floor.traversal;
  const maxRiser =
    traversal === "walk"
      ? LEVEL_PHYSICS.walkStepUpMax
      : LEVEL_PHYSICS.jumpStepUpMax;
  const minTread =
    traversal === "walk"
      ? LEVEL_PHYSICS.walkStepMinTread
      : LEVEL_PHYSICS.jumpStepMinTread;

  const requiredSteps = Math.max(
    2,
    Math.ceil(Math.max(0.01, deltaY) / maxRiser) + 1,
  );
  const steps =
    floor.steps ??
    Math.min(
      LEVEL_LAYOUT_LIMITS.maxTerraceSteps,
      traversal === "walk"
        ? requiredSteps
        : Math.max(2, Math.ceil(Math.max(0.01, deltaY) / 0.65) + 1),
    );

  const riser = deltaY / Math.max(1, steps - 1);
  if (riser > maxRiser + 1e-4) {
    issues.push({
      code: "steep-terrain",
      zoneId: zone.id,
      message: `Stepped zone '${zone.id}' riser (${roundCoord(riser)} m across ${steps} tiers) exceeds the ${maxRiser} m '${traversal}' limit.`,
      remediation:
        traversal === "walk"
          ? `Reduce height delta, increase steps (needs ${requiredSteps}), or switch floor.traversal to 'jump'.`
          : `Increase floor.steps to at least ${requiredSteps} or lower floor.topElevation.`,
      measured: {
        riser: roundCoord(riser),
        maxRiser,
        steps,
        requiredSteps,
      },
    });
  }

  const accentColor =
    floor.accentColor ?? lerpColorHex(floorColor, "#e7e2cc", 0.28);
  const tiers: ResolvedZoneTier[] = [];
  let minStepTread: number;
  let surfaceLocalYAt: (lx: number, lz: number) => number;

  if (floor.direction === "radial") {
    const minPlateau = 1.2;
    const maxRingSpanX = (width - minPlateau) / 2;
    const maxRingSpanZ = (depth - minPlateau) / 2;
    const ringCount = steps - 1;
    const ringTreadX = maxRingSpanX / Math.max(1, ringCount);
    const ringTreadZ = maxRingSpanZ / Math.max(1, ringCount);
    minStepTread = Math.min(ringTreadX, ringTreadZ);

    if (minStepTread + 1e-4 < minTread) {
      issues.push({
        code: "steep-terrain",
        zoneId: zone.id,
        message: `Radial stepped zone '${zone.id}' ring tread (${roundCoord(minStepTread)} m) is narrower than the ${minTread} m '${traversal}' minimum.`,
        remediation:
          "Enlarge the zone footprint, reduce floor.steps, or use a directional stepped terrace.",
        measured: { tread: roundCoord(minStepTread), minTread },
      });
    }

    for (let i = 0; i < steps; i += 1) {
      const frac = steps === 1 ? 0 : i / (steps - 1);
      const tierW = roundCoord(width - 2 * ringTreadX * i);
      const tierD = roundCoord(depth - 2 * ringTreadZ * i);
      const localTopY = roundCoord(frac * Math.max(0, deltaY));
      const tierThickness = roundCoord(
        i === 0 ? baseThickness : Math.max(0.18, riser + 0.12),
      );
      tiers.push({
        index: i,
        localX: 0,
        localZ: 0,
        width: Math.max(0.2, tierW),
        depth: Math.max(0.2, tierD),
        localTopY,
        thickness: tierThickness,
        color: lerpColorHex(floorColor, accentColor, frac),
      });
    }

    surfaceLocalYAt = (lx: number, lz: number) => {
      for (let i = tiers.length - 1; i >= 0; i -= 1) {
        const tier = tiers[i];
        if (
          Math.abs(lx) <= tier.width / 2 + 1e-4 &&
          Math.abs(lz) <= tier.depth / 2 + 1e-4
        ) {
          return tier.localTopY;
        }
      }
      return 0;
    };
  } else {
    const alongX = floor.direction === "+x" || floor.direction === "-x";
    const sign = floor.direction === "+x" || floor.direction === "+z" ? 1 : -1;
    const axisSpan = alongX ? width : depth;
    const tread = axisSpan / steps;
    minStepTread = tread;

    if (tread + 1e-4 < minTread) {
      issues.push({
        code: "steep-terrain",
        zoneId: zone.id,
        message: `Stepped zone '${zone.id}' tread (${roundCoord(tread)} m) is narrower than the ${minTread} m '${traversal}' minimum.`,
        remediation: `Widen the zone along ${floor.direction} to at least ${roundCoord(steps * minTread)} m or reduce steps.`,
        measured: { tread: roundCoord(tread), minTread, steps },
      });
    }

    for (let i = 0; i < steps; i += 1) {
      const frac = steps === 1 ? 0 : i / (steps - 1);
      const localTopY = roundCoord(frac * Math.max(0, deltaY));
      const axisPos = sign * (-axisSpan / 2 + (i + 0.5) * tread);
      // Tiny overlap along stepped axis eliminates hairline visual seams.
      const overlap = i < steps - 1 ? 0.02 : 0;
      const segLen = roundCoord(tread + overlap);
      const segCenter = roundCoord(axisPos + sign * (overlap / 2));
      const tierThickness = roundCoord(baseThickness + localTopY);
      tiers.push({
        index: i,
        localX: alongX ? segCenter : 0,
        localZ: alongX ? 0 : segCenter,
        width: alongX ? segLen : width,
        depth: alongX ? depth : segLen,
        localTopY,
        thickness: tierThickness,
        color: lerpColorHex(floorColor, accentColor, frac),
      });
    }

    surfaceLocalYAt = (lx: number, lz: number) => {
      const coord = alongX ? lx : lz;
      const normalized = (sign * coord + axisSpan / 2) / axisSpan;
      const clampedIdx = Math.max(
        0,
        Math.min(steps - 1, Math.floor(normalized * steps)),
      );
      return tiers[clampedIdx]?.localTopY ?? 0;
    };
  }

  return {
    spec: zone,
    groupId,
    worldCenter,
    baseWorldSurfaceY,
    topWorldSurfaceY: Math.max(baseWorldSurfaceY, topWorldSurfaceY),
    localGroupY,
    baseThickness,
    tiers,
    internalTraversal: traversal,
    minStepTread,
    surfaceLocalYAt,
    floorColor,
  };
}

// ---------------------------------------------------------------------------
// 2D OBB SAT overlap check for zones
// ---------------------------------------------------------------------------

function zoneObbCorners(zone: {
  worldCenter: readonly [number, number];
  width: number;
  depth: number;
  rotationY: number;
}): [number, number][] {
  const hw = zone.width / 2;
  const hd = zone.depth / 2;
  return [
    localToWorldXZ(
      -hw,
      -hd,
      zone.worldCenter[0],
      zone.worldCenter[1],
      zone.rotationY,
    ),
    localToWorldXZ(
      hw,
      -hd,
      zone.worldCenter[0],
      zone.worldCenter[1],
      zone.rotationY,
    ),
    localToWorldXZ(
      hw,
      hd,
      zone.worldCenter[0],
      zone.worldCenter[1],
      zone.rotationY,
    ),
    localToWorldXZ(
      -hw,
      hd,
      zone.worldCenter[0],
      zone.worldCenter[1],
      zone.rotationY,
    ),
  ];
}

function obbOverlapXZ(
  a: {
    worldCenter: readonly [number, number];
    width: number;
    depth: number;
    rotationY: number;
  },
  b: {
    worldCenter: readonly [number, number];
    width: number;
    depth: number;
    rotationY: number;
  },
  touchTolerance = 1e-3,
): boolean {
  const cornersA = zoneObbCorners(a);
  const cornersB = zoneObbCorners(b);
  const axes: [number, number][] = [
    [Math.cos(a.rotationY), -Math.sin(a.rotationY)],
    [Math.sin(a.rotationY), Math.cos(a.rotationY)],
    [Math.cos(b.rotationY), -Math.sin(b.rotationY)],
    [Math.sin(b.rotationY), Math.cos(b.rotationY)],
  ];
  for (const [ax, az] of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    for (const [x, z] of cornersA) {
      const p = x * ax + z * az;
      if (p < minA) minA = p;
      if (p > maxA) maxA = p;
    }
    let minB = Infinity;
    let maxB = -Infinity;
    for (const [x, z] of cornersB) {
      const p = x * ax + z * az;
      if (p < minB) minB = p;
      if (p > maxB) maxB = p;
    }
    if (maxA <= minB + touchTolerance || maxB <= minA + touchTolerance) {
      return false;
    }
  }
  return true;
}

function checkZoneOverlaps(
  zones: readonly ResolvedZone[],
  issues: LevelLayoutIssue[],
): void {
  for (let i = 0; i < zones.length; i += 1) {
    for (let j = i + 1; j < zones.length; j += 1) {
      const a = zones[i];
      const b = zones[j];
      const overlap = obbOverlapXZ(
        {
          worldCenter: a.worldCenter,
          width: a.spec.size[0],
          depth: a.spec.size[1],
          rotationY: a.spec.rotationY,
        },
        {
          worldCenter: b.worldCenter,
          width: b.spec.size[0],
          depth: b.spec.size[1],
          rotationY: b.spec.rotationY,
        },
      );
      if (!overlap) continue;

      // Allow multi-story stacked floors when clear vertical headroom exists.
      const lower = a.baseWorldSurfaceY <= b.baseWorldSurfaceY ? a : b;
      const upper = lower === a ? b : a;
      const lowerCeiling =
        lower.topWorldSurfaceY +
        (lower.spec.walls
          ? lower.spec.walls.height
          : LEVEL_PHYSICS.minHeadroom);
      const upperBottom = upper.baseWorldSurfaceY - upper.baseThickness;
      if (upperBottom < lowerCeiling - 1e-3) {
        issues.push({
          code: "overlapping-zones",
          zoneId: upper.spec.id,
          message: `Zones '${a.spec.id}' and '${b.spec.id}' overlap in 3D without sufficient vertical headroom.`,
          remediation:
            "Separate the two zone centers so their footprints do not intersect, or raise the upper zone to clear the lower zone's headroom/walls.",
          measured: {
            lowerCeiling: roundCoord(lowerCeiling),
            upperBottom: roundCoord(upperBottom),
          },
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Edge attachments, doorways, and connector materialization
// ---------------------------------------------------------------------------

interface EdgeFrame {
  readonly edge: LevelZoneEdge;
  readonly localPoint: readonly [number, number];
  readonly worldPoint: readonly [number, number];
  readonly worldOutwardNormal: readonly [number, number];
  readonly edgeLength: number;
  readonly worldSurfaceY: number;
  readonly worldLanding: readonly [number, number, number];
  readonly localLanding: readonly [number, number, number];
  readonly localEdgeSurfaceY: number;
}

function chooseAutoEdge(
  fromZone: ResolvedZone,
  targetWorldXZ: readonly [number, number],
): LevelZoneEdge {
  const [lx, lz] = worldToLocalXZ(
    targetWorldXZ[0],
    targetWorldXZ[1],
    fromZone.worldCenter[0],
    fromZone.worldCenter[1],
    fromZone.spec.rotationY,
  );
  const candidates: readonly { edge: LevelZoneEdge; score: number }[] = [
    { edge: "east", score: lx / Math.max(0.1, fromZone.spec.size[0]) },
    { edge: "south", score: lz / Math.max(0.1, fromZone.spec.size[1]) },
    { edge: "west", score: -lx / Math.max(0.1, fromZone.spec.size[0]) },
    { edge: "north", score: -lz / Math.max(0.1, fromZone.spec.size[1]) },
  ];
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i += 1) {
    if (candidates[i].score > best.score) best = candidates[i];
  }
  return best.edge;
}

function resolveZoneEdgeFrame(
  zone: ResolvedZone,
  edge: LevelZoneEdge,
  offset: number,
  corridorWidth: number,
  connectorId: string,
  issues: LevelLayoutIssue[],
): EdgeFrame {
  const [width, depth] = zone.spec.size;
  const hw = width / 2;
  const hd = depth / 2;
  const walls = zone.spec.walls;
  const wt = walls ? walls.thickness : 0;
  const hasWallOnEdge = Boolean(walls?.sides.includes(edge));

  let localX = 0;
  let localZ = 0;
  let normalLocalX = 0;
  let normalLocalZ = 0;
  let edgeLength = width;
  let startWallInset = 0;
  let endWallInset = 0;

  switch (edge) {
    case "north":
      localX = offset;
      localZ = -hd;
      normalLocalZ = -1;
      edgeLength = width;
      startWallInset = walls?.sides.includes("west") ? wt : 0;
      endWallInset = walls?.sides.includes("east") ? wt : 0;
      break;
    case "south":
      localX = offset;
      localZ = hd;
      normalLocalZ = 1;
      edgeLength = width;
      startWallInset = walls?.sides.includes("west") ? wt : 0;
      endWallInset = walls?.sides.includes("east") ? wt : 0;
      break;
    case "east":
      localX = hw;
      localZ = offset;
      normalLocalX = 1;
      edgeLength = depth;
      startWallInset = walls?.sides.includes("north") ? wt : 0;
      endWallInset = walls?.sides.includes("south") ? wt : 0;
      break;
    case "west":
      localX = -hw;
      localZ = offset;
      normalLocalX = -1;
      edgeLength = depth;
      startWallInset = walls?.sides.includes("north") ? wt : 0;
      endWallInset = walls?.sides.includes("south") ? wt : 0;
      break;
  }

  const minAllowed = -edgeLength / 2 + startWallInset + corridorWidth / 2;
  const maxAllowed = edgeLength / 2 - endWallInset - corridorWidth / 2;
  if (
    minAllowed > maxAllowed + 1e-4 ||
    offset < minAllowed - 1e-4 ||
    offset > maxAllowed + 1e-4
  ) {
    issues.push({
      code: "doorway-out-of-bounds",
      zoneId: zone.spec.id,
      connectorId,
      message: `Connector '${connectorId}' opening (width ${corridorWidth} m, offset ${offset} m) does not fit on the ${edge} edge of zone '${zone.spec.id}' (length ${edgeLength} m).`,
      remediation:
        "Reduce connector width, center the edge offset, or enlarge the zone along that edge.",
      measured: {
        offset,
        width: corridorWidth,
        edgeLength,
      },
    });
  }

  const [wx, wz] = localToWorldXZ(
    localX,
    localZ,
    zone.worldCenter[0],
    zone.worldCenter[1],
    zone.spec.rotationY,
  );
  const cos = Math.cos(zone.spec.rotationY);
  const sin = Math.sin(zone.spec.rotationY);
  const worldNormalX = normalLocalX * cos + normalLocalZ * sin;
  const worldNormalZ = -normalLocalX * sin + normalLocalZ * cos;

  // Sample floor height just inside the edge.
  const insetSample = 0.06;
  const sampleLocalX = localX - normalLocalX * insetSample;
  const sampleLocalZ = localZ - normalLocalZ * insetSample;
  const localEdgeSurfaceY = zone.surfaceLocalYAt(sampleLocalX, sampleLocalZ);
  const worldSurfaceY = roundCoord(zone.baseWorldSurfaceY + localEdgeSurfaceY);

  // Place landing point cleanly inside the room past any perimeter wall.
  const maxAvailableInset =
    (edge === "north" || edge === "south" ? depth : width) * 0.42;
  const landingInset = Math.min(
    maxAvailableInset,
    (hasWallOnEdge ? wt : 0) + LEVEL_PHYSICS.playerRadius + 0.24,
  );
  const landLocalX = roundCoord(localX - normalLocalX * landingInset);
  const landLocalZ = roundCoord(localZ - normalLocalZ * landingInset);
  const landLocalY = roundCoord(zone.surfaceLocalYAt(landLocalX, landLocalZ));
  const [landWX, landWZ] = localToWorldXZ(
    landLocalX,
    landLocalZ,
    zone.worldCenter[0],
    zone.worldCenter[1],
    zone.spec.rotationY,
  );

  return {
    edge,
    localPoint: [roundCoord(localX), roundCoord(localZ)],
    worldPoint: [roundCoord(wx), roundCoord(wz)],
    worldOutwardNormal: [worldNormalX, worldNormalZ],
    edgeLength,
    worldSurfaceY,
    worldLanding: [
      roundCoord(landWX),
      roundCoord(zone.baseWorldSurfaceY + landLocalY),
      roundCoord(landWZ),
    ],
    localLanding: [landLocalX, landLocalY, landLocalZ],
    localEdgeSurfaceY: roundCoord(localEdgeSurfaceY),
  };
}

interface WallOpeningInterval {
  readonly center: number;
  readonly width: number;
  readonly localFloorY: number;
}

interface BuiltConnectorResult {
  readonly group: Group;
  readonly entities: Entity[];
  readonly descriptor: ConnectivityConnectorDescriptor;
  readonly fromEdge: LevelZoneEdge;
  readonly toEdge: LevelZoneEdge;
  readonly fromOpening: WallOpeningInterval;
  readonly toOpening: WallOpeningInterval;
  readonly fromLocalAttach: readonly [number, number, number];
  readonly toLocalAttach: readonly [number, number, number];
}

function defaultConnectorTraversal(
  connector: LevelConnectorSpec,
): LevelTraversalMode {
  if (connector.traversal) return connector.traversal;
  switch (connector.kind) {
    case "stepping-stones":
      return "jump";
    case "walkway":
    case "bridge":
    case "stairs":
    case "threshold":
    case "drop":
      return "walk";
  }
}

function buildConnector(
  levelId: string,
  origin: readonly [number, number, number],
  connector: LevelConnectorSpec,
  fromZone: ResolvedZone,
  toZone: ResolvedZone,
  assetPolicy: LevelLayoutSpec["assetPolicy"],
  issues: LevelLayoutIssue[],
): BuiltConnectorResult {
  const fromEdgeName =
    connector.from.edge === "auto"
      ? chooseAutoEdge(fromZone, toZone.worldCenter)
      : connector.from.edge;
  const toEdgeName =
    connector.to.edge === "auto"
      ? chooseAutoEdge(toZone, fromZone.worldCenter)
      : connector.to.edge;

  const fromFrame = resolveZoneEdgeFrame(
    fromZone,
    fromEdgeName,
    connector.from.offset,
    connector.width,
    connector.id,
    issues,
  );
  const toFrame = resolveZoneEdgeFrame(
    toZone,
    toEdgeName,
    connector.to.offset,
    connector.width,
    connector.id,
    issues,
  );

  const dx = toFrame.worldPoint[0] - fromFrame.worldPoint[0];
  const dz = toFrame.worldPoint[1] - fromFrame.worldPoint[1];
  const span = Math.hypot(dx, dz);
  const deltaY = toFrame.worldSurfaceY - fromFrame.worldSurfaceY;
  const traversal = defaultConnectorTraversal(connector);
  const bidirectional =
    connector.kind === "drop" ? false : (connector.bidirectional ?? true);

  if (span > LEVEL_LAYOUT_LIMITS.maxConnectorSpan) {
    issues.push({
      code: "unreachable-gap",
      connectorId: connector.id,
      message: `Connector '${connector.id}' span (${roundCoord(span)} m) exceeds the ${LEVEL_LAYOUT_LIMITS.maxConnectorSpan} m maximum.`,
      remediation:
        "Place connected zones closer together or insert an intermediate hub zone.",
      measured: {
        span: roundCoord(span),
        maxSpan: LEVEL_LAYOUT_LIMITS.maxConnectorSpan,
      },
    });
  }

  let dirX = 0;
  let dirZ = 1;
  let fromDot = 1;
  let toDot = 1;
  if (span > 1e-4) {
    dirX = dx / span;
    dirZ = dz / span;
    fromDot =
      dirX * fromFrame.worldOutwardNormal[0] +
      dirZ * fromFrame.worldOutwardNormal[1];
    toDot =
      -dirX * toFrame.worldOutwardNormal[0] -
      dirZ * toFrame.worldOutwardNormal[1];
    if (fromDot <= 0.25 || toDot <= 0.25) {
      issues.push({
        code: "connector-obstructed",
        connectorId: connector.id,
        message: `Connector '${connector.id}' enters/exits at an incompatible backward or grazing angle relative to zone edges ('${fromEdgeName}' -> '${toEdgeName}').`,
        remediation:
          "Attach the connector to facing edges (or set edge: 'auto') so it leaves each zone outward.",
        measured: {
          fromAlignment: roundCoord(fromDot),
          toAlignment: roundCoord(toDot),
        },
      });
    }
  }

  const fromOpeningWidth = roundCoord(
    connector.width / Math.max(0.55, Math.min(1, fromDot)),
  );
  const toOpeningWidth = roundCoord(
    connector.width / Math.max(0.55, Math.min(1, toDot)),
  );

  const yaw = span > 1e-4 ? Math.atan2(dx, dz) : 0;
  const midWorldX = (fromFrame.worldPoint[0] + toFrame.worldPoint[0]) / 2;
  const midWorldY = (fromFrame.worldSurfaceY + toFrame.worldSurfaceY) / 2;
  const midWorldZ = (fromFrame.worldPoint[1] + toFrame.worldPoint[1]) / 2;
  const groupId = levelConnectorGroupId(levelId, connector.id);

  // Store connector metadata in standard scene anchors (within MAX_GROUP_ANCHORS = 16).
  const halfSpanLocal = roundCoord(span / 2);
  const halfDeltaYLocal = roundCoord(deltaY / 2);
  const group: Group = {
    id: groupId,
    label: connector.label ?? `Connector ${connector.id}`,
    parentId: levelRootGroupId(levelId),
    position: [
      roundCoord(midWorldX - origin[0]),
      roundCoord(midWorldY - origin[1]),
      roundCoord(midWorldZ - origin[2]),
    ],
    ...(Math.abs(yaw) > 1e-9 ? { rotation: [0, roundCoord(yaw), 0] } : {}),
    scale: [1, 1, 1],
    anchors: [
      { name: "from", position: [0, -halfDeltaYLocal, -halfSpanLocal] },
      { name: "to", position: [0, halfDeltaYLocal, halfSpanLocal] },
      {
        name: `meta_${connector.kind.replace("-", "_")}_${traversal}_${bidirectional ? "bi" : "one"}`,
        position: [roundCoord(connector.width), 0, 0],
      },
      { name: `link_from_${fromZone.spec.id}`, position: [0, 0, 0] },
      { name: `link_to_${toZone.spec.id}`, position: [0, 0, 0] },
    ],
  };

  const color = connector.color ?? "#b8a686";
  const entities: Entity[] = [];
  const steps: ConnectivityConnectorStep[] = [];
  const deckThickness = 0.28;

  const pushPlatformEntity = (
    id: string,
    label: string,
    localZ: number,
    worldTopY: number,
    length: number,
    width: number,
    thickness: number,
    bounce = false,
  ) => {
    const localTopY = worldTopY - midWorldY;
    const { posY, scaleY } = makePlatformPlacement(localTopY, thickness);
    const entity: Entity = {
      id,
      label,
      parentId: groupId,
      position: [0, posY, roundCoord(localZ)],
      scale: [roundCoord(width), scaleY, roundCoord(length)],
      color,
      ...(connector.surface ? { surface: connector.surface } : {}),
      geometry: {
        kind: "platform",
        detail: "refined",
        tint: color,
      },
      behavior: { type: bounce ? "bounce" : "static" },
      ...(assetPolicy ? { assetPolicy } : {}),
      stage: "ready",
    };
    entities.push(entity);
    const stepWorldX = midWorldX + dirX * localZ;
    const stepWorldZ = midWorldZ + dirZ * localZ;
    steps.push({
      entityId: id,
      worldPoint: [
        roundCoord(stepWorldX),
        roundCoord(worldTopY),
        roundCoord(stepWorldZ),
      ],
      length,
      width,
      bounce,
    });
  };

  if (connector.kind === "walkway" || connector.kind === "bridge") {
    const maxRise =
      traversal === "walk"
        ? LEVEL_PHYSICS.walkStepUpMax
        : LEVEL_PHYSICS.jumpStepUpMax;
    if (Math.abs(deltaY) > maxRise + 1e-4) {
      issues.push({
        code: "elevation-mismatch",
        connectorId: connector.id,
        message: `${connector.kind} '${connector.id}' has elevation difference ${roundCoord(Math.abs(deltaY))} m, exceeding the ${maxRise} m '${traversal}' limit.`,
        remediation:
          "Use kind: 'stairs' for sloped/stepped elevation changes, or reduce the zone elevation difference.",
        measured: { deltaY: roundCoord(deltaY), maxRise },
      });
    }
    if (span > 0.02) {
      // Extend deck slightly into angled edges so diagonal corners have zero gap.
      const sinFrom = Math.sqrt(
        Math.max(0, 1 - Math.min(1, fromDot * fromDot)),
      );
      const sinTo = Math.sqrt(Math.max(0, 1 - Math.min(1, toDot * toDot)));
      const apron = Math.min(
        0.45,
        0.06 + (connector.width / 2) * Math.max(sinFrom, sinTo),
      );
      const deckLen = roundCoord(span + apron * 2);
      const deckWorldY = Math.max(
        LEVEL_PHYSICS.floorGroundClearance,
        Math.min(fromFrame.worldSurfaceY, toFrame.worldSurfaceY) +
          Math.abs(deltaY) / 2,
      );
      const safeThickness = Math.min(deckThickness, deckWorldY);
      pushPlatformEntity(
        levelConnectorEntityId(levelId, connector.id, "span"),
        connector.label ?? `${connector.kind} deck`,
        0,
        deckWorldY,
        deckLen,
        connector.width,
        safeThickness,
        false,
      );
      if (connector.curbs) {
        const curbHeight = 0.24;
        const curbWidth = 0.14;
        const curbOffsetX = connector.width / 2 - curbWidth / 2;
        const curbLocalY = deckWorldY - midWorldY + curbHeight / 2;
        for (const [side, sign] of [
          ["curb-l", -1],
          ["curb-r", 1],
        ] as const) {
          entities.push({
            id: levelConnectorEntityId(levelId, connector.id, side),
            label: `${connector.label ?? connector.id} curb`,
            parentId: groupId,
            position: [
              roundCoord(sign * curbOffsetX),
              roundCoord(curbLocalY),
              0,
            ],
            scale: [1, 1, 1],
            color: lerpColorHex(color, "#5c5346", 0.35),
            geometry: {
              kind: "custom",
              detail: "refined",
              parts: [
                {
                  shape: "box",
                  position: [0, 0, 0],
                  scale: [curbWidth, curbHeight, roundCoord(span)],
                  color: lerpColorHex(color, "#5c5346", 0.35),
                },
              ],
            },
            // Decorative only so diagonal bridge AABBs never block traversal.
            behavior: { type: "static" },
            ...(assetPolicy ? { assetPolicy } : {}),
            stage: "ready",
          });
        }
      }
    }
  } else if (connector.kind === "stairs") {
    const absDeltaY = Math.abs(deltaY);
    if (absDeltaY > LEVEL_LAYOUT_LIMITS.maxElevationDelta) {
      issues.push({
        code: "steep-connector",
        connectorId: connector.id,
        message: `Stairs '${connector.id}' climb ${roundCoord(absDeltaY)} m, exceeding the ${LEVEL_LAYOUT_LIMITS.maxElevationDelta} m single-flight limit.`,
        remediation:
          "Insert an intermediate landing zone to split the climb into multiple flights.",
        measured: { deltaY: roundCoord(absDeltaY) },
      });
    }
    const maxRiser =
      traversal === "walk"
        ? LEVEL_PHYSICS.walkStepUpMax
        : LEVEL_PHYSICS.jumpStepUpMax;
    const minTread =
      traversal === "walk"
        ? LEVEL_PHYSICS.walkStepMinTread
        : LEVEL_PHYSICS.jumpStepMinTread;

    const minStepsNeeded =
      absDeltaY <= maxRiser + 1e-4
        ? 1
        : Math.max(1, Math.ceil(absDeltaY / maxRiser) - 1);
    // An explicit step count too low for the climb is a near miss: use the
    // fewest steps that keep every riser climbable when they fit the limit.
    // Elevation, step-limit and tread checks below still reject.
    const chosenSteps =
      connector.stepCount !== undefined &&
      absDeltaY / (connector.stepCount + 1) > maxRiser + 1e-4 &&
      minStepsNeeded <= LEVEL_LAYOUT_LIMITS.maxConnectorSteps
        ? minStepsNeeded
        : (connector.stepCount ?? minStepsNeeded);

    if (chosenSteps > LEVEL_LAYOUT_LIMITS.maxConnectorSteps) {
      issues.push({
        code: "steep-connector",
        connectorId: connector.id,
        message: `Stairs '${connector.id}' would require ${chosenSteps} steps (limit ${LEVEL_LAYOUT_LIMITS.maxConnectorSteps}) for elevation delta ${roundCoord(absDeltaY)} m in '${traversal}' mode.`,
        remediation:
          "Switch traversal to 'jump', reduce elevation delta, or add an intermediate landing zone.",
        measured: {
          requiredSteps: chosenSteps,
          maxSteps: LEVEL_LAYOUT_LIMITS.maxConnectorSteps,
          deltaY: roundCoord(absDeltaY),
        },
      });
    }

    const stepCount = Math.max(
      1,
      Math.min(LEVEL_LAYOUT_LIMITS.maxConnectorSteps, chosenSteps),
    );
    const riser = absDeltaY / (stepCount + 1);
    const tread = span / stepCount;

    if (riser > maxRiser + 1e-4) {
      issues.push({
        code: "steep-connector",
        connectorId: connector.id,
        message: `Stairs '${connector.id}' riser (${roundCoord(riser)} m with ${stepCount} steps) exceeds the ${maxRiser} m '${traversal}' limit.`,
        remediation: `Use at least ${minStepsNeeded} steps, reduce elevation delta, or switch traversal to 'jump'.`,
        measured: {
          riser: roundCoord(riser),
          maxRiser,
          stepCount,
          minStepsNeeded,
        },
      });
    }
    if (tread + 1e-4 < minTread) {
      const minSpan = roundCoord(stepCount * minTread);
      issues.push({
        code: "steep-connector",
        connectorId: connector.id,
        message: `Stairs '${connector.id}' horizontal span (${roundCoord(span)} m) produces ${roundCoord(tread)} m treads, below the ${minTread} m '${traversal}' minimum.`,
        remediation: `Increase horizontal distance between '${fromZone.spec.id}' and '${toZone.spec.id}' to at least ${minSpan} m, or switch traversal to 'jump'.`,
        measured: {
          span: roundCoord(span),
          tread: roundCoord(tread),
          minTread,
          minSpan,
        },
      });
    }

    for (let i = 0; i < stepCount; i += 1) {
      const frac = (i + 1) / (stepCount + 1);
      const stepWorldY = roundCoord(fromFrame.worldSurfaceY + deltaY * frac);
      const localZ = -span / 2 + (i + 0.5) * tread;
      const stepThickness = Math.min(
        Math.max(0.24, riser + 0.16),
        Math.max(LEVEL_LAYOUT_LIMITS.minFloorThickness, stepWorldY),
      );
      pushPlatformEntity(
        levelConnectorEntityId(levelId, connector.id, "step", i),
        `${connector.label ?? connector.id} step ${i + 1}`,
        localZ,
        stepWorldY,
        tread,
        connector.width,
        stepThickness,
        false,
      );
    }
  } else if (connector.kind === "stepping-stones") {
    const padLength = connector.padLength ?? 1.2;
    const bounce = Boolean(connector.bounce);
    const maxRise = bounce
      ? LEVEL_PHYSICS.bounceStepUpMax
      : LEVEL_PHYSICS.jumpStepUpMax;
    const desiredCount =
      connector.stepCount ??
      Math.max(
        1,
        Math.min(
          LEVEL_LAYOUT_LIMITS.maxSteppingStones,
          Math.max(
            Math.ceil(Math.abs(deltaY) / Math.min(0.85, maxRise)) - 1,
            Math.ceil(span / (padLength + 1.6)) - 1,
            1,
          ),
        ),
      );
    const count = Math.max(
      1,
      Math.min(LEVEL_LAYOUT_LIMITS.maxSteppingStones, desiredCount),
    );
    const gap = (span - count * padLength) / (count + 1);
    if (gap < -1e-4) {
      issues.push({
        code: "connector-obstructed",
        connectorId: connector.id,
        message: `Stepping stones '${connector.id}' (${count} pads x ${padLength} m) exceed available span (${roundCoord(span)} m).`,
        remediation:
          "Reduce stepCount or padLength, increase distance between zones, or switch to 'bridge'/'stairs'.",
        measured: {
          span: roundCoord(span),
          requiredSpan: roundCoord(count * padLength),
        },
      });
    }
    const clampedGap = Math.max(0, gap);
    const hopDeltaY = deltaY / (count + 1);
    const validateHops = (forwardDir: boolean) => {
      const signedDy = forwardDir ? hopDeltaY : -hopDeltaY;
      for (let hop = 0; hop <= count; hop += 1) {
        const fromBounce = bounce && hop > 0;
        const limitRise = fromBounce
          ? LEVEL_PHYSICS.bounceStepUpMax
          : LEVEL_PHYSICS.jumpStepUpMax;
        const limitGap = fromBounce
          ? maxSafeBounceGap(signedDy)
          : maxSafeJumpGap(signedDy);
        if (signedDy > limitRise + 1e-4) {
          issues.push({
            code: "unreachable-elevation",
            connectorId: connector.id,
            message: `Stepping stones '${connector.id}' (${forwardDir ? "forward" : "return"} hop ${hop}) rises ${roundCoord(signedDy)} m, exceeding the ${limitRise} m limit.`,
            remediation:
              "Add more stepping stones, reduce elevation difference, or enable bounce pads after a reachable entry stone.",
            measured: { deltaY: roundCoord(signedDy), maxRise: limitRise },
          });
          return;
        }
        if (clampedGap > limitGap + 1e-4) {
          issues.push({
            code: "unreachable-gap",
            connectorId: connector.id,
            message: `Stepping stones '${connector.id}' (${forwardDir ? "forward" : "return"} hop ${hop}) gap ${roundCoord(clampedGap)} m exceeds the ${roundCoord(limitGap)} m jump limit.`,
            remediation:
              "Add more stepping stones, widen padLength, or move the connected zones closer together.",
            measured: {
              gap: roundCoord(clampedGap),
              maxGap: roundCoord(limitGap),
              deltaY: roundCoord(signedDy),
            },
          });
          return;
        }
      }
    };
    validateHops(true);
    if (bidirectional) validateHops(false);

    for (let i = 0; i < count; i += 1) {
      const frac = (i + 1) / (count + 1);
      const padWorldY = roundCoord(fromFrame.worldSurfaceY + deltaY * frac);
      const localZ = -span / 2 + clampedGap * (i + 1) + padLength * (i + 0.5);
      const padThickness = Math.min(
        deckThickness,
        Math.max(LEVEL_LAYOUT_LIMITS.minFloorThickness, padWorldY),
      );
      pushPlatformEntity(
        levelConnectorEntityId(levelId, connector.id, "pad", i),
        `${connector.label ?? connector.id} pad ${i + 1}`,
        localZ,
        padWorldY,
        padLength,
        connector.width,
        padThickness,
        bounce,
      );
    }
  } else if (connector.kind === "drop") {
    if (deltaY >= -0.01) {
      issues.push({
        code: "invalid-drop-direction",
        connectorId: connector.id,
        message: `Drop connector '${connector.id}' must descend from a higher zone (${fromFrame.worldSurfaceY} m) to a lower zone (${toFrame.worldSurfaceY} m).`,
        remediation:
          "Connect from the higher zone to the lower zone, or use 'stairs'/'stepping-stones'.",
        measured: { deltaY: roundCoord(deltaY) },
      });
    } else {
      const allowedGap =
        traversal === "walk"
          ? Math.max(0.12, maxSafeWalkDropGap(deltaY))
          : maxSafeJumpGap(deltaY);
      if (span > allowedGap + 1e-4) {
        issues.push({
          code: "unreachable-gap",
          connectorId: connector.id,
          message: `Drop connector '${connector.id}' horizontal span (${roundCoord(span)} m) exceeds safe landing distance (${roundCoord(allowedGap)} m).`,
          remediation: "Bring the drop landing zone closer to the ledge.",
          measured: { gap: roundCoord(span), maxGap: roundCoord(allowedGap) },
        });
      }
    }
  } else if (connector.kind === "threshold") {
    const maxGap =
      traversal === "walk"
        ? 0.1
        : Math.min(
            maxSafeJumpGap(deltaY),
            bidirectional ? maxSafeJumpGap(-deltaY) : Infinity,
          );
    const maxRise =
      traversal === "walk"
        ? LEVEL_PHYSICS.walkStepUpMax
        : LEVEL_PHYSICS.jumpStepUpMax;
    if (span > maxGap + 1e-4 || Math.abs(deltaY) > maxRise + 1e-4) {
      issues.push({
        code: "disconnected-threshold",
        connectorId: connector.id,
        message: `Threshold '${connector.id}' requires flush zones (gap ${roundCoord(span)} m, deltaY ${roundCoord(deltaY)} m exceeds '${traversal}' limit).`,
        remediation:
          "Place zones flush edge-to-edge for a threshold, or use 'walkway', 'bridge', or 'stairs'.",
        measured: {
          gap: roundCoord(span),
          maxGap: roundCoord(maxGap),
          deltaY: roundCoord(deltaY),
          maxRise,
        },
      });
    }
  }

  return {
    group,
    entities,
    descriptor: {
      connectorId: connector.id,
      groupId,
      kind: connector.kind,
      fromZoneId: fromZone.spec.id,
      toZoneId: toZone.spec.id,
      fromLanding: fromFrame.worldLanding,
      toLanding: toFrame.worldLanding,
      fromEdge: [
        fromFrame.worldPoint[0],
        fromFrame.worldSurfaceY,
        fromFrame.worldPoint[1],
      ],
      toEdge: [
        toFrame.worldPoint[0],
        toFrame.worldSurfaceY,
        toFrame.worldPoint[1],
      ],
      width: connector.width,
      traversal,
      bidirectional,
      steps,
    },
    fromEdge: fromEdgeName,
    toEdge: toEdgeName,
    fromOpening: {
      center: connector.from.offset,
      width: fromOpeningWidth,
      localFloorY: fromFrame.localEdgeSurfaceY,
    },
    toOpening: {
      center: connector.to.offset,
      width: toOpeningWidth,
      localFloorY: toFrame.localEdgeSurfaceY,
    },
    fromLocalAttach: [
      fromFrame.localPoint[0],
      fromFrame.localEdgeSurfaceY,
      fromFrame.localPoint[1],
    ],
    toLocalAttach: [
      toFrame.localPoint[0],
      toFrame.localEdgeSurfaceY,
      toFrame.localPoint[1],
    ],
  };
}

// ---------------------------------------------------------------------------
// Zone walls, endpoints, and deterministic seeded dressing materialization
// ---------------------------------------------------------------------------

function mergeIntervals(
  intervals: readonly { start: number; end: number; localFloorY: number }[],
): { start: number; end: number; localFloorY: number }[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number; localFloorY: number }[] = [
    { ...sorted[0] },
  ];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged.at(-1)!;
    const next = sorted[i];
    if (next.start <= prev.end + 0.02) {
      prev.end = Math.max(prev.end, next.end);
      prev.localFloorY = Math.max(prev.localFloorY, next.localFloorY);
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
}

function materializeZoneWalls(
  levelId: string,
  zone: ResolvedZone,
  openingsByEdge: ReadonlyMap<LevelZoneEdge, readonly WallOpeningInterval[]>,
  assetPolicy: LevelLayoutSpec["assetPolicy"],
  issues: LevelLayoutIssue[],
): Entity[] {
  const walls = zone.spec.walls;
  if (!walls) return [];

  const [width, depth] = zone.spec.size;
  const hw = width / 2;
  const hd = depth / 2;
  const wt = walls.thickness;
  const wallTopLocalY = roundCoord(
    zone.topWorldSurfaceY - zone.baseWorldSurfaceY + walls.height,
  );
  const hasNorth = walls.sides.includes("north");
  const hasSouth = walls.sides.includes("south");
  const entities: Entity[] = [];

  for (const side of walls.sides) {
    const isNS = side === "north" || side === "south";
    const spanMin = isNS ? -hw : -hd + (hasNorth ? wt : 0);
    const spanMax = isNS ? hw : hd - (hasSouth ? wt : 0);
    if (spanMax - spanMin < 0.05) continue;

    const rawOpenings: { start: number; end: number; localFloorY: number }[] =
      [];
    for (const opening of openingsByEdge.get(side) ?? []) {
      rawOpenings.push({
        start: opening.center - opening.width / 2,
        end: opening.center + opening.width / 2,
        localFloorY: opening.localFloorY,
      });
    }
    for (const explicit of walls.openings ?? []) {
      if (explicit.side !== side) continue;
      const start = explicit.offset - explicit.width / 2;
      const end = explicit.offset + explicit.width / 2;
      if (start < spanMin - 1e-4 || end > spanMax + 1e-4) {
        issues.push({
          code: "doorway-out-of-bounds",
          zoneId: zone.spec.id,
          message: `Explicit wall opening on ${side} wall of zone '${zone.spec.id}' extends past wall ends.`,
          remediation:
            "Adjust opening offset or width to stay inside the wall.",
        });
        continue;
      }
      const localX = isNS
        ? explicit.offset
        : side === "east"
          ? hw - wt
          : -hw + wt;
      const localZ = isNS
        ? side === "north"
          ? -hd + wt
          : hd - wt
        : explicit.offset;
      rawOpenings.push({
        start,
        end,
        localFloorY: zone.surfaceLocalYAt(localX, localZ),
      });
    }

    const merged = mergeIntervals(
      rawOpenings.map((o) => ({
        start: Math.max(spanMin, o.start),
        end: Math.min(spanMax, o.end),
        localFloorY: o.localFloorY,
      })),
    );

    // Emit solid/decorative wall segments between openings.
    const segments: [number, number][] = [];
    let cursor = spanMin;
    for (const opening of merged) {
      if (opening.start - cursor >= 0.05) {
        segments.push([cursor, opening.start]);
      }
      cursor = Math.max(cursor, opening.end);
    }
    if (spanMax - cursor >= 0.05) {
      segments.push([cursor, spanMax]);
    }

    segments.forEach(([segStart, segEnd], segIndex) => {
      const segLen = roundCoord(segEnd - segStart);
      const segCenter = roundCoord((segStart + segEnd) / 2);
      const localX = isNS
        ? segCenter
        : side === "east"
          ? roundCoord(hw - wt / 2)
          : roundCoord(-hw + wt / 2);
      const localZ = isNS
        ? side === "north"
          ? roundCoord(-hd + wt / 2)
          : roundCoord(hd - wt / 2)
        : segCenter;
      const boxScale: [number, number, number] = isNS
        ? [segLen, wallTopLocalY, wt]
        : [wt, wallTopLocalY, segLen];
      entities.push({
        id: levelZoneWallEntityId(levelId, zone.spec.id, side, segIndex),
        label: `${zone.spec.label} ${side} wall`,
        parentId: zone.groupId,
        position: [localX, roundCoord(wallTopLocalY / 2), localZ],
        scale: [1, 1, 1],
        color: walls.color,
        ...(walls.surface ? { surface: walls.surface } : {}),
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: [
            {
              shape: "box",
              position: [0, 0, 0],
              scale: boxScale,
              color: walls.color,
            },
          ],
        },
        behavior: {
          type: walls.collider === "decorative" ? "static" : "solid",
        },
        ...(assetPolicy ? { assetPolicy } : {}),
        stage: "ready",
      });
    });

    // Optional decorative lintels above doorway openings (always clear of player height).
    if (walls.lintels && walls.height >= 1.8) {
      merged.forEach((opening, openIndex) => {
        const lintelBottom =
          opening.localFloorY + Math.max(1.5, walls.height - 0.35);
        const lintelHeight = roundCoord(wallTopLocalY - lintelBottom);
        const openLen = roundCoord(opening.end - opening.start);
        if (lintelHeight < 0.12 || openLen < 0.2) return;
        const openCenter = roundCoord((opening.start + opening.end) / 2);
        const localX = isNS
          ? openCenter
          : side === "east"
            ? roundCoord(hw - wt / 2)
            : roundCoord(-hw + wt / 2);
        const localZ = isNS
          ? side === "north"
            ? roundCoord(-hd + wt / 2)
            : roundCoord(hd - wt / 2)
          : openCenter;
        const lintelColor = lerpColorHex(walls.color, "#2b2f38", 0.2);
        entities.push({
          id: levelZoneLintelEntityId(levelId, zone.spec.id, side, openIndex),
          label: `${zone.spec.label} doorway lintel`,
          parentId: zone.groupId,
          position: [
            localX,
            roundCoord(lintelBottom + lintelHeight / 2),
            localZ,
          ],
          scale: [1, 1, 1],
          color: lintelColor,
          geometry: {
            kind: "custom",
            detail: "refined",
            parts: [
              {
                shape: "box",
                position: [0, 0, 0],
                scale: isNS
                  ? [openLen, lintelHeight, wt]
                  : [wt, lintelHeight, openLen],
                color: lintelColor,
              },
            ],
          },
          behavior: { type: "static" },
          ...(assetPolicy ? { assetPolicy } : {}),
          stage: "ready",
        });
      });
    }
  }

  return entities;
}

const DEFAULT_DRESSING_PALETTE = [
  "#6fa36d",
  "#8f99a3",
  "#d8a45c",
  "#68b5b8",
  "#b47e63",
] as const;

const DEFAULT_DRESSING_KINDS: readonly LevelDressingKind[] = [
  "pillar",
  "rock",
  "lamp",
  "bush",
];

function densityDefaultCount(
  density: LevelZoneDressingSpec["density"],
  area: number,
): number {
  switch (density) {
    case "none":
      return 0;
    case "sparse":
      return Math.min(4, Math.max(2, Math.round(area / 28)));
    case "medium":
      return Math.min(8, Math.max(3, Math.round(area / 16)));
    case "rich":
      return Math.min(
        LEVEL_LAYOUT_LIMITS.maxDressingPerZone,
        Math.max(5, Math.round(area / 10)),
      );
  }
}

/**
 * A leafy rosette: rings of ever more upright leaves, each a thin box so
 * its facets catch the light. Rows are [ring radius, base height, length,
 * width, tilt, count, offset].
 */
const BUSH_RINGS = [
  [0.12, 0.015, 0.5, 0.26, 0.46, 6, 0.2],
  [0.06, 0.16, 0.52, 0.22, 1.02, 5, 0.75],
  [0.02, 0.3, 0.44, 0.18, 1.3, 3, 0.4],
] as const;

function bushParts(tones: readonly string[]) {
  const round = (value: number) => Number(value.toFixed(3));
  const parts: {
    shape: "box";
    position: [number, number, number];
    scale: [number, number, number];
    rotation: [number, number, number];
    color: string;
  }[] = [];
  BUSH_RINGS.forEach(
    ([radius, y, length, width, tilt, count, offset], ring) => {
      for (let i = 0; i < count; i++) {
        const angle = ((i + offset) / count) * Math.PI * 2;
        const lean = tilt + ((i % 3) - 1) * 0.08;
        const reach = radius + (length / 2) * Math.cos(lean);
        parts.push({
          shape: "box",
          position: [
            round(Math.cos(angle) * reach),
            round(y + (length / 2) * Math.sin(lean)),
            round(Math.sin(angle) * reach),
          ],
          scale: [length, 0.05, width],
          rotation: [0, round(-angle), round(lean)],
          color: tones[(i + ring * 2) % 5],
        });
      }
    },
  );
  return parts;
}

function buildDressingGeometry(
  kind: LevelDressingKind,
  color: string,
): {
  geometry: Entity["geometry"];
  baseOffsetY: number;
  radius: number;
  /** Per-axis scale of the prop before its uniform dressing scale. */
  scale?: readonly [number, number, number];
} {
  const accent = lerpColorHex(color, "#f2ebd9", 0.35);
  const dark = lerpColorHex(color, "#3d3a35", 0.35);
  switch (kind) {
    case "tree":
      return {
        geometry: { kind: "tree", detail: "refined" },
        baseOffsetY: 0,
        radius: 0.75,
      };
    case "rock":
      return {
        geometry: { kind: "rock", detail: "refined" },
        baseOffsetY: 0.14,
        radius: 0.65,
      };
    case "crystal":
      return {
        geometry: { kind: "crystal", detail: "refined" },
        baseOffsetY: 0.32,
        radius: 0.45,
      };
    case "flower":
      return {
        geometry: { kind: "flower", detail: "refined" },
        baseOffsetY: 0,
        radius: 0.35,
      };
    case "mushroom":
      return {
        geometry: { kind: "mushroom", detail: "refined" },
        baseOffsetY: 0,
        radius: 0.6,
      };
    case "arch":
      return {
        geometry: { kind: "arch", detail: "refined" },
        baseOffsetY: 0,
        radius: 0.9,
      };
    case "pillar":
      return {
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: [
            {
              shape: "box",
              position: [0, 0.12, 0],
              scale: [0.68, 0.24, 0.68],
              color: dark,
            },
            {
              shape: "cylinder",
              position: [0, 1.05, 0],
              scale: [0.22, 1.62, 0.22],
              color,
            },
            {
              shape: "box",
              position: [0, 1.95, 0],
              scale: [0.64, 0.18, 0.64],
              color: accent,
            },
          ],
        },
        baseOffsetY: 0,
        radius: 0.45,
      };
    case "crate":
      return {
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: [
            {
              shape: "box",
              position: [0, 0.36, 0],
              scale: [0.72, 0.72, 0.72],
              color,
            },
            {
              shape: "box",
              position: [0, 0.36, 0],
              scale: [0.76, 0.12, 0.76],
              color: dark,
            },
          ],
        },
        baseOffsetY: 0,
        radius: 0.48,
      };
    case "lamp":
      return {
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: [
            {
              shape: "cylinder",
              position: [0, 0.08, 0],
              scale: [0.22, 0.16, 0.22],
              color: dark,
            },
            {
              shape: "cylinder",
              position: [0, 0.9, 0],
              scale: [0.06, 1.5, 0.06],
              color: dark,
            },
            {
              shape: "sphere",
              position: [0, 1.76, 0],
              scale: [0.22, 0.24, 0.22],
              color: accent,
            },
          ],
        },
        baseOffsetY: 0,
        radius: 0.32,
      };
    case "bush":
      return {
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: bushParts([
            dark,
            lerpColorHex(color, "#3d3a35", 0.15),
            color,
            lerpColorHex(color, "#f2ebd9", 0.15),
            accent,
          ]),
        },
        baseOffsetY: 0,
        radius: 0.55,
      };
    case "boulder":
      // The faceted built-in rock, squeezed to the old two-sphere boulder's
      // footprint and height, with a darker stone chip at its foot. Like the
      // old two-tone boulder it then has a coloured sub-part, so generation
      // never maps one whole-object surface over it.
      return {
        geometry: {
          kind: "rock",
          detail: "refined",
          parts: [
            {
              shape: "box",
              position: [0.3, -0.06, 0.42],
              scale: [0.22, 0.16, 0.2],
              rotation: [0.3, 0.7, 0.25],
              color: dark,
            },
          ],
        },
        baseOffsetY: 0.12,
        radius: 0.65,
        scale: [0.775, 0.8, 0.88],
      };
  }
}

function pointToSegmentDistSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-8) return (px - ax) ** 2 + (pz - az) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  return (px - cx) ** 2 + (pz - cz) ** 2;
}

function materializeZoneDressing(
  levelId: string,
  levelSeed: number,
  zone: ResolvedZone,
  localExclusions: readonly { x: number; z: number; radius: number }[],
  corridorSpines: readonly (readonly [number, number, number, number])[],
  assetPolicy: LevelLayoutSpec["assetPolicy"],
  maxEntitiesRemaining: number,
): Entity[] {
  const dressing = zone.spec.dressing;
  if (!dressing) return [];
  const [width, depth] = zone.spec.size;
  const desiredCount =
    dressing.count ?? densityDefaultCount(dressing.density, width * depth);
  const targetCount = Math.min(
    desiredCount,
    LEVEL_LAYOUT_LIMITS.maxDressingPerZone,
    Math.max(0, maxEntitiesRemaining),
  );
  if (targetCount === 0) return [];

  const seed = hashString32(
    `${levelSeed}:${zone.spec.id}:${dressing.seed ?? 0}`,
  );
  const rand = createMulberry32(seed);
  const kinds = dressing.kinds ?? DEFAULT_DRESSING_KINDS;
  const palette = dressing.palette ?? DEFAULT_DRESSING_PALETTE;
  const [minScale, maxScale] = dressing.scaleRange ?? [0.75, 1.15];

  const walls = zone.spec.walls;
  const wt = walls ? walls.thickness : 0;
  const minX = -width / 2 + (walls?.sides.includes("west") ? wt : 0) + 0.55;
  const maxX = width / 2 - (walls?.sides.includes("east") ? wt : 0) - 0.55;
  const minZ = -depth / 2 + (walls?.sides.includes("north") ? wt : 0) + 0.55;
  const maxZ = depth / 2 - (walls?.sides.includes("south") ? wt : 0) - 0.55;
  if (minX >= maxX || minZ >= maxZ) return [];

  const placed: { x: number; z: number; radius: number }[] = [];
  const entities: Entity[] = [];
  const cornerPoints: readonly [number, number][] = [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ];

  const isClear = (x: number, z: number, radius: number): boolean => {
    for (const ex of localExclusions) {
      if (Math.hypot(x - ex.x, z - ex.z) < ex.radius + radius) return false;
    }
    const spineClearance = (dressing.solid ? 0.95 : 0.72) + radius;
    for (const [ax, az, bx, bz] of corridorSpines) {
      if (pointToSegmentDistSq(x, z, ax, az, bx, bz) < spineClearance ** 2) {
        return false;
      }
    }
    for (const prev of placed) {
      if (Math.hypot(x - prev.x, z - prev.z) < prev.radius + radius + 0.2) {
        return false;
      }
    }
    return true;
  };

  for (let slot = 0; slot < targetCount; slot += 1) {
    const kind = kinds[Math.floor(rand() * kinds.length)];
    const color = palette[Math.floor(rand() * palette.length)];
    const uniformScale = roundCoord(minScale + rand() * (maxScale - minScale));
    const yaw = roundCoord(rand() * Math.PI * 2);
    const spec = buildDressingGeometry(kind, color);
    const radius = spec.radius * uniformScale;

    let chosen: [number, number] | undefined;
    if (dressing.placement === "corners" && slot < cornerPoints.length) {
      const [cx, cz] = cornerPoints[slot];
      const jitterX = (rand() - 0.5) * Math.min(0.4, (maxX - minX) * 0.12);
      const jitterZ = (rand() - 0.5) * Math.min(0.4, (maxZ - minZ) * 0.12);
      const px = Math.max(minX, Math.min(maxX, cx + jitterX));
      const pz = Math.max(minZ, Math.min(maxZ, cz + jitterZ));
      if (isClear(px, pz, radius)) chosen = [px, pz];
    }

    if (!chosen) {
      for (let attempt = 0; attempt < 28; attempt += 1) {
        let px: number;
        let pz: number;
        if (dressing.placement === "perimeter") {
          const edgeIdx = Math.floor(rand() * 4);
          const inset =
            rand() * Math.min(0.65, Math.min(maxX - minX, maxZ - minZ) * 0.25);
          if (edgeIdx === 0) {
            px = minX + rand() * (maxX - minX);
            pz = minZ + inset;
          } else if (edgeIdx === 1) {
            px = minX + rand() * (maxX - minX);
            pz = maxZ - inset;
          } else if (edgeIdx === 2) {
            px = minX + inset;
            pz = minZ + rand() * (maxZ - minZ);
          } else {
            px = maxX - inset;
            pz = minZ + rand() * (maxZ - minZ);
          }
        } else {
          px = minX + rand() * (maxX - minX);
          pz = minZ + rand() * (maxZ - minZ);
        }
        if (isClear(px, pz, radius)) {
          chosen = [px, pz];
          break;
        }
      }
    }

    if (!chosen) continue;
    const [lx, lz] = chosen;
    const surfaceY = zone.surfaceLocalYAt(lx, lz);
    placed.push({ x: lx, z: lz, radius });
    entities.push({
      id: levelZonePropEntityId(levelId, zone.spec.id, entities.length),
      label: `${zone.spec.label} ${kind}`,
      parentId: zone.groupId,
      position: [
        roundCoord(lx),
        roundCoord(surfaceY + spec.baseOffsetY * uniformScale),
        roundCoord(lz),
      ],
      scale: spec.scale
        ? [
            roundCoord(spec.scale[0] * uniformScale),
            roundCoord(spec.scale[1] * uniformScale),
            roundCoord(spec.scale[2] * uniformScale),
          ]
        : [uniformScale, uniformScale, uniformScale],
      ...(Math.abs(yaw) > 1e-6 ? { rotation: [0, yaw, 0] } : {}),
      color,
      geometry: spec.geometry,
      behavior: { type: dressing.solid ? "solid" : "static" },
      ...(assetPolicy ? { assetPolicy } : {}),
      stage: "ready",
    });
  }

  return entities;
}

function materializeSingleZone(
  levelId: string,
  levelSeed: number,
  zone: ResolvedZone,
  openingsByEdge: ReadonlyMap<LevelZoneEdge, readonly WallOpeningInterval[]>,
  connectorLocalAnchors: readonly {
    connectorId: string;
    localAttach: readonly [number, number, number];
    localLanding: readonly [number, number, number];
    width: number;
  }[],
  assetPolicy: LevelLayoutSpec["assetPolicy"],
  maxEntitiesRemaining: number,
  issues: LevelLayoutIssue[],
): {
  group: Group;
  entities: Entity[];
  endpoints: ConnectivityEndpointDescriptor[];
  zoneDescriptor: ConnectivityZoneDescriptor;
} {
  const [width, depth] = zone.spec.size;
  const entities: Entity[] = [];
  const floorEntityIds: string[] = [];

  // 1. Floor platform(s).
  for (const tier of zone.tiers) {
    const id =
      zone.tiers.length === 1
        ? levelZoneFloorEntityId(levelId, zone.spec.id)
        : levelZoneFloorEntityId(levelId, zone.spec.id, tier.index);
    const { posY, scaleY } = makePlatformPlacement(
      tier.localTopY,
      tier.thickness,
    );
    floorEntityIds.push(id);
    entities.push({
      id,
      label:
        zone.tiers.length === 1
          ? `${zone.spec.label} floor`
          : `${zone.spec.label} terrace ${tier.index + 1}`,
      parentId: zone.groupId,
      position: [tier.localX, posY, tier.localZ],
      scale: [tier.width, scaleY, tier.depth],
      color: tier.color,
      ...(zone.spec.floor?.surface ? { surface: zone.spec.floor.surface } : {}),
      geometry: {
        kind: "platform",
        detail: "refined",
        tint: tier.color,
      },
      behavior: { type: "static" },
      ...(assetPolicy ? { assetPolicy } : {}),
      stage: "ready",
    });
  }

  // 2. Perimeter walls & doorway lintels.
  const wallEntities = materializeZoneWalls(
    levelId,
    zone,
    openingsByEdge,
    assetPolicy,
    issues,
  );
  entities.push(...wallEntities);

  // 3. Explicit route endpoints & optional visual markers.
  const endpoints: ConnectivityEndpointDescriptor[] = [];
  const walls = zone.spec.walls;
  const wt = walls ? walls.thickness : 0;
  const minEpX = -width / 2 + (walls?.sides.includes("west") ? wt : 0) + 0.3;
  const maxEpX = width / 2 - (walls?.sides.includes("east") ? wt : 0) - 0.3;
  const minEpZ = -depth / 2 + (walls?.sides.includes("north") ? wt : 0) + 0.3;
  const maxEpZ = depth / 2 - (walls?.sides.includes("south") ? wt : 0) - 0.3;

  const groupAnchors: NonNullable<Group["anchors"]> = [
    {
      name: "center",
      position: [0, roundCoord(zone.surfaceLocalYAt(0, 0)), 0],
    },
    {
      name: "bounds_half",
      position: [
        roundCoord(width / 2),
        roundCoord(zone.topWorldSurfaceY - zone.baseWorldSurfaceY),
        roundCoord(depth / 2),
      ],
    },
  ];

  const localExclusions: { x: number; z: number; radius: number }[] = [];
  const localKeyPoints: [number, number][] = [];

  for (const endpoint of zone.spec.endpoints ?? []) {
    const [ox, oz] = endpoint.offset;
    if (
      ox < minEpX - 1e-4 ||
      ox > maxEpX + 1e-4 ||
      oz < minEpZ - 1e-4 ||
      oz > maxEpZ + 1e-4
    ) {
      issues.push({
        code: "endpoint-out-of-bounds",
        zoneId: zone.spec.id,
        endpointId: endpoint.id,
        message: `Endpoint '${endpoint.id}' offset [${ox}, ${oz}] lies outside the clear walkable floor of zone '${zone.spec.id}'.`,
        remediation:
          "Move endpoint.offset inside the zone's interior bounds away from edges and walls.",
      });
    }
    const localY = roundCoord(zone.surfaceLocalYAt(ox, oz));
    const [wx, wz] = localToWorldXZ(
      ox,
      oz,
      zone.worldCenter[0],
      zone.worldCenter[1],
      zone.spec.rotationY,
    );
    const worldY = roundCoord(zone.baseWorldSurfaceY + localY);
    endpoints.push({
      id: endpoint.id,
      zoneId: zone.spec.id,
      role: endpoint.role,
      worldPosition: [roundCoord(wx), worldY, roundCoord(wz)],
      playerSpawn: [
        roundCoord(wx),
        roundCoord(worldY + LEVEL_PHYSICS.playerHalfHeight),
        roundCoord(wz),
      ],
    });
    if (groupAnchors.length < MAX_GROUP_ANCHORS) {
      groupAnchors.push({
        name: `ep_${endpoint.role}_${endpoint.id}`,
        position: [roundCoord(ox), localY, roundCoord(oz)],
      });
    }
    localExclusions.push({ x: ox, z: oz, radius: 0.9 });
    localKeyPoints.push([ox, oz]);

    if (endpoint.marker !== "none") {
      const markerColor =
        endpoint.color ??
        (endpoint.role === "spawn"
          ? "#5ec49b"
          : endpoint.role === "goal" || endpoint.role === "portal"
            ? "#f0b956"
            : "#73b5e8");
      const parts =
        endpoint.marker === "beacon"
          ? [
              {
                shape: "cylinder" as const,
                position: [0, 0.04, 0] as [number, number, number],
                scale: [0.55, 0.08, 0.55] as [number, number, number],
                color: markerColor,
              },
              {
                shape: "sphere" as const,
                position: [0, 0.85, 0] as [number, number, number],
                scale: [0.22, 0.22, 0.22] as [number, number, number],
                color: lerpColorHex(markerColor, "#ffffff", 0.35),
              },
            ]
          : [
              {
                shape: "cylinder" as const,
                position: [0, 0.03, 0] as [number, number, number],
                scale: [0.55, 0.06, 0.55] as [number, number, number],
                color: markerColor,
              },
            ];
      entities.push({
        id: levelZoneEndpointEntityId(levelId, zone.spec.id, endpoint.id),
        label: `${zone.spec.label} ${endpoint.role}`,
        parentId: zone.groupId,
        position: [roundCoord(ox), localY, roundCoord(oz)],
        scale: [1, 1, 1],
        color: markerColor,
        geometry: {
          kind: "custom",
          detail: "refined",
          parts,
        },
        behavior: { type: "static" },
        ...(assetPolicy ? { assetPolicy } : {}),
        stage: "ready",
      });
    }
  }

  for (const conn of connectorLocalAnchors) {
    if (groupAnchors.length < MAX_GROUP_ANCHORS) {
      groupAnchors.push({
        name: `conn_${conn.connectorId}`,
        position: [
          conn.localAttach[0],
          conn.localAttach[1],
          conn.localAttach[2],
        ],
      });
    }
    localExclusions.push({
      x: conn.localLanding[0],
      z: conn.localLanding[2],
      radius: conn.width / 2 + 0.55,
    });
    localKeyPoints.push([conn.localLanding[0], conn.localLanding[2]]);
  }

  // Build intra-zone corridor spines between every pair of doorway landings / endpoints
  // (plus center) so deterministic dressing never clutters the natural walking lines.
  const corridorSpines: [number, number, number, number][] = [];
  if (localKeyPoints.length >= 2) {
    for (let i = 0; i < localKeyPoints.length; i += 1) {
      for (let j = i + 1; j < localKeyPoints.length; j += 1) {
        corridorSpines.push([
          localKeyPoints[i][0],
          localKeyPoints[i][1],
          localKeyPoints[j][0],
          localKeyPoints[j][1],
        ]);
      }
    }
  } else if (localKeyPoints.length === 1) {
    corridorSpines.push([0, 0, localKeyPoints[0][0], localKeyPoints[0][1]]);
  }

  // 4. Deterministic seeded dressing.
  const remainingForDressing = Math.max(
    0,
    maxEntitiesRemaining - entities.length,
  );
  const dressingEntities = materializeZoneDressing(
    levelId,
    levelSeed,
    zone,
    localExclusions,
    corridorSpines,
    assetPolicy,
    remainingForDressing,
  );
  entities.push(...dressingEntities);

  const group: Group = {
    id: zone.groupId,
    label: zone.spec.label,
    parentId: levelRootGroupId(levelId),
    position: [
      roundCoord(zone.spec.center[0]),
      zone.localGroupY,
      roundCoord(zone.spec.center[1]),
    ],
    ...(Math.abs(zone.spec.rotationY) > 1e-9
      ? { rotation: [0, roundCoord(zone.spec.rotationY), 0] }
      : {}),
    scale: [1, 1, 1],
    anchors: groupAnchors,
  };

  return {
    group,
    entities,
    endpoints,
    zoneDescriptor: {
      zoneId: zone.spec.id,
      groupId: zone.groupId,
      worldCenter: zone.worldCenter,
      width,
      depth,
      rotationY: zone.spec.rotationY,
      floorEntityIds,
      minSurfaceY: zone.baseWorldSurfaceY,
      maxSurfaceY: zone.topWorldSurfaceY,
      internalTraversal: zone.internalTraversal,
      minStepTread: zone.minStepTread,
      allowDeadEnd: zone.spec.allowDeadEnd,
    },
  };
}

// ---------------------------------------------------------------------------
// Core build & validation pipeline
// ---------------------------------------------------------------------------

export interface BuiltLevelLayout {
  readonly levelId: string;
  readonly spec: LevelLayoutSpec;
  readonly rootGroup: Group;
  readonly groups: Group[];
  readonly entities: Entity[];
  readonly report: LevelConnectivityReport;
}

interface ComposedLevelInternal {
  readonly built: BuiltLevelLayout;
  readonly descriptors: {
    readonly zones: ConnectivityZoneDescriptor[];
    readonly endpoints: ConnectivityEndpointDescriptor[];
    readonly connectors: ConnectivityConnectorDescriptor[];
    readonly routes: ConnectivityRouteDescriptor[];
  };
}

export interface BuildLevelLayoutOptions {
  /** Existing scene context used when validating against external authored obstacles. */
  readonly existingProject?: Pick<Project, "groups" | "entities" | "game">;
  /** Marks connectivity failures as revision regressions when called from zone revision. */
  readonly isRevision?: boolean;
}

export type LevelLayoutResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly error: LevelLayoutError;
      readonly issues: readonly LevelLayoutIssue[];
    };

function parseOrThrowSpec(input: unknown): LevelLayoutSpec {
  const parsed = levelLayoutSpecSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issues: LevelLayoutIssue[] = parsed.error.issues.map((issue) => ({
    code: "invalid-level-spec",
    message: `${issue.path.join(".") || "level"}: ${issue.message}`,
    remediation: "Provide a valid bounded level layout specification.",
  }));
  throw new LevelLayoutError(
    "invalid-level-spec",
    issues[0]?.message ?? "Invalid level layout specification.",
    issues,
  );
}

function validateSpecReferences(
  spec: LevelLayoutSpec,
  issues: LevelLayoutIssue[],
): {
  zoneIds: Set<string>;
  endpointToZone: Map<string, string>;
} {
  const zoneIds = new Set<string>();
  const endpointToZone = new Map<string, string>();
  for (const zone of spec.zones) {
    if (zoneIds.has(zone.id)) {
      issues.push({
        code: "duplicate-id",
        zoneId: zone.id,
        message: `Duplicate zone ID '${zone.id}'.`,
        remediation: "Give every zone a unique ID within the level.",
      });
    }
    zoneIds.add(zone.id);
    for (const ep of zone.endpoints ?? []) {
      if (endpointToZone.has(ep.id)) {
        issues.push({
          code: "duplicate-id",
          zoneId: zone.id,
          endpointId: ep.id,
          message: `Duplicate endpoint ID '${ep.id}'.`,
          remediation:
            "Give every route endpoint a unique ID across the level.",
        });
      }
      endpointToZone.set(ep.id, zone.id);
    }
  }

  const connectorIds = new Set<string>();
  const incidentCounts = new Map<string, number>();
  for (const connector of spec.connectors) {
    if (connectorIds.has(connector.id)) {
      issues.push({
        code: "duplicate-id",
        connectorId: connector.id,
        message: `Duplicate connector ID '${connector.id}'.`,
        remediation: "Give every connector a unique ID within the level.",
      });
    }
    connectorIds.add(connector.id);
    for (const end of [connector.from, connector.to]) {
      if (!zoneIds.has(end.zoneId)) {
        issues.push({
          code: "unknown-zone",
          connectorId: connector.id,
          zoneId: end.zoneId,
          message: `Connector '${connector.id}' references unknown zone '${end.zoneId}'.`,
          remediation: "Reference an existing zone ID in level.zones.",
        });
      } else {
        const count = (incidentCounts.get(end.zoneId) ?? 0) + 1;
        incidentCounts.set(end.zoneId, count);
        if (count > LEVEL_LAYOUT_LIMITS.maxIncidentConnectorsPerZone) {
          issues.push({
            code: "invalid-level-spec",
            zoneId: end.zoneId,
            connectorId: connector.id,
            message: `Zone '${end.zoneId}' exceeds the ${LEVEL_LAYOUT_LIMITS.maxIncidentConnectorsPerZone}-connector limit.`,
            remediation: "Split connections across multiple zones.",
          });
        }
      }
    }
  }

  const routeIds = new Set<string>();
  for (const route of spec.routes) {
    if (routeIds.has(route.id)) {
      issues.push({
        code: "duplicate-id",
        routeId: route.id,
        message: `Duplicate route ID '${route.id}'.`,
        remediation: "Give every route a unique ID.",
      });
    }
    routeIds.add(route.id);
    for (const epId of [route.from, ...(route.waypoints ?? []), route.to]) {
      if (!endpointToZone.has(epId)) {
        issues.push({
          code: "unknown-endpoint",
          routeId: route.id,
          endpointId: epId,
          message: `Route '${route.id}' references unknown endpoint '${epId}'.`,
          remediation:
            "Declare the endpoint in a zone's endpoints array before referencing it in routes.",
        });
      }
    }
  }

  return { zoneIds, endpointToZone };
}

function composeLevel(
  spec: LevelLayoutSpec,
  options: BuildLevelLayoutOptions = {},
): ComposedLevelInternal {
  const issues: LevelLayoutIssue[] = [];
  validateSpecReferences(spec, issues);
  if (issues.length > 0) {
    throw new LevelLayoutError(issues[0].code, issues[0].message, issues);
  }

  // 1. Resolve every zone's geometry and check zone-vs-zone 3D overlaps.
  const resolvedZones = new Map<string, ResolvedZone>();
  for (const zone of spec.zones) {
    resolvedZones.set(
      zone.id,
      resolveZoneGeometry(spec.id, spec.origin, zone, issues),
    );
  }
  checkZoneOverlaps([...resolvedZones.values()], issues);

  // 2. Materialize connectors and collect doorway openings for walled zones.
  const openingsByZone = new Map<
    string,
    Map<LevelZoneEdge, WallOpeningInterval[]>
  >();
  const connectorAnchorsByZone = new Map<
    string,
    {
      connectorId: string;
      localAttach: readonly [number, number, number];
      localLanding: readonly [number, number, number];
      width: number;
    }[]
  >();
  for (const zone of spec.zones) {
    openingsByZone.set(zone.id, new Map());
    connectorAnchorsByZone.set(zone.id, []);
  }

  const builtConnectors: BuiltConnectorResult[] = [];
  for (const connector of spec.connectors) {
    const fromZone = resolvedZones.get(connector.from.zoneId)!;
    const toZone = resolvedZones.get(connector.to.zoneId)!;
    const built = buildConnector(
      spec.id,
      spec.origin,
      connector,
      fromZone,
      toZone,
      spec.assetPolicy,
      issues,
    );
    builtConnectors.push(built);

    const addOpening = (
      zoneId: string,
      edge: LevelZoneEdge,
      opening: WallOpeningInterval,
    ) => {
      const map = openingsByZone.get(zoneId)!;
      const list = map.get(edge) ?? [];
      list.push(opening);
      map.set(edge, list);
    };
    addOpening(fromZone.spec.id, built.fromEdge, built.fromOpening);
    addOpening(toZone.spec.id, built.toEdge, built.toOpening);

    const fromLocalLanding = worldToLocalXZ(
      built.descriptor.fromLanding[0],
      built.descriptor.fromLanding[2],
      fromZone.worldCenter[0],
      fromZone.worldCenter[1],
      fromZone.spec.rotationY,
    );
    const toLocalLanding = worldToLocalXZ(
      built.descriptor.toLanding[0],
      built.descriptor.toLanding[2],
      toZone.worldCenter[0],
      toZone.worldCenter[1],
      toZone.spec.rotationY,
    );
    connectorAnchorsByZone.get(fromZone.spec.id)!.push({
      connectorId: connector.id,
      localAttach: built.fromLocalAttach,
      localLanding: [
        roundCoord(fromLocalLanding[0]),
        roundCoord(
          built.descriptor.fromLanding[1] - fromZone.baseWorldSurfaceY,
        ),
        roundCoord(fromLocalLanding[1]),
      ],
      width: connector.width,
    });
    connectorAnchorsByZone.get(toZone.spec.id)!.push({
      connectorId: connector.id,
      localAttach: built.toLocalAttach,
      localLanding: [
        roundCoord(toLocalLanding[0]),
        roundCoord(built.descriptor.toLanding[1] - toZone.baseWorldSurfaceY),
        roundCoord(toLocalLanding[1]),
      ],
      width: connector.width,
    });
  }

  // 3. Materialize every zone (floors, carved walls, endpoints, deterministic dressing).
  const seedAnchorName = `seed_${(spec.seed >>> 0).toString(16).padStart(8, "0")}`;
  const rootAnchors: NonNullable<Group["anchors"]> = [
    { name: "origin", position: [0, 0, 0] },
    { name: seedAnchorName, position: [0, 0, 0] },
  ];
  if (spec.assetPolicy) {
    rootAnchors.push({
      name: `policy_${spec.assetPolicy.replace("-", "_")}`,
      position: [0, 0, 0],
    });
  }
  const rootGroup: Group = {
    id: levelRootGroupId(spec.id),
    label: spec.label,
    position: [
      roundCoord(spec.origin[0]),
      roundCoord(spec.origin[1]),
      roundCoord(spec.origin[2]),
    ],
    scale: [1, 1, 1],
    anchors: rootAnchors,
  };

  const existingGroupCount = options.existingProject?.groups?.length ?? 0;
  const existingEntityCount = options.existingProject?.entities.length ?? 0;
  const connectorEntityCount = builtConnectors.reduce(
    (sum, item) => sum + item.entities.length,
    0,
  );
  const groups: Group[] = [rootGroup];
  const entities: Entity[] = [];
  const allEndpoints: ConnectivityEndpointDescriptor[] = [];
  const zoneDescriptors: ConnectivityZoneDescriptor[] = [];

  for (const zoneSpec of spec.zones) {
    const resolved = resolvedZones.get(zoneSpec.id)!;
    const remainingBudget =
      MAX_SCENE_ENTITIES -
      existingEntityCount -
      connectorEntityCount -
      entities.length;
    const builtZone = materializeSingleZone(
      spec.id,
      spec.seed,
      resolved,
      openingsByZone.get(zoneSpec.id)!,
      connectorAnchorsByZone.get(zoneSpec.id)!,
      spec.assetPolicy,
      remainingBudget,
      issues,
    );
    groups.push(builtZone.group);
    entities.push(...builtZone.entities);
    allEndpoints.push(...builtZone.endpoints);
    zoneDescriptors.push(builtZone.zoneDescriptor);
  }

  for (const builtConn of builtConnectors) {
    groups.push(builtConn.group);
    entities.push(...builtConn.entities);
  }

  // 4. Enforce global Orbsie scene group/entity limits before connectivity search.
  if (existingGroupCount + groups.length > MAX_SCENE_GROUPS) {
    issues.push({
      code: "group-limit",
      message: `Level '${spec.id}' would bring total scene groups to ${existingGroupCount + groups.length}, exceeding the ${MAX_SCENE_GROUPS}-group limit.`,
      remediation: "Reduce the number of zones or connectors in the level.",
      measured: {
        totalGroups: existingGroupCount + groups.length,
        limit: MAX_SCENE_GROUPS,
      },
    });
  }
  if (existingEntityCount + entities.length > MAX_SCENE_ENTITIES) {
    issues.push({
      code: "entity-limit",
      message: `Level '${spec.id}' would bring total scene entities to ${existingEntityCount + entities.length}, exceeding the ${MAX_SCENE_ENTITIES}-entity limit.`,
      remediation:
        "Reduce dressing density, wall segments, or step counts to stay within 160 entities.",
      measured: {
        totalEntities: existingEntityCount + entities.length,
        limit: MAX_SCENE_ENTITIES,
      },
    });
  }

  if (issues.length > 0) {
    throw new LevelLayoutError(issues[0].code, issues[0].message, issues);
  }

  // 4b. Check for ID collisions against existing project nodes before scene resolution.
  if (options.existingProject) {
    const occupied = new Set([
      ...(options.existingProject.groups ?? []).map((g) => g.id),
      ...options.existingProject.entities.map((e) => e.id),
    ]);
    const duplicateIds = [
      ...groups.filter((g) => occupied.has(g.id)).map((g) => g.id),
      ...entities.filter((e) => occupied.has(e.id)).map((e) => e.id),
    ];
    if (duplicateIds.length > 0) {
      throw new LevelLayoutError(
        "duplicate-scene-id",
        `Level layout identifier(s) already exist in the scene: ${duplicateIds.join(", ")}.`,
        [
          {
            code: "duplicate-scene-id",
            entityIds: duplicateIds,
            message: `Level layout identifier(s) already exist in the scene: ${duplicateIds.join(", ")}.`,
            remediation:
              "Choose a distinct level id or use revise_level_zone to edit an existing zone.",
          },
        ],
      );
    }
  }

  // 5. Run real materialized-scene connectivity and playability verification!
  const combinedGroups = [
    ...(options.existingProject?.groups ?? []),
    ...groups,
  ];
  const combinedEntities = [
    ...(options.existingProject?.entities ?? []),
    ...entities,
  ];
  const routeDescriptors: ConnectivityRouteDescriptor[] = spec.routes.map(
    (route) => ({
      id: route.id,
      fromEndpointId: route.from,
      toEndpointId: route.to,
      waypointEndpointIds: route.waypoints ?? [],
      mode: route.mode,
      requireReturn: route.requireReturn,
    }),
  );
  const report = verifyMaterializedLevelConnectivity({
    groups: combinedGroups,
    entities: combinedEntities,
    zones: zoneDescriptors,
    endpoints: allEndpoints,
    connectors: builtConnectors.map((c) => c.descriptor),
    routes: routeDescriptors,
    isRevision: options.isRevision,
  });

  if (!report.ok) {
    throw new LevelLayoutError(
      report.issues[0].code,
      report.issues[0].message,
      report.issues,
    );
  }

  return {
    built: {
      levelId: spec.id,
      spec,
      rootGroup,
      groups,
      entities,
      report,
    },
    descriptors: {
      zones: zoneDescriptors,
      endpoints: allEndpoints,
      connectors: builtConnectors.map((c) => c.descriptor),
      routes: routeDescriptors,
    },
  };
}

/**
 * Build and physically verify a connected non-grid spatial level from a
 * `build_level_layout` command (or `LevelLayoutSpec`). Throws `LevelLayoutError`
 * on invalid geometry, incompatible colliders, or disconnected/unplayable routes.
 */
export function buildLevelLayout(
  input: BuildLevelLayoutCommandInput | LevelLayoutSpecInput,
  options?: BuildLevelLayoutOptions,
): BuiltLevelLayout {
  const specInput =
    typeof input === "object" && input !== null && "type" in input
      ? (() => {
          const parsed = buildLevelLayoutSchema.safeParse(input);
          if (!parsed.success) {
            const issues: LevelLayoutIssue[] = parsed.error.issues.map(
              (issue) => ({
                code: "invalid-level-spec",
                message: `${issue.path.join(".") || "command"}: ${issue.message}`,
                remediation:
                  "Provide a valid build_level_layout command matching the schema.",
              }),
            );
            throw new LevelLayoutError(
              "invalid-level-spec",
              issues[0]?.message ?? "Invalid build_level_layout command.",
              issues,
            );
          }
          const { type: _type, ...rest } = parsed.data;
          return rest;
        })()
      : parseOrThrowSpec(input);
  return composeLevel(specInput, options).built;
}

export function tryBuildLevelLayout(
  input: unknown,
  options?: BuildLevelLayoutOptions,
): LevelLayoutResult<BuiltLevelLayout> {
  try {
    return {
      ok: true,
      value: buildLevelLayout(input as BuildLevelLayoutCommandInput, options),
    };
  } catch (error) {
    if (error instanceof LevelLayoutError) {
      return { ok: false, error, issues: error.issues };
    }
    const wrapped = new LevelLayoutError(
      "invalid-level-spec",
      error instanceof Error ? error.message : "Level build failed.",
    );
    return { ok: false, error: wrapped, issues: wrapped.issues };
  }
}

export function validateLevelLayout(
  input: unknown,
  options?: BuildLevelLayoutOptions,
): LevelLayoutResult<LevelConnectivityReport> {
  const result = tryBuildLevelLayout(input, options);
  return result.ok ? { ok: true, value: result.value.report } : result;
}

// ---------------------------------------------------------------------------
// Atomic project-level apply & safe isolated zone revision
// ---------------------------------------------------------------------------

export interface AppliedLevelLayoutChange {
  readonly groups: Group[];
  readonly entities: Entity[];
  readonly addedGroupIds: readonly string[];
  readonly addedEntityIds: readonly string[];
  readonly removedGroupIds: readonly string[];
  readonly removedEntityIds: readonly string[];
  readonly updatedZoneIds: readonly string[];
  readonly updatedConnectorIds: readonly string[];
  readonly report: LevelConnectivityReport;
}

/**
 * Atomically apply `build_level_layout` to an existing project, rejecting ID
 * collisions, budget overruns, or collisions with existing authored obstacles.
 */
export function applyBuildLevelLayout(
  project: Pick<Project, "groups" | "entities" | "game">,
  command: BuildLevelLayoutCommandInput,
): AppliedLevelLayoutChange {
  const existingGroups = project.groups ?? [];
  const existingEntities = project.entities;
  const built = buildLevelLayout(command, { existingProject: project });

  const occupied = new Set([
    ...existingGroups.map((g) => g.id),
    ...existingEntities.map((e) => e.id),
  ]);
  const duplicateIds = [
    ...built.groups.filter((g) => occupied.has(g.id)).map((g) => g.id),
    ...built.entities.filter((e) => occupied.has(e.id)).map((e) => e.id),
  ];
  if (duplicateIds.length > 0) {
    throw new LevelLayoutError(
      "duplicate-scene-id",
      `Level layout identifier(s) already exist in the scene: ${duplicateIds.join(", ")}.`,
      [
        {
          code: "duplicate-scene-id",
          entityIds: duplicateIds,
          message: `Level layout identifier(s) already exist in the scene: ${duplicateIds.join(", ")}.`,
          remediation:
            "Choose a distinct level id or use revise_level_zone to edit an existing zone.",
        },
      ],
    );
  }

  const nextGroups = [...existingGroups, ...built.groups];
  const nextEntities = [...existingEntities, ...built.entities];
  // Final scene-graph validation.
  try {
    resolveSceneTransforms({ groups: nextGroups, entities: nextEntities });
  } catch (error) {
    throw new LevelLayoutError(
      "scene-graph-invalid",
      error instanceof Error ? error.message : "Invalid combined scene graph.",
    );
  }

  return {
    groups: nextGroups,
    entities: nextEntities,
    addedGroupIds: built.groups.map((g) => g.id),
    addedEntityIds: built.entities.map((e) => e.id),
    removedGroupIds: [],
    removedEntityIds: [],
    updatedZoneIds: built.spec.zones.map((z) => z.id),
    updatedConnectorIds: built.spec.connectors.map((c) => c.id),
    report: built.report,
  };
}

export function tryApplyBuildLevelLayout(
  project: Pick<Project, "groups" | "entities" | "game">,
  command: unknown,
): LevelLayoutResult<AppliedLevelLayoutChange> {
  try {
    return {
      ok: true,
      value: applyBuildLevelLayout(
        project,
        command as BuildLevelLayoutCommandInput,
      ),
    };
  } catch (error) {
    if (error instanceof LevelLayoutError) {
      return { ok: false, error, issues: error.issues };
    }
    const wrapped = new LevelLayoutError(
      "invalid-level-spec",
      error instanceof Error ? error.message : "Failed to apply level layout.",
    );
    return { ok: false, error: wrapped, issues: wrapped.issues };
  }
}

function assertPreservedReferences(
  project: Pick<Project, "entities" | "game">,
  removedEntityIds: ReadonlySet<string>,
  nextEntityIds: ReadonlySet<string>,
  survivingEntities: readonly Entity[],
): void {
  const brokenRefs: string[] = [];

  if (project.game) {
    for (const refId of collectGameProgramEntityIds(project.game)) {
      if (removedEntityIds.has(refId) && !nextEntityIds.has(refId)) {
        brokenRefs.push(refId);
      }
    }
  }

  for (const entity of survivingEntities) {
    if (
      entity.geometrySourceId &&
      removedEntityIds.has(entity.geometrySourceId) &&
      !nextEntityIds.has(entity.geometrySourceId)
    ) {
      brokenRefs.push(entity.geometrySourceId);
    }
  }

  if (brokenRefs.length > 0) {
    const unique = [...new Set(brokenRefs)].sort();
    throw new LevelLayoutError(
      "referenced-entity-removed",
      `Zone revision would remove entity ID(s) still referenced by game rules or linked copies: ${unique.join(", ")}.`,
      [
        {
          code: "referenced-entity-removed",
          entityIds: unique,
          message: `Zone revision would remove entity ID(s) still referenced by game rules or linked copies: ${unique.join(", ")}.`,
          remediation:
            "Keep the referenced entities in the revised zone or update game rules / linked copies first.",
        },
      ],
    );
  }
}

/**
 * Reconstruct connectivity descriptors for untouched zones and connectors directly
 * from an existing Orbsie `Project` (via standard scene groups, platforms, and anchors).
 */
function inspectExistingProjectLevel(
  project: Pick<Project, "groups" | "entities">,
  levelId: string,
  excludeZoneId: string,
  excludeConnectorIds: ReadonlySet<string>,
): {
  rootGroup: Group;
  levelSeed: number;
  assetPolicy: LevelLayoutSpec["assetPolicy"];
  untouchedZoneDescriptors: ConnectivityZoneDescriptor[];
  untouchedEndpoints: ConnectivityEndpointDescriptor[];
  untouchedConnectors: ConnectivityConnectorDescriptor[];
  untouchedZoneById: Map<string, ResolvedZone>;
  untouchedConnectorSpecs: Map<
    string,
    {
      fromZoneId: string;
      toZoneId: string;
      width: number;
      fromWorld: readonly [number, number, number];
      toWorld: readonly [number, number, number];
      kind: ConnectivityConnectorDescriptor["kind"];
      traversal: LevelTraversalMode;
      bidirectional: boolean;
    }
  >;
} {
  const groups = project.groups ?? [];
  const rootGroup = groups.find((g) => g.id === levelRootGroupId(levelId));
  if (!rootGroup) {
    throw new LevelLayoutError(
      "missing-level-group",
      `Level group '${levelId}' does not exist in the project.`,
      [
        {
          code: "missing-level-group",
          message: `Level group '${levelId}' does not exist in the project.`,
          remediation:
            "Build the level first with build_level_layout before revising a zone.",
        },
      ],
    );
  }

  const targetZoneGroupId = levelZoneGroupId(levelId, excludeZoneId);
  if (!groups.some((g) => g.id === targetZoneGroupId)) {
    throw new LevelLayoutError(
      "missing-zone-group",
      `Zone '${excludeZoneId}' does not exist in level '${levelId}'.`,
      [
        {
          code: "missing-zone-group",
          zoneId: excludeZoneId,
          message: `Zone '${excludeZoneId}' does not exist in level '${levelId}'.`,
          remediation: "Target an existing zoneId within the level.",
        },
      ],
    );
  }

  const scene = resolveSceneTransforms({
    groups,
    entities: project.entities,
  });

  // Recover level seed and assetPolicy encoded in rootGroup anchors.
  const seedAnchor = rootGroup.anchors?.find((a) =>
    /^seed_[0-9a-f]{8}$/.test(a.name),
  );
  const levelSeed = seedAnchor ? parseInt(seedAnchor.name.slice(5), 16) | 0 : 1;
  const policyAnchor = rootGroup.anchors?.find(
    (a) => a.name === "policy_new_only" || a.name === "policy_catalog_allowed",
  );
  const assetPolicy: LevelLayoutSpec["assetPolicy"] =
    policyAnchor?.name === "policy_new_only"
      ? "new-only"
      : policyAnchor?.name === "policy_catalog_allowed"
        ? "catalog-allowed"
        : undefined;

  const untouchedZoneDescriptors: ConnectivityZoneDescriptor[] = [];
  const untouchedEndpoints: ConnectivityEndpointDescriptor[] = [];
  const untouchedZoneById = new Map<string, ResolvedZone>();

  for (const group of groups) {
    const parsed = parseOwnedLevelGroupId(levelId, group.id);
    if (!parsed || parsed.kind !== "zone" || parsed.zoneId === excludeZoneId) {
      continue;
    }
    const zoneId = parsed.zoneId;
    const resolvedGroup = scene.groups.get(group.id)!;
    const worldCenter: [number, number] = [
      roundCoord(resolvedGroup.worldPosition[0]),
      roundCoord(resolvedGroup.worldPosition[2]),
    ];
    const rotationY = group.rotation?.[1] ?? 0;

    const floorEntities = project.entities.filter(
      (entity) =>
        isOwnedLevelZoneEntityId(levelId, zoneId, entity.id) &&
        isGameplayPlatform(entity),
    );
    let minSurfaceY = resolvedGroup.worldPosition[1];
    let maxSurfaceY = resolvedGroup.worldPosition[1];
    if (floorEntities.length > 0) {
      minSurfaceY = Infinity;
      maxSurfaceY = -Infinity;
      for (const floor of floorEntities) {
        const resolvedEntity = scene.entities.get(floor.id);
        if (!resolvedEntity) continue;
        const wb = transformBounds(
          resolvedEntity.worldMatrix,
          LEVEL_PHYSICS.platformVisualLocalBounds,
        );
        minSurfaceY = Math.min(minSurfaceY, wb.max[1]);
        maxSurfaceY = Math.max(maxSurfaceY, wb.max[1]);
      }
    }

    const boundsHalf = group.anchors?.find((a) => a.name === "bounds_half");
    let width = boundsHalf ? boundsHalf.position[0] * 2 : 4;
    let depth = boundsHalf ? boundsHalf.position[2] * 2 : 4;
    if (!boundsHalf && floorEntities.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const floor of floorEntities) {
        const resolvedEntity = scene.entities.get(floor.id);
        if (!resolvedEntity) continue;
        const wb = transformBounds(
          resolvedEntity.worldMatrix,
          LEVEL_PHYSICS.platformVisualLocalBounds,
        );
        minX = Math.min(minX, wb.min[0]);
        maxX = Math.max(maxX, wb.max[0]);
        minZ = Math.min(minZ, wb.min[2]);
        maxZ = Math.max(maxZ, wb.max[2]);
      }
      width = Math.max(1.2, maxX - minX);
      depth = Math.max(1.2, maxZ - minZ);
    }

    untouchedZoneDescriptors.push({
      zoneId,
      groupId: group.id,
      worldCenter,
      width,
      depth,
      rotationY,
      floorEntityIds: floorEntities.map((e) => e.id),
      minSurfaceY,
      maxSurfaceY,
      internalTraversal: floorEntities.length > 1 ? "jump" : "walk",
    });

    // Reconstruct a minimal ResolvedZone for untouched zones so incident
    // connectors in command.connectors can attach cleanly to them (including stepped floors).
    const floorMatrices = floorEntities
      .map((e) => scene.entities.get(e.id)?.worldMatrix)
      .filter((m): m is NonNullable<typeof m> => m !== undefined);
    const surfaceLocalYAt = (lx: number, lz: number): number => {
      if (floorMatrices.length === 0) return 0;
      const [wx, wz] = localToWorldXZ(
        lx,
        lz,
        worldCenter[0],
        worldCenter[1],
        rotationY,
      );
      let bestY = -Infinity;
      for (const matrix of floorMatrices) {
        const h = supportSurfaceHeight(
          matrix,
          LEVEL_PHYSICS.platformSupportLocalBounds,
          wx,
          wz,
        );
        if (h !== undefined && h > bestY) bestY = h;
      }
      return Number.isFinite(bestY) ? roundCoord(bestY - minSurfaceY) : 0;
    };
    untouchedZoneById.set(zoneId, {
      spec: {
        id: zoneId,
        label: group.label,
        center: [group.position[0], group.position[2]],
        elevation: roundCoord(minSurfaceY - rootGroup.position[1]),
        size: [width, depth],
        rotationY,
      },
      groupId: group.id,
      worldCenter,
      baseWorldSurfaceY: minSurfaceY,
      topWorldSurfaceY: maxSurfaceY,
      localGroupY: group.position[1],
      baseThickness: Math.min(0.45, Math.max(0.04, minSurfaceY)),
      tiers: [],
      internalTraversal: floorEntities.length > 1 ? "jump" : "walk",
      surfaceLocalYAt,
      floorColor: floorEntities[0]?.color ?? "#8ca67c",
    });

    // Recover endpoints from standard group anchors `ep_<role>_<id>`.
    for (const anchor of group.anchors ?? []) {
      const match = /^ep_(spawn|goal|checkpoint|waypoint|portal)_(.+)$/.exec(
        anchor.name,
      );
      if (!match) continue;
      const role = match[1] as LevelEndpointRole;
      const epId = match[2];
      const [wx, wz] = localToWorldXZ(
        anchor.position[0],
        anchor.position[2],
        worldCenter[0],
        worldCenter[1],
        rotationY,
      );
      const wy = roundCoord(
        resolvedGroup.worldPosition[1] + anchor.position[1],
      );
      untouchedEndpoints.push({
        id: epId,
        zoneId,
        role,
        worldPosition: [roundCoord(wx), wy, roundCoord(wz)],
        playerSpawn: [
          roundCoord(wx),
          roundCoord(wy + LEVEL_PHYSICS.playerHalfHeight),
          roundCoord(wz),
        ],
      });
    }
  }

  const untouchedConnectors: ConnectivityConnectorDescriptor[] = [];
  const untouchedConnectorSpecs = new Map<
    string,
    {
      fromZoneId: string;
      toZoneId: string;
      width: number;
      fromWorld: readonly [number, number, number];
      toWorld: readonly [number, number, number];
      kind: ConnectivityConnectorDescriptor["kind"];
      traversal: LevelTraversalMode;
      bidirectional: boolean;
    }
  >();

  for (const group of groups) {
    const parsed = parseOwnedLevelGroupId(levelId, group.id);
    if (
      !parsed ||
      parsed.kind !== "connector" ||
      excludeConnectorIds.has(parsed.connectorId)
    ) {
      continue;
    }
    const connectorId = parsed.connectorId;
    const resolvedGroup = scene.groups.get(group.id)!;
    const fromAnchor = group.anchors?.find((a) => a.name === "from");
    const toAnchor = group.anchors?.find((a) => a.name === "to");
    const fromLink = group.anchors?.find((a) =>
      a.name.startsWith("link_from_"),
    );
    const toLink = group.anchors?.find((a) => a.name.startsWith("link_to_"));
    const metaAnchor = group.anchors?.find((a) => a.name.startsWith("meta_"));
    if (!fromAnchor || !toAnchor || !fromLink || !toLink || !metaAnchor) {
      continue;
    }

    const fromZoneId = fromLink.name.slice("link_from_".length);
    const toZoneId = toLink.name.slice("link_to_".length);
    const metaMatch =
      /^meta_(walkway|bridge|stairs|stepping_stones|drop|threshold)_(walk|jump)_(bi|one)$/.exec(
        metaAnchor.name,
      );
    const kind = (
      metaMatch?.[1] === "stepping_stones"
        ? "stepping-stones"
        : (metaMatch?.[1] ?? "bridge")
    ) as ConnectivityConnectorDescriptor["kind"];
    const traversal = (metaMatch?.[2] ?? "walk") as LevelTraversalMode;
    const bidirectional = metaMatch ? metaMatch[3] === "bi" : true;
    const width = Math.max(
      LEVEL_PHYSICS.minCorridorWidth,
      metaAnchor.position[0] || 2.2,
    );

    const yaw = group.rotation?.[1] ?? 0;
    const [fromWX, fromWZ] = localToWorldXZ(
      fromAnchor.position[0],
      fromAnchor.position[2],
      resolvedGroup.worldPosition[0],
      resolvedGroup.worldPosition[2],
      yaw,
    );
    const [toWX, toWZ] = localToWorldXZ(
      toAnchor.position[0],
      toAnchor.position[2],
      resolvedGroup.worldPosition[0],
      resolvedGroup.worldPosition[2],
      yaw,
    );
    const fromWorld: [number, number, number] = [
      roundCoord(fromWX),
      roundCoord(resolvedGroup.worldPosition[1] + fromAnchor.position[1]),
      roundCoord(fromWZ),
    ];
    const toWorld: [number, number, number] = [
      roundCoord(toWX),
      roundCoord(resolvedGroup.worldPosition[1] + toAnchor.position[1]),
      roundCoord(toWZ),
    ];

    untouchedConnectorSpecs.set(connectorId, {
      fromZoneId,
      toZoneId,
      width,
      fromWorld,
      toWorld,
      kind,
      traversal,
      bidirectional,
    });

    const stepEntities = project.entities
      .filter(
        (entity) =>
          isOwnedLevelConnectorEntityId(levelId, connectorId, entity.id) &&
          isGameplayPlatform(entity),
      )
      .sort((a, b) => a.position[2] - b.position[2]);

    const steps: ConnectivityConnectorStep[] = stepEntities.map((entity) => {
      const resolvedEntity = scene.entities.get(entity.id)!;
      const wb = transformBounds(
        resolvedEntity.worldMatrix,
        LEVEL_PHYSICS.platformVisualLocalBounds,
      );
      return {
        entityId: entity.id,
        worldPoint: [
          roundCoord(resolvedEntity.worldPosition[0]),
          roundCoord(wb.max[1]),
          roundCoord(resolvedEntity.worldPosition[2]),
        ],
        length: Math.abs(entity.scale[2]),
        width: Math.abs(entity.scale[0]),
        bounce: entity.behavior?.type === "bounce",
      };
    });

    // Compute approximate interior landings stepped inward along connector axis.
    const dx = toWorld[0] - fromWorld[0];
    const dz = toWorld[2] - fromWorld[2];
    const span = Math.hypot(dx, dz);
    const ux = span > 1e-4 ? dx / span : 0;
    const uz = span > 1e-4 ? dz / span : 1;
    const inset = 0.65;

    untouchedConnectors.push({
      connectorId,
      groupId: group.id,
      kind,
      fromZoneId,
      toZoneId,
      fromLanding: [
        roundCoord(fromWorld[0] - ux * inset),
        fromWorld[1],
        roundCoord(fromWorld[2] - uz * inset),
      ],
      toLanding: [
        roundCoord(toWorld[0] + ux * inset),
        toWorld[1],
        roundCoord(toWorld[2] + uz * inset),
      ],
      fromEdge: fromWorld,
      toEdge: toWorld,
      width,
      traversal,
      bidirectional,
      steps,
    });
  }

  return {
    rootGroup,
    levelSeed,
    assetPolicy,
    untouchedZoneDescriptors,
    untouchedEndpoints,
    untouchedConnectors,
    untouchedZoneById,
    untouchedConnectorSpecs,
  };
}

export interface ReviseLevelZoneOptions {
  /**
   * Optional declarative `LevelLayoutSpec` currently backing the level.
   * When provided, incident connectors re-anchor automatically and all
   * declared routes (including waypoints and return checks) are re-verified.
   */
  readonly currentSpec?: LevelLayoutSpec;
}

/**
 * Safely revise a single zone inside an existing project in isolation:
 * - Preserves every other zone's group and entities strictly untouched.
 * - Preserves every non-incident connector strictly untouched.
 * - Preserves every non-level authored object (including authored objects
 *   parented inside the revised zone).
 * - Rejects atomically if any game/linked reference would break, if an
 *   untouched walled zone would be invalidated, or if connectivity/routes fail.
 */
export function applyReviseLevelZone(
  project: Pick<Project, "groups" | "entities" | "game">,
  commandInput: ReviseLevelZoneCommandInput,
  options: ReviseLevelZoneOptions = {},
): AppliedLevelLayoutChange {
  const parsed = reviseLevelZoneSchema.safeParse(commandInput);
  if (!parsed.success) {
    const issues: LevelLayoutIssue[] = parsed.error.issues.map((issue) => ({
      code: "invalid-level-spec",
      message: `${issue.path.join(".") || "command"}: ${issue.message}`,
      remediation:
        "Provide a valid revise_level_zone command matching the schema.",
    }));
    throw new LevelLayoutError(
      "invalid-level-spec",
      issues[0]?.message ?? "Invalid revise_level_zone command.",
      issues,
    );
  }
  const command = parsed.data;
  const { levelId, zoneId } = command;

  const existingGroups = project.groups ?? [];
  const existingEntities = project.entities;
  const targetZoneGroupId = levelZoneGroupId(levelId, zoneId);

  if (options.currentSpec) {
    return applySpecBackedZoneRevision(project, options.currentSpec, command);
  }

  // Project-only self-describing revision (zero extra persistence needed).
  const replacementConnectorIds = new Set(
    (command.connectors ?? []).map((c) => c.id),
  );
  const inspected = inspectExistingProjectLevel(
    project,
    levelId,
    zoneId,
    replacementConnectorIds,
  );
  const origin = inspected.rootGroup.position;
  const issues: LevelLayoutIssue[] = [];

  const revisedZone = resolveZoneGeometry(
    levelId,
    origin,
    command.zone,
    issues,
  );

  // Check 3D overlaps between revised zone and untouched zones.
  for (const untouched of inspected.untouchedZoneById.values()) {
    checkZoneOverlaps([revisedZone, untouched], issues);
  }

  // Build any explicitly replaced incident connectors in command.connectors.
  const openingsForTarget = new Map<LevelZoneEdge, WallOpeningInterval[]>();
  const targetConnectorAnchors: {
    connectorId: string;
    localAttach: readonly [number, number, number];
    localLanding: readonly [number, number, number];
    width: number;
  }[] = [];

  const addTargetOpening = (
    edge: LevelZoneEdge,
    opening: WallOpeningInterval,
  ) => {
    const list = openingsForTarget.get(edge) ?? [];
    list.push(opening);
    openingsForTarget.set(edge, list);
  };

  // Preserve doorway carve-outs on the revised zone for untouched connectors
  // that remain attached to `zoneId`!
  for (const [connId, info] of inspected.untouchedConnectorSpecs) {
    if (info.fromZoneId !== zoneId && info.toZoneId !== zoneId) continue;
    const attachWorld =
      info.fromZoneId === zoneId ? info.fromWorld : info.toWorld;
    const [lx, lz] = worldToLocalXZ(
      attachWorld[0],
      attachWorld[2],
      revisedZone.worldCenter[0],
      revisedZone.worldCenter[1],
      revisedZone.spec.rotationY,
    );
    const [w, d] = revisedZone.spec.size;
    // Determine which edge of the revised zone this connector meets.
    const dists: readonly {
      edge: LevelZoneEdge;
      dist: number;
      offset: number;
    }[] = [
      { edge: "north", dist: Math.abs(lz + d / 2), offset: lx },
      { edge: "south", dist: Math.abs(lz - d / 2), offset: lx },
      { edge: "east", dist: Math.abs(lx - w / 2), offset: lz },
      { edge: "west", dist: Math.abs(lx + w / 2), offset: lz },
    ];
    const nearest = [...dists].sort((a, b) => a.dist - b.dist)[0];
    if (nearest.dist <= 1.2) {
      const localFloorY = revisedZone.surfaceLocalYAt(
        Math.max(-w / 2 + 0.1, Math.min(w / 2 - 0.1, lx)),
        Math.max(-d / 2 + 0.1, Math.min(d / 2 - 0.1, lz)),
      );
      addTargetOpening(nearest.edge, {
        center: nearest.offset,
        width: info.width,
        localFloorY,
      });
      const inwardX =
        nearest.edge === "east" ? -0.6 : nearest.edge === "west" ? 0.6 : 0;
      const inwardZ =
        nearest.edge === "south" ? -0.6 : nearest.edge === "north" ? 0.6 : 0;
      targetConnectorAnchors.push({
        connectorId: connId,
        localAttach: [roundCoord(lx), roundCoord(localFloorY), roundCoord(lz)],
        localLanding: [
          roundCoord(lx + inwardX),
          roundCoord(localFloorY),
          roundCoord(lz + inwardZ),
        ],
        width: info.width,
      });
    }
  }

  const rebuiltConnectors: BuiltConnectorResult[] = [];
  for (const connSpec of command.connectors ?? []) {
    const fromZone =
      connSpec.from.zoneId === zoneId
        ? revisedZone
        : inspected.untouchedZoneById.get(connSpec.from.zoneId);
    const toZone =
      connSpec.to.zoneId === zoneId
        ? revisedZone
        : inspected.untouchedZoneById.get(connSpec.to.zoneId);
    if (!fromZone || !toZone) {
      issues.push({
        code: "unknown-zone",
        connectorId: connSpec.id,
        message: `Connector '${connSpec.id}' references a zone not present in level '${levelId}'.`,
        remediation: "Reference existing zone IDs within the level.",
      });
      continue;
    }
    const built = buildConnector(
      levelId,
      origin,
      connSpec,
      fromZone,
      toZone,
      inspected.assetPolicy,
      issues,
    );
    rebuiltConnectors.push(built);
    if (connSpec.from.zoneId === zoneId) {
      addTargetOpening(built.fromEdge, built.fromOpening);
      const localLand = worldToLocalXZ(
        built.descriptor.fromLanding[0],
        built.descriptor.fromLanding[2],
        revisedZone.worldCenter[0],
        revisedZone.worldCenter[1],
        revisedZone.spec.rotationY,
      );
      targetConnectorAnchors.push({
        connectorId: connSpec.id,
        localAttach: built.fromLocalAttach,
        localLanding: [
          roundCoord(localLand[0]),
          roundCoord(
            built.descriptor.fromLanding[1] - revisedZone.baseWorldSurfaceY,
          ),
          roundCoord(localLand[1]),
        ],
        width: connSpec.width,
      });
    } else {
      addTargetOpening(built.toEdge, built.toOpening);
      const localLand = worldToLocalXZ(
        built.descriptor.toLanding[0],
        built.descriptor.toLanding[2],
        revisedZone.worldCenter[0],
        revisedZone.worldCenter[1],
        revisedZone.spec.rotationY,
      );
      targetConnectorAnchors.push({
        connectorId: connSpec.id,
        localAttach: built.toLocalAttach,
        localLanding: [
          roundCoord(localLand[0]),
          roundCoord(
            built.descriptor.toLanding[1] - revisedZone.baseWorldSurfaceY,
          ),
          roundCoord(localLand[1]),
        ],
        width: connSpec.width,
      });
    }
  }

  // Partition existing groups/entities: preserve EVERYTHING not owned by targetZone (or replaced connectors).
  const replacedGroupIds = new Set<string>([
    targetZoneGroupId,
    ...[...replacementConnectorIds].map((id) =>
      levelConnectorGroupId(levelId, id),
    ),
  ]);
  const keptGroups = existingGroups.filter((g) => !replacedGroupIds.has(g.id));
  const removedGroupIds = existingGroups
    .filter((g) => replacedGroupIds.has(g.id))
    .map((g) => g.id);

  const isRemovedEntity = (entity: Entity): boolean => {
    if (isOwnedLevelZoneEntityId(levelId, zoneId, entity.id)) return true;
    for (const connId of replacementConnectorIds) {
      if (isOwnedLevelConnectorEntityId(levelId, connId, entity.id))
        return true;
    }
    if (
      !command.preserveAuthoredObjects &&
      entity.parentId === targetZoneGroupId
    ) {
      return true;
    }
    return false;
  };

  const keptEntities = existingEntities.filter((e) => !isRemovedEntity(e));
  const removedEntityIds = existingEntities
    .filter(isRemovedEntity)
    .map((e) => e.id);

  const connectorEntityCount = rebuiltConnectors.reduce(
    (sum, c) => sum + c.entities.length,
    0,
  );
  const remainingBudget =
    MAX_SCENE_ENTITIES - keptEntities.length - connectorEntityCount;

  const builtTargetZone = materializeSingleZone(
    levelId,
    inspected.levelSeed,
    revisedZone,
    openingsForTarget,
    targetConnectorAnchors,
    inspected.assetPolicy,
    remainingBudget,
    issues,
  );

  // Check duplicate endpoint IDs against untouched zones.
  const untouchedEndpointIds = new Set(
    inspected.untouchedEndpoints.map((ep) => ep.id),
  );
  for (const ep of builtTargetZone.endpoints) {
    if (untouchedEndpointIds.has(ep.id)) {
      issues.push({
        code: "duplicate-id",
        zoneId,
        endpointId: ep.id,
        message: `Endpoint ID '${ep.id}' already exists in another zone of level '${levelId}'.`,
        remediation: "Use a unique endpoint ID across the level.",
      });
    }
  }

  if (issues.length > 0) {
    throw new LevelLayoutError(issues[0].code, issues[0].message, issues);
  }

  const addedGroups = [
    builtTargetZone.group,
    ...rebuiltConnectors.map((c) => c.group),
  ];
  const addedEntities = [
    ...builtTargetZone.entities,
    ...rebuiltConnectors.flatMap((c) => c.entities),
  ];

  const nextGroups = [...keptGroups, ...addedGroups];
  const nextEntities = keepAttachedSurfaceDecals([
    ...keptEntities,
    ...addedEntities,
  ]);

  if (nextGroups.length > MAX_SCENE_GROUPS) {
    throw new LevelLayoutError(
      "group-limit",
      `Zone revision would exceed the ${MAX_SCENE_GROUPS}-group limit.`,
    );
  }
  if (nextEntities.length > MAX_SCENE_ENTITIES) {
    throw new LevelLayoutError(
      "entity-limit",
      `Zone revision would exceed the ${MAX_SCENE_ENTITIES}-entity limit.`,
    );
  }

  // Ensure no surviving game rules or linked copies lose a referenced entity.
  assertPreservedReferences(
    project,
    new Set(removedEntityIds),
    new Set(nextEntities.map((e) => e.id)),
    keptEntities,
  );

  // Re-verify full connectivity & playability over the entire resulting project!
  const allEndpoints = [
    ...inspected.untouchedEndpoints,
    ...builtTargetZone.endpoints,
  ];
  const allEndpointIds = new Set(allEndpoints.map((e) => e.id));
  const routeDescriptors: ConnectivityRouteDescriptor[] = (
    command.routes ?? []
  ).map((route) => {
    for (const epId of [route.from, ...(route.waypoints ?? []), route.to]) {
      if (!allEndpointIds.has(epId)) {
        throw new LevelLayoutError(
          "unknown-endpoint",
          `Route '${route.id}' references unknown endpoint '${epId}'.`,
          [
            {
              code: "unknown-endpoint",
              routeId: route.id,
              endpointId: epId,
              message: `Route '${route.id}' references unknown endpoint '${epId}'.`,
              remediation:
                "Keep required route endpoints when revising a zone.",
            },
          ],
        );
      }
    }
    return {
      id: route.id,
      fromEndpointId: route.from,
      toEndpointId: route.to,
      waypointEndpointIds: route.waypoints ?? [],
      mode: route.mode,
      requireReturn: route.requireReturn,
    };
  });

  const report = verifyMaterializedLevelConnectivity({
    groups: nextGroups,
    entities: nextEntities,
    zones: [
      ...inspected.untouchedZoneDescriptors,
      builtTargetZone.zoneDescriptor,
    ],
    endpoints: allEndpoints,
    connectors: [
      ...inspected.untouchedConnectors,
      ...rebuiltConnectors.map((c) => c.descriptor),
    ],
    routes: routeDescriptors,
    isRevision: true,
  });

  if (!report.ok) {
    throw new LevelLayoutError(
      report.issues[0].code,
      report.issues[0].message,
      report.issues,
    );
  }

  return {
    groups: nextGroups,
    entities: nextEntities,
    addedGroupIds: addedGroups.map((g) => g.id),
    addedEntityIds: addedEntities.map((e) => e.id),
    removedGroupIds,
    removedEntityIds,
    updatedZoneIds: [zoneId],
    updatedConnectorIds: rebuiltConnectors.map((c) => c.descriptor.connectorId),
    report,
  };
}

function applySpecBackedZoneRevision(
  project: Pick<Project, "groups" | "entities" | "game">,
  currentSpec: LevelLayoutSpec,
  command: ReviseLevelZoneCommand,
): AppliedLevelLayoutChange {
  const { levelId, zoneId } = command;
  if (currentSpec.id !== levelId) {
    throw new LevelLayoutError(
      "missing-level-group",
      `Provided level spec '${currentSpec.id}' does not match command levelId '${levelId}'.`,
    );
  }
  const existingZoneIndex = currentSpec.zones.findIndex((z) => z.id === zoneId);
  if (existingZoneIndex < 0) {
    throw new LevelLayoutError(
      "missing-zone-group",
      `Zone '${zoneId}' does not exist in level '${levelId}'.`,
      [
        {
          code: "missing-zone-group",
          zoneId,
          message: `Zone '${zoneId}' does not exist in level '${levelId}'.`,
          remediation: "Pass an existing zoneId to revise_level_zone.",
        },
      ],
    );
  }

  // Merge updated connectors (only incident connectors may change).
  const replacedById = new Map(
    (command.connectors ?? []).map((c) => [c.id, c]),
  );
  const nextConnectors: LevelConnectorSpec[] = [];
  const seenConnectors = new Set<string>();
  for (const existingConn of currentSpec.connectors) {
    const replacement = replacedById.get(existingConn.id);
    nextConnectors.push(replacement ?? existingConn);
    seenConnectors.add(existingConn.id);
  }
  for (const added of command.connectors ?? []) {
    if (!seenConnectors.has(added.id)) nextConnectors.push(added);
  }

  const nextSpec: LevelLayoutSpec = {
    ...currentSpec,
    zones: currentSpec.zones.map((z) => (z.id === zoneId ? command.zone : z)),
    connectors: nextConnectors,
    routes: command.routes ?? currentSpec.routes,
  };

  // Identify incident connectors whose geometry may need re-anchoring.
  const incidentConnectorIds = new Set(
    nextConnectors
      .filter((c) => c.from.zoneId === zoneId || c.to.zoneId === zoneId)
      .map((c) => c.id),
  );
  const existingGroups = project.groups ?? [];
  const existingEntities = project.entities;
  const targetZoneGroupId = levelZoneGroupId(levelId, zoneId);

  // Separate untouched scene nodes (all other zones, non-incident connectors,
  // and ALL non-level authored groups/entities including ones inside `zoneId`!).
  const replacedGroupIds = new Set<string>([
    targetZoneGroupId,
    ...[...incidentConnectorIds].map((id) =>
      levelConnectorGroupId(levelId, id),
    ),
  ]);
  const isRemovedEntity = (entity: Entity): boolean => {
    if (isOwnedLevelZoneEntityId(levelId, zoneId, entity.id)) return true;
    for (const connId of incidentConnectorIds) {
      if (isOwnedLevelConnectorEntityId(levelId, connId, entity.id))
        return true;
    }
    if (
      !command.preserveAuthoredObjects &&
      entity.parentId === targetZoneGroupId
    ) {
      return true;
    }
    return false;
  };

  const keptGroups = existingGroups.filter((g) => !replacedGroupIds.has(g.id));
  const removedGroupIds = existingGroups
    .filter((g) => replacedGroupIds.has(g.id))
    .map((g) => g.id);
  const keptEntities = existingEntities.filter((e) => !isRemovedEntity(e));
  const removedEntityIds = existingEntities
    .filter(isRemovedEntity)
    .map((e) => e.id);

  // Materialize nextSpec to extract ONLY the revised zone + incident connectors,
  // and verify that untouched walled zones would not have needed their walls altered!
  const nonLevelGroups = existingGroups.filter(
    (g) =>
      g.id !== levelRootGroupId(levelId) &&
      !parseOwnedLevelGroupId(levelId, g.id),
  );
  const nonLevelEntities = existingEntities.filter((e) => {
    // Decals have no collider. Resolve their receivers after splicing real props.
    if (e.geometry?.kind === "decal") return false;
    for (const z of currentSpec.zones) {
      if (isOwnedLevelZoneEntityId(levelId, z.id, e.id)) return false;
    }
    for (const c of currentSpec.connectors) {
      if (isOwnedLevelConnectorEntityId(levelId, c.id, e.id)) return false;
    }
    return true;
  });

  // Validate reference & geometry constraints on nextSpec.
  const issues: LevelLayoutIssue[] = [];
  validateSpecReferences(nextSpec, issues);
  if (issues.length > 0) {
    const first = issues[0];
    throw new LevelLayoutError(
      first.code === "unknown-endpoint"
        ? "route-broken-by-revision"
        : first.code,
      first.message,
      issues.map((item) =>
        item.code === "unknown-endpoint"
          ? { ...item, code: "route-broken-by-revision" }
          : item,
      ),
    );
  }

  const composed = composeLevel(nextSpec, {
    existingProject: {
      groups: nonLevelGroups,
      entities: nonLevelEntities,
      game: project.game,
    },
    isRevision: true,
  });
  const rebuilt = composed.built;

  // Enforce strict isolation: untouched walled zones must NOT have had their
  // wall geometry invalidated by a connector edge/offset change!
  for (const untouchedZone of currentSpec.zones) {
    if (untouchedZone.id === zoneId) continue;
    const oldWallEntities = existingEntities.filter(
      (e) =>
        isOwnedLevelZoneEntityId(levelId, untouchedZone.id, e.id) &&
        e.id.includes("--wall-"),
    );
    const newWallEntities = rebuilt.entities.filter(
      (e) =>
        isOwnedLevelZoneEntityId(levelId, untouchedZone.id, e.id) &&
        e.id.includes("--wall-"),
    );
    if (
      oldWallEntities.length !== newWallEntities.length ||
      oldWallEntities.some(
        (oldWall, idx) =>
          JSON.stringify(oldWall) !== JSON.stringify(newWallEntities[idx]),
      )
    ) {
      throw new LevelLayoutError(
        "untouched-zone-wall-conflict",
        `Revising zone '${zoneId}' would require altering walls on untouched zone '${untouchedZone.id}'.`,
        [
          {
            code: "untouched-zone-wall-conflict",
            zoneId: untouchedZone.id,
            message: `Revising zone '${zoneId}' would require altering walls on untouched zone '${untouchedZone.id}'.`,
            remediation:
              "Keep the connector's attachment edge/offset and width aligned with the existing doorway on the untouched zone.",
          },
        ],
      );
    }
  }

  // Splice ONLY the revised zone group/entities and incident connector groups/entities
  // into `keptGroups` and `keptEntities` so untouched zones keep their EXACT existing objects!
  const updatedGroups = rebuilt.groups.filter((g) =>
    replacedGroupIds.has(g.id),
  );
  const updatedEntities = rebuilt.entities.filter((e) => {
    if (isOwnedLevelZoneEntityId(levelId, zoneId, e.id)) return true;
    for (const connId of incidentConnectorIds) {
      if (isOwnedLevelConnectorEntityId(levelId, connId, e.id)) return true;
    }
    return false;
  });

  const nextGroups = [...keptGroups, ...updatedGroups];
  const nextEntities = keepAttachedSurfaceDecals([
    ...keptEntities,
    ...updatedEntities,
  ]);

  if (nextGroups.length > MAX_SCENE_GROUPS) {
    throw new LevelLayoutError(
      "group-limit",
      `Zone revision would exceed the ${MAX_SCENE_GROUPS}-group limit.`,
    );
  }
  if (nextEntities.length > MAX_SCENE_ENTITIES) {
    throw new LevelLayoutError(
      "entity-limit",
      `Zone revision would exceed the ${MAX_SCENE_ENTITIES}-entity limit.`,
    );
  }

  assertPreservedReferences(
    project,
    new Set(removedEntityIds),
    new Set(nextEntities.map((e) => e.id)),
    keptEntities,
  );

  // Re-verify real connectivity and collider clearance directly on the ACTUAL
  // spliced scene graph (capturing any manual edits to untouched zones or authored objects).
  const finalReport = verifyMaterializedLevelConnectivity({
    groups: nextGroups,
    entities: nextEntities,
    zones: composed.descriptors.zones,
    endpoints: composed.descriptors.endpoints,
    connectors: composed.descriptors.connectors,
    routes: composed.descriptors.routes,
    isRevision: true,
  });
  if (!finalReport.ok) {
    throw new LevelLayoutError(
      finalReport.issues[0].code,
      finalReport.issues[0].message,
      finalReport.issues,
    );
  }

  return {
    groups: nextGroups,
    entities: nextEntities,
    addedGroupIds: updatedGroups.map((g) => g.id),
    addedEntityIds: updatedEntities.map((e) => e.id),
    removedGroupIds,
    removedEntityIds,
    updatedZoneIds: [zoneId],
    updatedConnectorIds: [...incidentConnectorIds],
    report: finalReport,
  };
}

export function tryApplyReviseLevelZone(
  project: Pick<Project, "groups" | "entities" | "game">,
  command: unknown,
  options?: ReviseLevelZoneOptions,
): LevelLayoutResult<AppliedLevelLayoutChange> {
  try {
    return {
      ok: true,
      value: applyReviseLevelZone(
        project,
        command as ReviseLevelZoneCommandInput,
        options,
      ),
    };
  } catch (error) {
    if (error instanceof LevelLayoutError) {
      return { ok: false, error, issues: error.issues };
    }
    const wrapped = new LevelLayoutError(
      "invalid-level-spec",
      error instanceof Error ? error.message : "Failed to revise level zone.",
    );
    return { ok: false, error: wrapped, issues: wrapped.issues };
  }
}

export interface RevisedLevelLayout {
  readonly spec: LevelLayoutSpec;
  readonly change: AppliedLevelLayoutChange;
}

/**
 * Convenience pure wrapper that applies an isolated zone revision to a
 * `LevelLayoutSpec` + `Project` pair and returns both the updated `LevelLayoutSpec`
 * and the atomic `AppliedLevelLayoutChange`.
 */
export function reviseLevelLayout(
  currentSpec: LevelLayoutSpec,
  project: Pick<Project, "groups" | "entities" | "game">,
  commandInput: ReviseLevelZoneCommandInput,
): RevisedLevelLayout {
  const command = reviseLevelZoneSchema.parse(commandInput);
  const change = applyReviseLevelZone(project, command, { currentSpec });
  const replacedById = new Map(
    (command.connectors ?? []).map((c) => [c.id, c]),
  );
  const nextConnectors: LevelConnectorSpec[] = [];
  const seen = new Set<string>();
  for (const existing of currentSpec.connectors) {
    nextConnectors.push(replacedById.get(existing.id) ?? existing);
    seen.add(existing.id);
  }
  for (const added of command.connectors ?? []) {
    if (!seen.has(added.id)) nextConnectors.push(added);
  }
  return {
    spec: {
      ...currentSpec,
      zones: currentSpec.zones.map((z) =>
        z.id === command.zoneId ? command.zone : z,
      ),
      connectors: nextConnectors,
      routes: command.routes ?? currentSpec.routes,
    },
    change,
  };
}
