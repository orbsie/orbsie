"use client";

import { CATALOG_EMISSION_ATTRIBUTE } from "@/lib/catalog-material-profile.mjs";

import { createBrowserRigidBodySession } from "../lib/game-rigid-body-loader";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { useOrb } from "@/lib/store";
import {
  hasPendingAuthoringDraw,
  reportAuthoringDraw,
} from "@/lib/authoring-progress";
import { entityGeometry } from "@/lib/geometry";
import { SURFACE_DECAL_LIFT } from "@/lib/surface-decals";
import {
  DEFAULT_LANDING_ORB_THEME,
  landingOrbSurfaceColor,
  type LandingOrbColor,
  type LandingOrbTheme,
} from "@/lib/landing-orb-themes";
import { landingOrbArt, sculptedOrbSurface } from "@/lib/landing-orb-art";
import type { OrbLandmark } from "@/lib/landing-orb-art-types";
import {
  getWorldLighting,
  worldFogAmount,
  worldFogRange,
  type WorldLightingProfile,
} from "@/lib/world-lighting";
import {
  MATERIAL_ROLE_BLEND,
  paletteColorForEntity,
} from "@/lib/art-direction";
import { useAssetGeometry } from "@/lib/use-asset-geometry";
import { advanceCatalogSceneClock } from "@/lib/catalog-scene-clock";
import { sampleCatalogPresentation } from "@/lib/catalog-animation-playback";
import type { CatalogArticulationInstance } from "@/lib/catalog-articulation";
import {
  MAX_ENTITY_LIGHTS,
  resolvedEntityLightIntensity,
} from "@/lib/entity-light";
import { useGeneratedGeometry } from "@/lib/use-generated-geometry";
import {
  shouldUseGeneratedRenderLOD,
  type GeneratedRenderLOD,
} from "@/lib/generated-render-lod";
import { useEntitySurfaceMaterials } from "@/lib/use-surface-material";
import {
  prepareAssignedSurfaceMaterialGeometry,
  prepareAssignedSurfaceMaterialSpans,
  type SurfaceMaterialSpan,
} from "@/lib/surface-material-uv";
import {
  surfaceMapsForAssignment,
  type LoadedSurfaceMaps,
} from "@/lib/surface-material-loader";
import { tintSurfaceMaps, wholeSurfaceTint } from "@/lib/surface-material-tint";
import {
  landingOrbPortraitBase,
  ORB_PORTRAIT_FULL_SIZE,
  ORB_PORTRAIT_PREVIEW_SIZE,
} from "@/lib/landing-orb-visuals";
import {
  applyLandingOrbCamera,
  landingOrbDetailOpacity,
  landingOrbLighting,
  landingOrbMotion,
  landingOrbOpacity,
  landingOrbOpeningFrame,
  landingOrbPortraitExtent,
  landingOrbRingPoint,
  landingOrbRoll,
  ORB_LANDING_FOV,
  ORB_PLANET_RADIUS,
  ORB_RING_BANDS,
  projectLandingOrb,
} from "@/lib/landing-orb-presentation";
import { createAssetDataTexture } from "@/lib/asset-texture";
import { isAssetId } from "@/lib/asset-playback-catalog";
import type { PlanetPlayerController } from "@/lib/game-program";
import {
  planetFollowCamera,
  planetPlayerQuaternion,
} from "@/lib/planet-controller";
import {
  INTERACTIVE_GAMEPLAY_OPTIONS,
  clearGridPressBuffer,
  gameplayEntityForVisualState,
  isTextEntryTarget,
  movingEntityPosition,
  playerSpawnForProject,
  settledGameplayFrame,
  stepGameplay,
  type PlayerState,
} from "@/lib/gameplay";
import {
  gameplayObservationRequested,
  publishGameplayObservation,
} from "@/lib/gameplay-observation";
import {
  PlayerInputTracker,
  STANDALONE_MOVEMENT_HEADING,
  actionForPlayerKey,
  playerGameplayInput,
  type PlayerInputDetail,
} from "@/lib/player-input";
import { GameSession, GAME_RULES_RESTART_NOTICE } from "@/lib/game-session";
import { activeCampaignView, renderedProject } from "@/lib/campaign-world";
import type { GameCountdownHudStore } from "@/lib/game-countdown-hud";
import type { GameProgramFeedbackListener } from "@/lib/game-feedback";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  usesRuntimeSceneMatrices,
} from "@/lib/scene-runtime";
import type { ResolvedScene } from "@/lib/scene-transform";
import {
  sampleTexture,
  type FormationTextureSample,
} from "@/lib/formation-particles";
import type { Entity, Project } from "@/lib/protocol";
import {
  AVATAR_COLORS,
  AVATAR_HALF_HEIGHT,
  AVATAR_VISUAL_HEIGHT,
} from "@/lib/avatar-model";
import {
  worldNavigationBoundsByEntity,
  type WorldNavigationEntityBounds,
} from "@/lib/world-navigation-bounds";
import {
  formationProxyVisualBounds,
  playbackFormationResidencyFocusCell,
  type FormationProxyVisualBounds,
} from "@/lib/formation-residency-presentation";
import { formationRecipeIdentity } from "@/lib/formation-completion";
import {
  releaseOwnedSoftwareGeometry,
  softwareActiveProxyIds,
  selectSoftwareFormationResidency,
  softwareProxyDrawnForRevision,
  softwareEntityVisualReviewReady,
  softwareGeometryMatchesEntity,
  type SoftwareFormationCompletionRecord,
  type SoftwareProxyDrawRecord,
  type SoftwareDisplayedGeometry,
} from "@/lib/software-formation-residency";
import { selectVisibleWorldEntityIds } from "@/lib/world-visibility";
import {
  parcelBeaconHandoff,
  parcelDescentPose,
  parcelDescentProbe,
  parcelSurfaceProfile,
  parcelSurfaceRadius,
  parcelTransitionController,
  parcelWorldRadius,
  easeParcelWorldRadius,
  smoothTransition,
  type ParcelDescentPose,
  type ParcelSurfaceProfile,
} from "@/lib/parcel-transition";
import {
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS,
  worldNavigationCameraPose,
  worldNavigationFarPlane,
  worldNavigationFollowState,
  worldNavigationPlayFraming,
  usesObjectInspection,
  type WorldNavigationPlayFraming,
  type WorldNavigationState,
} from "@/lib/world-navigation";
import type {
  WorldNavigationCommand,
  WorldNavigationFrameViewport,
  WorldNavigationMotion,
} from "@/lib/world-navigation";
import {
  PlayCamera,
  playCameraOccluders,
  type PlayCameraOccluders,
} from "@/lib/play-camera";
import { entityMovesContinuously } from "@/lib/render-budget";
import { WorldNavigationGestureController } from "@/lib/world-navigation-gestures";
import {
  selectWorldTerrainChunks,
  worldTerrainChunkKeyAt,
  worldTerrainChunkSize,
  worldTerrainGroundViewRadius,
  type WorldTerrainChunkKey,
} from "@/lib/world-terrain";
import {
  notifySceneReviewCaptureChanged,
  captureSceneReview,
  captureSceneCanvas,
  sceneReviewCameraViewFromMatrixWorld,
  registerSceneReviewCaptureSource,
  type SceneReviewSourceState,
} from "@/lib/scene-review-capture";

export type SoftwareGeometryEntry = SoftwareDisplayedGeometry & {
  geometry: THREE.BufferGeometry;
  tint?: string;
  renderLOD?: GeneratedRenderLOD;
  renderingReduced?: boolean;
  articulation?: CatalogArticulationInstance;
};

type SoftwareWorldFixtureDiagnostics = typeof globalThis & {
  __ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_REQUESTED__?: boolean;
  __ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_READ__?: () => {
    renderer: "software";
    mounted: boolean;
    canvasConnected: boolean;
    playing: boolean;
    phase: string;
    documentVisibility: DocumentVisibilityState;
    documentHasFocus: boolean;
    loopStopped: boolean;
    frameScheduled: boolean;
    frameCount: number;
    lastFrameAtMs: number | null;
    lastFrameAgeMs: number | null;
    lastFrameGapMs: number | null;
    maxFrameGapMs: number;
    lastFrameDurationMs: number | null;
    maxFrameDurationMs: number;
    heartbeatCount: number;
    lastHeartbeatAtMs: number | null;
    lastHeartbeatAgeMs: number | null;
    maxHeartbeatGapMs: number;
    observationCount: number;
    lastObservationAtMs: number | null;
    runtimeError: {
      name: string;
      message: string;
      stack: string | null;
    } | null;
  };
};

const localSoftwareBounds = new WeakMap<
  THREE.BufferGeometry,
  THREE.Box3 | null
>();

type SoftwareWorldProps = {
  countdownHud?: GameCountdownHudStore;
  onGameFeedback?: GameProgramFeedbackListener;
  navigation: WorldNavigationState;
  getNavigation: () => WorldNavigationState;
  navigationGestureController: WorldNavigationGestureController;
  navigationEnabled: boolean;
  /**
   * The editor's presented navigation: the goal from getNavigation() eases
   * into the pose drawn each frame, as in the WebGL renderer. Without it the
   * committed `navigation` is drawn as is (deterministic fixtures).
   */
  navigationMotion?: WorldNavigationMotion;
  /**
   * "gesture" input is direct manipulation and shows at once; other input
   * eases (see the editor's navigation dispatch).
   */
  onNavigationCommand: (
    command: WorldNavigationCommand,
    options?: { input?: "discrete" | "gesture" | "wheel" },
  ) => void;
  onNavigationClickSuppression: (pointerId: number) => void;
  clearNavigationGestures: () => void;
  clearNavigationClickFallback: () => void;
  consumeNavigationClick: (pointerId?: number) => boolean;
  onReady?: () => void;
  onNavigationReady?: () => void;
  onRendererReady?: (renderer?: "software") => void;
  onError?: (message: string) => void;
  landingTheme?: LandingOrbTheme;
  /** The unobscured canvas in Play, measured by the editor shell. */
  playFrameViewport?: { current: WorldNavigationFrameViewport | undefined };
};

const softwareRendererError =
  "This browser could not start its 2D graphics fallback. Your world needs a browser with canvas support.";
const softwareFallbackWarning =
  "WebGL2 is not usable on this device, so Orbsie is using compatibility graphics.";
function playerStartForProject(project: Project): PlayerState {
  return { position: playerSpawnForProject(project), velocityY: 0 };
}
let motionPreference: MediaQueryList | undefined;
const reduced = () => {
  if (typeof window === "undefined") return false;
  motionPreference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return motionPreference.matches;
};

function copyPlayerState(value: PlayerState): PlayerState {
  return {
    ...value,
    position: [...value.position] as [number, number, number],
    supportPosition: value.supportPosition
      ? ([...value.supportPosition] as [number, number, number])
      : undefined,
    supportMatrix: value.supportMatrix ? [...value.supportMatrix] : undefined,
  };
}

function toSrgb(value: number): number {
  const linear = Math.max(0, Math.min(1, value));
  return Math.round(
    (linear <= 0.0031308
      ? linear * 12.92
      : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055) * 255,
  );
}

function cssColor(rgb: readonly [number, number, number], alpha = 1): string {
  return `rgb(${toSrgb(rgb[0])} ${toSrgb(rgb[1])} ${toSrgb(rgb[2])} / ${alpha})`;
}

function readColor(
  attribute:
    THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  index: number,
): [number, number, number] {
  if (!attribute || index >= attribute.count) return [1, 1, 1];
  return [attribute.getX(index), attribute.getY(index), attribute.getZ(index)];
}

function textureSample(
  texture: THREE.DataTexture,
): FormationTextureSample | undefined {
  const image = texture.image;
  const pixels = image?.data;
  if (
    !(pixels instanceof Uint8Array) ||
    !Number.isSafeInteger(image?.width) ||
    !Number.isSafeInteger(image?.height) ||
    image.width <= 0 ||
    image.height <= 0 ||
    pixels.byteLength !== image.width * image.height * 4 ||
    !["", "srgb", "srgb-linear"].includes(texture.colorSpace)
  )
    return undefined;
  return {
    pixels,
    width: image.width,
    height: image.height,
    colorSpace: texture.colorSpace as FormationTextureSample["colorSpace"],
    wrapS: texture.wrapS,
    wrapT: texture.wrapT,
    magFilter: texture.magFilter,
    minFilter: texture.minFilter,
  };
}

/** Bake a bounded atlas approximation into committed software vertex colors. */
export function bakeSoftwareTextureColors(
  geometry: THREE.BufferGeometry,
  texture: THREE.DataTexture | undefined,
  sampleTriangleCenter = false,
): THREE.BufferGeometry {
  if (!texture) return geometry;
  const sample = textureSample(texture);
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  if (!sample || !position || !uv || uv.itemSize < 2) return geometry;
  const sourceColors = geometry.getAttribute("color");
  const colors = new Float32Array(position.count * 3);
  const sourceIndex = (index: number) =>
    sampleTriangleCenter ? index - (index % 3) : index;
  for (let index = 0; index < position.count; index++) {
    const source = readColor(sourceColors, index);
    const first = sourceIndex(index);
    const center =
      sampleTriangleCenter && first + 2 < uv.count
        ? ([
            (uv.getX(first) + uv.getX(first + 1) + uv.getX(first + 2)) / 3,
            (uv.getY(first) + uv.getY(first + 1) + uv.getY(first + 2)) / 3,
          ] as const)
        : ([uv.getX(index), uv.getY(index)] as const);
    const sampled =
      index < uv.count && center.every(Number.isFinite)
        ? sampleTexture(sample, center)
        : ([1, 1, 1] as const);
    colors[index * 3] = source[0] * sampled[0];
    colors[index * 3 + 1] = source[1] * sampled[1];
    colors[index * 3 + 2] = source[2] * sampled[2];
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Canvas2D assigns one base-map color to each projected triangle. */
export function bakeSoftwareSurfaceSpanColors(
  geometry: THREE.BufferGeometry,
  spans: readonly SurfaceMaterialSpan[],
  maps: ReadonlyMap<string, LoadedSurfaceMaps>,
  tint?: string,
): void {
  prepareAssignedSurfaceMaterialSpans(geometry, spans);
  const uv = geometry.getAttribute("uv");
  const colors = geometry.getAttribute("color");
  const authoredTint = tint ? new THREE.Color(tint) : undefined;
  for (const { start, count, surface } of spans) {
    const source = surface && maps.get(surface.id);
    const sample =
      surface && source && surfaceMapsForAssignment(source, surface).base;
    if (!sample) {
      if (authoredTint)
        for (let i = start; i < start + count; i++)
          colors.setXYZ(i, authoredTint.r, authoredTint.g, authoredTint.b);
      continue;
    }
    for (let i = start; i < start + count; i += 3) {
      const [r, g, b] = sampleTexture(sample, [
        (uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3,
        (uv.getY(i) + uv.getY(i + 1) + uv.getY(i + 2)) / 3,
      ]);
      for (let vertex = i; vertex < i + 3; vertex++)
        colors.setXYZ(vertex, r, g, b);
    }
  }
}

function makeEntityGeometry(entity: Entity): SoftwareGeometryEntry {
  const geometry = entityGeometry(
    entity.geometry?.kind === "asset" || entity.geometry?.kind === "generated"
      ? { ...entity, geometry: undefined }
      : entity,
  );
  return {
    geometry,
    ready:
      entity.geometry?.kind !== "asset" &&
      entity.geometry?.kind !== "generated",
    sourceRecipe: entity.geometry,
    sourceStage: entity.stage,
    sourceColor: entity.color,
    sourceAppearance: {
      surface: entity.surface,
      surfaceSlots: entity.surfaceSlots,
    },
  };
}

function SoftwareEntity({
  entity,
  session,
  onChange,
  onAssetError,
}: {
  entity: Entity;
  session: GameSession;
  onChange: (
    id: string,
    entry: SoftwareGeometryEntry | undefined,
    disposed?: THREE.BufferGeometry,
  ) => boolean;
  onAssetError: (id: string, error: string | undefined) => void;
}) {
  const ownedEntry = useRef<SoftwareGeometryEntry | undefined>(undefined);
  const recipe =
    entity.geometry?.kind === "asset" || entity.geometry?.kind === "generated"
      ? entity.geometry
      : undefined;
  const catalog = useAssetGeometry(
    recipe?.kind === "asset" && isAssetId(recipe.assetId)
      ? recipe.assetId
      : undefined,
    recipe?.kind === "asset" ? recipe.animationClip : undefined,
    recipe?.kind === "asset" ? recipe.partEdits : undefined,
    recipe?.kind === "asset" && recipe.partEdits?.length
      ? recipe.tint
      : undefined,
  );
  const articulation = catalog?.articulation;
  const catalogId = recipe?.kind === "asset" ? recipe.assetId : undefined;
  useLayoutEffect(() => {
    if (articulation && catalogId)
      return session.registerCatalogRig(entity.id, catalogId, articulation);
  }, [articulation, catalogId, entity.id, session]);
  const generated = useGeneratedGeometry(
    recipe?.kind === "generated" ? recipe.model?.sha256 : undefined,
  );
  const loaded = recipe?.kind === "generated" ? generated : catalog;
  const loadedTexture = recipe?.kind === "asset" ? catalog?.texture : undefined;
  const cutout =
    recipe?.kind === "asset" && catalog?.surface?.alphaCutoff !== undefined;
  const {
    wholeSurface,
    spans: slotSpans,
    maps: loadedSurfaceMaps,
    pending: pendingSurface,
    error: surfaceError,
  } = useEntitySurfaceMaterials(
    generated?.geometry,
    recipe?.kind === "asset" ? undefined : entity.surface,
    recipe?.kind === "generated" ? entity.surfaceSlots : undefined,
  );
  const wholeMaps = wholeSurface && loadedSurfaceMaps?.get(wholeSurface.id);
  const error = loaded?.error ?? surfaceError;
  useEffect(() => {
    onAssetError(entity.id, error);
    if (error) useOrb.getState().set({ error: `${entity.label}: ${error}` });
    return () => onAssetError(entity.id, undefined);
  }, [entity.id, entity.label, error, onAssetError]);
  useEffect(() => {
    // Clone/build only after React commits this entity. That keeps discarded
    // concurrent renders from allocating geometries that have no owner.
    const geometry = loaded?.geometry?.clone();
    let entry: SoftwareGeometryEntry = geometry
      ? {
          geometry: bakeSoftwareTextureColors(geometry, loadedTexture, cutout),
          articulation:
            recipe?.kind === "asset" ? catalog?.articulation : undefined,
          tint: catalog?.partsApplied ? undefined : recipe?.tint,
          ready: true,
          sourceRecipe: entity.geometry,
          sourceStage: entity.stage,
          sourceColor: entity.color,
          sourceAppearance: {
            surface: entity.surface,
            surfaceSlots: entity.surfaceSlots,
          },
        }
      : makeEntityGeometry(entity);
    if (pendingSurface) {
      entry = { ...entry, ready: false };
    } else if (entry.ready && wholeMaps && wholeSurface) {
      const textured = prepareAssignedSurfaceMaterialGeometry(
        entry.geometry,
        wholeSurface,
      );
      // A recolour takes the surface's hue, not a multiply into its map.
      const maps = surfaceMapsForAssignment(
        tintSurfaceMaps(wholeMaps, wholeSurfaceTint(entity.geometry)),
        wholeSurface,
      );
      const sample = createAssetDataTexture(maps.base);
      try {
        entry = {
          ...entry,
          tint: undefined,
          geometry: bakeSoftwareTextureColors(textured, sample),
        };
      } finally {
        sample.dispose();
      }
    } else if (entry.ready && slotSpans && loadedSurfaceMaps) {
      bakeSoftwareSurfaceSpanColors(
        entry.geometry,
        slotSpans,
        loadedSurfaceMaps,
        entry.tint,
      );
      entry = { ...entry, tint: undefined };
    }
    const accepted = onChange(entity.id, entry);
    if (accepted) ownedEntry.current = entry;
    return () => {
      // Removal is owned by the component-unmount effect below. On a recipe
      // change this entry must remain available until the replacement effect
      // commits; otherwise a pending replacement would blank the last-good
      // mesh and collision shape.
      if (!entry.ready && accepted) {
        onChange(entity.id, undefined, entry.geometry);
        if (ownedEntry.current === entry) ownedEntry.current = undefined;
      }
    };
  }, [
    entity.id,
    entity.geometry,
    entity.color,
    entity.stage,
    entity.surface,
    entity.surfaceSlots,
    loaded?.geometry,
    catalog?.articulation,
    catalog?.partsApplied,
    loadedTexture,
    cutout,
    onChange,
    recipe?.tint,
    pendingSurface,
    slotSpans,
    loadedSurfaceMaps,
    wholeMaps,
    wholeSurface,
  ]);
  useEffect(() => {
    const entry = ownedEntry.current;
    if (!entry || entry.sourceRecipe !== entity.geometry) return;
    entry.renderLOD =
      !entity.surface && !entity.surfaceSlots?.length
        ? generated?.renderLOD
        : undefined;
  });
  useEffect(() => {
    return () => {
      const geometry = ownedEntry.current?.geometry;
      if (geometry) onChange(entity.id, undefined, geometry);
      ownedEntry.current = undefined;
    };
  }, [entity.id, onChange]);
  return null;
}

type ProjectedPoint = { x: number; y: number; z: number };
export type PickedEntity = {
  id: string;
  x: number;
  y: number;
  radius: number;
  decalTargetId?: string;
  /** A forming object's proxy disc, painted over every face. */
  proxy?: true;
};
type SoftwareMarker = {
  entity: Entity;
  point: ProjectedPoint;
  proxyRadius?: number;
};
type SoftwareFace = {
  entityId: string;
  points: readonly ProjectedPoint[];
  color: string;
  depth: number;
  readonly catalogSurface?: true;
};

type SoftwareDecalPlane = { id: string; plane: THREE.Plane };
type SoftwareDecalReceivers = {
  planes: ReadonlyMap<string, readonly SoftwareDecalPlane[]>;
  depths: Map<string, number>;
};

function softwareDecalReceivers(
  entities: readonly Entity[],
): SoftwareDecalReceivers {
  const planes = new Map<string, SoftwareDecalPlane[]>();
  for (const entity of entities) {
    if (entity.geometry?.kind !== "decal") continue;
    const normal = new THREE.Vector3(0, 0, 1).applyEuler(
      new THREE.Euler(...(entity.rotation ?? [0, 0, 0])),
    );
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      normal,
      new THREE.Vector3(...entity.position),
    );
    const { targetId } = entity.geometry;
    const targetPlanes = planes.get(targetId) ?? [];
    targetPlanes.push({ id: entity.id, plane });
    planes.set(targetId, targetPlanes);
  }
  return { planes, depths: new Map() };
}

type SoftwareVisibilityCache = {
  project?: Project;
  revision?: number;
  boundsByEntity: WorldNavigationEntityBounds;
  visibleEntityIds?: ReadonlySet<string>;
  target: [number, number, number];
  heading: number;
  distance: number;
  width: number;
  height: number;
  cameraWorld: number[];
  projection: number[];
};

function sameEntityIdSet(
  left: ReadonlySet<string> | undefined,
  right: ReadonlySet<string> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}

/** Committed world AABBs become stable proxy placement bounds. */
export function softwareProxyBoundsByEntity(
  project: Project,
): ReadonlyMap<string, FormationProxyVisualBounds | undefined> {
  const worldBounds = worldNavigationBoundsByEntity(project);
  let scene: ResolvedScene | undefined;
  try {
    scene = resolveRuntimeScene(project);
  } catch {
    scene = undefined;
  }
  return new Map(
    project.entities.map((entity) => {
      const node = scene?.entities.get(entity.id);
      const resolvedNode = node
        ? {
            worldMatrix: node.worldMatrix,
            worldPosition: node.worldPosition,
          }
        : undefined;
      return [
        entity.id,
        formationProxyVisualBounds(worldBounds.get(entity.id), resolvedNode),
      ];
    }),
  );
}

/** Whether a projected object center can be reached by a canvas pick. */
export function softwarePickCenterIsVisible(
  center: Readonly<{ x: number; y: number; z: number }>,
  width: number,
  height: number,
): boolean {
  return (
    Number.isFinite(width) &&
    width > 0 &&
    Number.isFinite(height) &&
    height > 0 &&
    Number.isFinite(center.x) &&
    Number.isFinite(center.y) &&
    Number.isFinite(center.z) &&
    center.x >= 0 &&
    center.x <= width &&
    center.y >= 0 &&
    center.y <= height &&
    center.z >= -1 &&
    center.z <= 1
  );
}

/** Whether a canvas point lies inside a painted face's polygon. */
function softwareFaceContains(
  points: readonly Readonly<{ x: number; y: number }>[],
  x: number,
  y: number,
) {
  let inside = false;
  for (
    let index = 0, previous = points.length - 1;
    index < points.length;
    previous = index++
  ) {
    const a = points[index];
    const b = points[previous];
    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

/**
 * What a pointer at a canvas point lands on, in the order the frame was
 * painted: a forming object's proxy disc (drawn over every face), then the
 * object whose face is on top there, as a WebGL ray would hit it, then the
 * center circles as before. A circle sits on an object's center, so a near
 * tall object, such as a flower's head, is drawn well outside it.
 * `accepts` filters the candidates.
 */
export function softwarePickAt(
  picks: readonly PickedEntity[],
  faces: readonly Readonly<{
    entityId: string;
    points: readonly Readonly<{ x: number; y: number }>[];
  }>[],
  x: number,
  y: number,
  accepts: (pick: PickedEntity) => boolean = () => true,
): PickedEntity | undefined {
  const inside = (pick: PickedEntity) =>
    Math.hypot(pick.x - x, pick.y - y) < pick.radius;
  const latestFirst = [...picks].reverse();
  const disc = latestFirst.find(
    (pick) => pick.proxy && accepts(pick) && inside(pick),
  );
  if (disc) return disc;
  for (let index = faces.length - 1; index >= 0; index--) {
    const face = faces[index];
    if (!softwareFaceContains(face.points, x, y)) continue;
    const painted = latestFirst.find((pick) => pick.id === face.entityId);
    if (painted && accepts(painted)) return painted;
    break;
  }
  return latestFirst.find((pick) => accepts(pick) && inside(pick));
}

/** Keep the gameplay and transition draw paths uncullled. */
export function softwareEntityPassesVisibility(
  entityId: string,
  visibleEntityIds?: ReadonlySet<string>,
): boolean {
  return visibleEntityIds === undefined || visibleEntityIds.has(entityId);
}

function sameMatrixSnapshot(
  snapshot: number[],
  matrix: THREE.Matrix4,
): boolean {
  const values = matrix.elements;
  if (snapshot.length !== values.length) return false;
  for (let index = 0; index < values.length; index++)
    if (snapshot[index] !== values[index]) return false;
  return true;
}

function visibleEntitiesForSettledWorkspace(
  cache: SoftwareVisibilityCache,
  project: Project,
  navigation: WorldNavigationState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): ReadonlySet<string> {
  const projectChanged =
    cache.project !== project || cache.revision !== project.revision;
  if (projectChanged) {
    cache.project = project;
    cache.revision = project.revision;
    try {
      cache.boundsByEntity = worldNavigationBoundsByEntity(project);
    } catch {
      cache.boundsByEntity = new Map(
        project.entities.map((entity) => [entity.id, undefined]),
      );
    }
    cache.visibleEntityIds = undefined;
  }
  const [targetX, targetY, targetZ] = navigation.target;
  const cameraChanged =
    cache.visibleEntityIds === undefined ||
    cache.target[0] !== targetX ||
    cache.target[1] !== targetY ||
    cache.target[2] !== targetZ ||
    cache.heading !== navigation.heading ||
    cache.distance !== navigation.distance ||
    cache.width !== width ||
    cache.height !== height ||
    !sameMatrixSnapshot(cache.cameraWorld, camera.matrixWorld) ||
    !sameMatrixSnapshot(cache.projection, camera.projectionMatrix);
  if (cameraChanged) {
    cache.visibleEntityIds = selectVisibleWorldEntityIds(
      project.entities,
      cache.boundsByEntity,
      camera,
    );
    cache.target = [targetX, targetY, targetZ];
    cache.heading = navigation.heading;
    cache.distance = navigation.distance;
    cache.width = width;
    cache.height = height;
    cache.cameraWorld = [...camera.matrixWorld.elements];
    cache.projection = [...camera.projectionMatrix.elements];
  }
  return (
    cache.visibleEntityIds ?? new Set(project.entities.map(({ id }) => id))
  );
}

export type SoftwareTerrainScreenPoint = Readonly<{ x: number; y: number }>;
export type SoftwareProjectedFace = Readonly<{
  /** Frustum clipping can turn one source triangle into a convex polygon. */
  points: readonly Readonly<{ x: number; y: number; z: number }>[];
  depth: number;
}>;

function terrainPlaneDistance(
  point: THREE.Vector3,
  plane: number,
  tangentVertical: number,
  tangentHorizontal: number,
  near: number,
  far: number,
): number {
  const depth = -point.z;
  switch (plane) {
    case 0:
      return depth - near;
    case 1:
      return far - depth;
    case 2:
      return point.x + depth * tangentHorizontal;
    case 3:
      return depth * tangentHorizontal - point.x;
    case 4:
      return point.y + depth * tangentVertical;
    default:
      return depth * tangentVertical - point.y;
  }
}

function clipCameraPolygonToFrustum(
  worldPoints: readonly THREE.Vector3[],
  camera: THREE.PerspectiveCamera,
): THREE.Vector3[] | undefined {
  if (
    worldPoints.length < 3 ||
    !Number.isFinite(camera.fov) ||
    camera.fov <= 0 ||
    camera.fov >= 180 ||
    !Number.isFinite(camera.aspect) ||
    camera.aspect <= 0 ||
    !Number.isFinite(camera.near) ||
    camera.near <= 0 ||
    !Number.isFinite(camera.far) ||
    camera.far <= camera.near
  )
    return undefined;

  const tangentVertical = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const tangentHorizontal = tangentVertical * camera.aspect;
  if (!Number.isFinite(tangentVertical) || !Number.isFinite(tangentHorizontal))
    return undefined;
  let polygon = worldPoints.map((point) =>
    point.clone().applyMatrix4(camera.matrixWorldInverse),
  );
  if (
    polygon.some(
      (point) =>
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        !Number.isFinite(point.z),
    )
  )
    return undefined;

  for (let plane = 0; plane < 6 && polygon.length > 0; plane++) {
    const clipped: THREE.Vector3[] = [];
    let previous = polygon[polygon.length - 1];
    let previousDistance = terrainPlaneDistance(
      previous,
      plane,
      tangentVertical,
      tangentHorizontal,
      camera.near,
      camera.far,
    );
    if (!Number.isFinite(previousDistance)) return undefined;
    for (const current of polygon) {
      const currentDistance = terrainPlaneDistance(
        current,
        plane,
        tangentVertical,
        tangentHorizontal,
        camera.near,
        camera.far,
      );
      if (!Number.isFinite(currentDistance)) return undefined;
      const previousInside = previousDistance >= 0;
      const currentInside = currentDistance >= 0;
      if (previousInside !== currentInside) {
        const denominator = previousDistance - currentDistance;
        if (!Number.isFinite(denominator) || denominator === 0)
          return undefined;
        const amount = THREE.MathUtils.clamp(
          previousDistance / denominator,
          0,
          1,
        );
        const intersection = previous.clone().lerp(current, amount);
        if (
          !Number.isFinite(intersection.x) ||
          !Number.isFinite(intersection.y) ||
          !Number.isFinite(intersection.z)
        )
          return undefined;
        clipped.push(intersection);
      }
      if (currentInside) clipped.push(current);
      previous = current;
      previousDistance = currentDistance;
    }
    polygon = clipped;
  }
  return polygon.length >= 3 ? polygon : undefined;
}

function projectCameraPolygonToScreen(
  cameraPoints: readonly THREE.Vector3[],
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): ProjectedPoint[] | undefined {
  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  )
    return undefined;
  const screen: ProjectedPoint[] = [];
  for (const point of cameraPoints) {
    const projected = point.clone().applyMatrix4(camera.projectionMatrix);
    if (
      !Number.isFinite(projected.x) ||
      !Number.isFinite(projected.y) ||
      !Number.isFinite(projected.z)
    )
      return undefined;
    screen.push({
      x: THREE.MathUtils.clamp((projected.x * 0.5 + 0.5) * width, 0, width),
      y: THREE.MathUtils.clamp((-projected.y * 0.5 + 0.5) * height, 0, height),
      z: projected.z,
    });
  }
  let doubledArea = 0;
  for (let index = 0; index < screen.length; index++) {
    const current = screen[index];
    const next = screen[(index + 1) % screen.length];
    doubledArea += current.x * next.y - next.x * current.y;
  }
  if (!Number.isFinite(doubledArea) || Math.abs(doubledArea) < 0.01)
    return undefined;
  return screen;
}

/** Clip one world-space triangle into its visible screen-space polygon. */
export function projectSoftwareTriangle(
  worldPoints: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3],
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): SoftwareProjectedFace | undefined {
  const clipped = clipCameraPolygonToFrustum(worldPoints, camera);
  if (!clipped) return undefined;
  const screen = projectCameraPolygonToScreen(clipped, camera, width, height);
  if (!screen) return undefined;
  const depth =
    clipped.reduce((sum, point) => sum + point.z, 0) / clipped.length;
  if (!Number.isFinite(depth)) return undefined;
  return { points: screen, depth };
}

/**
 * Project a world-aligned ground chunk after clipping it against the camera
 * frustum. This keeps tiles crossing the near plane or viewport edges finite
 * and prevents perspective division from creating enormous inverted paths.
 */
export function projectSoftwareTerrainChunk(
  key: WorldTerrainChunkKey,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): readonly SoftwareTerrainScreenPoint[] | undefined {
  if (!Number.isFinite(width) || width <= 0) return undefined;
  if (!Number.isFinite(height) || height <= 0) return undefined;

  let size: number;
  try {
    size = worldTerrainChunkSize(key.lod);
  } catch {
    return undefined;
  }
  if (!Number.isSafeInteger(key.x) || !Number.isSafeInteger(key.z))
    return undefined;
  const originX = key.x * size;
  const originZ = key.z * size;
  if (!Number.isFinite(originX) || !Number.isFinite(originZ)) return undefined;

  const corners = [
    new THREE.Vector3(originX, 0, originZ),
    new THREE.Vector3(originX + size, 0, originZ),
    new THREE.Vector3(originX + size, 0, originZ + size),
    new THREE.Vector3(originX, 0, originZ + size),
  ];
  camera.updateMatrixWorld();
  const clipped = clipCameraPolygonToFrustum(corners, camera);
  return clipped
    ? projectCameraPolygonToScreen(clipped, camera, width, height)
    : undefined;
}

function projectPoint(
  point: THREE.Vector3,
  matrix: THREE.Matrix4,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): ProjectedPoint {
  const projected = point.clone().applyMatrix4(matrix).project(camera);
  return {
    x: (projected.x * 0.5 + 0.5) * width,
    y: (-projected.y * 0.5 + 0.5) * height,
    z: projected.z,
  };
}

export type SoftwareProxyProjection = Readonly<{
  point: ProjectedPoint;
  radius: number;
}>;

/** Project a lightweight proxy from committed bounds and the current runtime transform. */
export function projectSoftwareResidencyProxy(
  bounds: FormationProxyVisualBounds,
  resolvedNode: Readonly<{
    worldPosition: readonly [number, number, number];
  }>,
  runtimeMatrix: THREE.Matrix4,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): SoftwareProxyProjection | undefined {
  if (
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !runtimeMatrix.elements.every(Number.isFinite) ||
    ![...resolvedNode.worldPosition, ...bounds.center, ...bounds.size].every(
      Number.isFinite,
    ) ||
    bounds.size.some((component) => component <= 0)
  )
    return undefined;
  const center = new THREE.Vector3(...bounds.center);
  center.x += runtimeMatrix.elements[12] - resolvedNode.worldPosition[0];
  center.y += runtimeMatrix.elements[13] - resolvedNode.worldPosition[1];
  center.z += runtimeMatrix.elements[14] - resolvedNode.worldPosition[2];
  if (![center.x, center.y, center.z].every(Number.isFinite)) return undefined;
  camera.updateMatrixWorld();
  const half = bounds.size.map((component) => component / 2);
  const corners = Array.from(
    { length: 8 },
    (_, index) =>
      new THREE.Vector3(
        center.x + (index & 1 ? half[0] : -half[0]),
        center.y + (index & 2 ? half[1] : -half[1]),
        center.z + (index & 4 ? half[2] : -half[2]),
      ),
  );
  const faces = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ] as const;
  const projected: ProjectedPoint[] = [];
  for (const face of faces) {
    const clipped = clipCameraPolygonToFrustum(
      face.map((corner) => corners[corner]),
      camera,
    );
    if (!clipped) continue;
    for (const cameraPoint of clipped) {
      const point = cameraPoint.clone().applyMatrix4(camera.projectionMatrix);
      if (
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        !Number.isFinite(point.z)
      )
        continue;
      projected.push({
        x: THREE.MathUtils.clamp((point.x * 0.5 + 0.5) * width, 0, width),
        y: THREE.MathUtils.clamp((-point.y * 0.5 + 0.5) * height, 0, height),
        z: point.z,
      });
    }
  }
  if (!projected.length) return undefined;
  const minX = Math.min(...projected.map(({ x }) => x));
  const maxX = Math.max(...projected.map(({ x }) => x));
  const minY = Math.min(...projected.map(({ y }) => y));
  const maxY = Math.max(...projected.map(({ y }) => y));
  if (![minX, maxX, minY, maxY].every(Number.isFinite)) return undefined;
  const point: ProjectedPoint = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: Math.min(...projected.map(({ z }) => z)),
  };
  const radius = Math.max(
    6,
    Math.min(22, Math.hypot(maxX - minX, maxY - minY) / 2),
  );
  return Number.isFinite(radius) ? { point, radius } : undefined;
}

export function softwareEntityMatrix(
  project: Project,
  entity: Entity,
  time: number,
  session: GameSession,
  playing: boolean,
): THREE.Matrix4 {
  const override = playing ? session.entityOverride(entity.id) : undefined;
  if (usesRuntimeSceneMatrices(project))
    return runtimeEntityMatrix(
      resolveRuntimeScene(project),
      entity,
      time,
      override,
      playing ? session.entityOverride : undefined,
      session.catalogAttachmentPose,
    );
  const effective = playing
    ? (session.effectiveEntity(entity) ?? entity)
    : entity;
  const position = movingEntityPosition(effective, time);
  if (override?.position) position.splice(0, 3, ...override.position);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(...(entity.rotation ?? [0, 0, 0])),
    ),
    new THREE.Vector3(...entity.scale),
  );
}

function finiteBounds(bounds: THREE.Box3): boolean {
  return (
    Number.isFinite(bounds.min.x) &&
    Number.isFinite(bounds.min.y) &&
    Number.isFinite(bounds.min.z) &&
    Number.isFinite(bounds.max.x) &&
    Number.isFinite(bounds.max.y) &&
    Number.isFinite(bounds.max.z) &&
    bounds.min.x <= bounds.max.x &&
    bounds.min.y <= bounds.max.y &&
    bounds.min.z <= bounds.max.z
  );
}

function softwareGeometryBounds(
  geometry: THREE.BufferGeometry,
): THREE.Box3 | undefined {
  if (geometry.userData.orbsieCatalogArticulated)
    return geometry.boundingBox && finiteBounds(geometry.boundingBox)
      ? geometry.boundingBox
      : undefined;
  if (localSoftwareBounds.has(geometry))
    return localSoftwareBounds.get(geometry) ?? undefined;
  let bounds: THREE.Box3 | null = null;
  try {
    const position = geometry.getAttribute("position");
    if (position && position.count > 0) {
      geometry.computeBoundingBox();
      if (geometry.boundingBox && finiteBounds(geometry.boundingBox))
        bounds = geometry.boundingBox.clone();
    }
  } catch {
    // An unavailable or malformed bound is treated conservatively at draw time.
  }
  localSoftwareBounds.set(geometry, bounds);
  return bounds ?? undefined;
}

/** Build one world frustum from the software camera's current projection. */
export function softwareCameraFrustum(
  camera: THREE.PerspectiveCamera,
): THREE.Frustum | undefined {
  try {
    const viewProjection = new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    if (!viewProjection.elements.every(Number.isFinite)) return undefined;
    const frustum = new THREE.Frustum().setFromProjectionMatrix(viewProjection);
    if (
      !frustum.planes.every(
        (plane) =>
          Number.isFinite(plane.constant) &&
          Number.isFinite(plane.normal.x) &&
          Number.isFinite(plane.normal.y) &&
          Number.isFinite(plane.normal.z),
      )
    )
      return undefined;
    return frustum;
  } catch {
    return undefined;
  }
}

/** Only a finite current world bound can prove that gameplay geometry is out of view. */
export function softwareGeometryVisibleInFrustum(
  entry: SoftwareGeometryEntry,
  matrix: THREE.Matrix4,
  frustum: THREE.Frustum,
  transformedBounds = new THREE.Box3(),
): boolean {
  const localBounds = softwareGeometryBounds(entry.geometry);
  if (
    !localBounds ||
    !matrix.elements.every(Number.isFinite) ||
    !frustum.planes.every(
      (plane) =>
        Number.isFinite(plane.constant) &&
        Number.isFinite(plane.normal.x) &&
        Number.isFinite(plane.normal.y) &&
        Number.isFinite(plane.normal.z),
    )
  )
    return true;
  try {
    transformedBounds.copy(localBounds).applyMatrix4(matrix);
    if (!finiteBounds(transformedBounds)) return true;
    return frustum.intersectsBox(transformedBounds);
  } catch {
    return true;
  }
}

type SoftwareFog = {
  color: readonly [number, number, number];
  range: ReturnType<typeof worldFogRange>;
};

interface SoftwarePointLight {
  position: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

/**
 * A Canvas2D face's base colour, as the WebGL formation shader colours it:
 * its vertex colours (or a recolour override), then the palette role mixed
 * in. paletteColorForEntity leaves the palette out for multi-colour recipes.
 */
export function softwareFaceBaseColor(
  vertexMean: readonly [number, number, number],
  override: THREE.Color | undefined,
  palette: THREE.Color | undefined,
): [number, number, number] {
  const [r, g, b] = override
    ? [override.r, override.g, override.b]
    : vertexMean;
  if (!palette) return [r, g, b];
  return [
    THREE.MathUtils.lerp(r, palette.r, MATERIAL_ROLE_BLEND),
    THREE.MathUtils.lerp(g, palette.g, MATERIAL_ROLE_BLEND),
    THREE.MathUtils.lerp(b, palette.b, MATERIAL_ROLE_BLEND),
  ];
}

function drawEntity(
  entry: SoftwareGeometryEntry,
  entity: Entity,
  matrix: THREE.Matrix4,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  selected: boolean,
  collected: boolean,
  pick: PickedEntity[],
  faces: SoftwareFace[],
  markers: SoftwareMarker[],
  receivers: SoftwareDecalReceivers,
  localLights: readonly SoftwarePointLight[],
  exposure: number,
  keyTint: WorldLightingProfile["softwareKeyTint"],
  fog?: SoftwareFog,
  paletteColor?: string,
  colorOverride?: string,
) {
  if (collected && entity.behavior?.type === "collect") return;
  const decal = entity.geometry?.kind === "decal";
  if (decal) {
    const normal = new THREE.Vector3(0, 0, 1).applyNormalMatrix(
      new THREE.Matrix3().getNormalMatrix(matrix),
    );
    const toViewer = camera
      .getWorldPosition(new THREE.Vector3())
      .sub(new THREE.Vector3().setFromMatrixPosition(matrix));
    if (normal.dot(toViewer) <= 0) return;
  }
  const detail = entry.renderLOD;
  entry.renderingReduced = Boolean(
    detail &&
    entry.ready &&
    entry.sourceRecipe === entity.geometry &&
    entity.stage === "ready" &&
    !selected &&
    shouldUseGeneratedRenderLOD(
      entry.geometry,
      detail,
      matrix,
      camera,
      height,
      entry.renderingReduced,
    ),
  );
  const geometry =
    entry.renderingReduced && detail ? detail.geometry : entry.geometry;
  const position = geometry.getAttribute("position");
  if (!position) return;
  const colors = geometry.getAttribute("color");
  const emission = geometry.getAttribute(CATALOG_EMISSION_ATTRIBUTE);
  const index = geometry.index;
  const triangles = Math.floor((index?.count ?? position.count) / 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const center = new THREE.Vector3();
  const tint = colorOverride ?? entry.tint;
  const override = tint === undefined ? undefined : new THREE.Color(tint);
  const palette =
    !colorOverride && paletteColor ? new THREE.Color(paletteColor) : undefined;
  const receiverPlanes = receivers.planes.get(entity.id);
  for (let triangle = 0; triangle < triangles; triangle++) {
    const ia = index?.getX(triangle * 3) ?? triangle * 3;
    const ib = index?.getX(triangle * 3 + 1) ?? triangle * 3 + 1;
    const ic = index?.getX(triangle * 3 + 2) ?? triangle * 3 + 2;
    a.set(position.getX(ia), position.getY(ia), position.getZ(ia));
    b.set(position.getX(ib), position.getY(ib), position.getZ(ib));
    c.set(position.getX(ic), position.getY(ic), position.getZ(ic));
    const ca = readColor(colors, ia);
    const cb = readColor(colors, ib);
    const cc = readColor(colors, ic);
    let rgb = softwareFaceBaseColor(
      [
        (ca[0] + cb[0] + cc[0]) / 3,
        (ca[1] + cb[1] + cc[1]) / 3,
        (ca[2] + cb[2] + cc[2]) / 3,
      ],
      override,
      palette,
    );
    if (keyTint)
      rgb = [rgb[0] * keyTint[0], rgb[1] * keyTint[1], rgb[2] * keyTint[2]];
    const worldTriangle = [
      a.clone().applyMatrix4(matrix),
      b.clone().applyMatrix4(matrix),
      c.clone().applyMatrix4(matrix),
    ] as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const clipped = projectSoftwareTriangle(
      worldTriangle,
      camera,
      width,
      height,
    );
    if (clipped) {
      for (const { id, plane } of receiverPlanes ?? []) {
        if (
          Math.abs(plane.distanceToPoint(a)) < SURFACE_DECAL_LIFT / 2 &&
          Math.abs(plane.distanceToPoint(b)) < SURFACE_DECAL_LIFT / 2 &&
          Math.abs(plane.distanceToPoint(c)) < SURFACE_DECAL_LIFT / 2
        ) {
          const { depths } = receivers;
          depths.set(id, Math.max(depths.get(id) ?? -Infinity, clipped.depth));
        }
      }
      const fogAmount = fog ? worldFogAmount(-clipped.depth, fog.range) : 0;
      const lit: [number, number, number] = [
        rgb[0] * exposure,
        rgb[1] * exposure,
        rgb[2] * exposure,
      ];
      if (localLights.length) {
        center
          .copy(worldTriangle[0])
          .add(worldTriangle[1])
          .add(worldTriangle[2])
          .divideScalar(3);
        for (const light of localLights) {
          const distanceSquared = center.distanceToSquared(light.position);
          if (distanceSquared >= light.distance * light.distance) continue;
          const edge = 1 - distanceSquared / (light.distance * light.distance);
          const gain =
            (light.intensity * edge * edge) /
            (1 + 4 * Math.PI * distanceSquared);
          lit[0] += rgb[0] * light.color.r * gain;
          lit[1] += rgb[1] * light.color.g * gain;
          lit[2] += rgb[2] * light.color.b * gain;
        }
      }
      if (emission) {
        // Region compilation gives all three vertices the same texel emission.
        lit[0] += emission.getX(ia);
        lit[1] += emission.getY(ia);
        lit[2] += emission.getZ(ia);
      }
      faces.push({
        entityId: entity.id,
        points: clipped.points,
        color: cssColor(
          fog && fogAmount > 0
            ? [
                THREE.MathUtils.lerp(lit[0], fog.color[0], fogAmount),
                THREE.MathUtils.lerp(lit[1], fog.color[1], fogAmount),
                THREE.MathUtils.lerp(lit[2], fog.color[2], fogAmount),
              ]
            : lit,
        ),
        depth: clipped.depth,
        ...(geometry.userData.orbsieCatalogSurface === true && {
          catalogSurface: true,
        }),
      });
    }
  }
  const geometryCenter = softwareGeometryBounds(entry.geometry)?.getCenter(a);
  const hitPoint = projectPoint(
    geometryCenter ?? a.set(0, decal ? 0 : 0.65, 0),
    matrix,
    camera,
    width,
    height,
  );
  if (softwarePickCenterIsVisible(hitPoint, width, height))
    pick.push({
      id: entity.id,
      x: hitPoint.x,
      y: hitPoint.y,
      radius: 32,
      decalTargetId:
        entity.geometry?.kind === "decal"
          ? entity.geometry.targetId
          : undefined,
    });
  if (selected || entity.behavior?.type === "portal") {
    const markerPoint = projectPoint(
      a.set(0, decal ? 0 : 0.65, 0),
      matrix,
      camera,
      width,
      height,
    );
    if (softwarePickCenterIsVisible(markerPoint, width, height))
      markers.push({ entity, point: markerPoint });
  }
}

function softwareFaceHasVisibleArea(
  points: readonly ProjectedPoint[],
): boolean {
  if (points.length < 3) return false;
  let twiceArea = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Number.isFinite(twiceArea) && Math.abs(twiceArea) > 0.5;
}

/**
 * Draw the player as the avatar's flat silhouette, standing on the ground or
 * on a planet, at least SOFTWARE_AVATAR_MIN_PIXELS tall.
 */
export function drawPlayer(
  ctx: CanvasRenderingContext2D,
  state: PlayerState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  controller?: PlanetPlayerController,
) {
  const matrix = controller
    ? new THREE.Matrix4().compose(
        new THREE.Vector3(...state.position),
        new THREE.Quaternion(...planetPlayerQuaternion(state, controller)),
        new THREE.Vector3(1, 1, 1),
      )
    : new THREE.Matrix4().makeTranslation(...state.position);
  // The WebGL avatar stands on the capsule's feet, 0.4 m below the player
  // position, and is drawn AVATAR_VISUAL_HEIGHT tall.
  const foot = projectPoint(
    new THREE.Vector3(0, -AVATAR_HALF_HEIGHT, 0),
    matrix,
    camera,
    width,
    height,
  );
  const top = projectPoint(
    new THREE.Vector3(0, AVATAR_VISUAL_HEIGHT - AVATAR_HALF_HEIGHT, 0),
    matrix,
    camera,
    width,
    height,
  );
  drawAvatarSilhouette(ctx, foot, top);
}

/** The silhouette never draws smaller than this, so it stays findable. */
const SOFTWARE_AVATAR_MIN_PIXELS = 24;

/**
 * The avatar's flat silhouette between its projected feet and antenna tip,
 * in the WebGL avatar's colours: boots, legs, coat with hem and belt, arms
 * with mitts, scarf, head with cap, two eyes with catchlights, cheeks and
 * the glowing antenna. Drawn in metres above the feet, the up axis along
 * the projected body (so it stands on a planet too).
 */
function drawAvatarSilhouette(
  ctx: CanvasRenderingContext2D,
  foot: ProjectedPoint,
  top: ProjectedPoint,
) {
  const dx = top.x - foot.x;
  const dy = top.y - foot.y;
  const span = Math.hypot(dx, dy);
  // Behind the camera (or past the far plane) the projection mirrors.
  if (!Number.isFinite(span) || foot.z > 1 || top.z > 1) return;
  const scale = Math.max(span, SOFTWARE_AVATAR_MIN_PIXELS) / 0.8;
  const c = AVATAR_COLORS;
  const ellipse = (
    x: number,
    y: number,
    rx: number,
    ry: number,
    fill: string,
    stroke?: string,
  ) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  };
  ctx.save();
  ctx.translate(foot.x, foot.y);
  ctx.rotate(span > 1e-6 ? Math.atan2(dx, -dy) : 0);
  // Metres above the feet, y up.
  ctx.scale(scale, -scale);
  ctx.lineWidth = 0.016;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const side of [-1, 1]) {
    ctx.fillStyle = c.trim;
    ctx.fillRect(side * 0.058 - 0.042, 0.03, 0.084, 0.14);
    ellipse(side * 0.058, 0.03, 0.058, 0.034, c.boot);
  }
  // Coat: a flared hem up to rounded shoulders.
  ctx.beginPath();
  ctx.moveTo(-0.16, 0.14);
  ctx.lineTo(0.16, 0.14);
  ctx.quadraticCurveTo(0.14, 0.3, 0.12, 0.37);
  ctx.quadraticCurveTo(0, 0.44, -0.12, 0.37);
  ctx.quadraticCurveTo(-0.14, 0.3, -0.16, 0.14);
  ctx.closePath();
  ctx.fillStyle = c.body;
  ctx.fill();
  ctx.strokeStyle = c.accent;
  ctx.stroke();
  ctx.fillStyle = c.trim;
  ctx.fillRect(-0.158, 0.14, 0.316, 0.045);
  ctx.fillRect(-0.132, 0.235, 0.264, 0.03);
  ctx.fillStyle = c.glow;
  ctx.fillRect(-0.019, 0.237, 0.038, 0.026);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 0.12, 0.37);
    ctx.lineTo(side * 0.152, 0.215);
    ctx.lineWidth = 0.066;
    ctx.strokeStyle = c.body;
    ctx.stroke();
    ellipse(side * 0.153, 0.2, 0.04, 0.045, c.accent);
  }
  ctx.lineWidth = 0.016;
  ellipse(0, 0.41, 0.115, 0.04, c.accent);
  // Head and cap.
  ellipse(0, 0.542, 0.155, 0.142, c.body, c.accent);
  ctx.beginPath();
  ctx.ellipse(0, 0.56, 0.163, 0.15, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fillStyle = c.accent;
  ctx.fill();
  for (const side of [-1, 1]) {
    ellipse(side * 0.058, 0.527, 0.026, 0.034, c.ink);
    ellipse(side * 0.058 + 0.009, 0.539, 0.009, 0.009, c.catchlight);
    ellipse(side * 0.097, 0.488, 0.024, 0.014, c.cheek);
  }
  ctx.beginPath();
  ctx.moveTo(0, 0.7);
  ctx.lineTo(0, 0.76);
  ctx.lineWidth = 0.018;
  ctx.strokeStyle = c.trim;
  ctx.stroke();
  ellipse(0, 0.77, 0.032, 0.032, c.glow);
  ctx.restore();
}

export function playableEntities(
  project: Project,
  geometries: Map<string, SoftwareGeometryEntry>,
): Entity[] {
  return project.entities.map((entity) => {
    const entry = geometries.get(entity.id);
    const displayed = entry?.ready
      ? {
          geometry: entry.sourceRecipe ?? entity.geometry,
          stage: entry.sourceStage,
        }
      : undefined;
    const visualReady = softwareGeometryMatchesEntity(entity, entry);
    return gameplayEntityForVisualState(entity, visualReady, displayed);
  });
}

export function requiredGeometryReady(
  project: Project,
  geometries: Map<string, SoftwareGeometryEntry>,
  completionRecords: ReadonlyMap<
    string,
    SoftwareFormationCompletionRecord
  > = new Map(),
  visibleProxyIds?: ReadonlySet<string>,
  proxyIds: ReadonlySet<string> = new Set(),
  visibleEntityIds?: ReadonlySet<string>,
  nonDrawableIds: ReadonlySet<string> = new Set(),
  drawnProxyByEntity: ReadonlyMap<string, SoftwareProxyDrawRecord> = new Map(),
): boolean {
  return project.entities.every((entity) => {
    if (
      entity.geometry?.kind !== "asset" &&
      entity.geometry?.kind !== "generated"
    )
      return true;
    const visibleInViewport =
      !nonDrawableIds.has(entity.id) &&
      (visibleEntityIds === undefined || visibleEntityIds.has(entity.id));
    const visibleProxy =
      proxyIds.has(entity.id) &&
      visibleInViewport &&
      (visibleProxyIds?.has(entity.id) === true ||
        visibleEntityIds?.has(entity.id) === true);
    return softwareEntityVisualReviewReady(
      entity,
      geometries.get(entity.id),
      completionRecords.get(entity.id),
      project.revision,
      visibleInViewport,
      proxyIds.has(entity.id),
      visibleProxy,
      softwareProxyDrawnForRevision(
        entity,
        project.id,
        project.revision,
        drawnProxyByEntity.get(entity.id),
      ),
    );
  });
}

export type TerrainChunkSelectionCache = {
  selectionKey: string | undefined;
  chunks: readonly WorldTerrainChunkKey[];
};

export function terrainChunksForView(
  cache: TerrainChunkSelectionCache,
  navigation: WorldNavigationState,
  aspect: number,
): readonly WorldTerrainChunkKey[] {
  const [focusX, focusY, focusZ] = navigation.target;
  let selectionKey: string;
  let terrainFocus: WorldNavigationState["target"];
  try {
    const baseCell = worldTerrainChunkKeyAt(focusX, focusZ, 0);
    const heightBucket = Math.ceil(focusY / 4);
    terrainFocus = [focusX, heightBucket * 4, focusZ];
    // The play camera eases its distance and rise: re-select once per
    // 0.1 m or 0.25 degree of an ease, not on every frame of it.
    selectionKey = [
      baseCell.x,
      baseCell.z,
      heightBucket,
      Math.round(navigation.distance * 10),
      navigation.elevation === undefined
        ? "default"
        : Math.round((navigation.elevation * 720) / Math.PI),
      aspect,
    ].join(":");
  } catch {
    selectionKey = `invalid:${[focusX, focusY, focusZ, navigation.distance, aspect].join(":")}`;
    terrainFocus = [Number.NaN, Number.NaN, Number.NaN];
  }
  if (cache.selectionKey === selectionKey) return cache.chunks;
  cache.selectionKey = selectionKey;
  try {
    cache.chunks = selectWorldTerrainChunks({
      focus: terrainFocus,
      distance: navigation.distance,
      elevation: navigation.elevation,
      aspect,
    });
  } catch {
    // Keep the renderer alive for a malformed camera intent. The gradient
    // remains behind the scene until the next valid navigation update.
    cache.chunks = [];
  }
  return cache.chunks;
}

function drawWorkspaceGround(
  ctx: CanvasRenderingContext2D,
  navigation: WorldNavigationState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  cache: TerrainChunkSelectionCache,
  fill: string | CanvasGradient,
) {
  const chunks = terrainChunksForView(cache, navigation, width / height);
  if (!chunks.length) return;
  ctx.fillStyle = fill;
  for (const chunk of chunks) {
    const polygon = projectSoftwareTerrainChunk(chunk, camera, width, height);
    if (!polygon) continue;
    ctx.beginPath();
    ctx.moveTo(polygon[0].x, polygon[0].y);
    for (let index = 1; index < polygon.length; index++)
      ctx.lineTo(polygon[index].x, polygon[index].y);
    ctx.closePath();
    // Match the continuous base fill exactly so clipped tile edges cannot
    // introduce visible seams.
    ctx.fill();
  }
}

function softwareGroundFill(
  ctx: CanvasRenderingContext2D,
  ground: string,
  height: number,
  camera: THREE.PerspectiveCamera,
  navigation: WorldNavigationState,
  fog: SoftwareFog | undefined,
): string | CanvasGradient {
  if (!fog) return ground;
  const color = new THREE.Color(ground);
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  const elevation =
    navigation.elevation ?? WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
  const verticalTangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  // On a horizontal plane, the camera-space depth is constant across each row.
  for (let row = 0; row <= 8; row++) {
    const fraction = row / 8;
    const rayY =
      -Math.sin(elevation) +
      (1 - fraction * 2) * verticalTangent * Math.cos(elevation);
    const depth =
      rayY < 0 ? camera.position.y / -rayY : Number.POSITIVE_INFINITY;
    const amount = worldFogAmount(depth, fog.range);
    gradient.addColorStop(
      fraction,
      cssColor([
        THREE.MathUtils.lerp(color.r, fog.color[0], amount),
        THREE.MathUtils.lerp(color.g, fog.color[1], amount),
        THREE.MathUtils.lerp(color.b, fog.color[2], amount),
      ]),
    );
  }
  return gradient;
}

type SoftwareSceneDrawResult = Readonly<{
  completedFullDraw: boolean;
  visibleEntityIds?: ReadonlySet<string>;
  reviewVisibleEntityIds: ReadonlySet<string>;
  visibleProxyIds: ReadonlySet<string>;
}>;

let landingPlanetTexture:
  { themeId: string; canvas: HTMLCanvasElement } | undefined;

let landingPortrait:
  | {
      id: string;
      size: typeof ORB_PORTRAIT_PREVIEW_SIZE | typeof ORB_PORTRAIT_FULL_SIZE;
      image: HTMLImageElement;
      previous?: HTMLImageElement;
    }
  | undefined;

function landingOrbPortrait(themeId: string, deviceDiameter: number) {
  const base = landingOrbPortraitBase(themeId);
  if (!base) return undefined;
  const size =
    deviceDiameter <= 920 ? ORB_PORTRAIT_PREVIEW_SIZE : ORB_PORTRAIT_FULL_SIZE;
  if (landingPortrait?.id !== themeId || landingPortrait.size < size) {
    const image = new Image();
    image.decoding = "async";
    image.src = `${base}-portrait-${size}.webp`;
    const previous =
      landingPortrait?.id === themeId &&
      landingPortrait.image.complete &&
      landingPortrait.image.naturalWidth > 0
        ? landingPortrait.image
        : undefined;
    landingPortrait = { id: themeId, size, image, previous };
    if (size === ORB_PORTRAIT_FULL_SIZE && !previous) {
      image.addEventListener(
        "error",
        () => {
          if (landingPortrait?.image !== image) return;
          const small = new Image();
          small.decoding = "async";
          small.src = `${base}-portrait-${ORB_PORTRAIT_PREVIEW_SIZE}.webp`;
          landingPortrait.previous = small;
        },
        { once: true },
      );
    }
  }
  const { image, previous } = landingPortrait;
  if (image.complete && image.naturalWidth > 0) return image;
  if (previous?.complete && previous.naturalWidth > 0) return previous;
  return undefined;
}

function landingOrbRgbCss(color: LandingOrbColor, alpha = 1) {
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha})`;
}

function drawOrbLandmark(
  ctx: CanvasRenderingContext2D,
  landmark: OrbLandmark,
  centerX: number,
  centerY: number,
  radius: number,
  opacity = 1,
) {
  const [x, y, z] = landmark.direction;
  const [scaleX, scaleY, scaleZ] = landmark.scale;
  const w = Math.max(0.8, radius * scaleX);
  const h = Math.max(0.8, radius * (scaleY * 0.68 + scaleZ * 0.38));
  ctx.save();
  ctx.translate(
    centerX + x * radius,
    centerY - y * radius - landmark.lift * radius * 0.68,
  );
  ctx.rotate(-x * 0.5);
  ctx.scale(0.6 + Math.max(0, z) * 0.4, 1);
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = landmark.color;
  ctx.beginPath();
  if (
    landmark.shape === "root-bridge" ||
    landmark.shape === "sand-monument" ||
    landmark.shape === "crystal-grotto"
  ) {
    ctx.lineWidth = Math.max(1, h * 0.22);
    ctx.strokeStyle = landmark.color;
    ctx.ellipse(0, h * 0.45, w, h, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.ellipse(0, 0, w * 0.76, h * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

const parcelSurfaceByTheme = new Map<string, ParcelSurfaceProfile>();

/** The globe's relief around the parcel, shared with the WebGL pose. */
function landingParcelSurface(theme: LandingOrbTheme) {
  let surface = parcelSurfaceByTheme.get(theme.id);
  if (surface === undefined) {
    const art = landingOrbArt(theme);
    surface = parcelSurfaceProfile(
      (x, y, z) => sculptedOrbSurface(theme, art, x, y, z).radius,
    );
    parcelSurfaceByTheme.set(theme.id, surface);
  }
  return surface;
}

const parcelWorldRadiusByProject = new WeakMap<Project, number>();

/** The world's horizontal reach, which the WebGL pose fits as well. */
function softwareParcelWorldRadius(project: Project) {
  let radius = parcelWorldRadiusByProject.get(project);
  if (radius === undefined) {
    try {
      radius = parcelWorldRadius(
        worldNavigationBoundsByEntity(project).values(),
      );
    } catch {
      radius = 0;
    }
    parcelWorldRadiusByProject.set(project, radius);
  }
  return radius;
}

function landingPlanetSurface(theme: LandingOrbTheme) {
  if (landingPlanetTexture?.themeId === theme.id)
    return landingPlanetTexture.canvas;

  const size = 256;
  const texture = document.createElement("canvas");
  texture.width = size;
  texture.height = size;
  const surface = texture.getContext("2d", { alpha: true });
  if (!surface) return undefined;

  const image = surface.createImageData(size, size);
  const light = new THREE.Vector3(
    ...landingOrbLighting(theme.id).keyPosition,
  ).normalize();
  const art = landingOrbArt(theme);

  for (let py = 0; py < size; py++) {
    const y = 1 - ((py + 0.5) / size) * 2;
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * 2 - 1;
      const radiusSquared = x * x + y * y;
      if (radiusSquared > 1) continue;

      const z = Math.sqrt(1 - radiusSquared);
      const { color } = sculptedOrbSurface(theme, art, x, y, z);
      const illumination = Math.max(
        0.57,
        Math.min(1.1, 0.73 + (x * light.x + y * light.y + z * light.z) * 0.4),
      );
      const offset = (py * size + px) * 4;
      for (let channel = 0; channel < 3; channel++)
        image.data[offset + channel] = Math.round(
          color[channel] * illumination,
        );
      image.data[offset + 3] = 255;
    }
  }

  surface.putImageData(image, 0, 0);
  for (const landmark of art?.landmarks.slice(0, 18) ?? [])
    drawOrbLandmark(surface, landmark, size / 2, size / 2, size / 2, 0.64);
  landingPlanetTexture = { themeId: theme.id, canvas: texture };
  return texture;
}

function drawLandingSpace(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  progress: number,
  ground: string,
  theme: LandingOrbTheme,
) {
  const groundBlend = smoothTransition(progress, 0.73, 0.99);
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  const colors = landingOrbArt(theme)?.sky ?? ["#a3c5d3", "#cde4e2", "#f5e8cf"];
  sky.addColorStop(0, colors[0]);
  sky.addColorStop(0.52, colors[1]);
  sky.addColorStop(1, colors[2]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  if (groundBlend > 0) {
    ctx.globalAlpha = groundBlend;
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  }

  const nebula = ctx.createRadialGradient(
    width * 0.2,
    height * 0.31,
    0,
    width * 0.2,
    height * 0.31,
    Math.max(width, height) * 0.62,
  );
  nebula.addColorStop(0, "rgba(255, 252, 233, .44)");
  nebula.addColorStop(0.52, landingOrbRgbCss(theme.atmosphereRgb, 0.06));
  nebula.addColorStop(1, "rgba(14, 32, 58, 0)");
  ctx.fillStyle = nebula;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.globalAlpha = 1 - groundBlend;
  for (let index = 0; index < 58; index++) {
    const x = ((index * 0.61803398875 + 0.13) % 1) * width;
    const y = ((index * 0.75487766625 + 0.31) % 1) * height;
    const twinkle = 0.52 + Math.sin(time * 0.6 + index * 2.1) * 0.2;
    const radius = index % 9 === 0 ? 1.45 : index % 3 === 0 ? 0.95 : 0.6;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.globalAlpha = twinkle * (1 - groundBlend) * 0.74;
    ctx.fillStyle = theme.star;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (index % 9 === 0) {
      ctx.strokeStyle = landingOrbRgbCss(theme.accent, twinkle * 0.35);
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(x - 4, y);
      ctx.lineTo(x + 4, y);
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x, y + 4);
      ctx.stroke();
    }
  }
  ctx.restore();
}

const ringProjection = new THREE.Vector3();

function drawLandingRings(
  ctx: CanvasRenderingContext2D,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pose: ParcelDescentPose,
  angle: number,
  front: boolean,
) {
  const start = front ? Math.PI : 0;
  const scale = pose.planetScale;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const [centerX, centerY, centerZ] = pose.planetCenter;
  const project = (radius: number, angle: number) => {
    const [x, y, z] = landingOrbRingPoint(radius, angle);
    ringProjection
      .set(
        centerX + (x * cos - y * sin) * scale,
        centerY + (x * sin + y * cos) * scale,
        centerZ + z * scale,
      )
      .project(camera);
    return ringProjection;
  };
  const alpha = ctx.globalAlpha;
  for (const [inner, outer, innerColor, , opacity] of ORB_RING_BANDS) {
    ctx.fillStyle = innerColor;
    ctx.globalAlpha = alpha * opacity;
    ctx.beginPath();
    for (const radius of [outer, inner]) {
      for (let index = 0; index <= 28; index++) {
        const fraction = (radius === outer ? index : 28 - index) / 28;
        const point = project(radius, start + Math.PI * fraction);
        const x = ((1 + point.x) * width) / 2;
        const y = ((1 - point.y) * height) / 2;
        if (radius === outer && index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = alpha;
}

type SoftwareGlobeDisc = { x: number; y: number; radius: number };

/** Draws the portrait globe and returns its screen disc while it shows. */
function drawLandingPlanet(
  ctx: CanvasRenderingContext2D,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  progress: number,
  theme: LandingOrbTheme,
  dpr: number,
  pose: ParcelDescentPose,
): SoftwareGlobeDisc | undefined {
  const opacity = landingOrbOpacity(progress);
  if (opacity <= 0.001) return undefined;
  const detail = landingOrbDetailOpacity(progress);
  const {
    x: centerX,
    y: centerY,
    radius: planetRadius,
  } = projectLandingOrb(camera, width, height, progress, {
    center: pose.planetCenter,
    radius: pose.planetRadius,
  });
  const disc = { x: centerX, y: centerY, radius: planetRadius };
  if (parcelDescentProbe()?.hidePlanet) return disc;
  const opening = landingOrbOpeningFrame(width, height, theme.hasRings);
  const radius = opening.radius;
  // The portrait cannot turn over like the 3D globe, but it unwinds the same
  // idle roll so both renderers settle north-up.
  const roll = landingOrbRoll(landingOrbMotion.time) * (1 - pose.turn);
  const portrait = landingOrbPortrait(theme.id, radius * 2 * dpr);
  const drawPortrait = (alpha: number) => {
    if (!portrait || alpha <= 0) return;
    const extent =
      (planetRadius * landingOrbPortraitExtent(theme.hasRings)) /
      ORB_PLANET_RADIUS;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(centerX, centerY);
    ctx.rotate(-roll);
    ctx.drawImage(portrait, -extent, -extent, extent * 2, extent * 2);
    ctx.restore();
  };

  ctx.save();
  ctx.globalAlpha = opacity;
  if (portrait && detail === 1) {
    drawPortrait(opacity);
    ctx.restore();
    drawParcelBeacon(
      ctx,
      camera,
      width,
      height,
      pose,
      opacity,
      disc,
      theme.atmosphereRgb,
    );
    return disc;
  }

  if (theme.hasRings && !portrait && detail > 0) {
    ctx.globalAlpha *= detail;
    drawLandingRings(ctx, camera, width, height, pose, roll, false);
    ctx.globalAlpha = opacity;
  }
  ctx.shadowColor = landingOrbRgbCss(theme.atmosphereRgb, 0.62);
  ctx.shadowBlur = Math.max(18, radius * 0.14);
  ctx.beginPath();
  ctx.arc(centerX, centerY, planetRadius * 1.018, 0, Math.PI * 2);
  ctx.fillStyle = landingOrbRgbCss(theme.atmosphereRgb, 0.16);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.save();
  ctx.beginPath();
  ctx.arc(centerX, centerY, planetRadius, 0, Math.PI * 2);
  ctx.clip();
  const ocean = ctx.createRadialGradient(
    centerX - planetRadius * 0.39,
    centerY - planetRadius * 0.46,
    planetRadius * 0.04,
    centerX,
    centerY,
    planetRadius * 1.15,
  );
  const oceanGlow = landingOrbSurfaceColor(theme, 0.43, 0.16);
  const oceanMid = landingOrbSurfaceColor(theme, -0.12, 0.08);
  const oceanDeep = landingOrbSurfaceColor(theme, -0.62, 0);
  ocean.addColorStop(0, landingOrbRgbCss(oceanGlow));
  ocean.addColorStop(0.43, landingOrbRgbCss(oceanMid));
  ocean.addColorStop(0.8, landingOrbRgbCss(oceanDeep));
  ocean.addColorStop(
    1,
    landingOrbRgbCss([
      oceanDeep[0] * 0.48,
      oceanDeep[1] * 0.48,
      oceanDeep[2] * 0.48,
    ]),
  );
  ctx.fillStyle = ocean;
  ctx.fillRect(
    centerX - planetRadius,
    centerY - planetRadius,
    planetRadius * 2,
    planetRadius * 2,
  );

  const texture = landingPlanetSurface(theme);
  if (texture) {
    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(-roll);
    ctx.drawImage(
      texture,
      -planetRadius,
      -planetRadius,
      planetRadius * 2,
      planetRadius * 2,
    );
    ctx.restore();
  }

  const atmosphere = ctx.createRadialGradient(
    centerX - planetRadius * 0.23,
    centerY - planetRadius * 0.34,
    planetRadius * 0.3,
    centerX,
    centerY,
    planetRadius * 1.06,
  );
  atmosphere.addColorStop(0, "rgba(4, 27, 47, 0)");
  atmosphere.addColorStop(0.77, "rgba(124, 172, 175, .045)");
  atmosphere.addColorStop(1, landingOrbRgbCss(theme.atmosphereRgb, 0.28));
  ctx.fillStyle = atmosphere;
  ctx.fillRect(
    centerX - planetRadius,
    centerY - planetRadius,
    planetRadius * 2,
    planetRadius * 2,
  );

  const highlight = ctx.createRadialGradient(
    centerX - planetRadius * 0.42,
    centerY - planetRadius * 0.48,
    0,
    centerX - planetRadius * 0.24,
    centerY - planetRadius * 0.25,
    planetRadius * 0.88,
  );
  highlight.addColorStop(0, "rgba(255, 255, 255, .16)");
  highlight.addColorStop(0.65, landingOrbRgbCss(theme.accent, 0.035));
  highlight.addColorStop(1, landingOrbRgbCss(theme.accent, 0));
  ctx.fillStyle = highlight;
  ctx.fillRect(
    centerX - planetRadius,
    centerY - planetRadius,
    planetRadius * 2,
    planetRadius * 2,
  );
  ctx.restore();
  if (theme.hasRings && !portrait && detail > 0) {
    ctx.globalAlpha *= detail;
    drawLandingRings(ctx, camera, width, height, pose, roll, true);
    ctx.globalAlpha = opacity;
  }

  ctx.beginPath();
  ctx.arc(centerX, centerY, planetRadius * 1.002, 0, Math.PI * 2);
  ctx.strokeStyle = landingOrbRgbCss(theme.atmosphereRgb, 0.78);
  ctx.lineWidth = Math.max(1, radius * 0.009);
  ctx.stroke();
  drawPortrait(opacity * detail);
  ctx.restore();
  drawParcelBeacon(
    ctx,
    camera,
    width,
    height,
    pose,
    opacity,
    disc,
    theme.atmosphereRgb,
  );
  return disc;
}

const beaconProjection = new THREE.Vector3();
const softwareIslandMatrix = new THREE.Matrix4();
const islandPosition = new THREE.Vector3();
const islandQuaternion = new THREE.Quaternion();
const islandScale = new THREE.Vector3();

/** The parcel beacon from the WebGL globe, as a glow on the disc. */
function drawParcelBeacon(
  ctx: CanvasRenderingContext2D,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pose: ParcelDescentPose,
  opacity: number,
  disc: SoftwareGlobeDisc,
  color: LandingOrbColor,
) {
  const alpha = pose.beacon * opacity;
  if (alpha <= 0.001) return;
  beaconProjection.set(...pose.islandPosition).project(camera);
  const x = ((1 + beaconProjection.x) * width) / 2;
  const y = ((1 - beaconProjection.y) * height) / 2;
  const size = Math.max(6, disc.radius * 0.16);
  ctx.save();
  ctx.beginPath();
  ctx.arc(disc.x, disc.y, disc.radius, 0, Math.PI * 2);
  ctx.clip();
  const glow = ctx.createRadialGradient(x, y, 0, x, y, size);
  glow.addColorStop(0, landingOrbRgbCss(color, alpha));
  glow.addColorStop(0.16, landingOrbRgbCss(color, alpha * 0.85));
  glow.addColorStop(0.42, landingOrbRgbCss(color, alpha * 0.22));
  glow.addColorStop(1, landingOrbRgbCss(color, 0));
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = glow;
  ctx.fillRect(x - size, y - size, size * 2, size * 2);
  ctx.restore();
}

const lightingCache = new WeakMap<
  Project["environment"],
  WorldLightingProfile
>();

function drawScene(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  project: Project,
  geometries: Map<string, SoftwareGeometryEntry>,
  proxyIds: ReadonlySet<string>,
  proxyBoundsByEntity: ReadonlyMap<
    string,
    FormationProxyVisualBounds | undefined
  >,
  completionRecords: Map<string, SoftwareFormationCompletionRecord>,
  drawnProxyByEntity: Map<string, SoftwareProxyDrawRecord>,
  recipeIdentityByEntity: ReadonlyMap<string, string>,
  session: GameSession,
  player: PlayerState,
  selected: string | undefined,
  score: readonly string[],
  time: number,
  camera: THREE.PerspectiveCamera,
  picks: PickedEntity[],
  /** Filled with this frame's entity faces in paint order, for picks. */
  pickFaces: SoftwareFace[],
  settledWorkspace: boolean,
  landingProgress: number | undefined,
  descentPose: ParcelDescentPose | undefined,
  landingTheme: LandingOrbTheme,
  navigation: WorldNavigationState,
  terrainCache: TerrainChunkSelectionCache,
  visibilityCache: SoftwareVisibilityCache,
): SoftwareSceneDrawResult {
  const width = canvas.clientWidth || 1;
  const height = canvas.clientHeight || 1;
  const isPhoneSizedCanvas =
    Math.min(width, height) <= 540 && Math.max(width, height) < 1100;
  const detailedLanding =
    landingProgress !== undefined &&
    landingProgress < 0.99 &&
    Boolean(landingOrbPortraitBase(landingTheme.id));
  const dpr = Math.min(
    isPhoneSizedCanvas ? (detailedLanding ? 1.5 : 1) : 2,
    window.devicePixelRatio || 1,
  );
  if (
    canvas.width !== Math.round(width * dpr) ||
    canvas.height !== Math.round(height * dpr)
  ) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const playing = useOrb.getState().playing;
  const planetController =
    playing && project.game?.controller?.type === "planet"
      ? project.game.controller
      : undefined;
  const groundVisible =
    !planetController && settledWorkspace && camera.position.y > 0;
  let lighting = lightingCache.get(project.environment);
  if (!lighting) {
    lighting = getWorldLighting(
      project.environment.sky,
      project.environment.ground,
      project.environment.artDirection?.lighting,
    );
    lightingCache.set(project.environment, lighting);
  }
  const fog =
    lighting.softwareFogColor && settledWorkspace
      ? {
          color: lighting.softwareFogColor,
          range: worldFogRange(navigation.distance),
        }
      : undefined;
  const groundFill = softwareGroundFill(
    ctx,
    project.environment.ground,
    height,
    camera,
    navigation,
    groundVisible ? fog : undefined,
  );
  // The globe is drawn as a flat portrait, so while it shows, the parcel's
  // contents stay inside its disc instead of covering it.
  let globeDisc: SoftwareGlobeDisc | undefined;
  if (landingProgress !== undefined) {
    drawLandingSpace(
      ctx,
      width,
      height,
      landingOrbMotion.time,
      landingProgress,
      project.environment.ground,
      landingTheme,
    );
    globeDisc = drawLandingPlanet(
      ctx,
      camera,
      width,
      height,
      landingProgress,
      landingTheme,
      dpr,
      descentPose ?? parcelDescentPose(landingProgress),
    );
  } else {
    if (groundVisible) ctx.fillStyle = groundFill;
    else {
      const gradient = ctx.createRadialGradient(
        width * 0.48,
        height * 0.34,
        10,
        width * 0.48,
        height * 0.5,
        Math.max(width, height),
      );
      gradient.addColorStop(0, lighting.skyTop);
      gradient.addColorStop(1, lighting.horizon);
      ctx.fillStyle = gradient;
    }
    ctx.fillRect(0, 0, width, height);
    if (!settledWorkspace) {
      ctx.fillStyle = "rgba(93, 146, 122, .1)";
      ctx.beginPath();
      ctx.ellipse(
        width / 2,
        height * 0.72,
        width * 0.4,
        height * 0.12,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  if (groundVisible)
    drawWorkspaceGround(
      ctx,
      navigation,
      camera,
      width,
      height,
      terrainCache,
      groundFill,
    );
  picks.length = 0;
  // During the descent the world rides the parcel pose, as in WebGL.
  const islandMatrix = descentPose
    ? softwareIslandMatrix.compose(
        islandPosition.set(...descentPose.islandPosition),
        islandQuaternion.set(...descentPose.islandQuaternion),
        islandScale.setScalar(descentPose.islandScale),
      )
    : undefined;
  const islandHidden =
    landingProgress !== undefined &&
    (landingProgress <= 0 || Boolean(parcelDescentProbe()?.hideIsland));
  const faces = pickFaces;
  faces.length = 0;
  const markers: SoftwareMarker[] = [];
  const decalReceivers = softwareDecalReceivers(project.entities);
  const visibleEntityIds =
    settledWorkspace && !playing
      ? visibleEntitiesForSettledWorkspace(
          visibilityCache,
          project,
          navigation,
          camera,
          width,
          height,
        )
      : undefined;
  const reviewVisibleEntityIds = new Set(visibleEntityIds ?? []);
  const visibleProxyIds = new Set<string>();
  const gameplayFrustum =
    playing && settledWorkspace ? softwareCameraFrustum(camera) : undefined;
  const transformedGameplayBounds = new THREE.Box3();
  const resolvedScene = (() => {
    try {
      return resolveRuntimeScene(project);
    } catch {
      return undefined;
    }
  })();
  // Evaluate all admitted poses before drawing attached meshes or light pools.
  for (const entity of project.entities) {
    const entry = geometries.get(entity.id);
    if (
      !entry?.articulation?.animated ||
      entity.stage !== "ready" ||
      entity.geometry?.kind !== "asset" ||
      !softwareGeometryMatchesEntity(entity, entry) ||
      (playing && !session.effectiveEntity(entity)) ||
      (!softwareEntityPassesVisibility(entity.id, visibleEntityIds) &&
        !resolvedScene?.attachmentParentIds.has(entity.id))
    )
      continue;
    try {
      sampleCatalogPresentation(
        session,
        entity.id,
        entry.articulation,
        entry.geometry,
        entity.geometry.animationClip,
        playing,
      );
    } catch (error) {
      useOrb
        .getState()
        .set({ error: `${entity.label}: ${(error as Error).message}` });
    }
  }
  const localLights: SoftwarePointLight[] = [];
  for (const entity of project.entities) {
    if (
      !entity.light ||
      entity.stage !== "ready" ||
      (playing && !session.effectiveEntity(entity)) ||
      (entity.behavior?.type === "collect" && score.includes(entity.id))
    )
      continue;
    const override = playing ? session.entityOverride(entity.id) : undefined;
    const intensity = resolvedEntityLightIntensity(entity, override);
    if (intensity <= 0) continue;
    const lightMatrix = softwareEntityMatrix(
      project,
      entity,
      time,
      session,
      playing,
    );
    if (islandMatrix) lightMatrix.premultiply(islandMatrix);
    localLights.push({
      position: new THREE.Vector3().setFromMatrixPosition(lightMatrix),
      color: new THREE.Color(entity.light.color),
      intensity,
      distance: entity.light.distance,
    });
    if (localLights.length >= MAX_ENTITY_LIGHTS) break;
  }
  let completedFullDraw = false;
  let proxyDrawChanged = false;
  const fullReadyEntityIds = new Set<string>();
  const pendingAuthoringEntities = new Map<string, Entity>();
  const paintedGeometryEntityIds = new Set<string>();
  for (const entity of project.entities) {
    const visibleByBounds =
      Boolean(entity.attachment) ||
      softwareEntityPassesVisibility(entity.id, visibleEntityIds);
    const effective = playing ? session.effectiveEntity(entity) : entity;
    if (!effective) continue;
    if (
      playing &&
      score.includes(entity.id) &&
      entity.behavior?.type === "collect"
    )
      continue;
    const entry = geometries.get(entity.id);
    const bounds = proxyIds.has(entity.id)
      ? proxyBoundsByEntity.get(entity.id)
      : undefined;
    const canDrawFull = softwareGeometryMatchesEntity(entity, entry);
    if (
      settledWorkspace &&
      hasPendingAuthoringDraw(project.id, entity) &&
      (entity.stage === "seed"
        ? entry &&
          entry.sourceRecipe === entity.geometry &&
          entry.sourceStage === entity.stage &&
          (entry.sourceColor === undefined ||
            entry.sourceColor === entity.color)
        : canDrawFull)
    )
      pendingAuthoringEntities.set(entity.id, entity);
    if (canDrawFull) fullReadyEntityIds.add(entity.id);
    const proxyOnly = proxyIds.has(entity.id) && (!entry || !canDrawFull);
    if (!entry && !bounds) continue;
    if (islandHidden) continue;
    const matrix = softwareEntityMatrix(
      project,
      entity,
      time,
      session,
      playing,
    );
    if (islandMatrix) matrix.premultiply(islandMatrix);
    if (!visibleByBounds) continue;
    const completion = completionRecords.get(entity.id);
    const passesGameplayFrustum =
      proxyOnly ||
      !(
        playing &&
        gameplayFrustum &&
        entry &&
        !softwareGeometryVisibleInFrustum(
          entry,
          matrix,
          gameplayFrustum,
          transformedGameplayBounds,
        )
      );
    if (!passesGameplayFrustum) continue;

    if (proxyOnly && bounds) {
      if (score.includes(entity.id) && entity.behavior?.type === "collect")
        continue;
      const resolvedNode = resolvedScene?.entities.get(entity.id);
      if (!resolvedNode) continue;
      const projected = projectSoftwareResidencyProxy(
        bounds,
        resolvedNode,
        matrix,
        camera,
        width,
        height,
      );
      if (!projected) continue;
      if (settledWorkspace && entity.stage === "seed") {
        if (hasPendingAuthoringDraw(project.id, entity))
          pendingAuthoringEntities.set(entity.id, entity);
      }
      reviewVisibleEntityIds.add(entity.id);
      picks.push({
        id: entity.id,
        x: projected.point.x,
        y: projected.point.y,
        radius: Math.max(24, projected.radius + 8),
        proxy: true,
      });
      markers.push({
        entity: effective,
        point: projected.point,
        proxyRadius: projected.radius,
      });
      continue;
    }
    if (entry) {
      if (playing) reviewVisibleEntityIds.add(entity.id);
      const gameplayMarker =
        entity.behavior?.type === "collect" ||
        entity.behavior?.type === "portal";
      const collectColor = playing
        ? session.entityOverride(entity.id)?.color
        : undefined;
      drawEntity(
        entry,
        effective,
        matrix,
        camera,
        width,
        height,
        selected === entity.id,
        playing && score.includes(entity.id),
        picks,
        faces,
        markers,
        decalReceivers,
        localLights,
        gameplayMarker ? 1 : lighting.softwareExposure,
        gameplayMarker ? undefined : lighting.softwareKeyTint,
        fog,
        paletteColorForEntity(project.environment.artDirection, entity),
        collectColor,
      );
    }
  }
  // Painter ordering uses a triangle's mean depth. A smaller coplanar decal
  // triangle can otherwise sort behind its own receiver at oblique angles.
  if (decalReceivers.depths.size)
    for (const face of faces) {
      const receiverDepth = decalReceivers.depths.get(face.entityId);
      if (receiverDepth !== undefined)
        face.depth = Math.max(face.depth, receiverDepth + 0.0001);
    }
  faces.sort((left, right) => left.depth - right.depth);
  if (globeDisc) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(globeDisc.x, globeDisc.y, globeDisc.radius, 0, Math.PI * 2);
    ctx.clip();
  }
  for (const face of faces) {
    ctx.beginPath();
    ctx.moveTo(face.points[0].x, face.points[0].y);
    for (let index = 1; index < face.points.length; index++)
      ctx.lineTo(face.points[index].x, face.points[index].y);
    ctx.closePath();
    ctx.fillStyle = face.color;
    ctx.fill();
    // A second pass closes antialias seams between adjacent texel regions
    // without expanding the polygon into discarded cutout pixels.
    if (face.catalogSurface) ctx.fill();

    if (
      pendingAuthoringEntities.has(face.entityId) &&
      softwareFaceHasVisibleArea(face.points)
    )
      paintedGeometryEntityIds.add(face.entityId);
    const completion = completionRecords.get(face.entityId);
    if (
      fullReadyEntityIds.has(face.entityId) &&
      completion &&
      completion.recipeIdentity === recipeIdentityByEntity.get(face.entityId) &&
      completion.fullDrawnRevision !== project.revision
    ) {
      completion.fullDrawnRevision = project.revision;
      completedFullDraw = true;
    }
  }
  for (const marker of markers) {
    if (marker.proxyRadius !== undefined) {
      ctx.beginPath();
      ctx.arc(
        marker.point.x,
        marker.point.y,
        marker.proxyRadius,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle =
        marker.entity.geometry?.kind === "asset" ||
        marker.entity.geometry?.kind === "generated"
          ? (marker.entity.geometry.tint ?? marker.entity.color)
          : marker.entity.color;
      ctx.fill();
      const seedEntity = pendingAuthoringEntities.get(marker.entity.id);
      if (seedEntity?.stage === "seed")
        reportAuthoringDraw(project.id, seedEntity, "seed");
      visibleProxyIds.add(marker.entity.id);
      ctx.strokeStyle = "rgba(255, 255, 245, .9)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const previous = drawnProxyByEntity.get(marker.entity.id);
      if (
        !previous ||
        previous.projectId !== project.id ||
        previous.revision !== project.revision ||
        previous.recipeIdentity !== recipeIdentityByEntity.get(marker.entity.id)
      ) {
        drawnProxyByEntity.set(marker.entity.id, {
          projectId: project.id,
          revision: project.revision,
          recipeIdentity: recipeIdentityByEntity.get(marker.entity.id) ?? "",
        });
        proxyDrawChanged = true;
      }
    }
    if (marker.entity.id === selected) {
      ctx.beginPath();
      ctx.arc(marker.point.x, marker.point.y, 27, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 248, 204, .95)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (marker.entity.behavior?.type === "portal") {
      ctx.beginPath();
      ctx.arc(marker.point.x, marker.point.y - 20, 19, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(189, 237, 207, .85)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    if (
      marker.proxyRadius === undefined &&
      (marker.entity.id === selected ||
        marker.entity.behavior?.type === "portal")
    ) {
      const completion = completionRecords.get(marker.entity.id);
      if (
        fullReadyEntityIds.has(marker.entity.id) &&
        completion &&
        completion.recipeIdentity ===
          recipeIdentityByEntity.get(marker.entity.id) &&
        completion.fullDrawnRevision !== project.revision
      ) {
        completion.fullDrawnRevision = project.revision;
        completedFullDraw = true;
      }
    }
  }
  if (globeDisc) ctx.restore();
  const probe = parcelDescentProbe();
  if (probe && landingProgress !== undefined)
    probe.software = {
      progress: landingProgress,
      disc: globeDisc ?? null,
      globeOpacity: landingOrbOpacity(landingProgress),
    };
  for (const entityId of paintedGeometryEntityIds) {
    const entity = pendingAuthoringEntities.get(entityId);
    if (!entity) continue;
    const appearance =
      entity.stage === "seed"
        ? "seed"
        : entity.stage === "coarse"
          ? "forming"
          : "ready";
    reportAuthoringDraw(project.id, entity, appearance);
  }
  if (playing) drawPlayer(ctx, player, camera, width, height, planetController);
  if (completedFullDraw || proxyDrawChanged) notifySceneReviewCaptureChanged();
  return {
    completedFullDraw,
    visibleEntityIds,
    reviewVisibleEntityIds,
    visibleProxyIds,
  };
}

export function shouldHandleWorldKeyDown(
  event: Pick<
    KeyboardEvent,
    "key" | "target" | "ctrlKey" | "metaKey" | "altKey"
  >,
  playing: boolean,
): boolean {
  if (!playing) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (isTextEntryTarget(event.target)) return false;
  const buttonActivation =
    typeof Element !== "undefined" &&
    event.target instanceof Element &&
    Boolean(event.target.closest("button")) &&
    [" ", "Enter"].includes(event.key);
  return !buttonActivation;
}

/**
 * Scene-review captures wait for an eased camera move to arrive, as in the
 * WebGL renderer, so a review never sees a pose in flight. Play follows the
 * avatar instead of the eased pose, and a renderer without motion draws the
 * committed pose.
 */
export function softwareSceneReviewSettled(
  workspaceSettled: boolean,
  playing: boolean,
  motion: Pick<WorldNavigationMotion, "settled"> | undefined,
): boolean {
  return workspaceSettled && (playing || !motion || motion.settled);
}

export default function SoftwareWorld({
  countdownHud,
  onGameFeedback,
  navigation,
  getNavigation,
  navigationGestureController,
  navigationEnabled,
  navigationMotion,
  onNavigationCommand,
  onNavigationClickSuppression,
  clearNavigationGestures,
  clearNavigationClickFallback,
  consumeNavigationClick,
  onReady,
  onNavigationReady,
  onRendererReady,
  onError,
  landingTheme = DEFAULT_LANDING_ORB_THEME,
  playFrameViewport,
}: SoftwareWorldProps) {
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const navigationCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const geometriesRef = useRef(new Map<string, SoftwareGeometryEntry>());
  const geometryGenerationRef = useRef(0);
  const disposedGeometriesRef = useRef(new WeakSet<THREE.BufferGeometry>());
  const assetErrorsRef = useRef(new Map<string, string>());
  const drawnProxyByEntityRef = useRef(
    new Map<string, SoftwareProxyDrawRecord>(),
  );
  const project = useOrb(renderedProject);
  const recipeIdentityByEntity = useMemo(
    () =>
      new Map(
        project.entities.map((entity) => [
          entity.id,
          formationRecipeIdentity(entity),
        ]),
      ),
    [project],
  );
  const recipeIdentityByEntityRef = useRef({
    project,
    identities: recipeIdentityByEntity,
  });
  recipeIdentityByEntityRef.current = {
    project,
    identities: recipeIdentityByEntity,
  };
  const projectRef = useRef(project);
  projectRef.current = project;
  const completionRecordsRef = useRef(
    new Map<string, SoftwareFormationCompletionRecord>(),
  );
  const completionProjectIdRef = useRef(project.id);
  if (completionProjectIdRef.current !== project.id) {
    completionProjectIdRef.current = project.id;
    completionRecordsRef.current.clear();
    drawnProxyByEntityRef.current.clear();
    for (const entity of project.entities) {
      const entry = geometriesRef.current.get(entity.id);
      if (
        entity.stage === "ready" &&
        softwareGeometryMatchesEntity(entity, entry) &&
        !assetErrorsRef.current.has(entity.id)
      )
        completionRecordsRef.current.set(entity.id, {
          recipeIdentity: formationRecipeIdentity(entity),
          loadedRevision: project.revision,
        });
    }
  }
  useLayoutEffect(() => {
    const identities = new Map(
      project.entities.map((entity) => [
        entity.id,
        formationRecipeIdentity(entity),
      ]),
    );
    for (const [id, completion] of completionRecordsRef.current)
      if (identities.get(id) !== completion.recipeIdentity)
        completionRecordsRef.current.delete(id);
    for (const [id, record] of drawnProxyByEntityRef.current)
      if (
        record.projectId !== project.id ||
        record.revision !== project.revision ||
        identities.get(id) !== record.recipeIdentity
      )
        drawnProxyByEntityRef.current.delete(id);
  }, [project]);
  const [geometryVersion, setGeometryVersion] = useState(0);
  const completedRecipeByEntity = useMemo(
    () =>
      new Map(
        [...completionRecordsRef.current].map(([id, record]) => [
          id,
          record.recipeIdentity,
        ]),
      ),
    [geometryVersion, project],
  );
  const completedRecipeByEntityRef = useRef({
    project,
    recipes: completedRecipeByEntity,
  });
  completedRecipeByEntityRef.current = {
    project,
    recipes: completedRecipeByEntity,
  };
  const geometryChange = useMemo(
    () =>
      (
        id: string,
        entry: SoftwareGeometryEntry | undefined,
        disposed?: THREE.BufferGeometry,
      ): boolean => {
        const disposeOnce = (geometry: THREE.BufferGeometry) => {
          if (disposedGeometriesRef.current.has(geometry)) return;
          disposedGeometriesRef.current.add(geometry);
          geometry.dispose();
        };
        const current = geometriesRef.current.get(id);
        if (entry && !entry.ready && current?.ready) {
          // Keep the committed last-good shape during an asynchronous asset
          // replacement. The pending clone has no owner once it is rejected.
          disposeOnce(entry.geometry);
          notifySceneReviewCaptureChanged();
          return false;
        }
        if (disposed) {
          const removed = releaseOwnedSoftwareGeometry(
            geometriesRef.current,
            id,
            disposed,
            disposeOnce,
          );
          if (removed) {
            geometryGenerationRef.current += 1;
            const completion = completionRecordsRef.current.get(id);
            if (completion) delete completion.fullDrawnRevision;
          }
        }
        if (entry && (!current || current.geometry !== entry.geometry)) {
          if (current && current.geometry !== entry.geometry)
            disposeOnce(current.geometry);
          const completion = completionRecordsRef.current.get(id);
          if (completion) delete completion.fullDrawnRevision;
          geometriesRef.current.set(id, entry);
          geometryGenerationRef.current += 1;
          const currentProject = projectRef.current;
          const currentEntity = currentProject.entities.find(
            (entity) => entity.id === id,
          );
          if (
            currentEntity?.stage === "ready" &&
            entry.sourceStage === "ready" &&
            softwareGeometryMatchesEntity(currentEntity, entry) &&
            !assetErrorsRef.current.has(id)
          ) {
            const identity = formationRecipeIdentity(currentEntity);
            const completion = completionRecordsRef.current.get(id);
            if (completion?.recipeIdentity !== identity)
              completionRecordsRef.current.set(id, {
                recipeIdentity: identity,
                loadedRevision: currentProject.revision,
              });
          }
          setGeometryVersion((version) => version + 1);
          notifySceneReviewCaptureChanged();
          return true;
        }
        if (!entry && !disposed && current) {
          geometriesRef.current.delete(id);
          geometryGenerationRef.current += 1;
          disposeOnce(current.geometry);
          setGeometryVersion((version) => version + 1);
          notifySceneReviewCaptureChanged();
          return true;
        }
        setGeometryVersion((version) => version + 1);
        return false;
      },
    [],
  );
  const phase = useOrb((state) => state.phase);
  const playing = useOrb((state) => state.playing);
  const selected = useOrb((state) => state.selected);
  const score = useOrb((state) => state.score);
  const session = useMemo(
    () => new GameSession(createBrowserRigidBodySession, onGameFeedback),
    [onGameFeedback],
  );
  useEffect(() => () => session.dispose(), [session]);
  const hasEnteredPlay = useRef(playing);
  const [initialPlayerState] = useState(() => playerStartForProject(project));
  const playerRef = useRef<PlayerState>(copyPlayerState(initialPlayerState));
  const initialPlaybackFocus = playbackFormationResidencyFocusCell(
    playerRef.current.position,
  );
  const playbackResidencyCellRef = useRef(initialPlaybackFocus.key);
  const [, setPlaybackResidencyCell] = useState(initialPlaybackFocus.key);
  const [residencyVisibleIds, setResidencyVisibleIds] = useState<
    ReadonlySet<string> | undefined
  >(undefined);
  const residencyVisibleIdsRef = useRef(residencyVisibleIds);
  residencyVisibleIdsRef.current = residencyVisibleIds;
  const [residencyWorkspaceSettled, setResidencyWorkspaceSettled] =
    useState(false);
  const residencyWorkspaceSettledRef = useRef(false);
  const previousResidentIdsRef = useRef<ReadonlySet<string>>(new Set());
  const residencyProjectIdRef = useRef(project.id);
  useLayoutEffect(() => {
    if (residencyProjectIdRef.current !== project.id || phase !== "editing") {
      residencyWorkspaceSettledRef.current = false;
      setResidencyWorkspaceSettled(false);
      setResidencyVisibleIds(undefined);
      previousResidentIdsRef.current = new Set();
    }
    residencyProjectIdRef.current = project.id;
  }, [phase, project.id]);
  const currentPlaybackFocus = playbackFormationResidencyFocusCell(
    playerRef.current.position,
  );
  const proxyBoundsByEntity = useMemo(
    () => softwareProxyBoundsByEntity(project),
    [project],
  );
  const proxyBoundsByEntityRef = useRef({
    project,
    bounds: proxyBoundsByEntity,
  });
  proxyBoundsByEntityRef.current = { project, bounds: proxyBoundsByEntity };
  const residencyPresentation = useMemo(
    () =>
      selectSoftwareFormationResidency({
        entities: project.entities,
        completedRecipeByEntity,
        proxyBoundsByEntity,
        focus: playing ? currentPlaybackFocus.focus : navigation.target,
        visibleIds: playing ? undefined : residencyVisibleIds,
        requiredFullIds: resolveRuntimeScene(project).attachmentFormationIds,
        selectedId: selected,
        previousResidentIds: previousResidentIdsRef.current,
        enabled: residencyWorkspaceSettled && phase === "editing",
      }),
    [
      currentPlaybackFocus.key,
      geometryVersion,
      completedRecipeByEntity,
      navigation.target,
      phase,
      playing,
      project,
      proxyBoundsByEntity,
      residencyVisibleIds,
      residencyWorkspaceSettled,
      selected,
    ],
  );
  useLayoutEffect(() => {
    previousResidentIdsRef.current = residencyPresentation.residentIds;
  }, [residencyPresentation]);
  const residencyPresentationRef = useRef({
    project,
    value: residencyPresentation,
  });
  residencyPresentationRef.current = { project, value: residencyPresentation };
  const reviewVisibleEntityIdsRef = useRef<ReadonlySet<string> | undefined>(
    undefined,
  );
  const reviewVisibleProxyIdsRef = useRef<ReadonlySet<string>>(new Set());
  const inputRef = useRef(new PlayerInputTracker());
  const announcedReady = useRef(false);
  const rendererReady = useRef(false);
  const picksRef = useRef<PickedEntity[]>([]);
  const pickFacesRef = useRef<SoftwareFace[]>([]);
  const terrainCacheRef = useRef<TerrainChunkSelectionCache>({
    selectionKey: undefined,
    chunks: [],
  });
  const visibilityCacheRef = useRef<SoftwareVisibilityCache>({
    boundsByEntity: new Map(),
    target: [Number.NaN, Number.NaN, Number.NaN],
    heading: Number.NaN,
    distance: Number.NaN,
    width: Number.NaN,
    height: Number.NaN,
    cameraWorld: [],
    projection: [],
  });
  const generationRef = useRef(-1);
  const previousProjectId = useRef(project.id);
  const transitionInitialized = useRef(false);
  const initializedScene = useRef(false);
  const previousTransitionProjectId = useRef(project.id);
  const previousPhase = useRef(phase);
  const navigationEnabledRef = useRef(navigationEnabled);
  navigationEnabledRef.current =
    navigationEnabled && phase === "editing" && !playing;
  const previousViewportMobile = useRef<boolean | undefined>(undefined);
  const navigationMotionRef = useRef(navigationMotion);
  const playFrameViewportRef = useRef(playFrameViewport);
  playFrameViewportRef.current = playFrameViewport;
  navigationMotionRef.current = navigationMotion;
  const getNavigationRef = useRef(getNavigation);
  getNavigationRef.current = getNavigation;
  const onReadyRef = useRef(onReady);
  const onNavigationReadyRef = useRef(onNavigationReady);
  const onRendererReadyRef = useRef(onRendererReady);
  const onErrorRef = useRef(onError);
  const countdownHudRef = useRef(countdownHud);
  const reviewProjectRef = useRef(project);
  const reviewPhaseRef = useRef(phase);
  const navigationReadyNotified = useRef(false);
  // workspaceSettled also waits for an eased camera move to arrive.
  const drawnRevisionRef = useRef<
    | { projectId: string; revision: number; workspaceSettled: boolean }
    | undefined
  >(undefined);
  const drawnGeometryGenerationRef = useRef(-1);
  useLayoutEffect(() => {
    reviewProjectRef.current = project;
    reviewPhaseRef.current = phase;
    notifySceneReviewCaptureChanged();
  }, [phase, project]);
  const reviewMounted = useRef(false);
  const onAssetError = useCallback((id: string, error: string | undefined) => {
    if (error) assetErrorsRef.current.set(id, error);
    else assetErrorsRef.current.delete(id);
    notifySceneReviewCaptureChanged();
  }, []);
  onReadyRef.current = onReady;
  onNavigationReadyRef.current = onNavigationReady;
  onRendererReadyRef.current = onRendererReady;
  onErrorRef.current = onError;
  countdownHudRef.current = countdownHud;

  useEffect(() => {
    reviewMounted.current = true;
    const source = {
      renderer: "software",
      getState: (): SceneReviewSourceState => {
        const currentProject = reviewProjectRef.current;
        const currentRevision = currentProject.revision;
        const expected = currentProject.entities;
        const currentState = useOrb.getState();
        const presentation =
          residencyPresentationRef.current.project === currentProject
            ? residencyPresentationRef.current.value
            : undefined;
        const completedRecipes =
          completedRecipeByEntityRef.current.project === currentProject
            ? completedRecipeByEntityRef.current.recipes
            : new Map<string, string>();
        const proxyIds = softwareActiveProxyIds({
          entities: expected,
          presentation: presentation ?? {
            proxyIds: new Set(),
            residentIds: new Set(),
          },
          completedRecipeByEntity: completedRecipes,
          displayedByEntity: geometriesRef.current,
        });
        const visibleEntities = reviewVisibleEntityIdsRef.current;
        const visibleProxies = reviewVisibleProxyIdsRef.current;
        const nonDrawableIds = new Set(
          currentProject.entities
            .filter(
              (entity) =>
                currentState.playing &&
                (!session.effectiveEntity(entity) ||
                  (currentState.score.includes(entity.id) &&
                    entity.behavior?.type === "collect")),
            )
            .map((entity) => entity.id),
        );
        const visuallyReady = (entity: Entity) => {
          const drawable = !nonDrawableIds.has(entity.id);
          const visibleInViewport =
            drawable &&
            (visibleEntities === undefined || visibleEntities.has(entity.id));
          return softwareEntityVisualReviewReady(
            entity,
            geometriesRef.current.get(entity.id),
            completionRecordsRef.current.get(entity.id),
            currentRevision,
            visibleInViewport,
            proxyIds.has(entity.id),
            proxyIds.has(entity.id) &&
              visibleInViewport &&
              (visibleProxies.has(entity.id) ||
                visibleEntities?.has(entity.id) === true),
            softwareProxyDrawnForRevision(
              entity,
              currentProject.id,
              currentRevision,
              drawnProxyByEntityRef.current.get(entity.id),
            ),
          );
        };
        const pendingAssetIds = expected
          .filter(
            (entity) =>
              (entity.geometry?.kind === "asset" ||
                entity.geometry?.kind === "generated") &&
              (assetErrorsRef.current.has(entity.id) || !visuallyReady(entity)),
          )
          .map((entity) => entity.id);
        const failedAssetIds = expected
          .filter((entity) => assetErrorsRef.current.has(entity.id))
          .map((entity) => entity.id);
        const readyAssetIds = expected
          .filter((entity) => {
            return (
              (entity.geometry?.kind === "asset" ||
                entity.geometry?.kind === "generated") &&
              visuallyReady(entity) &&
              !assetErrorsRef.current.has(entity.id)
            );
          })
          .map((entity) => entity.id);
        const drawnFrame = drawnRevisionRef.current;
        const framePainted =
          drawnFrame?.projectId === currentProject.id &&
          drawnFrame.revision === currentRevision &&
          drawnGeometryGenerationRef.current === geometryGenerationRef.current;
        return {
          renderer: "software",
          projectId: currentProject.id,
          revision: currentRevision,
          renderedRevision:
            framePainted && pendingAssetIds.length === 0 ? currentRevision : -1,
          transitionSettled:
            reviewPhaseRef.current === "editing" &&
            framePainted &&
            drawnFrame.workspaceSettled,
          mounted: reviewMounted.current && rendererReady.current,
          readyAssetIds,
          pendingAssetIds,
          failedAssetIds,
          errors: expected
            .map((entity) => assetErrorsRef.current.get(entity.id))
            .filter((error): error is string => !!error),
        };
      },
      capture: () => {
        const canvas = canvasRef.current;
        if (!canvas) throw new Error("Software canvas is not ready.");
        const camera = navigationCameraRef.current;
        if (!camera) return captureSceneCanvas(canvas);
        return captureSceneCanvas(canvas, {
          boundsByEntity: worldNavigationBoundsByEntity(
            projectRef.current,
          ).values(),
          viewMatrix: camera.matrixWorldInverse.elements,
          projectionMatrix: camera.projectionMatrix.elements,
        });
      },
      getCameraView: () => {
        const camera = navigationCameraRef.current;
        return camera
          ? sceneReviewCameraViewFromMatrixWorld(camera.matrixWorld.elements)
          : undefined;
      },
    } as const;
    const unregister = registerSceneReviewCaptureSource(source);
    const fixtureProbe = (
      globalThis as typeof globalThis & {
        __orbsieSceneReviewFixture?: {
          software?: {
            capture: typeof captureSceneReview;
            read: () => SceneReviewSourceState;
            camera: typeof source.getCameraView;
          };
        };
      }
    ).__orbsieSceneReviewFixture;
    // Browser checks also sample the drawn camera pose, frame by frame.
    const fixtureEntry = {
      capture: captureSceneReview,
      read: source.getState,
      camera: source.getCameraView,
    };
    if (fixtureProbe) fixtureProbe.software = fixtureEntry;
    notifySceneReviewCaptureChanged();
    return () => {
      reviewMounted.current = false;
      if (fixtureProbe?.software === fixtureEntry) delete fixtureProbe.software;
      unregister();
      notifySceneReviewCaptureChanged();
    };
  }, []);

  useEffect(
    () => () => {
      for (const entry of geometriesRef.current.values()) {
        if (disposedGeometriesRef.current.has(entry.geometry)) continue;
        disposedGeometriesRef.current.add(entry.geometry);
        entry.geometry.dispose();
      }
      geometriesRef.current.clear();
      assetErrorsRef.current.clear();
      notifySceneReviewCaptureChanged();
    },
    [],
  );

  /* __ORBSIE_SOFTWARE_WORLD_FIXTURE_PROBE__ */

  useLayoutEffect(() => {
    const firstMount = !transitionInitialized.current;
    const projectChanged = previousTransitionProjectId.current !== project.id;
    const openedFromPlanet =
      phase === "editing" && previousPhase.current === "landing";
    const arrivalRequested = parcelTransitionController.takeArrivalRequest();
    if (projectChanged || phase === "landing" || phase === "descending")
      navigationReadyNotified.current = false;
    const transition = parcelTransitionController.snapshot;
    const sameProject = landingOrbMotion.setProject(project.id, phase);
    const carryingLanding = phase === "landing" && transition.target === 0;
    // A renderer that takes over mid-arrival (context loss) carries it on.
    const carryingArrival = phase === "editing" && transition.target === 1;
    if (
      firstMount &&
      sameProject &&
      (phase === "descending" || carryingLanding || carryingArrival)
    )
      parcelTransitionController.setTarget(phase === "landing" ? 0 : 1);
    else if (firstMount)
      parcelTransitionController.reset(
        phase === "landing" || phase === "descending" ? 0 : 1,
      );
    else if (phase === "landing")
      projectChanged
        ? parcelTransitionController.reset(0)
        : parcelTransitionController.setTarget(0);
    else if (openedFromPlanet && arrivalRequested && !useOrb.getState().playing)
      // An Orb the user opened from the planet lands with the end of the
      // descent; reduced motion cuts straight to the workspace. A reload, a
      // history step or a play link cuts straight in, so gameplay, navigation
      // and review never wait for it.
      parcelTransitionController.arrive(reduced());
    else if (projectChanged || openedFromPlanet)
      parcelTransitionController.reset(phase === "descending" ? 0 : 1);
    else parcelTransitionController.setTarget(1);
    transitionInitialized.current = true;
    initializedScene.current = false;
    previousTransitionProjectId.current = project.id;
    previousPhase.current = phase;
  }, [phase, project.id]);

  useEffect(() => parcelTransitionController.attachRenderer(), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let context: CanvasRenderingContext2D | null;
    try {
      context = canvas.getContext("2d", { alpha: true });
    } catch {
      onErrorRef.current?.(softwareRendererError);
      return;
    }
    if (!context) {
      onErrorRef.current?.(softwareRendererError);
      return;
    }
    if (!rendererReady.current) {
      rendererReady.current = true;
      onRendererReadyRef.current?.("software");
      notifySceneReviewCaptureChanged();
    }
    const camera = new THREE.PerspectiveCamera(ORB_LANDING_FOV, 1, 0.1, 250);
    navigationCameraRef.current = camera;
    camera.position.set(0, 1.8, 10.2);
    camera.lookAt(0, 0.35, 0);
    camera.updateMatrixWorld();
    let frame = 0;
    let last = performance.now();
    // Play time the capped physics step did not simulate (see `time` below).
    let heldMs = 0;
    // The play camera's framing for this Play session and the boxes it keeps
    // out from in front of the avatar, as in world.tsx.
    let playFraming:
      | {
          project: Project;
          framing: WorldNavigationPlayFraming;
          occluders: PlayCameraOccluders;
        }
      | undefined;
    const playCamera = new PlayCamera();
    // The beacon hands the parcel over to the first seed once one arrives.
    let beaconHandoff = 0;
    // The world radius the parcel is fitted to, and the project it is for.
    let worldRadius = 0;
    let worldRadiusProjectId: string | undefined;
    let stopped = false;
    let mounted = true;
    let frameScheduled = false;
    let frameCount = 0;
    let lastFrameAtMs: number | null = null;
    let lastFrameGapMs: number | null = null;
    let maxFrameGapMs = 0;
    let lastFrameDurationMs: number | null = null;
    let maxFrameDurationMs = 0;
    let frameStartedAtMs: number | null = null;
    let heartbeatCount = 0;
    let lastHeartbeatAtMs: number | null = null;
    let maxHeartbeatGapMs = 0;
    let observationCount = 0;
    let lastObservationAtMs: number | null = null;
    let runtimeError: {
      name: string;
      message: string;
      stack: string | null;
    } | null = null;
    const fixtureDiagnostics = globalThis as SoftwareWorldFixtureDiagnostics;
    const collectFixtureDiagnostics =
      fixtureDiagnostics.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_REQUESTED__ ===
      true;
    const heartbeatTimer = collectFixtureDiagnostics
      ? window.setInterval(() => {
          const now = performance.now();
          if (lastHeartbeatAtMs !== null)
            maxHeartbeatGapMs = Math.max(
              maxHeartbeatGapMs,
              now - lastHeartbeatAtMs,
            );
          lastHeartbeatAtMs = now;
          heartbeatCount += 1;
        }, 50)
      : null;
    if (collectFixtureDiagnostics)
      fixtureDiagnostics.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_READ__ = () => {
        const now = performance.now();
        return {
          renderer: "software",
          mounted,
          canvasConnected: canvas.isConnected,
          playing: useOrb.getState().playing,
          phase: useOrb.getState().phase,
          documentVisibility: document.visibilityState,
          documentHasFocus: document.hasFocus(),
          loopStopped: stopped,
          frameScheduled,
          frameCount,
          lastFrameAtMs,
          lastFrameAgeMs:
            lastFrameAtMs === null ? null : Math.max(0, now - lastFrameAtMs),
          lastFrameGapMs,
          maxFrameGapMs,
          lastFrameDurationMs,
          maxFrameDurationMs,
          heartbeatCount,
          lastHeartbeatAtMs,
          lastHeartbeatAgeMs:
            lastHeartbeatAtMs === null
              ? null
              : Math.max(0, now - lastHeartbeatAtMs),
          maxHeartbeatGapMs,
          observationCount,
          lastObservationAtMs,
          runtimeError,
        };
      };
    const reportRuntimeError = (error?: unknown) => {
      if (stopped) return;
      stopped = true;
      if (collectFixtureDiagnostics) {
        if (frameStartedAtMs !== null) {
          lastFrameDurationMs = performance.now() - frameStartedAtMs;
          maxFrameDurationMs = Math.max(
            maxFrameDurationMs,
            lastFrameDurationMs,
          );
        }
        frameScheduled = false;
        runtimeError = {
          name: error instanceof Error ? error.name : "UnknownError",
          message: error instanceof Error ? error.message : String(error),
          stack:
            error instanceof Error
              ? (error.stack?.split("\n").slice(0, 7).join("\n") ?? null)
              : null,
        };
      }
      cancelAnimationFrame(frame);
      onErrorRef.current?.(softwareRendererError);
    };
    const animate = (now: number) => {
      if (stopped) return;
      if (collectFixtureDiagnostics) {
        if (lastFrameAtMs !== null) {
          lastFrameGapMs = now - lastFrameAtMs;
          maxFrameGapMs = Math.max(maxFrameGapMs, lastFrameGapMs);
        }
        frameScheduled = false;
        frameCount += 1;
        lastFrameAtMs = now;
        frameStartedAtMs = performance.now();
      }
      try {
        const frameDelta = Math.max(0, (now - last) / 1000);
        const delta = Math.min(0.04, frameDelta);
        last = now;
        const current = useOrb.getState();
        const savedNavigation = navigationRef.current;
        const projectNow = renderedProject(current);
        const campaign = activeCampaignView(current);
        const currentPhase = current.phase;
        // Moving platforms and timed poses follow `time` while the avatar's
        // step is capped at 40 ms: as in world.tsx, below 25 fps hold the
        // clock back by what the avatar did not simulate so a jump still
        // lands where it would at full frame rate.
        if (current.playing && !campaign?.paused && !document.hidden)
          heldMs += (frameDelta - delta) * 1000;
        const time = (now - heldMs) / 1000;
        advanceCatalogSceneClock(session, {
          projectId: projectNow.id,
          playing: current.playing,
          reset: current.reset,
          generation: session.resetGeneration,
          active:
            !document.hidden &&
            (current.playing
              ? !campaign?.paused &&
                (!session.state || session.state.status === "playing")
              : currentPhase === "editing"),
          delta,
        });
        const mobile = (canvas.clientWidth || 1) < 700;
        if (previousViewportMobile.current !== mobile) {
          previousViewportMobile.current = mobile;
          initializedScene.current = false;
        }
        if (previousProjectId.current !== projectNow.id) {
          hasEnteredPlay.current = false;
          previousProjectId.current = projectNow.id;
        }
        if (current.playing && !hasEnteredPlay.current) {
          playerRef.current = playerStartForProject(projectNow);
          hasEnteredPlay.current = true;
        }
        const rulesChanged = session.sync(
          projectNow.id,
          projectNow.game,
          current.reset,
          campaign?.entry,
          campaign?.checkpoint,
        );
        if (current.playing && rulesChanged)
          current.set({
            notice: GAME_RULES_RESTART_NOTICE,
            ruleRestartCount: current.ruleRestartCount + 1,
          });
        const resetAvatar = (clearInput: boolean) => {
          if (generationRef.current === session.resetGeneration) return false;
          generationRef.current = session.resetGeneration;
          const checkpoint = session.checkpointSpawn;
          if (clearInput && !checkpoint) inputRef.current.clear();
          if (checkpoint) {
            playerRef.current = { position: checkpoint, velocityY: 0 };
            useOrb.getState().set({ score: session.acceptedCollections });
            return true;
          }
          playerRef.current = playerStartForProject(projectNow);
          if (!campaign?.paused)
            current.set({
              score: [],
              gameScore: session.state?.score ?? 0,
              won: false,
              lost: false,
            });
          return true;
        };
        resetAvatar(rulesChanged === "rules-changed");
        if (current.playing && !campaign?.paused && !document.hidden) {
          const pressed = inputRef.current.consumePressed();
          for (const action of pressed) session.queueInput(action);
          session.advanceFrame(
            delta,
            performance.now(),
            (frameDelta - delta) * 1000,
          );
          // Input/start/tick actions can run a reset rule. Reconcile that
          // generation before physics and use the post-reset store score.
          const didResetBeforeWorld = resetAvatar(true);
          const continuePhysics =
            !didResetBeforeWorld &&
            session.advanceWorld(
              projectNow,
              playerRef.current.position,
              delta,
              time,
              useOrb.getState().score,
            );
          const didAdvanceReset = resetAvatar(true) || didResetBeforeWorld;
          const stepPhysics = continuePhysics && !didAdvanceReset;
          const afterAdvance = useOrb.getState();
          const controller = projectNow.game?.controller;
          const matrices = usesRuntimeSceneMatrices(projectNow)
            ? new Map(
                projectNow.entities.map((entity) => [
                  entity.id,
                  runtimeEntityMatrix(
                    resolveRuntimeScene(projectNow),
                    entity,
                    time,
                    session.entityOverride(entity.id),
                    session.entityOverride,
                    session.catalogAttachmentPose,
                  ),
                ]),
              )
            : undefined;
          const playable = playableEntities(projectNow, geometriesRef.current)
            .map((entity) => session.effectiveEntity(entity))
            .filter((entity): entity is Entity => entity !== null);
          const collected = afterAdvance.score;
          const result = stepPhysics
            ? stepGameplay(
                playerRef.current,
                playerGameplayInput(
                  (action) => inputRef.current.isHeld(action),
                  pressed,
                  controller,
                  projectNow.environment.artDirection?.camera
                    ? savedNavigation.heading
                    : (STANDALONE_MOVEMENT_HEADING ?? savedNavigation.heading),
                ),
                playable,
                collected,
                time,
                session.state && session.state.status !== "playing" ? 0 : delta,
                session.collisionTargets,
                matrices,
                controller,
                INTERACTIVE_GAMEPLAY_OPTIONS,
              )
            : settledGameplayFrame(playerRef.current, collected);
          playerRef.current = result;
          if (stepPhysics) {
            const beforeContacts = session.resetGeneration;
            session.emitContacts(result.contacts);
            if (session.resetGeneration === beforeContacts)
              session.emitCollections(result.collected);
          }
          const didReset = resetAvatar(true);
          const next = useOrb.getState();
          if (
            !didReset &&
            (next.score.length !== result.collected.length ||
              result.collected.some((id, i) => next.score[i] !== id))
          )
            next.set({ score: result.collected });
          if (campaign && !session.error) {
            const checkpoint = session.takeCheckpointUpdate();
            if (checkpoint !== undefined) campaign.onCheckpoint(checkpoint);
          }
          if (session.state) {
            const won = session.state.status === "won";
            const lost = session.state.status === "lost";
            if (
              next.gameScore !== session.state.score ||
              next.won !== won ||
              next.lost !== lost
            )
              next.set({ gameScore: session.state.score, won, lost });
            if (won && !session.error) campaign?.onWin(session.state);
          } else if (result.won && !next.won) next.set({ won: true });
          if (gameplayObservationRequested()) {
            const observedEntities = playable.map((entity) => {
              const matrix = matrices?.get(entity.id);
              const position = matrix
                ? ([
                    matrix.elements[12],
                    matrix.elements[13],
                    matrix.elements[14],
                  ] as [number, number, number])
                : movingEntityPosition(entity, time);
              return {
                id: entity.id,
                behavior: entity.behavior?.type ?? null,
                stage: entity.stage,
                position,
                scale: [...entity.scale] as [number, number, number],
              };
            });
            const latest = useOrb.getState();
            publishGameplayObservation({
              renderer: "software",
              projectId: projectNow.id,
              revision: projectNow.revision,
              simulationDeltaMs: delta * 1000,
              playing: latest.playing,
              player: playerRef.current,
              entities: observedEntities,
              contacts: result.contacts,
              platformContactId: result.platformContactId,
              bounceContactId: result.bounceContactId,
              collected: result.collected,
              scoreIds: latest.score,
              gameScore: latest.gameScore,
              status: session.state?.status ?? null,
              won: latest.won,
              lost: latest.lost,
              reset: latest.reset,
              sessionGeneration: session.resetGeneration,
              modules: session.state?.modules,
              checkpointRespawn: session.state?.checkpointRespawn,
            });
            if (collectFixtureDiagnostics) {
              observationCount += 1;
              lastObservationAtMs = performance.now();
            }
          }
        } else {
          inputRef.current.clear();
          playerRef.current = clearGridPressBuffer(playerRef.current);
        }
        countdownHudRef.current?.update(
          current.playing && !campaign?.paused && !session.error
            ? session.state
            : undefined,
        );
        if (current.playing) {
          const focusCell = playbackFormationResidencyFocusCell(
            playerRef.current.position,
          );
          if (focusCell.key !== playbackResidencyCellRef.current) {
            playbackResidencyCellRef.current = focusCell.key;
            setPlaybackResidencyCell(focusCell.key);
          }
        }
        const target = currentPhase === "landing" ? 0 : 1;
        parcelTransitionController.setTarget(target);
        const visible = document.visibilityState === "visible";
        const reducedMotion = reduced();
        // The goal lives in the editor's ref; the drawn pose eases toward it
        // (springs and flights, as in the WebGL renderer).
        const motion = navigationMotionRef.current;
        const displayedNavigation = motion
          ? motion.update(
              projectNow.id,
              getNavigationRef.current(),
              visible ? frameDelta : 0,
              reducedMotion,
            )
          : savedNavigation;
        const settledAttribute = motion?.settled === false ? "false" : "true";
        if (canvas.dataset.navigationSettled !== settledAttribute)
          canvas.dataset.navigationSettled = settledAttribute;
        if (!current.playing) playFraming = undefined;
        else if (playFraming?.project !== projectNow) {
          let scene;
          try {
            scene = resolveRuntimeScene(projectNow);
          } catch {
            scene = undefined;
          }
          const bounds = worldNavigationBoundsByEntity(projectNow, {
            includeMotion: false,
          });
          playFraming = {
            project: projectNow,
            framing: worldNavigationPlayFraming(
              projectNow,
              playerSpawnForProject(projectNow),
              scene,
            ),
            occluders: playCameraOccluders(
              projectNow.entities.flatMap((entity) =>
                entity.behavior?.type === "collect" ||
                entityMovesContinuously(entity)
                  ? []
                  : [bounds.get(entity.id)],
              ),
            ),
          };
        }
        if (!current.playing) playCamera.reset();
        const activeNavigation = current.playing
          ? playCamera.update({
              saved: savedNavigation,
              player: playerRef.current.position,
              viewport: {
                width: canvas.clientWidth,
                height: canvas.clientHeight,
                frameViewport: playFrameViewportRef.current?.current,
              },
              framing: playFraming?.framing,
              collected: current.score,
              occluders:
                projectNow.game?.controller?.type === "planet"
                  ? undefined
                  : playFraming?.occluders,
              delta: visible ? frameDelta : 0,
              reducedMotion,
            })
          : displayedNavigation;
        const transition = parcelTransitionController.step(
          visible ? frameDelta : 0,
          reducedMotion,
        );
        const progress = transition.progress;
        landingOrbMotion.step(
          frameDelta,
          visible,
          reducedMotion,
          currentPhase === "landing" && progress === 0,
        );
        beaconHandoff = parcelBeaconHandoff(
          beaconHandoff,
          projectNow.entities.length > 0,
          frameDelta,
          reducedMotion,
        );
        let descentPose: ParcelDescentPose | undefined;
        if (progress < 1) {
          // A world at rest, or a newly opened one, fits at once; seeds
          // streaming into a descent widen it smoothly.
          const worldRadiusTarget = softwareParcelWorldRadius(projectNow);
          worldRadius =
            worldRadiusProjectId !== projectNow.id ||
            (transition.settled && progress <= 0)
              ? worldRadiusTarget
              : easeParcelWorldRadius(
                  worldRadius,
                  worldRadiusTarget,
                  visible ? frameDelta : 0,
                  reducedMotion,
                );
          worldRadiusProjectId = projectNow.id;
          descentPose = parcelDescentPose(
            progress,
            landingOrbRoll(landingOrbMotion.time),
            parcelSurfaceRadius(
              landingParcelSurface(landingTheme),
              worldRadius,
            ),
            worldRadius,
          );
        } else worldRadiusProjectId = undefined;
        if (descentPose) descentPose.beacon *= 1 - beaconHandoff;
        if (
          currentPhase === "landing" ||
          progress < 1 ||
          !initializedScene.current ||
          camera.view?.enabled
        ) {
          applyLandingOrbCamera(
            camera,
            canvas.clientWidth,
            canvas.clientHeight,
            landingTheme.hasRings,
            progress,
            // The descent lands on the displayed editor pose.
            worldNavigationCameraPose(displayedNavigation),
            descentPose?.islandPosition,
          );
          initializedScene.current = progress > 0.99;
        }
        if (
          currentPhase === "editing" &&
          transition.settled &&
          transition.progress >= 1 &&
          initializedScene.current
        ) {
          if (!residencyWorkspaceSettledRef.current) {
            residencyWorkspaceSettledRef.current = true;
            setResidencyWorkspaceSettled(true);
          }
          if (!navigationReadyNotified.current) {
            navigationReadyNotified.current = true;
            onNavigationReadyRef.current?.();
          }
          const planetController =
            current.playing && projectNow.game?.controller?.type === "planet"
              ? projectNow.game.controller
              : undefined;
          const planetPose = planetController
            ? planetFollowCamera(playerRef.current, planetController)
            : undefined;
          const pose =
            planetPose ??
            worldNavigationCameraPose(
              activeNavigation,
              current.playing
                ? WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS
                : undefined,
            );
          camera.position.set(...pose.position);
          if (planetPose) camera.up.set(...planetPose.up);
          else camera.up.set(0, 1, 0);
          camera.lookAt(...pose.target);
          let groundFar = 0;
          if (!planetPose) {
            try {
              const aspect =
                (canvas.clientWidth || 1) /
                Math.max(1, canvas.clientHeight || 1);
              groundFar =
                activeNavigation.distance +
                worldTerrainGroundViewRadius(
                  activeNavigation.distance,
                  aspect,
                  activeNavigation.target[1],
                  activeNavigation.elevation,
                );
            } catch {
              // Keep the navigation far plane if the viewport cannot be used by
              // terrain selection; the renderer remains available regardless.
            }
          }
          const far = Math.max(
            worldNavigationFarPlane(activeNavigation),
            groundFar * 1.01,
          );
          if (camera.far !== far) {
            camera.far = far;
            camera.updateProjectionMatrix();
          }
        }
        if (target === 1 && transition.settled) {
          const latest = useOrb.getState();
          if (
            renderedProject(latest).id === projectNow.id &&
            latest.phase === "descending"
          )
            latest.set({ phase: "editing" });
        }
        const framePresentation =
          residencyPresentationRef.current.project === projectNow
            ? residencyPresentationRef.current.value
            : undefined;
        const frameProxyIds = softwareActiveProxyIds({
          entities: projectNow.entities,
          presentation: framePresentation ?? {
            proxyIds: new Set(),
            residentIds: new Set(),
          },
          completedRecipeByEntity:
            completedRecipeByEntityRef.current.project === projectNow
              ? completedRecipeByEntityRef.current.recipes
              : new Map(),
          displayedByEntity: geometriesRef.current,
        });
        const workspaceSettled =
          currentPhase === "editing" &&
          transition.settled &&
          transition.progress >= 1 &&
          initializedScene.current;
        const drawResult = drawScene(
          context,
          canvas,
          projectNow,
          geometriesRef.current,
          frameProxyIds,
          proxyBoundsByEntityRef.current.project === projectNow
            ? proxyBoundsByEntityRef.current.bounds
            : new Map(),
          completionRecordsRef.current,
          drawnProxyByEntityRef.current,
          recipeIdentityByEntityRef.current.project === projectNow
            ? recipeIdentityByEntityRef.current.identities
            : new Map(),
          session,
          playerRef.current,
          current.selected,
          useOrb.getState().score,
          time,
          camera,
          picksRef.current,
          pickFacesRef.current,
          workspaceSettled,
          // The reopen arrival draws the fading globe like the descent does.
          currentPhase === "landing" ||
            currentPhase === "descending" ||
            progress < 1
            ? progress
            : undefined,
          descentPose,
          landingTheme,
          activeNavigation,
          terrainCacheRef.current,
          visibilityCacheRef.current,
        );
        reviewVisibleEntityIdsRef.current = drawResult.reviewVisibleEntityIds;
        reviewVisibleProxyIdsRef.current = drawResult.visibleProxyIds;
        if (
          !current.playing &&
          !sameEntityIdSet(
            residencyVisibleIdsRef.current,
            drawResult.visibleEntityIds,
          )
        ) {
          residencyVisibleIdsRef.current = drawResult.visibleEntityIds;
          setResidencyVisibleIds(drawResult.visibleEntityIds);
        }
        const drawnProject = drawnRevisionRef.current;
        const reviewSettled = softwareSceneReviewSettled(
          workspaceSettled,
          current.playing,
          motion,
        );
        if (
          drawnProject?.projectId !== projectNow.id ||
          drawnProject.revision !== projectNow.revision ||
          drawnProject.workspaceSettled !== reviewSettled
        ) {
          drawnRevisionRef.current = {
            projectId: projectNow.id,
            revision: projectNow.revision,
            workspaceSettled: reviewSettled,
          };
          notifySceneReviewCaptureChanged();
        }
        if (
          drawnGeometryGenerationRef.current !== geometryGenerationRef.current
        ) {
          drawnGeometryGenerationRef.current = geometryGenerationRef.current;
          notifySceneReviewCaptureChanged();
        }
        if (
          current.playing &&
          !announcedReady.current &&
          requiredGeometryReady(
            projectNow,
            geometriesRef.current,
            completionRecordsRef.current,
            drawResult.visibleProxyIds,
            frameProxyIds,
            drawResult.reviewVisibleEntityIds,
            new Set(
              projectNow.entities
                .filter(
                  (entity) =>
                    !session.effectiveEntity(entity) ||
                    (useOrb.getState().score.includes(entity.id) &&
                      entity.behavior?.type === "collect"),
                )
                .map((entity) => entity.id),
            ),
            drawnProxyByEntityRef.current,
          )
        ) {
          announcedReady.current = true;
          onReadyRef.current?.();
        }
        frame = requestAnimationFrame(animate);
        if (collectFixtureDiagnostics) {
          lastFrameDurationMs = performance.now() - (frameStartedAtMs ?? now);
          maxFrameDurationMs = Math.max(
            maxFrameDurationMs,
            lastFrameDurationMs,
          );
          frameScheduled = true;
        }
      } catch (error) {
        reportRuntimeError(error);
      }
    };
    try {
      frame = requestAnimationFrame(animate);
      if (collectFixtureDiagnostics) frameScheduled = true;
    } catch (error) {
      reportRuntimeError(error);
    }
    return () => {
      stopped = true;
      if (collectFixtureDiagnostics) {
        mounted = false;
        frameScheduled = false;
        if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      }
      cancelAnimationFrame(frame);
      navigationCameraRef.current = null;
      inputRef.current.clear();
      playerRef.current = clearGridPressBuffer(playerRef.current);
      rendererReady.current = false;
      drawnRevisionRef.current = undefined;
      drawnGeometryGenerationRef.current = -1;
      notifySceneReviewCaptureChanged();
    };
  }, []);

  useEffect(() => {
    const legacyPointerIds = new Map<string, number | string>();
    const key = (event: KeyboardEvent, down: boolean) => {
      // Always process releases so focus changes cannot leave a key held.
      if (down) {
        if (!shouldHandleWorldKeyDown(event, useOrb.getState().playing)) return;
        const action = actionForPlayerKey(event.key);
        if (action) event.preventDefault();
      }
      inputRef.current.setKeyboard(event.key, down, event.repeat);
    };
    const down = (event: KeyboardEvent) => key(event, true);
    const up = (event: KeyboardEvent) => key(event, false);
    const blur = () => {
      inputRef.current.clear();
      playerRef.current = clearGridPressBuffer(playerRef.current);
      legacyPointerIds.clear();
    };
    const syncCountdownActivity = () => {
      session.setCountdownActive(
        useOrb.getState().playing && !document.hidden,
        performance.now(),
      );
    };
    const pagehide = () => {
      session.setCountdownActive(false, performance.now());
      blur();
    };
    // Clear at the store change so a new press before the next frame survives.
    const unsubscribe = useOrb.subscribe((next, previous) => {
      if (next.playing !== previous.playing) syncCountdownActivity();
      if (
        next.playing !== previous.playing ||
        next.reset !== previous.reset ||
        renderedProject(next).id !== renderedProject(previous).id
      )
        blur();
    });
    const focus = (event: FocusEvent) => {
      if (isTextEntryTarget(event.target)) blur();
    };
    const hidden = () => {
      syncCountdownActivity();
      if (document.hidden) blur();
    };
    const pointer = (event: Event) => {
      const detail = (event as CustomEvent<PlayerInputDetail>).detail;
      if (
        typeof detail?.key === "string" &&
        (detail.pointerId === undefined || Number.isInteger(detail.pointerId))
      ) {
        const key = detail.key.toLowerCase();
        const pointerId =
          detail.pointerId ?? legacyPointerIds.get(key) ?? `legacy:${key}`;
        if (detail.pointerId === undefined && detail.down)
          legacyPointerIds.set(key, pointerId);
        inputRef.current.setPointer(
          pointerId,
          detail.key,
          Boolean(detail.down),
        );
        if (detail.pointerId === undefined && !detail.down)
          legacyPointerIds.delete(key);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pageshow", syncCountdownActivity);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("focusin", focus);
    window.addEventListener("orbsie-input", pointer);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pageshow", syncCountdownActivity);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("focusin", focus);
      window.removeEventListener("orbsie-input", pointer);
    };
  }, [session]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pointerStarts = new Map<number, { x: number; y: number }>();
    navigationGestureController.reset();
    if (!navigationEnabledRef.current) clearNavigationGestures();
    const previousTouchAction = canvas.style.touchAction;
    if (navigationEnabledRef.current) canvas.style.touchAction = "none";
    const rotatingPointers = new Set<number>();
    let pendingContextMenuPointer: number | null = null;
    let contextMenuTimeout: ReturnType<typeof setTimeout> | undefined;
    let observedCanvasSize: readonly [number, number] | undefined;

    const clearTransientState = () => {
      rotatingPointers.clear();
      pendingContextMenuPointer = null;
      if (contextMenuTimeout !== undefined) {
        clearTimeout(contextMenuTimeout);
        contextMenuTimeout = undefined;
      }
    };
    const resetGestureState = () => {
      clearTransientState();
      clearNavigationGestures();
    };
    const getViewport = () => {
      const rect = canvas.getBoundingClientRect();
      const camera = navigationCameraRef.current;
      if (!camera) return undefined;
      // Gestures act on what the user sees; an eased move in progress is
      // adopted as the starting point (see the editor's dispatch).
      const currentNavigation =
        navigationMotion?.displayed(projectRef.current.id) ?? getNavigation();
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        verticalFovRadians: (camera.fov * Math.PI) / 180,
        distance: currentNavigation.distance,
        heading: currentNavigation.heading,
        elevation:
          currentNavigation.elevation ??
          WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
        // An inspected object is held about its own center, not the ground.
        ...(usesObjectInspection(projectRef.current)
          ? {}
          : { targetHeight: currentNavigation.target[1] }),
      };
    };
    const hitNavigationObject = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      return Boolean(
        softwarePickAt(picksRef.current, pickFacesRef.current, x, y),
      );
    };
    const pointerDown = (event: PointerEvent) => {
      pointerStarts.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      if (!navigationEnabledRef.current) return;
      clearNavigationClickFallback();
      if (pendingContextMenuPointer !== null) {
        pendingContextMenuPointer = null;
        if (contextMenuTimeout !== undefined) {
          clearTimeout(contextMenuTimeout);
          contextMenuTimeout = undefined;
        }
      }
      const pointerType =
        event.pointerType === "touch"
          ? "touch"
          : event.pointerType === "mouse"
            ? "mouse"
            : undefined;
      if (!pointerType) return;
      const button =
        event.button === 0
          ? "primary"
          : event.button === 2
            ? "secondary"
            : "other";
      navigationGestureController.pointerDown({
        pointerId: event.pointerId,
        pointerType,
        x: event.clientX,
        y: event.clientY,
        button,
        objectHit: hitNavigationObject(event),
      });
    };
    const click = (event: PointerEvent) => {
      const start = pointerStarts.get(event.pointerId);
      pointerStarts.delete(event.pointerId);
      if (consumeNavigationClick(event.pointerId)) return;
      if (
        start &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8
      )
        return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const current = useOrb.getState();
      const pickAt = (accepts: (candidate: PickedEntity) => boolean) =>
        softwarePickAt(picksRef.current, pickFacesRef.current, x, y, accepts);
      const hit = pickAt(
        (candidate) => !(current.playing && candidate.decalTargetId),
      );
      if (current.playing) {
        // A mark can sit above the receiver's center-based hit area.
        const target =
          hit?.id ??
          pickAt((candidate) => Boolean(candidate.decalTargetId))
            ?.decalTargetId;
        if (target) session.queueClick(target);
      } else if (hit) current.set({ selected: hit.id });
    };
    const cancel = (event: PointerEvent) =>
      pointerStarts.delete(event.pointerId);
    const move = (event: PointerEvent) => {
      if (!navigationEnabledRef.current) return;
      const viewport = getViewport();
      if (!viewport) return;
      const result = navigationGestureController.pointerMove(
        { pointerId: event.pointerId, x: event.clientX, y: event.clientY },
        viewport,
      );
      if (result.suppressClick) onNavigationClickSuppression(event.pointerId);
      for (const command of result.commands) {
        if (command.type === "rotate_to_heading")
          rotatingPointers.add(event.pointerId);
        onNavigationCommand(command, { input: "gesture" });
      }
      if (result.handled && event.cancelable) event.preventDefault();
    };
    const up = (event: PointerEvent) => {
      const result = navigationGestureController.pointerUp(event.pointerId);
      if (result.suppressClick) onNavigationClickSuppression(event.pointerId);
      // A rotation released near north settles on it.
      for (const command of result.commands) onNavigationCommand(command);
      if (rotatingPointers.delete(event.pointerId)) {
        pendingContextMenuPointer = event.pointerId;
        if (contextMenuTimeout !== undefined) clearTimeout(contextMenuTimeout);
        contextMenuTimeout = setTimeout(() => {
          pendingContextMenuPointer = null;
          contextMenuTimeout = undefined;
        }, 750);
      }
    };
    const pointerCancel = (event: PointerEvent) => {
      navigationGestureController.pointerCancel(event.pointerId);
      pointerStarts.delete(event.pointerId);
      rotatingPointers.delete(event.pointerId);
      if (pendingContextMenuPointer === event.pointerId) {
        pendingContextMenuPointer = null;
        if (contextMenuTimeout !== undefined) {
          clearTimeout(contextMenuTimeout);
          contextMenuTimeout = undefined;
        }
      }
    };
    const wheel = (event: WheelEvent) => {
      if (!navigationEnabledRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const pixelMultiplier =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? rect.height
            : 1;
      const viewport = getViewport();
      if (!viewport) return;
      const result = navigationGestureController.wheel(
        {
          deltaY: event.deltaY * pixelMultiplier,
          deltaX: event.deltaX * pixelMultiplier,
          deltaMode: event.deltaMode,
          timeStamp: event.timeStamp,
          pixelRatio: window.devicePixelRatio,
          x: event.clientX,
          y: event.clientY,
          ctrlKey: event.ctrlKey,
        },
        viewport,
      );
      // A trackpad scroll pans under the fingers like a drag; zoom eases.
      for (const command of result.commands)
        onNavigationCommand(command, {
          input: command.type === "pan" ? "gesture" : "wheel",
        });
      if (result.handled && event.cancelable) event.preventDefault();
    };
    const contextMenu = (event: MouseEvent) => {
      if (rotatingPointers.size > 0 || pendingContextMenuPointer !== null) {
        event.preventDefault();
        pendingContextMenuPointer = null;
        if (contextMenuTimeout !== undefined) {
          clearTimeout(contextMenuTimeout);
          contextMenuTimeout = undefined;
        }
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) resetGestureState();
    };
    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) return;
            const nextSize: readonly [number, number] = [
              entry.contentRect.width,
              entry.contentRect.height,
            ];
            if (
              observedCanvasSize &&
              (observedCanvasSize[0] !== nextSize[0] ||
                observedCanvasSize[1] !== nextSize[1])
            )
              resetGestureState();
            observedCanvasSize = nextSize;
          });
    resizeObserver?.observe(canvas);

    canvas.addEventListener("pointerdown", pointerDown, true);
    canvas.addEventListener("pointerup", click);
    canvas.addEventListener("pointercancel", cancel);
    window.addEventListener("pointermove", move, {
      capture: true,
      passive: false,
    });
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", pointerCancel, true);
    canvas.addEventListener("wheel", wheel, { capture: true, passive: false });
    canvas.addEventListener("contextmenu", contextMenu, true);
    window.addEventListener("blur", resetGestureState);
    window.addEventListener("resize", resetGestureState);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      canvas.removeEventListener("pointerdown", pointerDown, true);
      canvas.removeEventListener("pointerup", click);
      canvas.removeEventListener("pointercancel", cancel);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", pointerCancel, true);
      canvas.removeEventListener("wheel", wheel, true);
      canvas.removeEventListener("contextmenu", contextMenu, true);
      window.removeEventListener("blur", resetGestureState);
      window.removeEventListener("resize", resetGestureState);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      resizeObserver?.disconnect();
      canvas.style.touchAction = previousTouchAction;
      resetGestureState();
    };
  }, [
    clearNavigationClickFallback,
    clearNavigationGestures,
    consumeNavigationClick,
    getNavigation,
    navigationEnabled,
    navigationGestureController,
    navigationMotion,
    onNavigationClickSuppression,
    onNavigationCommand,
    project.id,
    session,
  ]);

  return (
    <div
      className="software-world"
      aria-label="Software world renderer"
      data-landing-orb-theme={landingTheme.id}
    >
      <canvas ref={canvasRef} />
      {project.entities
        .filter((entity) =>
          residencyPresentation.fullFormationIds.has(entity.id),
        )
        .map((entity) => (
          <SoftwareEntity
            key={`${project.id}/${entity.id}`}
            entity={entity}
            session={session}
            onChange={geometryChange}
            onAssetError={onAssetError}
          />
        ))}
      <p className="software-world-status" aria-live="polite">
        {softwareFallbackWarning}
      </p>
    </div>
  );
}
