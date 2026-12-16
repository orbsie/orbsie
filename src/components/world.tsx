"use client";
import { createBrowserRigidBodySession } from "../lib/game-rigid-body-loader";
import {
  Canvas,
  useFrame,
  useThree,
  type ThreeEvent,
} from "@react-three/fiber";
import { Stars } from "@react-three/drei";
import {
  Focus,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Scan,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  Component,
  memo,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { useOrb } from "@/lib/store";
import {
  hasPendingAuthoringDraw,
  reportAuthoringDraw,
} from "@/lib/authoring-progress";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  usesRuntimeSceneMatrices,
} from "@/lib/scene-runtime";
import type { ResolvedScene } from "@/lib/scene-transform";
import {
  markExperience,
  markVisibleSeed,
  markSceneUpdateDraw,
  hasExperienceMilestone,
} from "@/lib/experience-metrics";
import { collectGameProgramEntityIds } from "@/lib/game-program";
import {
  formationParticles,
  formationPointBudget,
  formationPointDiameter,
  formationSurfaceArea,
  formationWorldArea,
} from "@/lib/formation-particles";
import { registerPublicationThumbnail } from "@/lib/publication-thumbnail";
import {
  notifySceneReviewCaptureChanged,
  captureSceneReview,
  captureSceneCanvas,
  sceneReviewCameraViewFromMatrixWorld,
  registerSceneReviewCaptureSource,
  type SceneReviewSourceState,
} from "@/lib/scene-review-capture";
import type { Entity, Project } from "@/lib/protocol";
import {
  GameSession,
  GAME_RULES_RESTART_NOTICE,
  type GameSessionSnapshot,
} from "@/lib/game-session";
import {
  WEBGL_CONTEXT_RESTORE_DELAY_MS,
  WebGLContextRecovery,
} from "@/lib/webgl-context-recovery";
import { ShaderWarmup, type ShaderWarmupMaterials } from "@/lib/shader-warmup";
import { activeCampaignView, renderedProject } from "@/lib/campaign-world";
import type { GameCountdownHudStore } from "@/lib/game-countdown-hud";
import { createPortalGateMaterials, PortalGates } from "./portal-gate";
import { PortalSwirl, createPortalSwirlMaterial } from "./portal-swirl";
import {
  PlayerAvatar,
  advanceAvatarRig,
  createAvatarDepthMaterial,
  createAvatarMaterial,
  createAvatarRig,
  resetAvatarRig,
} from "./player-avatar";
import {
  createGameProgramFeedbackSource,
  type GameProgramFeedbackListener,
} from "@/lib/game-feedback";
import {
  DEFAULT_MOVEMENT_HEADING,
  PlayerInputTracker,
  STANDALONE_MOVEMENT_HEADING,
  playerGameplayInput,
  type PlayerInputDetail,
  type PlayerInputLatencySnapshot,
} from "@/lib/player-input";
import { useAssetGeometry } from "@/lib/use-asset-geometry";
import { catalogStaticInstanceGroups } from "@/lib/catalog-static-instances";
import {
  CatalogStaticBatch,
  type CatalogInstanceRegistry,
} from "./catalog-static-batch";
import { advanceCatalogSceneClock } from "@/lib/catalog-scene-clock";
import { sampleCatalogPresentation } from "@/lib/catalog-animation-playback";
import { EntityLight, EntityLightPool } from "./entity-light";
import { entityLightPoolSize as entityLightPoolSizeForDevice } from "@/lib/entity-light";
import { applyCatalogReflections } from "@/lib/catalog-reflections";
import {
  applyCatalogSurface,
  catalogAssetMaterialSide,
  createAssetDataTexture,
  createCatalogSurface,
  shareAssetDataTexture,
  type CatalogSurfaceTextures,
} from "@/lib/asset-texture";
import { useGeneratedGeometry } from "@/lib/use-generated-geometry";
import { shouldUseGeneratedRenderLOD } from "@/lib/generated-render-lod";
import { useEntitySurfaceMaterials } from "@/lib/use-surface-material";
import {
  prepareAssignedSurfaceMaterialGeometry,
  prepareAssignedSurfaceMaterialSpans,
  type SurfaceMaterialSpan,
} from "@/lib/surface-material-uv";
import {
  surfaceMapsForAssignment,
  surfaceSamplerKey,
  type LoadedSurfaceMaps,
} from "@/lib/surface-material-loader";
import { tintSurfaceMaps, wholeSurfaceTint } from "@/lib/surface-material-tint";
import { isAssetId, requirePlaybackAsset } from "@/lib/asset-playback-catalog";
import {
  COARSE_POINTER_FRAME_INTERVAL_MS,
  entityMovesContinuously,
  FRAME_ACTIVITY_GRACE_MS,
  FRAME_IDLE_SETTLE_FRAMES,
  frameKeepAwake,
  frameStride,
  IDLE_FRAME_INTERVAL_MS,
  maximumRenderDpr,
  maximumLandingRenderDpr,
  LandingOrbQuality,
  RenderBudget,
  type LandingOrbTier,
} from "@/lib/render-budget";
import {
  createWorldNavigationState,
  applyWorldNavigationCommand,
  worldNavigationCameraPose,
  worldNavigationFarPlane,
  worldNavigationFollowState,
  worldNavigationHeadingDelta,
  worldNavigationMinimumFramedSize,
  worldNavigationPlayFraming,
  WorldNavigationMotion,
  type WorldNavigationMotionMode,
  type WorldNavigationProjectState,
  type WorldNavigationCommand,
  type WorldNavigationVec3,
  type WorldNavigationBounds,
  type WorldNavigationFrameViewport,
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_DEFAULT_DISTANCE,
  WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS,
  usesObjectInspection,
  WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
} from "@/lib/world-navigation";
import { PlayCamera, playCameraOccluders } from "@/lib/play-camera";
import {
  worldNavigationKeyCommand,
  worldNavigationTurn,
} from "@/lib/world-navigation-keyboard";
import {
  markEditorNoticeBand,
  measureEditorFrameViewport,
  measurePlayFrameViewport,
  observeEditorFrameViewport,
  sameEditorFrameViewport,
  type EditorFrameViewport,
} from "@/lib/editor-frame-viewport";
import {
  initialProjectFrameSettlement,
  isExistingProjectFrameMount,
  isExistingProjectFrameOpen,
  isInitialProjectFrameBuildStart,
  isProjectEmptiedFrame,
  planFollowConstruction,
  type InitialProjectFrameAttempt,
  type InitialProjectFrameLifecycle,
} from "@/lib/initial-project-frame";
import {
  selectRenderOrigin,
  worldCameraPoseToRenderLocal,
  type RenderOriginVec3,
} from "@/lib/render-origin";
import {
  committedWorldNavigationBounds,
  selectedWorldNavigationBounds,
  worldNavigationBoundsByEntity,
  type WorldNavigationEntityBounds,
} from "@/lib/world-navigation-bounds";
import { selectVisibleWorldEntityIds } from "@/lib/world-visibility";
import { WorldNavigationGestureController } from "@/lib/world-navigation-gestures";
import {
  formationProxyReviewSnapshot,
  playbackFormationResidencyFocus,
  formationProxyVisualBounds,
  reconcileFormationProxyHandoffs,
  releaseFormationProxyHandoffs,
  playbackResidencyNeedsCommit,
  selectFormationResidencyPresentation,
  type FormationProxyHandoffs,
  type FormationProxyVisualBounds,
} from "@/lib/formation-residency-presentation";
import {
  FORMATION_PROMINENT_PROJECTED_PX,
  formationProjectedSizePx,
  formationResidentCeiling,
} from "@/lib/formation-residency";
import {
  completedFormationShape,
  formationCanHydrateComplete,
  formationRecipeIdentity,
  formationRecipeShape,
  formationResourceMatchesRecipe,
  formationShapeSettled,
  markFormationComplete,
  reconcileFormationCompletionRecords,
  type FormationCompletionRecords,
  type FormationRecipeShape,
} from "@/lib/formation-completion";
import {
  sampleWorldTerrainChunk,
  selectWorldTerrainChunks,
  worldTerrainChunkKeyAt,
  worldTerrainChunkSize,
  worldTerrainGroundViewRadius,
  type WorldTerrainChunkKey,
} from "@/lib/world-terrain";
import { addFormationSource, captureFormationSnapshot } from "@/lib/geometry";
import {
  instantiateProceduralGeometry,
  instantiateProceduralParticles,
  prepareProceduralParticles,
  prepareSeedPlaceholder,
  proceduralAppearance,
  proceduralGeometrySource,
  recolorProceduralInstance,
} from "@/lib/procedural-geometry-cache";
import {
  formationAttributeFinite,
  noteFormationAttributeFinite,
  restartFormationInPlace,
} from "@/lib/formation-morph";
import {
  formationRecolorSource,
  type FormationRecolorBuild,
} from "@/lib/formation-recolor";
import {
  holdFormationBuffers,
  releaseFormationBuffers,
  type FormationSharedBuffers,
} from "@/lib/formation-shared-buffers";
import { cloneOwnedGeometry } from "@/lib/owned-geometry";
import { createTerrainNoiseTexture } from "@/lib/terrain-noise";
import {
  contactShadeStrength,
  emphasisBodyColor,
  emphasisBodyTint,
  emphasisGlowColor,
  groundMarkHeightFade,
  groundMarkRadius,
  groundPaleness,
  seedGlowGain,
  seedPoolDepth,
  worldEmphasis,
  type WorldEmphasis,
} from "@/lib/world-emphasis";
import {
  formationPreparation,
  type FormationPreparationStep,
} from "@/lib/formation-preparation";
import {
  DEFAULT_LANDING_ORB_THEME,
  selectRandomLandingOrbTheme,
  type LandingOrbTheme,
} from "@/lib/landing-orb-themes";
import { landingOrbArt, sculptedOrbSurface } from "@/lib/landing-orb-art";
import { fernBoard, neonBoard } from "@/lib/landing-orb-composition";
import { LandingOrbLandmarks } from "./landing-orb-landmarks";
import {
  contentFootprint,
  contentGroundReach,
  type ContentFootprint,
  ENVIRONMENT_TWEEN_SECONDS,
  environmentTweenAmount,
  getWorldLighting,
  keyLightFollow,
  keyShadowNormalBias,
  landingGroundBlend,
  terrainHazeRange,
  terrainStageRange,
  worldFogRange,
} from "@/lib/world-lighting";
import {
  authoredCameraComposition,
  MATERIAL_ROLE_BLEND,
  paletteColorForEntity,
  type CameraComposition,
} from "@/lib/art-direction";
import {
  planetFollowCamera,
  planetPlayerQuaternion,
} from "@/lib/planet-controller";
import {
  CatalogDetailUpgrade,
  type CatalogDetailAppearance,
} from "@/lib/catalog-detail-upgrade";
import {
  catalogDetailDevice,
  projectedCatalogDetailPixels,
} from "@/lib/catalog-detail-selection";
import { GENERATED_SURFACE_ATTRIBUTE } from "@/lib/generated-materials";
import {
  INTERACTIVE_GAMEPLAY_OPTIONS,
  clearGridPressBuffer,
  isTextEntryTarget,
  movingEntityPosition,
  playerSpawnForProject,
  registerContactBounds,
  settledGameplayFrame,
  stepGameplay,
  type PlayerState,
  type Vec3,
} from "@/lib/gameplay";
import {
  advanceAvatarSquash,
  avatarSquashBaseOffset,
  avatarSquashHeight,
  avatarSquashWidth,
  createAvatarSquash,
  kickAvatarSquash,
  resetAvatarSquash,
} from "@/lib/avatar-squash";
import { AVATAR_VISUAL_SCALE, avatarGeometry } from "@/lib/avatar-model";
import {
  displayedGameplayRecipeMatchesCurrent,
  displayedGameplayRecipeScopeForProject,
  gameplayEntityFromDisplayedRecipe,
  recordDisplayedGameplayRecipe,
  type DisplayedGameplayRecipeRegistry,
  type DisplayedGameplayRecipeScope,
} from "@/lib/gameplay-visual-authority";
import {
  gameplayObservationRequested,
  publishGameplayObservation,
} from "@/lib/gameplay-observation";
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
} from "@/lib/parcel-transition";
import {
  landingPlanetGeometry,
  retainLandingGeometry,
} from "@/lib/landing-orb-resource-cache";
import {
  createOrbCloudTexture,
  createOrbEnvironmentTexture,
  createOrbRingShadow,
  createOrbSurfaceAccent,
  createWorkspaceEnvironmentTexture,
  ORB_ATMOSPHERE_FRAGMENT_SHADER,
  ORB_ATMOSPHERE_VERTEX_SHADER,
  ORB_RING_FRAGMENT_SHADER,
  ORB_RING_VERTEX_SHADER,
} from "@/lib/landing-orb-environment";
import {
  applyLandingOrbCamera,
  landingOrbDetailOpacity,
  landingOrbLighting,
  landingOrbMotion,
  landingOrbOpacity,
  landingOrbOpeningFrame,
  landingOrbRoll,
  ORB_LANDING_FOV,
  ORB_PLANET_RADIUS,
  ORB_RING_BANDS,
  ORB_RING_ROTATION,
} from "@/lib/landing-orb-presentation";
import { landingOrbVisualBase, ORB_DAYLIGHT } from "@/lib/landing-orb-visuals";
import { GameplayFeedback } from "./gameplay-feedback";
import { GameplayCues3D } from "./gameplay-cues-3d";
import SoftwareWorld, { shouldHandleWorldKeyDown } from "./software-world";
let motionPreference: MediaQueryList | undefined;
declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;
const ZERO_RENDER_ORIGIN: RenderOriginVec3 = [0, 0, 0];
export const WEBGL_LOCAL_KEY_LIGHT_POSITION = ORB_DAYLIGHT.keyPosition;
const webGLGeometryBoundsCache = new WeakMap<
  THREE.BufferGeometry,
  THREE.Box3 | null
>();
type WorkspaceRenderFrameRef = { current: number | undefined };
const reduced = () => {
  if (typeof window === "undefined") return false;
  motionPreference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return motionPreference.matches;
};
function pointerIdFromEvent(event: Event): number | undefined {
  const pointerId = (event as PointerEvent).pointerId;
  return Number.isInteger(pointerId) && pointerId >= 0 ? pointerId : undefined;
}
type AdaptiveRenderBudgets = { world: RenderBudget; landing: RenderBudget };
function AdaptiveResolution({
  landing,
  onChange,
  budgets,
  paused,
}: {
  landing: boolean;
  onChange: (dpr: number) => void;
  /** Owned by World so a rebuilt Canvas keeps the level and its history. */
  budgets: { current: AdaptiveRenderBudgets | undefined };
  /** Throttled frames are not evidence of GPU load. */
  paused?: { readonly current: boolean };
}) {
  const { size } = useThree();
  useEffect(() => {
    const device = window.devicePixelRatio || 1;
    const world = maximumRenderDpr(size.width, size.height, device);
    const detailed = maximumLandingRenderDpr(size.width, size.height, device);
    if (!budgets.current)
      budgets.current = {
        world: new RenderBudget(world),
        landing: new RenderBudget(detailed, world),
      };
    else {
      // A resize keeps the reduced level as a share of the new cap.
      budgets.current.world.resize(world);
      budgets.current.landing.resize(detailed);
    }
  }, [budgets, size.width, size.height]);
  useEffect(() => {
    const current = landing ? budgets.current?.landing : budgets.current?.world;
    if (current) onChange(current.dpr);
  }, [budgets, landing, onChange, size.width, size.height]);
  useFrame((_, dt) => {
    const current = landing ? budgets.current?.landing : budgets.current?.world;
    const next = current?.sample(
      dt,
      document.visibilityState === "visible" && !paused?.current,
    );
    if (next !== undefined) onChange(next);
  });
  return null;
}

/**
 * Order-sensitive fingerprint of everything that moves on screen: local
 * transforms, matrices written directly (hierarchical scenes animate
 * group.matrix with matrixAutoUpdate off) and morph weights. Uniform- or
 * material-driven animation is invisible here; it holds frameKeepAwake.
 */
export function sceneMotionSignature(
  scene: THREE.Object3D,
  camera: THREE.Camera,
) {
  let signature = 0;
  let index = 1;
  const add = (object: THREE.Object3D) => {
    const { position: p, quaternion: q, scale: s } = object;
    let value =
      p.x +
      3 * p.y +
      7 * p.z +
      11 * q.x +
      13 * q.y +
      17 * q.z +
      19 * q.w +
      23 * s.x +
      29 * s.y +
      31 * s.z;
    if (!object.matrixAutoUpdate) {
      const e = object.matrix.elements;
      value +=
        37 * e[0] +
        41 * e[1] +
        43 * e[2] +
        47 * e[4] +
        53 * e[5] +
        59 * e[6] +
        61 * e[8] +
        67 * e[9] +
        71 * e[10] +
        73 * e[12] +
        79 * e[13] +
        83 * e[14];
    }
    const influences = (object as THREE.Mesh).morphTargetInfluences;
    if (influences)
      for (let weight = 0; weight < influences.length; weight++)
        value += (89 + weight) * influences[weight];
    signature += index * value;
    index += 1;
  };
  scene.traverseVisible(add);
  add(camera);
  return signature + index * 1e-3;
}

/**
 * Renders on demand: every display frame while anything moves, about 20 fps
 * with frozen shadow maps once an editor scene is provably still, and at most
 * 60 fps on coarse-pointer devices with fast displays. Input, store changes
 * and frameKeepAwake holds wake it immediately, and any change in the scene
 * ends the idle.
 */
function FrameCadence({
  idleSource,
  throttled,
}: {
  /** True while the Scene has nothing forming, playing or waiting to draw. */
  idleSource: { current: (() => boolean) | undefined };
  /** Shared with adaptive resolution, which ignores throttled frames. */
  throttled: { current: boolean };
}) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const [coarsePointer] = useState(
    () => matchMedia("(pointer: coarse)").matches,
  );
  const cadence = useMemo(
    () => ({
      lastActivity: performance.now(),
      stillFrames: 0,
      signature: Number.NaN,
      ticks: 0,
      displayInterval: 1000 / 60,
      lastTick: undefined as number | undefined,
    }),
    [],
  );
  const setThrottled = useCallback(
    (next: boolean) => {
      if (throttled.current === next) return;
      throttled.current = next;
      // A still scene keeps its last shadow map; any change redraws it.
      gl.shadowMap.autoUpdate = !next;
      if (!next) gl.shadowMap.needsUpdate = true;
    },
    [gl, throttled],
  );
  const stride = useCallback(
    () =>
      frameStride(
        cadence.displayInterval,
        throttled.current
          ? IDLE_FRAME_INTERVAL_MS
          : coarsePointer
            ? COARSE_POINTER_FRAME_INTERVAL_MS
            : 0,
      ),
    [cadence, coarsePointer, throttled],
  );
  useEffect(() => {
    const wake = () => {
      cadence.lastActivity = performance.now();
      cadence.stillFrames = 0;
      setThrottled(false);
      // A gated cadence keeps its pace: the rAF tick below renders within
      // `stride` display frames, so input cannot add frames between them.
      if (stride() <= 1) invalidate();
    };
    const unsubscribe = useOrb.subscribe(wake);
    const unsubscribeKeepAwake = frameKeepAwake.subscribe(wake);
    const events = [
      "pointerdown",
      "pointermove",
      "pointerup",
      "wheel",
      "keydown",
      "keyup",
      "resize",
    ] as const;
    for (const type of events)
      window.addEventListener(type, wake, { capture: true, passive: true });
    document.addEventListener("visibilitychange", wake);
    return () => {
      unsubscribe();
      unsubscribeKeepAwake();
      for (const type of events)
        window.removeEventListener(type, wake, { capture: true });
      document.removeEventListener("visibilitychange", wake);
      setThrottled(false);
    };
  }, [cadence, invalidate, setThrottled, stride]);
  // Gated cadences: invalidate every `stride` display frames. The loop then
  // stops after each frame, so this rAF also measures the display rate.
  useEffect(() => {
    let frame = requestAnimationFrame(function tick(now) {
      frame = requestAnimationFrame(tick);
      if (cadence.lastTick !== undefined) {
        const interval = now - cadence.lastTick;
        if (interval > 2 && interval < 100)
          cadence.displayInterval += (interval - cadence.displayInterval) / 10;
      }
      cadence.lastTick = now;
      cadence.ticks += 1;
      const ticks = stride();
      if (ticks <= 1 || cadence.ticks < ticks) return;
      cadence.ticks = 0;
      invalidate();
    });
    return () => cancelAnimationFrame(frame);
  }, [cadence, invalidate, stride]);
  useFrame(({ camera }) => {
    const candidate =
      performance.now() - cadence.lastActivity > FRAME_ACTIVITY_GRACE_MS &&
      parcelTransitionController.snapshot.settled &&
      !frameKeepAwake.held &&
      idleSource.current?.() === true;
    const signature = candidate
      ? sceneMotionSignature(scene, camera)
      : Number.NaN;
    cadence.stillFrames =
      candidate && signature === cadence.signature
        ? cadence.stillFrames + 1
        : 0;
    cadence.signature = signature;
    setThrottled(cadence.stillFrames >= FRAME_IDLE_SETTLE_FRAMES);
    // Every display frame: asking from inside the frame keeps the loop
    // running into the next one without a skipped frame.
    if (stride() <= 1) invalidate();
  });
  return null;
}

type OrbSurfaceMaps = {
  base: string;
  surface: THREE.Texture;
  normal?: THREE.Texture;
  orm?: THREE.Texture;
  emissive?: THREE.Texture;
};

function useOrbSurfaceMaps(base: string | undefined, hasEmissive: boolean) {
  const { gl } = useThree();
  const [ready, setReady] = useState<OrbSurfaceMaps>();
  const rendered = useRef<OrbSurfaceMaps | undefined>(undefined);
  const queued = useRef<OrbSurfaceMaps | undefined>(undefined);
  const owned = useRef(new Set<THREE.Texture>());

  const disposeUnused = useCallback(() => {
    const keep = new Set([
      rendered.current?.surface,
      rendered.current?.normal,
      rendered.current?.orm,
      rendered.current?.emissive,
      queued.current?.surface,
      queued.current?.normal,
      queued.current?.orm,
      queued.current?.emissive,
    ]);
    for (const texture of owned.current) {
      if (keep.has(texture)) continue;
      texture.dispose();
      owned.current.delete(texture);
    }
  }, []);

  useLayoutEffect(() => {
    rendered.current = ready;
    disposeUnused();
  }, [disposeUnused, ready]);

  useLayoutEffect(
    () => () => {
      rendered.current = queued.current = undefined;
      disposeUnused();
    },
    [disposeUnused],
  );

  useEffect(() => {
    if (!base) return;
    let active = true;
    let frame = 0;
    const loader = new THREE.TextureLoader();
    const anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
    const load = async (name: "surface" | "normal" | "orm" | "emissive") => {
      try {
        const texture = await loader.loadAsync(`${base}-${name}.webp`);
        if (!active) {
          texture.dispose();
          return;
        }
        texture.wrapS = THREE.RepeatWrapping;
        texture.anisotropy = anisotropy;
        if (name === "surface" || name === "emissive")
          texture.colorSpace = THREE.SRGBColorSpace;
        texture.needsUpdate = true;
        owned.current.add(texture);
        return texture;
      } catch {
        return undefined;
      }
    };
    void load("surface").then((surface) => {
      if (!active || !surface) return;
      const staged = { base, surface };
      queued.current = staged;
      setReady(staged);
      // Let the base paint before starting high-bandwidth optional detail.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const detailTasks = [
            load("normal"),
            load("orm"),
            hasEmissive ? load("emissive") : undefined,
          ] as const;
          void Promise.all(detailTasks).then(([normal, orm, emissive]) => {
            if (!active) return;
            const detailed = { ...staged, normal, orm, emissive };
            queued.current = detailed;
            setReady(detailed);
          });
        });
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      queued.current = rendered.current;
      disposeUnused();
    };
  }, [base, disposeUnused, gl, hasEmissive]);

  return ready;
}

/**
 * A lost context is an interruption, not an initialization failure. Prevent
 * the default so the browser may restore it, and report both edges; the
 * caller rebuilds the renderer rather than trusting three's partial restore.
 */
function WebGLContextLoss({
  onLost,
  onRestored,
}: {
  onLost: () => void;
  onRestored: () => void;
}) {
  const canvas = useThree((state) => state.gl.domElement);
  useEffect(() => {
    const lost = (event: Event) => {
      event.preventDefault();
      onLost();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [canvas, onLost, onRestored]);
  return null;
}

function setSurfaceOpacity(material: THREE.Material, opacity: number) {
  const blending = opacity < 1;
  if (material.transparent !== blending) {
    material.transparent = blending;
    material.depthWrite = !blending;
    material.needsUpdate = true;
  }
  material.opacity = opacity;
}

/** Render-local camera focus (navigation target or player) and distance. */
type CameraFocus = {
  target: readonly [number, number, number];
  distance: number;
};

function LandingSceneLights({
  progress,
  theme,
  tier,
  workspace,
  focus,
}: {
  progress: React.RefObject<number>;
  theme: LandingOrbTheme;
  tier: LandingOrbTier;
  workspace: ReturnType<typeof getWorldLighting>;
  focus: React.RefObject<CameraFocus | undefined>;
}) {
  const ambient = useRef<THREE.AmbientLight>(null);
  const hemisphere = useRef<THREE.HemisphereLight>(null);
  const key = useRef<THREE.DirectionalLight>(null);
  const getThree = useThree((state) => state.get);
  useEffect(() => {
    // Opt-in browser look probe (scripts/verify-look-metrics.mjs); absent in
    // normal sessions, so nothing is exposed unless a test defines it first.
    // The standalone player build drops it entirely.
    if (
      typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
      ORBSIE_STANDALONE_PLAYER
    )
      return;
    const probe = (
      globalThis as typeof globalThis & {
        __orbsieLookProbe?: { webgl?: unknown };
      }
    ).__orbsieLookProbe;
    if (!probe) return;
    const entry = {
      three: getThree,
      transition: parcelTransitionController,
      key: () => key.current,
      project: () => renderedProject(useOrb.getState()),
      Vector2: THREE.Vector2,
      WebGLRenderTarget: THREE.WebGLRenderTarget,
    };
    probe.webgl = entry;
    return () => {
      if (probe.webgl === entry) delete probe.webgl;
    };
  }, [getThree]);
  const light = useMemo(() => landingOrbLighting(theme.id), [theme.id]);
  const [color, sky, ground] = useMemo(
    () => [
      new THREE.Color(light.keyColor),
      new THREE.Color(light.sky),
      new THREE.Color(landingOrbArt(theme)?.fill ?? "#c9e8e1"),
    ],
    [light, theme],
  );
  // The rendered workspace lights ease toward each new environment instead of
  // popping; reduced motion snaps. The project itself is never rewritten.
  const shown = useMemo(
    () => ({
      target: undefined as typeof workspace | undefined,
      elapsed: Infinity,
      from: new WorkspaceLightState(),
      to: new WorkspaceLightState(),
      current: new WorkspaceLightState(),
    }),
    [],
  );
  const lightDirection = useMemo(
    () =>
      new THREE.Vector3(...WEBGL_LOCAL_KEY_LIGHT_POSITION)
        .normalize()
        .toArray() as [number, number, number],
    [],
  );
  const workspacePosition = useMemo(
    () => new THREE.Vector3(...WEBGL_LOCAL_KEY_LIGHT_POSITION),
    [],
  );
  const [shadowMapSize] = useState(() =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: coarse)").matches
      ? 1024
      : 2048,
  );
  const scene = useThree((state) => state.scene);
  useEffect(() => {
    // The key light aims at its target; keep the target's matrix current.
    const target = key.current?.target;
    if (!target) return;
    scene.add(target);
    return () => {
      scene.remove(target);
    };
  }, [scene]);
  const applied = useRef<
    | {
        blend: number;
        theme: typeof light;
        tier: LandingOrbTier;
        landed: number;
        following: boolean;
      }
    | undefined
  >(undefined);
  const groundBounce = useMemo(() => new THREE.Color(), []);
  const camera = useThree((state) => state.camera);
  const localSun = useMemo(
    () => ({
      up: new THREE.Vector3(),
      tilt: new THREE.Quaternion(),
      direction: new THREE.Vector3(),
      // The tilted direction, rewritten each frame without allocating.
      tuple: [0, 1, 0] as [number, number, number],
    }),
    [],
  );

  useFrame((_, dt) => {
    if (!ambient.current || !hemisphere.current || !key.current) return;
    const mix = THREE.MathUtils.lerp;
    const blend = smoothTransition(progress.current, 0.06, 0.56);
    let changed = false;
    if (shown.target !== workspace) {
      shown.to.set(workspace);
      if (shown.target) {
        shown.from.copy(shown.current);
        shown.elapsed = 0;
      } else shown.current.copy(shown.to);
      shown.target = workspace;
      changed = true;
    }
    if (shown.elapsed < ENVIRONMENT_TWEEN_SECONDS) {
      shown.elapsed += dt;
      const amount = environmentTweenAmount(shown.elapsed, reduced());
      if (amount >= 1) shown.elapsed = Infinity;
      shown.current.lerpStates(shown.from, shown.to, amount);
      changed = true;
    }
    // While editing or playing, the key light and its shadow box follow the
    // render-local focus so every framed object keeps its contact shadow.
    const follow = blend > 0.999 ? focus.current : undefined;
    const current = shown.current;
    // The ground bounce starts in the planet's colour and settles into the
    // project's as the parcel lands, like the terrain itself.
    const landed = landingGroundBlend(progress.current);
    if (
      !changed &&
      !follow &&
      !applied.current?.following &&
      applied.current?.blend === blend &&
      applied.current.landed === landed &&
      applied.current.theme === light &&
      applied.current.tier === tier
    )
      return;
    applied.current = {
      blend,
      landed,
      theme: light,
      tier,
      following: Boolean(follow),
    };
    lerpColorPerceptual(
      groundBounce,
      landingGroundColor(theme),
      current.ground,
      landed,
    );
    ambient.current.intensity = mix(light.ambient, current.ambient, blend);
    hemisphere.current.intensity = mix(
      light.hemisphere,
      current.hemisphere,
      blend,
    );
    // Light colours stay the planet's until the parcel lands; intensities
    // reach the workspace balance earlier, on the same curve as before.
    hemisphere.current.color.copy(sky).lerp(current.sky, landed);
    hemisphere.current.groundColor.copy(ground).lerp(groundBounce, blend);
    key.current.intensity = mix(light.key, current.key, blend);
    key.current.color.copy(color).lerp(current.keyColor, landed);
    key.current.castShadow = tier === "high" || blend >= 0.5;
    const shadow = key.current.shadow;
    shadow.bias = mix(light.shadowBias, 0, blend);
    shadow.radius = mix(light.shadowRadius, current.shadowRadius, blend);
    let extent = mix(light.shadowExtent, 12, blend);
    // DirectionalLightShadow's own depth range outside the follow mode.
    let near = 0.5;
    let far = 500;
    // Planet play turns the camera's up to the ground's normal under the
    // player (elsewhere it is +Y). Keep the sun and sky above that ground, as
    // on a flat world: a world-fixed sun leaves the far side of the planet
    // unlit and the player in the planet's own shadow.
    localSun.up.copy(follow ? camera.up : THREE.Object3D.DEFAULT_UP);
    if (localSun.up.lengthSq() < 1e-6) localSun.up.set(0, 1, 0);
    localSun.up.normalize();
    hemisphere.current.position.copy(localSun.up);
    if (follow) {
      localSun.tilt.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, localSun.up);
      const placement = keyLightFollow(
        follow.target,
        localSun.direction
          .fromArray(lightDirection)
          .applyQuaternion(localSun.tilt)
          .toArray(localSun.tuple),
        follow.distance,
        shadow.mapSize.x,
      );
      key.current.position.set(...placement.position);
      key.current.target.position.set(...placement.target);
      ({ extent, near, far } = placement);
    } else {
      key.current.position
        .set(...light.keyPosition)
        .lerp(workspacePosition, blend);
      key.current.target.position.set(0, 0, 0);
    }
    // The workspace pushes receivers out by whole shadow texels, enough for
    // its PCF radius: fine near the camera, coarse enough for a wide view
    // and a soft shadow's outer taps to stay clean.
    shadow.normalBias = mix(
      light.shadowNormalBias,
      keyShadowNormalBias(extent, shadow.mapSize.x, current.shadowRadius),
      blend,
    );
    key.current.target.updateMatrixWorld();
    updateFormationParticleLight(
      ambient.current,
      hemisphere.current,
      key.current,
      scene.environment ? scene.environmentIntensity : 0,
    );
    if (
      shadow.camera.right !== extent ||
      shadow.camera.near !== near ||
      shadow.camera.far !== far
    ) {
      shadow.camera.left = shadow.camera.bottom = -extent;
      shadow.camera.right = shadow.camera.top = extent;
      shadow.camera.near = near;
      shadow.camera.far = far;
      shadow.camera.updateProjectionMatrix();
    }
  }, -0.3);

  return (
    <>
      <ambientLight ref={ambient} />
      <hemisphereLight ref={hemisphere} />
      <directionalLight
        ref={key}
        castShadow={tier === "high"}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
      />
    </>
  );
}

/** Animatable copy of the workspace light profile. */
class WorkspaceLightState {
  readonly keyColor = new THREE.Color();
  readonly sky = new THREE.Color();
  readonly ground = new THREE.Color();
  ambient = 0;
  hemisphere = 0;
  key = 0;
  shadowRadius = 0;

  set(profile: ReturnType<typeof getWorldLighting>) {
    this.keyColor.set(profile.keyColor);
    this.sky.set(profile.hemisphereSky);
    this.ground.set(profile.hemisphereGround);
    this.ambient = profile.ambient;
    this.hemisphere = profile.hemisphereIntensity;
    this.key = profile.keyIntensity;
    this.shadowRadius = profile.shadowRadius;
  }

  copy(other: WorkspaceLightState) {
    return this.lerpStates(other, other, 0);
  }

  lerpStates(from: WorkspaceLightState, to: WorkspaceLightState, t: number) {
    const mix = THREE.MathUtils.lerp;
    this.keyColor.lerpColors(from.keyColor, to.keyColor, t);
    this.sky.lerpColors(from.sky, to.sky, t);
    this.ground.lerpColors(from.ground, to.ground, t);
    this.ambient = mix(from.ambient, to.ambient, t);
    this.hemisphere = mix(from.hemisphere, to.hemisphere, t);
    this.key = mix(from.key, to.key, t);
    this.shadowRadius = mix(from.shadowRadius, to.shadowRadius, t);
    return this;
  }
}

/**
 * Whether the built globe may stay resident (hidden) in the workspace: on a
 * device that reports at least 4 GB, or, where the browser reports no memory
 * (Safari, Firefox), only on a desktop-class device with a fine pointer.
 * Phones and tablets release it, as WebGL context loss is likeliest there.
 */
function keepLandingPlanetWarm() {
  if (typeof navigator === "undefined") return false;
  const memory = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory;
  if (typeof memory === "number" && Number.isFinite(memory)) return memory >= 4;
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: fine)").matches
  );
}

// The visible globe is the theme art posed by parcelDescentPose for every
// project: group·mesh = Q(progress, roll)·art. Building it in the art's own
// orientation keeps the meshes independent of the project, so a submit never
// rebuilds them. The parcel is the art's front point, where the beacon sits.
const PLANET_ART_FRAME = new THREE.Quaternion();
let parcelBeaconTexture: THREE.Texture | undefined;

function parcelBeaconMap() {
  if (parcelBeaconTexture) return parcelBeaconTexture;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const glow = context.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    glow.addColorStop(0, "rgba(255, 255, 255, 1)");
    glow.addColorStop(0.16, "rgba(255, 255, 255, 0.85)");
    glow.addColorStop(0.42, "rgba(255, 255, 255, 0.22)");
    glow.addColorStop(1, "rgba(255, 255, 255, 0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, size, size);
  }
  parcelBeaconTexture = new THREE.CanvasTexture(canvas);
  parcelBeaconTexture.colorSpace = THREE.SRGBColorSpace;
  return parcelBeaconTexture;
}

function Planet({
  progress,
  pose,
  theme,
  tier,
}: {
  progress: React.RefObject<number>;
  pose: React.RefObject<ParcelDescentPose>;
  theme: LandingOrbTheme;
  tier: LandingOrbTier;
}) {
  const { gl } = useThree();
  const group = useRef<THREE.Group>(null);
  const surface = useRef<THREE.MeshStandardMaterial>(null);
  const cloudsMesh = useRef<THREE.Mesh>(null);
  const cloudsMat = useRef<THREE.MeshStandardMaterial>(null);
  const rings = useRef<THREE.Group>(null);
  const detailOpacity = useRef(1);
  const atmosphere = useRef<THREE.ShaderMaterial>(null);
  const light = useMemo(() => landingOrbLighting(theme.id), [theme.id]);
  const sun = useMemo(
    () => new THREE.Vector3(...light.keyPosition).normalize(),
    [light],
  );
  const ringShadow = useMemo(
    () => (theme.hasRings ? createOrbRingShadow() : undefined),
    [theme.hasRings],
  );
  const beacon = useRef<THREE.Sprite>(null);
  const beaconMaterial = useRef<THREE.SpriteMaterial>(null);
  const beaconMap = useMemo(() => parcelBeaconMap(), []);
  const cloudSpin = useMemo(() => new THREE.Quaternion(), []);
  const cloudAxis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const atmosphereUniforms = useMemo(
    () => ({
      glowColor: { value: new THREE.Color(theme.atmosphere) },
      sunColor: { value: new THREE.Color(light.keyColor) },
      sunDirection: { value: sun },
      visibility: { value: light.atmosphere },
    }),
    [light, sun, theme.atmosphere],
  );
  const ringUniforms = useMemo(
    () =>
      ORB_RING_BANDS.map(([inner, outer, innerHex, outerHex, baseOpacity]) => ({
        innerColor: { value: new THREE.Color(innerHex) },
        outerColor: { value: new THREE.Color(outerHex) },
        innerRadius: { value: inner },
        outerRadius: { value: outer },
        baseOpacity: { value: baseOpacity },
        visibility: { value: 1 },
        sunDirection: { value: sun },
        planetCenter: { value: new THREE.Vector3() },
        planetRadius: { value: ORB_PLANET_RADIUS },
      })),
    [sun],
  );
  const art = landingOrbArt(theme);
  const visualBase = landingOrbVisualBase(theme.id, tier);
  const maps = useOrbSurfaceMaps(visualBase, Boolean(art?.hasEmissive));
  const [lightingReady, setLightingReady] = useState(false);
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setLightingReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const envHandle = useMemo(
    () =>
      lightingReady ? createOrbEnvironmentTexture(gl, art, theme) : undefined,
    [art, gl, lightingReady, theme],
  );
  useEffect(() => () => envHandle?.dispose(), [envHandle]);
  const cloudTexture = useMemo(
    () =>
      lightingReady && art?.clouds
        ? createOrbCloudTexture(theme, art.clouds)
        : undefined,
    [art?.clouds, lightingReady, theme],
  );
  useEffect(() => () => cloudTexture?.dispose(), [cloudTexture]);
  const accent = useMemo(() => {
    if (theme.id === "fern-archipelago")
      return createOrbSurfaceAccent(
        fernBoard.falls[0],
        fernBoard.falls[2],
        0.014,
        "#b7fff6",
        0.44,
        PLANET_ART_FRAME,
      );
    if (theme.id === "neon-circuitry")
      return createOrbSurfaceAccent(
        neonBoard.traces[0][1],
        neonBoard.traces[0][2],
        0.012,
        "#7fffe7",
        0.27,
        PLANET_ART_FRAME,
      );
  }, [theme.id]);

  const mapped = Boolean(visualBase);
  const geometry = useMemo(
    () => landingPlanetGeometry(theme, art, mapped, tier),
    [art, mapped, theme, tier],
  );
  // Frees GPU buffers once nothing draws it; the cached mesh uploads again
  // when reused.
  useEffect(() => retainLandingGeometry(geometry), [geometry]);
  useLayoutEffect(() => {
    const canvas = gl.domElement;
    canvas.dataset.landingOrbTier = tier;
    canvas.dataset.landingOrbSurface =
      maps?.normal || maps?.orm || maps?.emissive
        ? "detail"
        : maps
          ? "base"
          : "procedural";
  }, [gl, maps, tier]);
  useFrame(() => {
    if (!group.current) return;
    const p = progress.current;
    const opacity = landingOrbOpacity(p);
    group.current.visible = opacity > 0 && !parcelDescentProbe()?.hidePlanet;
    if (!group.current.visible) return;

    // Let the smaller silhouettes recede while the planet still hides its
    // back face. The globe then fades through its existing atmospheric rim.
    detailOpacity.current = landingOrbDetailOpacity(p);
    const posed = pose.current;
    if (rings.current) rings.current.visible = detailOpacity.current > 0;
    if (rings.current?.visible) {
      for (let index = 0; index < ringUniforms.length; index++) {
        ringUniforms[index].visibility.value = detailOpacity.current;
        ringUniforms[index].planetCenter.value.set(...posed.planetCenter);
        ringUniforms[index].planetRadius.value = posed.planetRadius;
      }
    }
    if (cloudsMesh.current && art?.clouds) {
      cloudsMesh.current.visible = detailOpacity.current > 0;
      if (cloudsMesh.current.visible) {
        cloudSpin.setFromAxisAngle(
          cloudAxis,
          landingOrbMotion.time * art.clouds.speed,
        );
        cloudsMesh.current.quaternion.copy(cloudSpin);
        if (cloudsMat.current) {
          cloudsMat.current.opacity =
            art.clouds.opacity * detailOpacity.current;
        }
      }
    }
    if (surface.current) setSurfaceOpacity(surface.current, opacity);
    accent?.update(landingOrbMotion.time);
    if (atmosphere.current)
      atmosphere.current.uniforms.visibility.value = opacity * light.atmosphere;
    group.current.quaternion.set(...posed.planetQuaternion);
    group.current.scale.setScalar(posed.planetScale);
    group.current.position.set(...posed.planetCenter);
    if (beacon.current && beaconMaterial.current) {
      beacon.current.visible = posed.beacon > 0;
      beacon.current.position.z = ORB_PLANET_RADIUS * posed.surface * 1.012;
      beaconMaterial.current.opacity = posed.beacon * opacity;
    }
    if (rings.current && ringShadow) {
      rings.current.updateWorldMatrix(true, false);
      ringShadow.update(rings.current.matrixWorld, sun, detailOpacity.current);
    }
  }, -0.25);
  return (
    <group ref={group}>
      <mesh geometry={geometry} receiveShadow renderOrder={-3}>
        <meshStandardMaterial
          key={`${Boolean(maps)}-${Boolean(maps?.normal)}-${Boolean(maps?.orm)}-${Boolean(maps?.emissive)}`}
          ref={surface}
          onUpdate={ringShadow?.apply ?? accent?.apply}
          vertexColors={!maps}
          map={maps?.surface ?? null}
          normalMap={maps?.normal ?? null}
          normalScale={[light.normalScale, light.normalScale]}
          aoMap={maps?.orm ?? null}
          aoMapIntensity={0.78}
          roughnessMap={maps?.orm ?? null}
          metalnessMap={maps?.orm ?? null}
          emissiveMap={maps?.emissive ?? null}
          emissive={maps?.emissive ? "#ffffff" : "#000000"}
          emissiveIntensity={maps?.emissive ? 1.15 : 0}
          roughness={
            light.roughness * (maps?.orm ? 1 : (art?.roughness ?? 0.78))
          }
          metalness={maps?.orm ? 1 : (art?.metalness ?? 0.04)}
          envMap={envHandle?.texture ?? null}
          envMapIntensity={light.environment}
        />
      </mesh>
      {art?.clouds && cloudTexture && (
        <mesh ref={cloudsMesh} scale={art.clouds.scale} renderOrder={-2}>
          <sphereGeometry
            args={
              tier === "compact"
                ? [ORB_PLANET_RADIUS, 48, 32]
                : [ORB_PLANET_RADIUS, 72, 48]
            }
          />
          <meshStandardMaterial
            ref={cloudsMat}
            map={cloudTexture}
            transparent
            opacity={art.clouds.opacity}
            depthWrite={false}
            roughness={0.92}
            metalness={0}
            emissive={
              art.clouds.style === "embers" ? art.clouds.color : "#000000"
            }
            emissiveIntensity={art.clouds.style === "embers" ? 0.85 : 0}
          />
        </mesh>
      )}
      <mesh scale={1.042} renderOrder={-4}>
        <sphereGeometry
          args={
            tier === "compact"
              ? [ORB_PLANET_RADIUS, 48, 32]
              : [ORB_PLANET_RADIUS, 64, 48]
          }
        />
        <shaderMaterial
          transparent
          depthWrite={false}
          side={THREE.BackSide}
          ref={atmosphere}
          uniforms={atmosphereUniforms}
          vertexShader={ORB_ATMOSPHERE_VERTEX_SHADER}
          fragmentShader={ORB_ATMOSPHERE_FRAGMENT_SHADER}
        />
      </mesh>
      {art && (
        <LandingOrbLandmarks
          art={art}
          theme={theme}
          opacity={detailOpacity}
          tier={tier}
          envMap={envHandle?.texture}
          envIntensity={light.environment}
        />
      )}
      {/* The parcel beacon marks the landing site until its seeds take over. */}
      <sprite
        ref={beacon}
        visible={false}
        position={[0, 0, ORB_PLANET_RADIUS * 1.012]}
        scale={0.95}
        renderOrder={-1}
      >
        <spriteMaterial
          ref={beaconMaterial}
          map={beaconMap}
          color={theme.atmosphere}
          blending={THREE.AdditiveBlending}
          transparent
          depthWrite={false}
          opacity={0}
        />
      </sprite>
      {theme.hasRings && (
        <group ref={rings} rotation={[...ORB_RING_ROTATION]}>
          {ORB_RING_BANDS.map(([inner, outer], index) => (
            <mesh key={inner}>
              <ringGeometry
                args={[inner, outer, tier === "compact" ? 80 : 128]}
              />
              <shaderMaterial
                uniforms={ringUniforms[index]}
                vertexShader={ORB_RING_VERTEX_SHADER}
                fragmentShader={ORB_RING_FRAGMENT_SHADER}
                side={THREE.DoubleSide}
                transparent
                forceSinglePass
                depthWrite={false}
              />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
}

interface FormationAppearance {
  readonly geometry: THREE.BufferGeometry;
  readonly texture?: THREE.DataTexture;
  readonly surface?: CatalogSurfaceTextures;
  readonly slotMaterials?: THREE.MeshStandardMaterial[];
  readonly release?: () => void;
  /** The one flat colour the whole body shows, if any (emphasisBodyColor). */
  readonly bodyColor?: string;
}

// Render can be restarted before a layout effect commits. Keep the initial
// props resource-free and allocate per-entity geometry/textures after commit.
const EMPTY_FORMATION_GEOMETRY = (() => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute([], 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
})();
const EMPTY_FORMATION_PARTICLES = (() => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute([], 3));
  geometry.setAttribute("aFrom", new THREE.Float32BufferAttribute([], 3));
  geometry.setAttribute("aFromColor", new THREE.Float32BufferAttribute([], 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
})();

const formationIndexHashes = new WeakMap<ArrayLike<number>, number>();

function formationIndexHash(index: THREE.BufferAttribute): number {
  const values = index.array;
  let hash = formationIndexHashes.get(values);
  if (hash !== undefined) return hash;
  // FNV-1a over the index values, computed once per index array.
  hash = 0x811c9dc5;
  for (let offset = 0; offset < values.length; offset++) {
    hash ^= values[offset];
    hash = Math.imul(hash, 0x01000193);
  }
  formationIndexHashes.set(values, hash);
  return hash;
}

/** Topology match for the vertex-correspondence morph, without copying indices. */
function sameFormationIndex(
  prior: THREE.BufferAttribute,
  next: THREE.BufferAttribute,
): boolean {
  if (prior === next || prior.array === next.array) return true;
  if (
    prior.count !== next.count ||
    prior.array.length !== next.array.length ||
    formationIndexHash(prior) !== formationIndexHash(next)
  )
    return false;
  // Equal hashes are only likely topology matches; confirm in place so a
  // collision can never morph between mismatched vertices.
  const priorValues = prior.array;
  const nextValues = next.array;
  for (let offset = 0; offset < priorValues.length; offset++)
    if (priorValues[offset] !== nextValues[offset]) return false;
  return true;
}

function disposeFormationAppearance(
  appearance: FormationAppearance | undefined,
): void {
  if (!appearance) return;
  appearance.geometry.dispose();
  appearance.texture?.dispose();
  appearance.surface?.normal?.dispose();
  appearance.surface?.packed?.dispose();
  appearance.surface?.emissive?.dispose();
  for (const material of appearance.slotMaterials ?? []) {
    material.map?.dispose();
    material.normalMap?.dispose();
    material.roughnessMap?.dispose(); // Shared by roughness, metalness, and occlusion.
    material.dispose();
  }
  appearance.release?.();
}

function formationSlotMaterials(
  geometry: THREE.BufferGeometry,
  spans: readonly SurfaceMaterialSpan[],
  maps: ReadonlyMap<string, LoadedSurfaceMaps>,
  formationMaterial: THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial[] {
  const materials: THREE.MeshStandardMaterial[] = [];
  const indices = new Map<string | undefined, number>();
  prepareAssignedSurfaceMaterialSpans(geometry, spans);
  const side = catalogAssetMaterialSide(geometry);
  for (const { start, count, surface } of spans) {
    const key = surface && surfaceSamplerKey(surface);
    let index = indices.get(key);
    if (index === undefined) {
      index = materials.length;
      indices.set(key, index);
      const slotMaterial = new THREE.MeshStandardMaterial({
        vertexColors: true,
        side,
      });
      const source = surface && maps.get(surface.id);
      const loaded =
        surface && source && surfaceMapsForAssignment(source, surface);
      if (loaded) slotMaterial.map = createAssetDataTexture(loaded.base);
      applyCatalogSurface(
        slotMaterial,
        loaded && createCatalogSurface(loaded.surface),
      );
      const authored = { value: loaded ? 0 : 1 };
      slotMaterial.onBeforeCompile = (shader, renderer) => {
        formationMaterial.onBeforeCompile(shader, renderer);
        shader.uniforms.uOrbsieSurfaceEnabled = authored;
      };
      slotMaterial.customProgramCacheKey =
        formationMaterial.customProgramCacheKey;
      materials.push(slotMaterial);
    }
    const lastGroup = geometry.groups.at(-1);
    if (
      lastGroup?.materialIndex === index &&
      lastGroup.start + lastGroup.count === start
    )
      lastGroup.count += count;
    else geometry.addGroup(start, count, index);
  }
  return materials;
}

// Seeds read as glowing orbs: a mint fresnel rim on the body plus an additive
// back-face halo shell. Both fade out as the finished shape solidifies.
const SEED_GLOW_COLOR = "#78f5d4";
const SEED_EMISSIVE = new THREE.Color("#5fe8c6");
const SEED_RIM = new THREE.Color("#9af8e0");
/** A formation body's untinted colour multiplier. */
const UNTINTED_BODY = new THREE.Color(1, 1, 1);
const ignoreRaycast = () => {};
/** Linear-light vec3 components of an sRGB hex colour, for shader literals. */
function glslColor(hex: string) {
  const color = new THREE.Color(hex);
  return [color.r, color.g, color.b]
    .map((value) => value.toFixed(4))
    .join(", ");
}
/** The halo quad reaches past the fitted ellipse for its soft outer edge. */
const SELECTION_HALO_REACH = 1.25;
/**
 * A selected shape whose base hovers less than this far above the ground
 * (floating crystals, low platforms) has its halo on the ground below it.
 * Higher bases, such as objects standing on a raised platform, keep the halo
 * at their own base.
 */
const SELECTION_HALO_GROUND_REACH = 1.6;

/**
 * Scene light as seen by formation points, which are unlit PointsMaterials:
 * key (already divided by pi), plus sky and ground fill that fold in the
 * ambient, hemisphere and image-based terms. LandingSceneLights keeps it
 * current; every Formation shares these uniform objects.
 */
const formationParticleLight = {
  uOrbsieKeyDirection: { value: new THREE.Vector3(0, 1, 0) },
  uOrbsieKeyLight: { value: new THREE.Color(0, 0, 0) },
  uOrbsieSkyLight: { value: new THREE.Color(0.32, 0.32, 0.32) },
  uOrbsieGroundLight: { value: new THREE.Color(0.32, 0.32, 0.32) },
};
const formationLightScratch = new THREE.Color();

function updateFormationParticleLight(
  ambient: THREE.AmbientLight,
  hemisphere: THREE.HemisphereLight,
  key: THREE.DirectionalLight,
  environmentIntensity: number,
) {
  const light = formationParticleLight;
  light.uOrbsieKeyDirection.value
    .subVectors(key.position, key.target.position)
    .normalize();
  light.uOrbsieKeyLight.value
    .copy(key.color)
    .multiplyScalar(key.intensity / Math.PI);
  // Image-based diffuse is not divided by pi; the workspace environment map
  // is a sky/ground gradient, so the hemisphere colours approximate it.
  const fill = (target: THREE.Color, color: THREE.Color) =>
    target
      .copy(color)
      .multiplyScalar(
        hemisphere.intensity / Math.PI + environmentIntensity * 0.9,
      )
      .add(
        formationLightScratch
          .copy(ambient.color)
          .multiplyScalar(ambient.intensity / Math.PI),
      );
  fill(light.uOrbsieSkyLight.value, hemisphere.color);
  fill(light.uOrbsieGroundLight.value, hemisphere.groundColor);
}

function createFormationGlowMaterial(
  formation: { value: number },
  strength: { value: number },
  width: { value: number },
) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFormation: formation,
      uGlow: strength,
      uGlowWidth: width,
      uGlowColor: { value: new THREE.Color(SEED_GLOW_COLOR) },
    },
    vertexShader: `attribute vec3 aFrom;
uniform float uFormation;
uniform float uGlowWidth;
varying float vFacing;
void main() {
  vec3 shellNormal = dot(normal, normal) > 0.0 ? normalize(normal) : vec3(0.0);
  vec3 transformed = mix(aFrom, position, smoothstep(0.0, 1.0, uFormation)) + shellNormal * uGlowWidth;
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vec3 viewNormal = normalMatrix * shellNormal;
  vFacing = dot(viewNormal, viewNormal) > 0.0
    ? clamp(-dot(normalize(viewNormal), normalize(-mvPosition.xyz)), 0.0, 1.0)
    : 0.0;
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: `uniform float uGlow;
uniform vec3 uGlowColor;
varying float vFacing;
void main() {
  float halo = pow(vFacing, 1.4) * uGlow;
  gl_FragColor = vec4(uGlowColor * halo, halo);
}`,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

// Written straight to the output without colour-space conversion, so the hex
// is the on-screen colour.
const SELECTION_OUTLINE_COLOR = "#e27208";
const SELECTION_HALO_COLOR = "#ffbe41";

/**
 * Selection outline: the shape pushed outward on screen, away from its
 * projected centre, by a constant number of CSS pixels. Screen-space growth
 * keeps the line unbroken on flat-shaded boxes and crystals, whose split
 * face normals would crack a normal-offset hull at every corner. It is drawn
 * just after the scene's other opaque objects and just before the selected
 * shape, without writing depth and pulled toward the camera by the ground's
 * depth change across the line at the shallowest camera pitch (24 degrees,
 * about 2.5 line widths), so it wins against the ground touching the shape
 * (a slab's whole rim stays visible) while the shape itself and real
 * occluders still cover it.
 */
function createSelectionOutlineMaterial(formation: { value: number }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFormation: formation,
      uOutlineWidth: { value: 3 },
      uOutlineViewport: { value: new THREE.Vector2(1, 1) },
      uOutlineCentre: { value: new THREE.Vector3() },
      uOutlineColor: {
        value: new THREE.Color().setStyle(
          SELECTION_OUTLINE_COLOR,
          THREE.LinearSRGBColorSpace,
        ),
      },
    },
    vertexShader: `attribute vec3 aFrom;
uniform float uFormation;
uniform float uOutlineWidth;
uniform vec2 uOutlineViewport;
uniform vec3 uOutlineCentre;
void main() {
  vec3 base = mix(aFrom, position, smoothstep(0.0, 1.0, uFormation));
  // World size of one CSS pixel per metre of depth.
  float pixel = 2.0 / (projectionMatrix[1][1] * uOutlineViewport.y);
  vec4 view = modelViewMatrix * vec4(base, 1.0);
  view.xyz *= 1.0 - 2.5 * uOutlineWidth * pixel;
  vec4 clip = projectionMatrix * view;
  vec4 centre = projectionMatrix * modelViewMatrix * vec4(uOutlineCentre, 1.0);
  if (clip.w > 0.0 && centre.w > 0.0) {
    vec2 away = (clip.xy / clip.w - centre.xy / centre.w) * uOutlineViewport;
    float reach = length(away);
    if (reach > 1e-5)
      clip.xy += away / reach * (2.0 * uOutlineWidth / uOutlineViewport) * clip.w;
  }
  gl_Position = clip;
}`,
    fragmentShader: `uniform vec3 uOutlineColor;
void main() {
  gl_FragColor = vec4(uOutlineColor, 1.0);
}`,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });
}

let selectionHaloResources:
  { geometry: THREE.PlaneGeometry; material: THREE.ShaderMaterial } | undefined;
/** One shared ground halo; each selection sizes it from its own bounds. */
function selectionHalo() {
  selectionHaloResources ??= {
    geometry: new THREE.PlaneGeometry(2, 2),
    material: new THREE.ShaderMaterial({
      uniforms: {
        uColor: {
          value: new THREE.Color().setStyle(
            SELECTION_HALO_COLOR,
            THREE.LinearSRGBColorSpace,
          ),
        },
      },
      vertexShader: `varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
      fragmentShader: `uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * ${SELECTION_HALO_REACH.toFixed(2)};
  float r = length(p);
  float ring = smoothstep(0.86, 0.94, r) * (1.0 - smoothstep(1.0, 1.05, r));
  float fill = (1.0 - smoothstep(0.15, 1.0, r)) * 0.2;
  float edge = smoothstep(1.03, 1.07, r) * (1.0 - smoothstep(1.1, 1.2, r));
  float alpha = max(max(ring, fill), edge * 0.45);
  vec3 color = edge > ring && edge * 0.45 > fill ? vec3(0.08, 0.2, 0.16) : uColor;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(color, alpha);
}`,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  };
  return selectionHaloResources;
}

let groundMarkQuad: THREE.PlaneGeometry | undefined;
/** The unit quad every ground mark scales to its own footprint. */
function groundMarkGeometry() {
  groundMarkQuad ??= new THREE.PlaneGeometry(2, 2);
  return groundMarkQuad;
}

/**
 * A shape's mark on the ground: a soft contact shadow (ambient occlusion
 * under upright shapes, a deeper pool under seeds so they read on pale
 * planets) and, for collectibles and goals, a glowing ring in their own hue.
 * Written straight to the output like the selection halo: rgb adds the
 * ring's light and alpha darkens the ground, while the canvas alpha is kept,
 * so a mark never shows through a terrain that is still fading in.
 */
function createGroundMarkMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uShade: { value: 0 },
      uCore: { value: 0.2 },
      uRing: { value: 0.5 },
      uGlow: { value: 0 },
      uGlowColor: { value: new THREE.Color() },
    },
    vertexShader: `varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `uniform float uShade;
uniform float uCore;
uniform float uRing;
uniform float uGlow;
uniform vec3 uGlowColor;
varying vec2 vUv;
void main() {
  float r = length(vUv * 2.0 - 1.0);
  if (r > 1.0) discard;
  // Flat under the shape, gone at the quad's edge.
  float falloff = 1.0 - smoothstep(uCore, 1.0, r);
  float shade = uShade * falloff * falloff;
  // A ring just outside the footprint, with a faint fill inside it.
  float ring = smoothstep(uRing - 0.18, uRing, r) * (1.0 - smoothstep(uRing, uRing + 0.14, r));
  float glow = uGlow * (ring + 0.16 * (1.0 - smoothstep(0.0, uRing, r)));
  gl_FragColor = vec4(uGlowColor * glow, shade);
}`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
}

/** Ground marks rest on the terrain this far up, like the selection halo. */
const GROUND_MARK_LIFT = 0.02;
/**
 * Lightness (sRGB luma) of the colour each scene's terrain shows this frame,
 * written by the terrain before shapes draw, so seeds glow brighter and pool
 * deeper on pale ground. A scene with no terrain has none.
 */
const terrainLightness = new WeakMap<THREE.Scene, number>();
const terrainLightnessRgb = { r: 0, g: 0, b: 0 };
/**
 * A pose's world scale along one local axis: the length of the matrix
 * column for hierarchical poses, else the object's own scale.
 */
function poseAxisScale(
  hierarchical: boolean,
  pose: readonly number[],
  column: number,
  scale: number,
) {
  return Math.max(
    hierarchical
      ? Math.hypot(pose[column], pose[column + 1], pose[column + 2])
      : Math.abs(scale),
    1e-3,
  );
}
/** World margin around a footprint before the mark's reach is applied. */
const GROUND_MARK_MARGIN = 0.12;

interface FormationResource {
  readonly appearance: FormationAppearance;
  readonly particleGeometry: THREE.BufferGeometry;
  readonly recipeIdentity: string | undefined;
  /**
   * The shared procedural build and particle budget an unmapped procedural
   * shape was instantiated from, so a recolor can rewrite it in place.
   */
  readonly procedural?: FormationRecolorBuild;
  /** Its hold on the buffers it draws, which a recolored successor shares. */
  readonly buffers: FormationSharedBuffers;
  /** Set once released. */
  disposed: boolean;
}

const EMPTY_FORMATION_RESOURCE: FormationResource = {
  appearance: { geometry: EMPTY_FORMATION_GEOMETRY },
  particleGeometry: EMPTY_FORMATION_PARTICLES,
  recipeIdentity: undefined,
  buffers: holdFormationBuffers(),
  disposed: false,
};

type FormationReviewSnapshot = {
  ready: boolean;
  pending: boolean;
  failed: boolean;
  renderedRevision: number;
  error?: string;
};

type FormationReviewState = () => FormationReviewSnapshot;

function disposeFormationResource(resource: FormationResource): void {
  if (resource.disposed || resource === EMPTY_FORMATION_RESOURCE) return;
  resource.disposed = true;
  // A recolored predecessor or successor may still draw these buffers.
  if (!releaseFormationBuffers(resource.buffers)) return;
  disposeFormationAppearance(resource.appearance);
  resource.particleGeometry.dispose();
}

/** Uniform objects a formation's solid material shares with its component. */
type FormationMaterialUniforms = {
  formation: { value: number };
  gameTint: { value: THREE.Color };
  gameTintEnabled: { value: number };
  authoredSurface: { value: number };
  /** Fresnel rim for glowing seeds: rgb is the rim light, w its falloff. */
  rim: { value: THREE.Vector4 };
};

/** A formation's solid material; the shader warm-up compiles the same one. */
function createFormationMaterial(uniforms: FormationMaterialUniforms) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.02,
    envMapIntensity: 0.9,
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uFormation = uniforms.formation;
    shader.uniforms.uGameTint = uniforms.gameTint;
    shader.uniforms.uGameTintEnabled = uniforms.gameTintEnabled;
    shader.uniforms.uOrbsieSurfaceEnabled = uniforms.authoredSurface;
    shader.uniforms.uOrbsieRim = uniforms.rim;
    shader.fragmentShader =
      "uniform vec3 uGameTint; uniform float uGameTintEnabled; uniform float uOrbsieSurfaceEnabled; uniform vec4 uOrbsieRim; varying vec2 vOrbsieSurface;\n" +
      shader.fragmentShader;
    if (shader.fragmentShader.includes("#include <lights_fragment_begin>"))
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        "outgoingLight += uOrbsieRim.rgb * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), uOrbsieRim.w);\n#include <opaque_fragment>",
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
if (uGameTintEnabled > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, uGameTint, ${MATERIAL_ROLE_BLEND});
else if (uGameTintEnabled > 0.5) diffuseColor.rgb = uGameTint;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <metalnessmap_fragment>",
      "#include <metalnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, vOrbsieSurface.x, uOrbsieSurfaceEnabled);\nmetalnessFactor = mix(metalnessFactor, vOrbsieSurface.y, uOrbsieSurfaceEnabled);",
    );
    shader.vertexShader =
      `attribute vec3 aFrom; attribute vec3 aFromColor; attribute vec2 ${GENERATED_SURFACE_ATTRIBUTE}; varying vec2 vOrbsieSurface; uniform float uFormation;\n` +
      shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <color_vertex>",
      "#include <color_vertex>\n#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)\nvColor.rgb = mix(aFromColor, color.rgb, smoothstep(0.0,1.0,uFormation));\n#endif",
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `vOrbsieSurface = ${GENERATED_SURFACE_ATTRIBUTE};\nvec3 transformed=mix(aFrom,position,smoothstep(0.0,1.0,uFormation));`,
    );
  };
  m.customProgramCacheKey = () => "orbsie-formation-v7";
  return m;
}

/** A formation's seed points, lit like the solid they become. */
function createFormationParticleMaterial(
  material: THREE.MeshStandardMaterial,
  particleGlow: { value: number },
) {
  const points = new THREE.PointsMaterial({
    vertexColors: true,
    size: 0.12,
    sizeAttenuation: true,
  });
  points.onBeforeCompile = (shader, renderer) => {
    material.onBeforeCompile(shader, renderer);
    Object.assign(shader.uniforms, formationParticleLight, {
      uOrbsieParticleGlow: particleGlow,
    });
    // Light each point like the solid it becomes (lambert key plus
    // hemisphere fill), then add the seed glow on top.
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vOrbsieNormal;",
      )
      .replace(
        "#include <project_vertex>",
        "vOrbsieNormal = normalize(mat3(modelMatrix) * normal);\n#include <project_vertex>",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec3 uOrbsieKeyDirection;
uniform vec3 uOrbsieKeyLight;
uniform vec3 uOrbsieSkyLight;
uniform vec3 uOrbsieGroundLight;
uniform float uOrbsieParticleGlow;
varying vec3 vOrbsieNormal;`,
      )
      .replace(
        "#include <clipping_planes_fragment>",
        "#include <clipping_planes_fragment>\nfloat orbsiePointRadius = distance(gl_PointCoord, vec2(0.5)) * 2.0;\nif (orbsiePointRadius > 1.0) discard;",
      )
      .replace(
        "#include <opaque_fragment>",
        `{
  vec3 n = normalize(vOrbsieNormal);
  vec3 irradiance = uOrbsieKeyLight * max(dot(n, uOrbsieKeyDirection), 0.0)
    + mix(uOrbsieGroundLight, uOrbsieSkyLight, n.y * 0.5 + 0.5);
  outgoingLight = outgoingLight * irradiance
    + vec3(${glslColor(SEED_GLOW_COLOR)}) * uOrbsieParticleGlow * (1.15 - 0.5 * orbsiePointRadius * orbsiePointRadius);
}
#include <opaque_fragment>`,
      );
  };
  points.customProgramCacheKey = () => "orbsie-formation-particles-v4";
  return points;
}

/** The workspace material factories the shader warm-up compiles. */
export const SHADER_WARMUP_MATERIALS: ShaderWarmupMaterials = {
  formation: () =>
    createFormationMaterial({
      formation: { value: 0 },
      gameTint: { value: new THREE.Color() },
      gameTintEnabled: { value: 0 },
      authoredSurface: { value: 0 },
      rim: { value: new THREE.Vector4() },
    }),
  formationParticles: (formation) =>
    createFormationParticleMaterial(formation, { value: 0 }),
  formationGlow: () =>
    createFormationGlowMaterial({ value: 0 }, { value: 0 }, { value: 0 }),
  selectionOutline: () => createSelectionOutlineMaterial({ value: 0 }),
  selectionHalo: () => selectionHalo().material.clone(),
  groundMark: createGroundMarkMaterial,
  portal: createPortalSwirlMaterial,
  avatar: () => createAvatarMaterial(),
  avatarDepth: () => createAvatarDepthMaterial(),
  portalGate: (map) => createPortalGateMaterials({ lock: map, mote: map }),
};

function Formation({
  entity,
  paletteColor,
  visible,
  gameplayVisibility,
  catalogReflectionIntensity,
  attachmentParent,
  expectedWorkspaceRenderFrame,
  completionRecords,
  recipeIdentity,
  displayedGameplayRecipes,
  onFormationComplete,
  catalogInstances,
  session,
  currentRevision,
  onReviewState,
  consumeNavigationClick,
  emphasis,
}: {
  entity: Entity;
  paletteColor?: string;
  visible: boolean;
  gameplayVisibility: GameplayRenderVisibility;
  catalogReflectionIntensity: number;
  attachmentParent: boolean;
  expectedWorkspaceRenderFrame: WorkspaceRenderFrameRef;
  completionRecords: FormationCompletionRecords;
  recipeIdentity: string;
  displayedGameplayRecipes: DisplayedGameplayRecipeRegistry;
  onFormationComplete: () => void;
  catalogInstances?: CatalogInstanceRegistry;
  session: GameSession;
  /**
   * The scene's committed revision. A formation re-renders only when its own
   * inputs change, and what it shows is then current at every revision.
   */
  currentRevision: () => number;
  onReviewState?: (id: string, state: FormationReviewState | undefined) => void;
  consumeNavigationClick: (pointerId?: number) => boolean;
  /** A collectible or goal: it glints and has a glow ring (renderer only). */
  emphasis?: WorldEmphasis;
}) {
  const mesh = useRef<THREE.Mesh>(null);
  const particles = useRef<THREE.Points>(null);
  const group = useRef<THREE.Group>(null);
  const previous = useRef<THREE.BufferGeometry>(undefined);
  const previousParticles = useRef<THREE.BufferGeometry>(undefined);
  // Release for the decoded asset lease behind the last committed appearance.
  const retainedAppearance = useRef<(() => void) | undefined>(undefined);
  const displayedSurface = useRef<
    THREE.DataTexture | THREE.MeshStandardMaterial[] | undefined
  >(undefined);
  const progress = useRef({ value: 0 });
  // The latest scene revision at which review saw this shape on screen.
  const shownRevision = useRef(-1);
  const reviewComplete = useRef(false);
  const navigationHitData = useMemo(
    () => ({ orbsieNavigationHit: true, orbsieEntityId: entity.id }),
    [entity.id],
  );
  const gameTint = useMemo(() => ({ value: new THREE.Color() }), []);
  const gameTintEnabled = useRef({ value: 0 });
  const authoredSurface = useRef({ value: 0 });
  // Fresnel rim for glowing seeds (lit meshes only):
  // rgb is the rim light, w its falloff exponent.
  const rim = useMemo(() => ({ value: new THREE.Vector4(0, 0, 0, 2.6) }), []);
  const material = useMemo(
    () =>
      createFormationMaterial({
        formation: progress.current,
        gameTint,
        gameTintEnabled: gameTintEnabled.current,
        authoredSurface: authoredSurface.current,
        rim,
      }),
    [gameTint, rim],
  );
  const gameplayCulled = useRef(false);
  const target = useMemo(() => new THREE.Vector3(), []);
  const targetScale = useMemo(() => new THREE.Vector3(), []);
  const gameplayBoundsScratch = useMemo(() => new THREE.Box3(), []);
  const authoringVisibility = useMemo<GameplayRenderVisibility>(
    () => ({
      frustum: new THREE.Frustum(),
      projectionView: new THREE.Matrix4(),
      ready: false,
    }),
    [],
  );
  const authoringBoundsScratch = useMemo(() => new THREE.Box3(), []);
  const projectId = useOrb((s) => renderedProject(s).id);
  const mainCamera = useThree((state) => state.camera);
  const phase = useOrb((state) => state.phase);
  const selected = useOrb((s) => s.selected === entity.id);
  const collected = useOrb((s) => s.score.includes(entity.id));
  const playing = useOrb((s) => s.playing);
  const [bloom, setBloom] = useState(false);
  // Re-renders this formation when it finishes a shape, so it sees that
  // completion (Scene's own re-render skips unchanged formations).
  const [, refreshCompletion] = useReducer((count: number) => count + 1, 0);
  const assetRecipe =
    entity.geometry?.kind === "asset" || entity.geometry?.kind === "generated"
      ? entity.geometry
      : undefined;
  const catalog = useAssetGeometry(
    assetRecipe?.kind === "asset" && isAssetId(assetRecipe.assetId)
      ? assetRecipe.assetId
      : undefined,
    assetRecipe?.kind === "asset" ? assetRecipe.animationClip : undefined,
    assetRecipe?.kind === "asset" ? assetRecipe.partEdits : undefined,
    assetRecipe?.kind === "asset" && assetRecipe.partEdits?.length
      ? assetRecipe.tint
      : undefined,
  );
  const articulation = catalog?.articulation;
  const catalogId =
    assetRecipe?.kind === "asset" ? assetRecipe.assetId : undefined;
  useLayoutEffect(() => {
    if (articulation && catalogId)
      return session.registerCatalogRig(entity.id, catalogId, articulation);
  }, [articulation, catalogId, entity.id, session]);
  const generated = useGeneratedGeometry(
    assetRecipe?.kind === "generated" ? assetRecipe.model?.sha256 : undefined,
  );
  const {
    wholeSurface,
    spans: slotSpans,
    maps: loadedSurfaceMaps,
    pending: pendingSurface,
    error: surfaceError,
  } = useEntitySurfaceMaterials(
    generated?.geometry,
    assetRecipe?.kind === "asset" ? undefined : entity.surface,
    assetRecipe?.kind === "generated" ? entity.surfaceSlots : undefined,
  );
  const wholeMaps = wholeSurface && loadedSurfaceMaps?.get(wholeSurface.id);
  const asset = assetRecipe?.kind === "generated" ? generated : catalog;
  const assetTexture =
    assetRecipe?.kind === "asset" ? catalog?.texture : undefined;
  const assetSurface =
    assetRecipe?.kind === "asset" ? catalog?.surface : undefined;
  const retainAssetAppearance =
    assetRecipe?.kind === "asset" ? catalog?.retain : undefined;
  const pendingAsset = Boolean(
    (assetRecipe && !asset?.geometry) || pendingSurface,
  );
  const appearanceError = asset?.error ?? surfaceError;
  const failedAsset =
    typeof appearanceError === "string" && appearanceError.length > 0;
  useEffect(() => {
    if (appearanceError)
      useOrb.getState().set({ error: `${entity.label}: ${appearanceError}` });
  }, [appearanceError, entity.label]);
  const [resource, setResource] = useState<FormationResource>(
    () => EMPTY_FORMATION_RESOURCE,
  );
  const resourceMatchesRecipe = formationResourceMatchesRecipe(
    resource.recipeIdentity,
    recipeIdentity,
  );
  // Glow, collectible tint and ground emphasis follow the shape on screen,
  // not the record: a ready shape still in the formation queue looks a seed.
  const shapeSettled = formationShapeSettled(
    entity.stage,
    resourceMatchesRecipe,
    failedAsset,
  );
  const hydrateComplete = formationCanHydrateComplete(
    completionRecords,
    projectId,
    entity.id,
    recipeIdentity,
    resource.recipeIdentity,
    entity.stage,
    pendingAsset,
    failedAsset,
  );
  const activeResource = useRef(resource);
  const mountedResource = useRef(false);
  // Particle budgets follow the entity's size when a new shape is prepared;
  // a later resize alone only changes the point diameter.
  const latestScale = useRef(entity.scale);
  useLayoutEffect(() => {
    latestScale.current = entity.scale;
  }, [entity.scale]);
  // Shape preparation follows the recipe identity, not object identity: a
  // reloaded, re-validated or restored world hands over equal recipes in new
  // objects, and those must not rebuild what is on screen.
  const latestEntity = useRef(entity);
  useLayoutEffect(() => {
    latestEntity.current = entity;
  }, [entity]);
  const allocations = useRef<
    Set<{
      resource: FormationResource;
      cancelled: boolean;
      committed: boolean;
    }>
  >(new Set());
  // A finished shape being restored shows at once, without a morph.
  const restoresComplete = useRef(hydrateComplete);
  useLayoutEffect(() => {
    restoresComplete.current = hydrateComplete;
  }, [hydrateComplete]);
  useLayoutEffect(() => {
    // The rendered entity's recipe, which recipeIdentity identifies.
    const entity = latestEntity.current;
    const assetRecipe =
      entity.geometry?.kind === "asset" || entity.geometry?.kind === "generated"
        ? entity.geometry
        : undefined;
    if (assetRecipe && !asset?.geometry) return;
    if (pendingSurface && activeResource.current !== EMPTY_FORMATION_RESOURCE)
      return;
    for (const allocation of allocations.current) {
      if (allocation.committed) continue;
      allocation.cancelled = true;
      allocations.current.delete(allocation);
      disposeFormationResource(allocation.resource);
    }
    let prepared:
      | { resource: FormationResource; cancelled: boolean; committed: boolean }
      | undefined;
    const prepare = () => {
      let source: THREE.BufferGeometry;
      let sourceTexture: THREE.DataTexture | undefined;
      let sourceSurface: CatalogSurfaceTextures | undefined;
      let proceduralParticles: THREE.BufferGeometry | undefined;
      // What the body's vertex colours are: a tint over every vertex, or the
      // procedural parts' own colours (a model's are its own).
      let bodyTint: string | undefined;
      let bodySlots:
        readonly { readonly color: string | undefined }[] | undefined;
      let procedural: FormationResource["procedural"];
      if (assetRecipe && asset?.geometry) {
        source = cloneOwnedGeometry(asset.geometry);
        if (!assetRecipe.tint && assetTexture)
          sourceTexture = shareAssetDataTexture(assetTexture);
        if (assetSurface) sourceSurface = createCatalogSurface(assetSurface);
      } else {
        // Identical recipes share one immutable build and particle sample. A
        // recolor only rewrites this owned copy's colors.
        const recipe = assetRecipe ? undefined : entity.geometry;
        const shared = proceduralGeometrySource(recipe);
        const appearance = proceduralAppearance(recipe, entity.color);
        source = instantiateProceduralGeometry(shared, appearance);
        source.userData.formationArea = shared.area;
        bodyTint = appearance.tint;
        bodySlots = shared.slots;
        if (!(wholeMaps && wholeSurface)) {
          const maxPoints = formationPointBudget(
            formationWorldArea(shared.area, latestScale.current),
          );
          proceduralParticles = instantiateProceduralParticles(
            shared,
            appearance,
            maxPoints,
          );
          procedural = { source: new WeakRef(shared), maxPoints };
        }
      }
      const wholeSurfaced = Boolean(wholeMaps && wholeSurface);
      if (wholeMaps && wholeSurface) {
        source = prepareAssignedSurfaceMaterialGeometry(source, wholeSurface);
        // A recolour takes the surface's hue, not a multiply into its map.
        const loaded = surfaceMapsForAssignment(
          tintSurfaceMaps(wholeMaps, wholeSurfaceTint(entity.geometry)),
          wholeSurface,
        );
        sourceTexture = createAssetDataTexture(loaded.base);
        sourceSurface = createCatalogSurface(loaded.surface);
      }
      if (
        assetRecipe?.tint &&
        asset?.geometry &&
        !catalog?.partsApplied &&
        !wholeSurfaced
      ) {
        const tint = new THREE.Color(assetRecipe.tint);
        const colors = source.getAttribute("color");
        if (colors) {
          for (let i = 0; i < colors.count; i++)
            colors.setXYZ(i, tint.r, tint.g, tint.b);
          colors.needsUpdate = true;
          bodyTint = assetRecipe.tint;
        }
        const sampledColors = source.getAttribute("formationColor");
        if (sampledColors) {
          for (let i = 0; i < sampledColors.count; i++)
            sampledColors.setXYZ(i, tint.r, tint.g, tint.b);
          sampledColors.needsUpdate = true;
        }
      }
      if (
        entity.geometry &&
        entity.geometry.kind !== "asset" &&
        entity.geometry.kind !== "generated"
      ) {
        source.computeBoundingBox();
        const box = source.boundingBox;
        if (box)
          registerContactBounds(entity.geometry, {
            min: box.min.toArray(),
            max: box.max.toArray(),
          });
      }
      const slotMaterials =
        slotSpans && loadedSurfaceMaps
          ? formationSlotMaterials(
              source,
              slotSpans,
              loadedSurfaceMaps,
              material,
            )
          : undefined;
      const nextAppearance = {
        geometry: source,
        texture: sourceTexture,
        surface: sourceSurface,
        slotMaterials,
        bodyColor: emphasisBodyColor({
          color: entity.color,
          tint: bodyTint,
          slots: bodySlots,
          mapped: Boolean(sourceTexture || sourceSurface || slotMaterials),
        }),
      } satisfies FormationAppearance;
      let nextParticles: THREE.BufferGeometry;
      try {
        const area =
          typeof source.userData.formationArea === "number"
            ? source.userData.formationArea
            : formationSurfaceArea(source);
        nextParticles =
          proceduralParticles ??
          formationParticles(
            source,
            formationPointBudget(formationWorldArea(area, latestScale.current)),
          );
        nextParticles.userData.formationArea = area;
      } catch (error) {
        disposeFormationAppearance(nextAppearance);
        throw error;
      }
      const nextResource: FormationResource = {
        appearance: nextAppearance,
        particleGeometry: nextParticles,
        recipeIdentity: pendingSurface ? undefined : recipeIdentity,
        ...(procedural &&
          !pendingSurface &&
          !slotMaterials &&
          !sourceTexture &&
          !sourceSurface && { procedural }),
        buffers: holdFormationBuffers(),
        disposed: false,
      };
      const allocation = {
        resource: nextResource,
        cancelled: false,
        committed: false,
      };
      prepared = allocation;
      allocations.current.add(allocation);
      setResource((current) => (allocation.cancelled ? current : nextResource));
    };
    // A new colour for the procedural shape on screen is written into that
    // shape in place, and its morph restarts from what is drawn, exactly as
    // a rebuilt copy would morph from it: nothing is built or sampled, so
    // recoloring or undoing a recolor of every object stays one cheap commit.
    const recolorInPlace = () => {
      const displayed = activeResource.current;
      const source = formationRecolorSource(displayed, {
        geometry: entity.geometry,
        scale: latestScale.current,
        surfaced: Boolean(wholeSurface || slotSpans || pendingSurface),
      });
      if (!source || !displayed.procedural) return false;
      const build = displayed.procedural;
      const appearance = proceduralAppearance(entity.geometry, entity.color);
      const shape = displayed.appearance.geometry;
      const points = displayed.particleGeometry;
      if (
        !recolorProceduralInstance(
          { geometry: shape, particles: points },
          source,
          appearance,
          build.maxPoints,
          () => {
            // What the displayed-shape restart below does for a successor.
            const drawn = progress.current.value;
            restartFormationInPlace(points, drawn);
            restartFormationInPlace(shape, drawn);
            const bridge = Boolean(shape.userData.particleBridge) && drawn < 1;
            shape.userData.particleBridge = bridge;
            points.userData.particleBridge = bridge;
            progress.current.value = 0;
            if (mesh.current) mesh.current.visible = !bridge;
            if (particles.current) particles.current.visible = bridge;
          },
        )
      )
        return false;
      // Every new colour is the template's or a palette colour, which is
      // always finite: when the template's are too, the next restart need
      // not scan them.
      if (
        source.slots.length > 0 &&
        formationAttributeFinite(source.geometry.getAttribute("color"))
      )
        for (const colored of [shape, points])
          noteFormationAttributeFinite(colored.getAttribute("color"));
      // The successor draws the same buffers and holds them too, so either
      // can be released first (see FormationSharedBuffers). It is committed
      // and cleaned up like a prepared shape.
      const successor: FormationResource = {
        appearance: {
          ...displayed.appearance,
          bodyColor: emphasisBodyColor({
            color: entity.color,
            tint: appearance.tint,
            slots: source.slots,
            mapped: false,
          }),
        },
        particleGeometry: points,
        recipeIdentity,
        procedural: build,
        buffers: holdFormationBuffers(displayed.buffers),
        disposed: false,
      };
      const allocation = {
        resource: successor,
        cancelled: false,
        committed: false,
      };
      prepared = allocation;
      allocations.current.add(allocation);
      setResource((current) => (allocation.cancelled ? current : successor));
      return true;
    };
    // The first shape and a restored finished one are prepared now, so they
    // draw in their first frame (proxy handoffs rely on that). A shape that
    // replaces one on screen is prepared in the formation queue, outside the
    // commit that applied its record: building a new recipe and sampling its
    // seed particles can take tens of milliseconds on a phone, and a burst of
    // records replaces many shapes at once. The displayed shape keeps forming
    // meanwhile, then morphs into its successor as before. The queue commits
    // `finish`'s shape before its drain ends, so no later record can
    // supersede (and dispose) it before React shows it.
    let cancel: (() => void) | undefined;
    if (
      activeResource.current === EMPTY_FORMATION_RESOURCE ||
      restoresComplete.current
    )
      prepare();
    else if (!recolorInPlace()) {
      const finish: FormationPreparationStep = () => {
        try {
          prepare();
        } catch (error) {
          // Fail in render, like a failure inside this effect.
          setResource(() => {
            throw error;
          });
        }
      };
      const recipe = assetRecipe ? undefined : entity.geometry;
      const sampled = !(wholeMaps && wholeSurface);
      cancel = formationPreparation.enqueue(
        assetRecipe
          ? finish
          : () => {
              // Build the shared shape, sample its particles, then make this
              // formation's copies: one budgeted step each. A failure is
              // reported by `finish`, which repeats the failing step.
              let shared: ReturnType<typeof proceduralGeometrySource>;
              try {
                shared = proceduralGeometrySource(recipe);
              } catch {
                return finish;
              }
              if (!sampled) return finish;
              return () => {
                try {
                  prepareProceduralParticles(
                    shared,
                    formationPointBudget(
                      formationWorldArea(shared.area, latestScale.current),
                    ),
                  );
                } catch {
                  // `finish` samples again and reports the failure.
                }
                return finish;
              };
            },
      );
    }
    return () => {
      cancel?.();
      if (!prepared) return;
      prepared.cancelled = true;
      allocations.current.delete(prepared);
      if (!prepared.committed) disposeFormationResource(prepared.resource);
    };
  }, [
    recipeIdentity,
    asset?.geometry,
    assetTexture,
    assetSurface,
    catalog?.partsApplied,
    pendingSurface,
    slotSpans,
    loadedSurfaceMaps,
    wholeMaps,
    material,
    wholeSurface,
  ]);
  const appearance = resource.appearance;
  const particleGeometry = resource.particleGeometry;
  const geometry = appearance.geometry;
  const texture = appearance.texture;
  const surface = appearance.surface;
  const slotMaterials = appearance.slotMaterials;
  const materialSide = catalogAssetMaterialSide(geometry);
  const detailFamily =
    assetRecipe?.kind === "asset" &&
    !assetRecipe.tint &&
    isAssetId(assetRecipe.assetId)
      ? requirePlaybackAsset(assetRecipe.assetId).detailFamily
      : undefined;
  const detailUpgrade = useMemo(
    () => detailFamily && new CatalogDetailUpgrade(detailFamily),
    [detailFamily],
  );
  const assignedDetail = useRef<CatalogDetailAppearance | undefined>(undefined);
  useEffect(() => () => detailUpgrade?.dispose(), [detailUpgrade]);
  const commitsAppearance = !pendingAsset;
  useLayoutEffect(() => {
    const exact = catalog?.sharedGeometry;
    const holdAppearance = catalog?.retain;
    if (
      !catalogInstances ||
      !exact ||
      !holdAppearance ||
      !commitsAppearance ||
      !resourceMatchesRecipe ||
      selected ||
      slotMaterials ||
      surface
    )
      return;
    const source = group.current && mesh.current && {
      group: group.current,
      mesh: mesh.current,
      geometry: exact,
      material,
      holdAppearance,
      recordDraw: () => markSceneUpdateDraw(projectId, entity),
    };
    if (!source) return;
    catalogInstances.set(entity.id, () => {
      if (
        !group.current?.visible ||
        !mesh.current?.visible ||
        mesh.current.geometry !== geometry ||
        progress.current.value < 1 ||
        hasPendingAuthoringDraw(projectId, entity)
      )
        return undefined;
      return source;
    });
    return () => {
      catalogInstances.delete(entity.id);
      material.visible = true;
    };
  }, [
    catalog?.retain,
    catalog?.sharedGeometry,
    catalogInstances,
    commitsAppearance,
    entity,
    geometry,
    material,
    projectId,
    resourceMatchesRecipe,
    selected,
    slotMaterials,
    surface,
  ]);
  const reportWorkspaceAppearance = (
    renderer: THREE.WebGLRenderer,
    renderCamera: THREE.Camera,
    drawnGeometry: THREE.BufferGeometry,
    worldMatrix: THREE.Matrix4,
    appearance: "seed" | "forming" | "ready",
  ) => {
    if (
      !hasPendingAuthoringDraw(projectId, entity) ||
      !isWorkspaceWebGLRender(
        renderer,
        renderCamera,
        mainCamera,
        expectedWorkspaceRenderFrame,
      ) ||
      phase !== "editing" ||
      !parcelTransitionController.snapshot.settled
    )
      return;
    if (appearance === "seed") {
      if (entity.stage !== "seed") return;
    } else {
      if (
        !commitsAppearance ||
        !resourceMatchesRecipe ||
        resource === EMPTY_FORMATION_RESOURCE ||
        geometry === EMPTY_FORMATION_GEOMETRY ||
        (assetRecipe && !asset?.geometry)
      )
        return;
      if (
        appearance === "forming" &&
        (entity.stage === "seed" ||
          (entity.stage === "ready" && progress.current.value >= 1))
      )
        return;
      if (
        appearance === "ready" &&
        (entity.stage !== "ready" || progress.current.value < 1)
      )
        return;
    }
    if (
      !updateGameplayRenderVisibility(authoringVisibility, mainCamera) ||
      !webGLGeometryIntersectsFrustum(
        drawnGeometry,
        worldMatrix,
        authoringVisibility.frustum,
        authoringBoundsScratch,
        drawnGeometry === particleGeometry ? 0.2 : 0,
      )
    )
      return;
    reportAuthoringDraw(projectId, entity, appearance);
  };
  useLayoutEffect(() => {
    activeResource.current = resource;
    if (resource === EMPTY_FORMATION_RESOURCE) return;
    for (const allocation of allocations.current) {
      if (allocation.resource === resource) {
        allocation.committed = true;
        break;
      }
    }
    if (commitsAppearance && resourceMatchesRecipe) {
      recordDisplayedGameplayRecipe(
        displayedGameplayRecipes,
        {
          id: entity.id,
          geometry: entity.geometry,
          stage: entity.stage,
        },
        recipeIdentity,
      );
      // Gameplay keys contact bounds by recipe object; an equal recipe in a
      // new object (a recolor in place, a re-validated world) reuses the
      // shape on screen instead of being prepared again.
      const recipe = entity.geometry;
      const shape = resource.appearance.geometry;
      if (
        recipe &&
        recipe.kind !== "asset" &&
        recipe.kind !== "generated" &&
        shape !== EMPTY_FORMATION_GEOMETRY
      ) {
        if (!shape.boundingBox) shape.computeBoundingBox();
        const box = shape.boundingBox;
        if (box)
          registerContactBounds(recipe, {
            min: box.min.toArray(),
            max: box.max.toArray(),
          });
      }
    }
  }, [
    commitsAppearance,
    displayedGameplayRecipes,
    entity.geometry,
    entity.id,
    entity.stage,
    recipeIdentity,
    resource,
    resourceMatchesRecipe,
  ]);
  useLayoutEffect(() => {
    if (
      !commitsAppearance ||
      !resourceMatchesRecipe ||
      geometry === EMPTY_FORMATION_GEOMETRY
    )
      return;
    // Keep the loader lease alive for what is on screen. The displayed
    // resource already owns its geometry and textures, so no copies are kept.
    const release = texture || surface ? retainAssetAppearance?.() : undefined;
    const prior = retainedAppearance.current;
    retainedAppearance.current = release;
    prior?.();
  }, [
    commitsAppearance,
    geometry,
    resourceMatchesRecipe,
    texture,
    surface,
    retainAssetAppearance,
  ]);
  // The shape for the current recipe is on screen. It stays current at every
  // later revision until the entity's own inputs change, which re-renders
  // this formation.
  const shown =
    resource !== EMPTY_FORMATION_RESOURCE &&
    commitsAppearance &&
    resourceMatchesRecipe;
  useLayoutEffect(() => {
    if (shown) notifySceneReviewCaptureChanged();
  }, [resource, shown]);
  useLayoutEffect(() => {
    const state: FormationReviewState = () => {
      const failed = Boolean(appearanceError);
      if (shown) shownRevision.current = currentRevision();
      const pending = !failed && (!shown || progress.current.value < 1);
      return {
        ready: !failed && !pending,
        pending,
        failed,
        renderedRevision: shownRevision.current,
        error: appearanceError,
      };
    };
    onReviewState?.(entity.id, state);
    notifySceneReviewCaptureChanged();
    return () => {
      onReviewState?.(entity.id, undefined);
      notifySceneReviewCaptureChanged();
    };
  }, [
    appearanceError,
    currentRevision,
    entity.id,
    entity.geometry,
    onReviewState,
    recipeIdentity,
    shown,
  ]);
  useLayoutEffect(() => {
    if (
      geometry === EMPTY_FORMATION_GEOMETRY &&
      particleGeometry === EMPTY_FORMATION_PARTICLES
    )
      return;
    if (
      previous.current === geometry &&
      previousParticles.current === particleGeometry &&
      displayedSurface.current === (slotMaterials ?? texture)
    ) {
      // Only whether the shape on screen is a finished one changed: restart
      // (or settle) its morph from what is drawn, in place. A shape already
      // at full progress that stays there draws its target whatever its
      // morph source holds, and every later restart rewrites that source.
      const drawn = progress.current.value;
      if (!(hydrateComplete && drawn >= 1)) {
        restartFormationInPlace(particleGeometry, drawn);
        restartFormationInPlace(geometry, drawn);
      }
      const bridge =
        !hydrateComplete &&
        Boolean(geometry.userData.particleBridge) &&
        drawn < 1;
      geometry.userData.particleBridge = bridge;
      particleGeometry.userData.particleBridge = bridge;
      progress.current.value = hydrateComplete ? 1 : 0;
      if (mesh.current) mesh.current.visible = !bridge;
      if (particles.current) particles.current.visible = bridge;
      return;
    }
    const particleSnapshot = previousParticles.current
      ? captureFormationSnapshot(
          previousParticles.current,
          progress.current.value,
        )
      : undefined;
    addFormationSource(particleGeometry, particleSnapshot);
    previousParticles.current = particleGeometry;
    const prior = previous.current;
    const sameIndex =
      prior &&
      ((!prior.index && !geometry.index) ||
        (prior.index &&
          geometry.index &&
          sameFormationIndex(prior.index, geometry.index)));
    geometry.userData.particleBridge = hydrateComplete
      ? false
      : !prior ||
        (prior.userData.particleBridge && progress.current.value < 1) ||
        displayedSurface.current !== (slotMaterials ?? texture) ||
        !sameIndex ||
        prior.getAttribute("position").count !==
          geometry.getAttribute("position").count;
    particleGeometry.userData.particleBridge = geometry.userData.particleBridge;
    const visible = previous.current
      ? captureFormationSnapshot(previous.current, progress.current.value)
      : undefined;
    addFormationSource(geometry, visible);
    previous.current = geometry;
    displayedSurface.current = slotMaterials ?? texture;
    progress.current.value = hydrateComplete ? 1 : 0;
    if (mesh.current) mesh.current.visible = !geometry.userData.particleBridge;
    if (particles.current)
      particles.current.visible = geometry.userData.particleBridge;
  }, [geometry, hydrateComplete, particleGeometry, slotMaterials, texture]);
  useEffect(() => {
    mountedResource.current = true;
    return () => {
      mountedResource.current = false;
      // React development StrictMode immediately replays passive effects. A
      // microtask lets the replacement setup cancel that replay cleanup while
      // still disposing on a real replacement or unmount.
      queueMicrotask(() => {
        if (!mountedResource.current || activeResource.current !== resource)
          disposeFormationResource(resource);
      });
    };
  }, [resource]);
  useEffect(
    () => () => {
      retainedAppearance.current?.();
      retainedAppearance.current = undefined;
      displayedSurface.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    authoredSurface.current.value = geometry.hasAttribute(
      GENERATED_SURFACE_ATTRIBUTE,
    )
      ? 1
      : 0;
  }, [geometry]);
  useLayoutEffect(() => {
    const currentDetail = detailUpgrade?.active;
    assignedDetail.current = currentDetail;
    material.map = currentDetail?.texture ?? texture ?? null;
    material.side = materialSide;
    applyCatalogSurface(material, currentDetail?.surface ?? surface);
    applyCatalogReflections(material, catalogReflectionIntensity);
    material.needsUpdate = true;
    for (const slotMaterial of slotMaterials ?? [])
      applyCatalogReflections(slotMaterial, catalogReflectionIntensity);
  }, [
    catalogReflectionIntensity,
    detailUpgrade,
    material,
    materialSide,
    slotMaterials,
    surface,
    texture,
  ]);
  const particleGlow = useMemo(() => ({ value: 0 }), []);
  const particleMaterial = useMemo(
    () => createFormationParticleMaterial(material, particleGlow),
    [material, particleGlow],
  );
  useEffect(() => () => particleMaterial.dispose(), [particleMaterial]);
  const glowShell = useRef<THREE.Mesh>(null);
  const glowStrength = useMemo(() => ({ value: 0 }), []);
  const glowWidth = useMemo(() => ({ value: 0.2 }), []);
  const glowMaterial = useMemo(
    () =>
      createFormationGlowMaterial(progress.current, glowStrength, glowWidth),
    [glowStrength, glowWidth],
  );
  useEffect(() => () => glowMaterial.dispose(), [glowMaterial]);
  const outlineMaterial = useMemo(
    () => createSelectionOutlineMaterial(progress.current),
    [],
  );
  useEffect(() => () => outlineMaterial.dispose(), [outlineMaterial]);
  const outline = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  // Collectibles glint in a vivid version of their own hue, and collectibles
  // and goals ring the ground in it (renderer only).
  const glowHex = emphasisGlowColor(
    paletteColor ?? appearance.bodyColor ?? entity.color,
  );
  const collectibleEmissive = useMemo(
    () => new THREE.Color(glowHex),
    [glowHex],
  );
  // The body takes a richer version of its hue only when it shows that one
  // colour: the tint multiplies every part, so part colours, a texture or a
  // palette colour mixed over the body would be discoloured.
  const bodyHex = paletteColor ? undefined : appearance.bodyColor;
  const collectibleBody = useMemo(
    () =>
      bodyHex === undefined
        ? UNTINTED_BODY
        : new THREE.Color(...emphasisBodyTint(bodyHex)),
    [bodyHex],
  );
  const groundMark = useRef<THREE.Mesh>(null);
  const groundMarkMaterial = useMemo(() => createGroundMarkMaterial(), []);
  // Phones (coarse pointers, which also take the smaller shadow map) skip
  // plain contact shadows: each is one more blended draw.
  const [plainGroundMarksSkipped] = useState(
    () => matchMedia("(pointer: coarse)").matches,
  );
  useEffect(() => () => groundMarkMaterial.dispose(), [groundMarkMaterial]);
  useLayoutEffect(() => {
    groundMarkMaterial.uniforms.uGlowColor.value.setStyle(
      glowHex,
      THREE.LinearSRGBColorSpace,
    );
  }, [glowHex, groundMarkMaterial]);
  // Local footprint of the shape, for its contact shadow and glow ring.
  const footprint = useMemo(() => {
    if (geometry === EMPTY_FORMATION_GEOMETRY) return undefined;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) return undefined;
    return {
      centreX: (box.min.x + box.max.x) / 2,
      centreZ: (box.min.z + box.max.z) / 2,
      halfX: (box.max.x - box.min.x) / 2,
      halfZ: (box.max.z - box.min.z) / 2,
      base: box.min.y,
      height: box.max.y - box.min.y,
    };
  }, [geometry]);
  const haloPlacement = useMemo(() => {
    if (!selected || geometry === EMPTY_FORMATION_GEOMETRY) return undefined;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (!box || box.isEmpty()) return undefined;
    // Fit the halo to this geometry's footprint with a margin that stays
    // about 0.16 m in the world for any entity scale.
    const [sx, sy, sz] = entity.scale.map((value) =>
      Math.max(Math.abs(value), 1e-3),
    );
    const radius = (min: number, max: number, scale: number) =>
      (((max - min) / 2) * 1.06 + 0.16 / scale) * SELECTION_HALO_REACH;
    return {
      position: [
        (box.min.x + box.max.x) / 2,
        box.min.y + 0.025 / sy,
        (box.min.z + box.max.z) / 2,
      ] as [number, number, number],
      scale: [
        radius(box.min.x, box.max.x, sx),
        radius(box.min.z, box.max.z, sz),
        1,
      ] as [number, number, number],
    };
  }, [entity.scale, geometry, selected]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(() => {
    if (
      !articulation?.animated ||
      assetRecipe?.kind !== "asset" ||
      entity.stage !== "ready" ||
      !resourceMatchesRecipe ||
      progress.current.value < 1 ||
      (!visible && !attachmentParent) ||
      (playing && !session.effectiveEntity(entity))
    )
      return;
    try {
      sampleCatalogPresentation(
        session,
        entity.id,
        articulation,
        geometry,
        assetRecipe.animationClip,
        playing,
      );
    } catch (error) {
      useOrb
        .getState()
        .set({ error: `${entity.label}: ${(error as Error).message}` });
    }
  }, -0.5);
  // Static batches sample the completed Formation pose at frame priority zero.
  useFrame(({ clock, camera, size, gl, scene }, dt) => {
    progress.current.value = Math.min(
      1,
      progress.current.value + dt / (reduced() ? 0.02 : 0.9),
    );
    const complete = progress.current.value >= 1;
    const detailTime = clock.elapsedTime * 1000;
    if (
      detailUpgrade?.shouldSample(detailTime) &&
      camera instanceof THREE.PerspectiveCamera
    ) {
      const ready =
        complete &&
        resourceMatchesRecipe &&
        commitsAppearance &&
        entity.stage === "ready" &&
        visible &&
        !gameplayCulled.current;
      const sphere = geometry.boundingSphere;
      const object = mesh.current;
      const device = catalogDetailDevice(
        size.width,
        matchMedia("(pointer: coarse)").matches,
        (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
        navigator.hardwareConcurrency,
      );
      let pixels = 0;
      if (ready && sphere && object && device.ceiling !== "mobile") {
        object.updateWorldMatrix(true, false);
        pixels = projectedCatalogDetailPixels(
          sphere,
          object.matrixWorld,
          camera,
          size.width,
          size.height,
          gl.getPixelRatio(),
        );
      }
      const appearance = detailUpgrade.sample(pixels, device, detailTime);
      if (assignedDetail.current !== appearance) {
        assignedDetail.current = appearance;
        material.map = appearance?.texture ?? texture ?? null;
        applyCatalogSurface(material, appearance?.surface ?? surface);
        material.needsUpdate = true;
      }
    }

    if (
      complete &&
      commitsAppearance &&
      resource !== EMPTY_FORMATION_RESOURCE &&
      resourceMatchesRecipe &&
      geometry !== EMPTY_FORMATION_GEOMETRY
    ) {
      const wasCompleted =
        completionRecords.get(projectId)?.get(entity.id) === recipeIdentity;
      const marked = markFormationComplete(
        completionRecords,
        projectId,
        entity.id,
        recipeIdentity,
        resource.recipeIdentity,
        entity.stage,
        pendingAsset,
        failedAsset,
        progress.current.value,
      );
      if (marked && !wasCompleted) {
        onFormationComplete();
        refreshCompletion();
      }
    }
    if (complete !== reviewComplete.current) {
      reviewComplete.current = complete;
      notifySceneReviewCaptureChanged();
    }
    // Point correspondence has no triangle connectivity to tear between topologies.
    // Solidify only when every interpolated point has reached its target.
    if (mesh.current)
      mesh.current.visible =
        !geometry.userData.particleBridge || progress.current.value >= 1;
    if (particles.current)
      particles.current.visible =
        !!geometry.userData.particleBridge && progress.current.value < 1;
    if (!group.current) return;
    const effective = playing ? session.effectiveEntity(entity) : entity;
    group.current.visible = effective !== null && visible;
    gameplayCulled.current = false;
    const visibilityProbe = (
      globalThis as typeof globalThis & {
        __orbsieFormationVisibilityProbe?: Record<string, boolean>;
      }
    ).__orbsieFormationVisibilityProbe;
    if (!effective) {
      if (visibilityProbe)
        visibilityProbe[entity.id] =
          group.current.visible &&
          (mesh.current?.visible === true ||
            particles.current?.visible === true);
      return;
    }
    const override = playing ? session.entityOverride(entity.id) : undefined;
    const tint = override?.color ?? paletteColor;
    gameTintEnabled.current.value = override?.color ? 1 : paletteColor ? 2 : 0;
    if (tint) gameTint.value.set(tint);
    const snapshot = renderedProject(useOrb.getState());
    const hierarchical = usesRuntimeSceneMatrices(snapshot);
    group.current.matrixAutoUpdate = !hierarchical;
    if (hierarchical) {
      const pose = runtimeEntityMatrix(
        resolveRuntimeScene(snapshot),
        entity,
        clock.elapsedTime,
        override,
        playing ? session.entityOverride : undefined,
        session.catalogAttachmentPose,
      );
      if (
        !entity.attachment &&
        !playing &&
        entity.geometry?.kind === "crystal" &&
        !reduced()
      )
        pose.elements[13] +=
          Math.sin(clock.elapsedTime * 2 + entity.position[0]) * 0.13;
      if (bloom) pose.scale(new THREE.Vector3(1.35, 1.35, 1.35));
      group.current.matrix.copy(pose);
      group.current.matrixWorldNeedsUpdate = true;
    } else {
      target.set(...movingEntityPosition(effective, clock.elapsedTime));
      if (
        !entity.attachment &&
        !playing &&
        entity.geometry?.kind === "crystal" &&
        !reduced()
      )
        target.y += Math.sin(clock.elapsedTime * 2 + entity.position[0]) * 0.13;
      if (
        playing ||
        (entity.behavior?.type === "move" && entity.stage === "ready")
      )
        group.current.position.copy(target);
      else group.current.position.lerp(target, 1 - Math.exp(-dt * 12));
      targetScale.set(...entity.scale).multiplyScalar(bloom ? 1.35 : 1);
      if (playing) group.current.scale.copy(targetScale);
      else group.current.scale.lerp(targetScale, 1 - Math.exp(-dt * 5));
    }
    if (mesh.current && entity.geometry?.kind === "crystal" && !reduced())
      mesh.current.rotation.y += dt * 0.6;
    if (particles.current && mesh.current)
      particles.current.rotation.copy(mesh.current.rotation);
    if (mesh.current) {
      const detail = generated?.renderLOD ?? catalog?.renderLOD;
      let visual = geometry;
      if (
        detail &&
        visible &&
        complete &&
        !selected &&
        commitsAppearance &&
        resourceMatchesRecipe &&
        entity.stage === "ready" &&
        assetRecipe &&
        !assetRecipe.tint &&
        !entity.surface &&
        !entity.surfaceSlots?.length
      ) {
        mesh.current.updateWorldMatrix(true, false);
        if (
          shouldUseGeneratedRenderLOD(
            geometry,
            detail,
            mesh.current.matrixWorld,
            camera as THREE.PerspectiveCamera,
            size.height,
            mesh.current.geometry === detail.geometry,
          )
        )
          visual = detail.geometry;
      }
      if (mesh.current.geometry !== visual) mesh.current.geometry = visual;
    }
    if (
      playing &&
      !entity.light &&
      group.current.visible &&
      gameplayVisibility.ready &&
      !selected &&
      !pendingAsset &&
      entity.stage === "ready" &&
      entity.behavior?.type !== "portal" &&
      progress.current.value >= 1 &&
      resource !== EMPTY_FORMATION_RESOURCE &&
      geometry !== EMPTY_FORMATION_GEOMETRY &&
      mesh.current
    ) {
      group.current.updateWorldMatrix(true, false);
      mesh.current.updateWorldMatrix(true, false);
      if (
        !webGLGeometryVisibleInFrustum(
          geometry,
          mesh.current.matrixWorld,
          gameplayVisibility.frustum,
          gameplayBoundsScratch,
        )
      ) {
        gameplayCulled.current = true;
        group.current.visible = false;
      }
    }
    // Seeds and forming stages glow; the glow dies away as the finished
    // shape solidifies. Reduced motion keeps it steady.
    const glow =
      !shapeSettled || pendingAsset
        ? 1
        : 1 - THREE.MathUtils.smoothstep(progress.current.value, 0.35, 1);
    // On pale ground a seed glows brighter and its pool goes deeper, so it
    // still reads (a pale planet, or the default meadow).
    const paleness = groundPaleness(terrainLightness.get(scene));
    const seedGlow = seedGlowGain(paleness);
    const pulse = reduced()
      ? 0
      : Math.sin(clock.elapsedTime * 2.6 + entity.position[0]);
    // Collectibles glint once formed: an inner light and a fresnel edge in a
    // vivid version of their own hue, easing in as the seed glow fades. A
    // selected shape keeps its true colour: the outline and ground halo carry
    // the selection, and a tint would misreport the colour being edited.
    const collectible =
      (entity.behavior?.type === "collect" || emphasis === "collectible") &&
      shapeSettled;
    // ...and their body takes a richer version of the same hue.
    if (collectible && !selected)
      material.color.lerpColors(collectibleBody, UNTINTED_BODY, glow);
    else material.color.copy(UNTINTED_BODY);
    if (!surface?.emissive) {
      if (collectible) {
        material.emissive.lerpColors(collectibleEmissive, SEED_EMISSIVE, glow);
        material.emissiveIntensity = THREE.MathUtils.lerp(
          0.3 + pulse * 0.08,
          (0.72 + pulse * 0.1) * seedGlow,
          glow,
        );
      } else if (glow > 0) {
        material.emissive.copy(SEED_EMISSIVE);
        material.emissiveIntensity = glow * (0.72 + pulse * 0.1) * seedGlow;
      } else {
        material.emissive.setRGB(0, 0, 0);
        material.emissiveIntensity = 0;
      }
    }
    if (glow > 0 || collectible) {
      const glint = collectible ? (1 - glow) * (0.85 + pulse * 0.15) : 0;
      rim.value.set(
        SEED_RIM.r * glow * 1.1 + collectibleEmissive.r * glint,
        SEED_RIM.g * glow * 1.1 + collectibleEmissive.g * glint,
        SEED_RIM.b * glow * 1.1 + collectibleEmissive.b * glint,
        THREE.MathUtils.lerp(2.1, 2.6, glow),
      );
    } else rim.value.set(0, 0, 0, 2.6);
    glowStrength.value = glow * (0.9 + pulse * 0.1);
    particleGlow.value = glow * (1.3 + pulse * 0.1) * seedGlow;
    if (particles.current?.visible && camera instanceof THREE.PerspectiveCamera)
      // PointsMaterial attenuates by viewport half-height over depth; the
      // projection's focal term turns that into a true world diameter.
      particleMaterial.size =
        formationPointDiameter(
          formationWorldArea(
            particleGeometry.userData.formationArea ?? 0,
            entity.scale,
          ),
          particleGeometry.getAttribute("position")?.count ?? 0,
        ) * camera.projectionMatrix.elements[5];
    if (glowShell.current && mesh.current) {
      glowShell.current.visible =
        glow > 0.01 &&
        mesh.current.visible &&
        mesh.current.geometry === geometry;
      glowShell.current.rotation.copy(mesh.current.rotation);
      // About a fifth of the shape's radius, never thinner than 4 cm.
      const sphere = geometry.boundingSphere;
      const scale = Math.max(
        Math.abs(group.current.scale.x),
        Math.abs(group.current.scale.y),
        Math.abs(group.current.scale.z),
        1e-3,
      );
      glowWidth.value = Math.max((sphere?.radius ?? 0.5) * 0.3, 0.04 / scale);
    }
    if (outline.current && mesh.current) {
      const shape = mesh.current.geometry;
      outline.current.visible = mesh.current.visible;
      outline.current.rotation.copy(mesh.current.rotation);
      if (outline.current.geometry !== shape) outline.current.geometry = shape;
      if (!shape.boundingBox) shape.computeBoundingBox();
      const uniforms = outlineMaterial.uniforms;
      if (shape.boundingBox && !shape.boundingBox.isEmpty())
        shape.boundingBox.getCenter(uniforms.uOutlineCentre.value);
      uniforms.uOutlineViewport.value.set(
        Math.max(1, size.width),
        Math.max(1, size.height),
      );
    }
    if (halo.current && haloPlacement) {
      // Rest a hovering shape's halo on the ground under it, following the
      // crystal bob, so it reads as a ground mark rather than a floating disc.
      const pose = group.current.matrix.elements;
      const hierarchicalPose = !group.current.matrixAutoUpdate;
      const groupY = hierarchicalPose ? pose[13] : group.current.position.y;
      const scaleY = Math.max(
        hierarchicalPose
          ? Math.hypot(pose[4], pose[5], pose[6])
          : Math.abs(group.current.scale.y),
        1e-3,
      );
      // World height of the halo plane, which sits 2.5 cm over the shape's
      // base; on the ground it keeps the same 2.5 cm over the terrain.
      const lift = groupY + haloPlacement.position[1] * scaleY - 0.025;
      halo.current.position.y =
        lift > 0.01 && lift < SELECTION_HALO_GROUND_REACH
          ? haloPlacement.position[1] - lift / scaleY
          : haloPlacement.position[1];
    }
    if (groundMark.current) {
      const mark = groundMark.current;
      let shown = false;
      if (
        footprint &&
        !entity.attachment &&
        entity.geometry?.kind !== "decal"
      ) {
        // The mark lies on the ground under the shape and fades out as the
        // shape's base rises from 1.6 to 3 m: a cloud or a lamp on a tower
        // leaves no disc or ring floating in the air.
        const pose = group.current.matrix.elements;
        const hierarchicalPose = !group.current.matrixAutoUpdate;
        const { scale } = group.current;
        const sx = poseAxisScale(hierarchicalPose, pose, 0, scale.x);
        const sy = poseAxisScale(hierarchicalPose, pose, 4, scale.y);
        const sz = poseAxisScale(hierarchicalPose, pose, 8, scale.z);
        // A tilted or upside-down pose has no flat footprint on the ground:
        // the local up axis must stay within about 18 degrees of world up.
        const { x: qx, z: qz } = group.current.quaternion;
        const upright =
          (hierarchicalPose ? pose[5] / sy : 1 - 2 * (qx * qx + qz * qz)) >
          0.95;
        const groupY = hierarchicalPose ? pose[13] : group.current.position.y;
        const gap = groupY + footprint.base * sy;
        const halfX = footprint.halfX * sx;
        const halfZ = footprint.halfZ * sz;
        // Fade in with the terrain during the descent, and into authored
        // horizon fog with the shape (the mark's own shader takes no fog).
        let fade = smoothTransition(
          parcelTransitionController.snapshot.progress,
          0.5,
          0.94,
        );
        if (scene.fog instanceof THREE.Fog) {
          const world = group.current.matrixWorld.elements;
          const view = camera.matrixWorldInverse.elements;
          const depth = -(
            view[2] * world[12] +
            view[6] * world[13] +
            view[10] * world[14] +
            view[14]
          );
          fade *=
            1 -
            THREE.MathUtils.smoothstep(depth, scene.fog.near, scene.fog.far);
        }
        const emphasized = emphasis !== undefined && shapeSettled;
        // Phones, and catalog copies drawn in one instanced batch, skip the
        // plain contact shadow under a solid shape: it costs a blended draw
        // per shape. Seeds keep their pool and collectibles and goals their
        // ring (and the shadow under it, which then costs nothing more).
        const occlusion =
          emphasized ||
          (!plainGroundMarksSkipped && !catalogInstances?.has(entity.id));
        const shade =
          contactShadeStrength(
            footprint.height * sy,
            2 * Math.max(halfX, halfZ),
            gap,
            glow,
            occlusion,
            seedPoolDepth(paleness),
          ) * fade;
        const ring = emphasized
          ? (0.8 + 0.2 * pulse) * (1 - glow) * groundMarkHeightFade(gap) * fade
          : 0;
        shown = upright && (shade > 0.004 || ring > 0.004);
        if (shown) {
          const markHalfX = halfX + GROUND_MARK_MARGIN;
          const markHalfZ = halfZ + GROUND_MARK_MARGIN;
          const radiusX = groundMarkRadius(markHalfX, glow, emphasized);
          const radiusZ = groundMarkRadius(markHalfZ, glow, emphasized);
          mark.scale.set(radiusX / sx, radiusZ / sz, 1);
          mark.position.set(
            footprint.centreX,
            (GROUND_MARK_LIFT - groupY) / sy,
            footprint.centreZ,
          );
          const uniforms = groundMarkMaterial.uniforms;
          uniforms.uShade.value = shade;
          // A tight contact shadow under solid shapes; a seed's pool is a
          // broad, flat disc around it.
          uniforms.uCore.value = THREE.MathUtils.lerp(0.2, 0.5, glow);
          uniforms.uGlow.value = ring;
          // The ring sits just outside the footprint.
          uniforms.uRing.value = Math.min(
            0.86,
            (1.18 * Math.max(markHalfX, markHalfZ)) /
              Math.max(radiusX, radiusZ, 1e-3),
          );
        }
      }
      mark.visible = shown;
    }
    for (const slotMaterial of slotMaterials ?? []) {
      slotMaterial.emissive.copy(material.emissive);
      slotMaterial.emissiveIntensity = material.emissiveIntensity;
    }
    if (visibilityProbe)
      visibilityProbe[entity.id] =
        group.current.visible &&
        (mesh.current?.visible === true || particles.current?.visible === true);
  }, -0.1);
  const click = (event: ThreeEvent<MouseEvent>) => {
    if (
      gameplayCulled.current ||
      (playing && entity.geometry?.kind === "decal")
    )
      return;
    if (
      consumeNavigationClick(pointerIdFromEvent(event.nativeEvent as Event))
    ) {
      event.stopPropagation();
      return;
    }
    if (playing && !session.effectiveEntity(entity)) return;
    event.stopPropagation();
    if (playing && session.state) {
      session.queueClick(entity.id);
      return;
    }
    if (playing && entity.behavior?.type === "bloom") {
      setBloom(!bloom);
      return;
    }
    if (!playing) useOrb.getState().set({ selected: entity.id });
  };
  if (collected && entity.behavior?.type === "collect") return null;
  return (
    <group
      ref={group}
      userData={navigationHitData}
      position={entity.position}
      scale={entity.scale}
    >
      {entity.light && <EntityLight entity={entity} session={session} />}
      <points
        ref={particles}
        onAfterRender={(renderer, _scene, renderCamera) => {
          if (particles.current)
            reportWorkspaceAppearance(
              renderer,
              renderCamera,
              particleGeometry,
              particles.current.matrixWorld,
              entity.stage === "seed" ? "seed" : "forming",
            );
          if (
            renderCamera === mainCamera &&
            commitsAppearance &&
            resourceMatchesRecipe
          )
            markSceneUpdateDraw(projectId, entity);
          if (renderCamera === mainCamera && progress.current.value < 0.15)
            markVisibleSeed(projectId, entity.id);
        }}
        geometry={particleGeometry}
        material={particleMaterial}
        frustumCulled={false}
        raycast={(raycaster, intersections) => {
          // Match the rendered representation when both shapes are mounted.
          if (
            gameplayCulled.current ||
            !group.current?.visible ||
            !particles.current?.visible ||
            (playing && !session.effectiveEntity(entity))
          )
            return;
          THREE.Points.prototype.raycast.call(
            particles.current,
            raycaster,
            intersections,
          );
        }}
        onClick={click}
      />
      <mesh
        ref={mesh}
        onAfterRender={(renderer, _scene, renderCamera) => {
          if (mesh.current) {
            const authoringAppearance =
              entity.stage === "seed"
                ? "seed"
                : entity.stage === "coarse" || progress.current.value < 1
                  ? "forming"
                  : "ready";
            reportWorkspaceAppearance(
              renderer,
              renderCamera,
              geometry,
              mesh.current.matrixWorld,
              authoringAppearance,
            );
          }
          if (
            renderCamera === mainCamera &&
            commitsAppearance &&
            resourceMatchesRecipe
          )
            markSceneUpdateDraw(projectId, entity);
        }}
        geometry={geometry}
        material={slotMaterials ?? material}
        // The selected shape draws after its outline (see
        // createSelectionOutlineMaterial) so it covers the outline's interior.
        renderOrder={selected && !playing ? 2 : 0}
        onClick={click}
        raycast={(raycaster, intersections) => {
          if (
            !gameplayCulled.current &&
            group.current?.visible &&
            mesh.current?.visible &&
            (!playing || session.effectiveEntity(entity))
          ) {
            const current = mesh.current;
            const visual = current.geometry;
            current.geometry = geometry;
            try {
              THREE.Mesh.prototype.raycast.call(
                current,
                raycaster,
                intersections,
              );
            } finally {
              current.geometry = visual;
            }
          }
        }}
        castShadow={entity.geometry?.kind !== "decal"}
        receiveShadow
        onPointerOver={() => {
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
      />
      <mesh
        ref={glowShell}
        name="formation-glow"
        geometry={geometry}
        material={glowMaterial}
        visible={false}
        raycast={ignoreRaycast}
        renderOrder={1}
      />
      <mesh
        ref={groundMark}
        name="formation-ground-mark"
        geometry={groundMarkGeometry()}
        material={groundMarkMaterial}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
        raycast={ignoreRaycast}
      />
      {selected && !playing && (
        <mesh
          ref={outline}
          name="formation-selection-outline"
          geometry={geometry}
          material={outlineMaterial}
          raycast={ignoreRaycast}
          renderOrder={1}
        />
      )}
      {selected && !playing && haloPlacement && (
        <mesh
          ref={halo}
          name="formation-selection"
          geometry={selectionHalo().geometry}
          material={selectionHalo().material}
          position={haloPlacement.position}
          scale={haloPlacement.scale}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={ignoreRaycast}
          renderOrder={2}
        />
      )}
      {entity.behavior?.type === "portal" && (
        <PortalSwirl entityId={entity.id} />
      )}
    </group>
  );
}

/**
 * A streamed record or a history step changes a few entities of a world that
 * can hold a hundred; Scene re-renders for each, and the formations whose
 * entity and other inputs did not change skip that render and its effects.
 */
const MemoizedFormation = memo(Formation);

function FormationProxy({
  entity,
  paletteColor,
  expectedWorkspaceRenderFrame,
  recipeIdentity,
  visualBounds,
  resolvedScene,
  hierarchical,
  projectId,
  revision,
  visible,
  session,
  onReviewState,
  consumeNavigationClick,
  handoff = false,
}: {
  entity: Entity;
  paletteColor?: string;
  expectedWorkspaceRenderFrame: WorkspaceRenderFrameRef;
  recipeIdentity: string;
  visualBounds: FormationProxyVisualBounds;
  resolvedScene: ResolvedScene;
  hierarchical: boolean;
  projectId: string;
  revision: number;
  visible: boolean;
  session: GameSession;
  onReviewState?: (id: string, state: FormationReviewState | undefined) => void;
  consumeNavigationClick: (pointerId?: number) => boolean;
  /**
   * Covers a promoted entity while its Formation loads. The Formation owns
   * review state and draw records, so a handoff proxy reports neither.
   */
  handoff?: boolean;
}) {
  const group = useRef<THREE.Group>(null);
  const mesh = useRef<THREE.Mesh>(null);
  const material = useRef<THREE.MeshStandardMaterial>(null);
  const mainCamera = useThree((state) => state.camera);
  const phase = useOrb((state) => state.phase);
  const playing = useOrb((state) => state.playing);
  const authoringVisibility = useMemo<GameplayRenderVisibility>(
    () => ({
      frustum: new THREE.Frustum(),
      projectionView: new THREE.Matrix4(),
      ready: false,
    }),
    [],
  );
  const authoringBoundsScratch = useMemo(() => new THREE.Box3(), []);
  const collected = useOrb((state) => state.score.includes(entity.id));
  const [bloom, setBloom] = useState(false);
  const drawnRevision = useRef<number | undefined>(undefined);
  const visibleRef = useRef(visible);
  const navigationHitData = useMemo(() => ({ orbsieNavigationHit: true }), []);
  const fallbackColor =
    paletteColor ??
    (entity.geometry?.kind === "asset"
      ? (entity.geometry.tint ?? entity.color)
      : entity.color);
  const baseNode = resolvedScene.entities.get(entity.id);
  // The entity origin inside the unit box scaled to its visual bounds, so a
  // lamp shown as a proxy keeps lighting from where its formation does.
  const lightOffset = useMemo<[number, number, number] | undefined>(() => {
    if (!entity.light || !baseNode) return undefined;
    const axis = (index: 0 | 1 | 2) => {
      const size = visualBounds.size[index];
      return size > 1e-6
        ? (baseNode.worldPosition[index] - visualBounds.center[index]) / size
        : 0;
    };
    return [axis(0), axis(1), axis(2)];
  }, [baseNode, entity.light, visualBounds]);
  const proxyPose = useMemo(
    () => ({
      inverseBase: baseNode?.worldMatrix.clone().invert(),
      bounds: new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(...visualBounds.center),
        new THREE.Vector3(...visualBounds.size),
      ),
      transformed: new THREE.Box3(),
    }),
    [baseNode, visualBounds],
  );

  useLayoutEffect(() => {
    if (handoff || !baseNode || entity.stage !== "ready") return;
    const state: FormationReviewState = () =>
      formationProxyReviewSnapshot(
        revision,
        drawnRevision.current,
        visibleRef.current &&
          !(collected && entity.behavior?.type === "collect") &&
          (!playing || session.effectiveEntity(entity) !== null),
      );
    onReviewState?.(entity.id, state);
    notifySceneReviewCaptureChanged();
    return () => {
      onReviewState?.(entity.id, undefined);
      notifySceneReviewCaptureChanged();
    };
  }, [
    baseNode,
    collected,
    entity,
    entity.id,
    entity.stage,
    handoff,
    onReviewState,
    playing,
    recipeIdentity,
    revision,
    session,
  ]);

  useLayoutEffect(() => {
    visibleRef.current = visible;
    notifySceneReviewCaptureChanged();
  }, [visible]);

  useFrame(({ clock }) => {
    if (!group.current) return;
    const effective = playing ? session.effectiveEntity(entity) : entity;
    if (!effective) {
      group.current.visible = false;
      return;
    }
    group.current.visible = true;
    const sizeMultiplier = bloom ? 1.35 : 1;
    group.current.position.set(...visualBounds.center);
    group.current.scale
      .set(...visualBounds.size)
      .multiplyScalar(sizeMultiplier);

    const override = playing ? session.entityOverride(entity.id) : undefined;
    const positionOverride = override?.position;
    const animatedShape = override?.rotation || override?.scale;
    const moving = entity.stage === "ready" && entity.behavior?.type === "move";
    // Matches the Formation's hover, which reduced motion holds still.
    const hoveringCrystal =
      !playing && entity.geometry?.kind === "crystal" && !reduced();
    if (positionOverride || animatedShape || moving || hoveringCrystal) {
      let delta: WorldNavigationVec3 = [0, 0, 0];
      if (hierarchical) {
        try {
          const matrix = runtimeEntityMatrix(
            resolvedScene,
            entity,
            clock.elapsedTime,
            override,
          );
          if (animatedShape && proxyPose.inverseBase) {
            const bounds = proxyPose.transformed
              .copy(proxyPose.bounds)
              .applyMatrix4(matrix.multiply(proxyPose.inverseBase));
            bounds.getCenter(group.current.position);
            bounds.getSize(group.current.scale).multiplyScalar(sizeMultiplier);
          } else if (baseNode) {
            delta = [
              matrix.elements[12] - baseNode.worldPosition[0],
              matrix.elements[13] - baseNode.worldPosition[1],
              matrix.elements[14] - baseNode.worldPosition[2],
            ];
          }
        } catch {
          // Keep a conservative proxy at the last resolved world center.
        }
      } else {
        const position = [
          ...movingEntityPosition(effective, clock.elapsedTime),
        ] as [number, number, number];
        if (hoveringCrystal)
          position[1] +=
            Math.sin(clock.elapsedTime * 2 + entity.position[0]) * 0.13;
        delta = [
          position[0] - entity.position[0],
          position[1] - entity.position[1],
          position[2] - entity.position[2],
        ];
      }
      group.current.position.x += delta[0];
      group.current.position.y += delta[1];
      group.current.position.z += delta[2];
    }
    if (material.current)
      material.current.color.set(override?.color ?? fallbackColor);
  });

  if (collected && entity.behavior?.type === "collect") return null;

  const click = (event: ThreeEvent<MouseEvent>) => {
    if (
      consumeNavigationClick(pointerIdFromEvent(event.nativeEvent as Event))
    ) {
      event.stopPropagation();
      return;
    }
    if (playing && !session.effectiveEntity(entity)) return;
    event.stopPropagation();
    if (playing && session.state) {
      session.queueClick(entity.id);
      return;
    }
    if (playing && entity.behavior?.type === "bloom") {
      setBloom(!bloom);
      return;
    }
    if (!playing) useOrb.getState().set({ selected: entity.id });
  };

  if (!baseNode) return null;
  return (
    <group
      ref={group}
      userData={navigationHitData}
      position={visualBounds.center}
      scale={visualBounds.size}
    >
      <mesh
        ref={mesh}
        userData={{ orbsieFormationProxy: entity.id }}
        onAfterRender={(renderer, _scene, renderCamera) => {
          if (handoff) return;
          if (
            entity.stage === "seed" &&
            hasPendingAuthoringDraw(projectId, entity) &&
            phase === "editing" &&
            parcelTransitionController.snapshot.settled &&
            mesh.current &&
            isWorkspaceWebGLRender(
              renderer,
              renderCamera,
              mainCamera,
              expectedWorkspaceRenderFrame,
            ) &&
            updateGameplayRenderVisibility(authoringVisibility, mainCamera) &&
            webGLGeometryIntersectsFrustum(
              mesh.current.geometry,
              mesh.current.matrixWorld,
              authoringVisibility.frustum,
              authoringBoundsScratch,
            )
          )
            reportAuthoringDraw(projectId, entity, "seed");
          if (renderCamera !== mainCamera || entity.stage !== "ready") return;
          const wasReady = formationProxyReviewSnapshot(
            revision,
            drawnRevision.current,
            visibleRef.current,
          ).ready;
          drawnRevision.current = revision;
          markSceneUpdateDraw(projectId, entity);
          if (
            !wasReady &&
            formationProxyReviewSnapshot(
              revision,
              drawnRevision.current,
              visibleRef.current,
            ).ready
          )
            notifySceneReviewCaptureChanged();
        }}
        onClick={click}
        raycast={(raycaster, intersections) => {
          if (
            group.current?.visible &&
            mesh.current?.visible &&
            (!playing || session.effectiveEntity(entity))
          )
            THREE.Mesh.prototype.raycast.call(
              mesh.current,
              raycaster,
              intersections,
            );
        }}
        onPointerOver={() => {
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          ref={material}
          color={fallbackColor}
          roughness={0.82}
        />
      </mesh>
      {lightOffset && (
        <EntityLight
          entity={entity}
          session={session}
          offset={lightOffset}
          proxy
        />
      )}
    </group>
  );
}

/**
 * The Scene re-renders on each residency change; a dense world has about a
 * hundred proxies whose props did not change, so they skip that render.
 */
const MemoizedFormationProxy = memo(FormationProxy);

/** The avatar is 0.8 m tall and centred on the player position. */
const AVATAR_CAPSULE_HALF_HEIGHT = 0.4;
const AVATAR_BODY_POSITION: Vec3 = [0, 0, 0];
let avatarAnchorParts:
  | { geometry: THREE.CapsuleGeometry; material: THREE.MeshBasicMaterial }
  | undefined;
/**
 * The old avatar's capsule, kept as a never-drawn anchor: browser verifiers
 * find the player as the parent of the scene's one CapsuleGeometry mesh and
 * read its bounds and visibility. It squashes like the avatar and stays
 * visible as an object, but never draws: its shared material is invisible
 * (so it never links a program), it is on no camera layer and it ignores
 * raycasts.
 */
function avatarAnchor() {
  avatarAnchorParts ??= {
    geometry: new THREE.CapsuleGeometry(0.22, 0.36, 5, 10),
    material: new THREE.MeshBasicMaterial({ visible: false }),
  };
  return avatarAnchorParts;
}

/**
 * The avatar seen through whatever stands in front of it. A twin of the
 * posed avatar material (the same program, so nothing new compiles when
 * Play starts) drawn pale where the avatar is behind other surfaces: it
 * passes the depth test only where something nearer was drawn. It draws
 * after the world and before the avatar, whose own visible surfaces then
 * cover it, so it shows only where trees, arches or walls hide the hero.
 */
function createAvatarSilhouetteMaterial(source: THREE.MeshStandardMaterial) {
  const material = source.clone();
  material.onBeforeCompile = source.onBeforeCompile;
  material.customProgramCacheKey = source.customProgramCacheKey;
  material.color.setScalar(0.35);
  material.emissive.set(AVATAR_SILHOUETTE_GLOW);
  material.emissiveIntensity = 0.55;
  material.depthFunc = THREE.GreaterDepth;
  material.depthWrite = false;
  return material;
}
const AVATAR_SILHOUETTE_GLOW = "#fff4d6";
/** Draw order after the world: the silhouette, then the avatar over it. */
const AVATAR_SILHOUETTE_RENDER_ORDER = 1;
const AVATAR_RENDER_ORDER = 2;

/** Off the ground: falling, rising or bouncing, on a plane or a planet. */
function avatarAirborne(state: PlayerState) {
  return state.planet ? !state.planet.grounded : state.velocityY !== 0;
}

/**
 * Squash one avatar part about the capsule's base, so the feet stay planted.
 * Each part keeps the player group as its parent: browser verifiers read the
 * capsule's parent as the player.
 */
function squashAvatarPart(
  part: THREE.Object3D | null,
  rest: Vec3,
  width: number,
  height: number,
) {
  if (!part) return;
  part.scale.set(width, height, width);
  part.position.set(
    rest[0] * width,
    rest[1] * height +
      avatarSquashBaseOffset(height, AVATAR_CAPSULE_HALF_HEIGHT),
    rest[2] * width,
  );
}

function Player({
  session,
  resume,
  countdownHud,
  followStateRef,
  movementHeading,
  displayedGameplayRecipes,
  recipeByEntity,
  onReady,
  onInputLatency,
}: {
  session: GameSession;
  /** The avatar of a run restored into `session` after a renderer rebuild. */
  resume?: { player: PlayerState; generation: number };
  countdownHud?: GameCountdownHudStore;
  followStateRef: { current: PlayerState };
  movementHeading: number;
  displayedGameplayRecipes: DisplayedGameplayRecipeRegistry;
  recipeByEntity: ReadonlyMap<string, string>;
  onReady?: () => void;
  onInputLatency?: (snapshot: PlayerInputLatencySnapshot) => void;
}) {
  const inputsReady = useRef(false);
  const announcedReady = useRef(false);
  const generation = useRef(resume ? resume.generation : -1);
  const ref = useRef<THREE.Group>(null);
  const anchorRef = useRef<THREE.Mesh>(null);
  const avatarRef = useRef<THREE.Mesh>(null);
  const silhouetteRef = useRef<THREE.Mesh>(null);
  const [squash] = useState(createAvatarSquash);
  const [avatarRig] = useState(createAvatarRig);
  const [silhouetteMaterial] = useState(() =>
    createAvatarSilhouetteMaterial(avatarRig.material),
  );
  useEffect(() => () => silhouetteMaterial.dispose(), [silhouetteMaterial]);
  const avatarAccent = useOrb(
    (s) => renderedProject(s).environment.artDirection?.palette?.accent,
  );
  useLayoutEffect(() => {
    anchorRef.current?.layers.disableAll();
    if (avatarRef.current) avatarRef.current.renderOrder = AVATAR_RENDER_ORDER;
  }, []);
  const [initialPlayerState] = useState<PlayerState>(
    () =>
      resume?.player ?? {
        position: playerSpawnForProject(renderedProject(useOrb.getState())),
        velocityY: 0,
      },
  );
  const state = useRef<PlayerState>(initialPlayerState);
  const flatFacing = useRef(0);
  const inputs = useRef(
    new PlayerInputTracker(
      onInputLatency ? { latencyTelemetry: true } : undefined,
    ),
  );
  const onInputLatencyRef = useRef(onInputLatency);
  onInputLatencyRef.current = onInputLatency;
  const playing = useOrb((s) => s.playing);
  const projectId = useOrb((s) => renderedProject(s).id);
  const hasEnteredPlay = useRef(playing);
  const enteredPlayProjectId = useRef(projectId);
  useEffect(() => {
    if (enteredPlayProjectId.current !== projectId) {
      enteredPlayProjectId.current = projectId;
      hasEnteredPlay.current = false;
    }
    if (!playing || hasEnteredPlay.current) return;
    hasEnteredPlay.current = true;
    state.current = {
      position: playerSpawnForProject(renderedProject(useOrb.getState())),
      velocityY: 0,
    };
    followStateRef.current = state.current;
    resetAvatarSquash(squash);
    resetAvatarRig(avatarRig);
  }, [avatarRig, followStateRef, playing, projectId, squash]);
  useEffect(() => {
    const legacyPointerIds = new Map<string, number | string>();
    const key = (e: KeyboardEvent, down: boolean) => {
      // Always process releases so focus changes cannot leave a key held.
      if (down) {
        if (!shouldHandleWorldKeyDown(e, useOrb.getState().playing)) return;
        if (
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(
            e.key,
          )
        )
          e.preventDefault();
      }
      inputs.current.setKeyboard(e.key, down, e.repeat);
    };
    const d = (e: KeyboardEvent) => key(e, true),
      u = (e: KeyboardEvent) => key(e, false);
    const blur = () => {
      inputs.current.clear();
      state.current = clearGridPressBuffer(state.current);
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
    const touch = (e: Event) => {
      const detail = (e as CustomEvent<PlayerInputDetail>).detail;
      if (
        typeof detail?.key === "string" &&
        (detail.pointerId === undefined || Number.isInteger(detail.pointerId))
      ) {
        const key = detail.key.toLowerCase();
        const pointerId =
          detail.pointerId ?? legacyPointerIds.get(key) ?? `legacy:${key}`;
        if (detail.pointerId === undefined && detail.down)
          legacyPointerIds.set(key, pointerId);
        inputs.current.setPointer(pointerId, detail.key, Boolean(detail.down));
        if (detail.pointerId === undefined && !detail.down)
          legacyPointerIds.delete(key);
      }
    };
    const hidden = () => {
      syncCountdownActivity();
      if (document.hidden) blur();
    };
    window.addEventListener("keydown", d);
    window.addEventListener("keyup", u);
    window.addEventListener("blur", blur);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pageshow", syncCountdownActivity);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("focusin", focus);
    window.addEventListener("orbsie-input", touch);
    inputsReady.current = true;
    return () => {
      inputsReady.current = false;
      unsubscribe();
      blur();
      window.removeEventListener("keydown", d);
      window.removeEventListener("keyup", u);
      window.removeEventListener("blur", blur);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pageshow", syncCountdownActivity);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("focusin", focus);
      window.removeEventListener("orbsie-input", touch);
    };
  }, [session]);
  useFrame((_, delta) => {
    const state = useOrb.getState();
    const project = renderedProject(state);
    const campaign = activeCampaignView(state);
    advanceCatalogSceneClock(session, {
      projectId: project.id,
      playing: state.playing,
      reset: state.reset,
      generation: session.resetGeneration,
      active:
        !document.hidden &&
        (state.playing
          ? !campaign?.paused &&
            (!session.state || session.state.status === "playing")
          : state.phase === "editing"),
      delta,
    });
  }, -1);
  // Advance the avatar's squash spring and scale its parts to match.
  const applyAvatarSquash = (delta: number) => {
    advanceAvatarSquash(squash, delta);
    const squashHeight = avatarSquashHeight(squash);
    const squashWidth = avatarSquashWidth(squash);
    squashAvatarPart(
      anchorRef.current,
      AVATAR_BODY_POSITION,
      squashWidth,
      squashHeight,
    );
    // The drawn mascot is AVATAR_VISUAL_SCALE larger than the capsule,
    // about the same planted feet; the anchor keeps the capsule's size.
    squashAvatarPart(
      avatarRef.current,
      AVATAR_BODY_POSITION,
      squashWidth * AVATAR_VISUAL_SCALE,
      squashHeight * AVATAR_VISUAL_SCALE,
    );
    squashAvatarPart(
      silhouetteRef.current,
      AVATAR_BODY_POSITION,
      squashWidth * AVATAR_VISUAL_SCALE,
      squashHeight * AVATAR_VISUAL_SCALE,
    );
  };
  useFrame(({ clock }, delta) => {
    if (!ref.current) return;
    ref.current.visible = playing;
    const s = useOrb.getState();
    const project = renderedProject(s);
    const campaign = activeCampaignView(s);
    const input = inputs.current;
    const restartReason = session.sync(
      project.id,
      project.game,
      s.reset,
      campaign?.entry,
      campaign?.checkpoint,
    );
    if (playing && restartReason === "rules-changed")
      s.set({
        notice: GAME_RULES_RESTART_NOTICE,
        ruleRestartCount: s.ruleRestartCount + 1,
      });
    const resetAvatar = (clearInput: boolean) => {
      if (generation.current === session.resetGeneration) return false;
      generation.current = session.resetGeneration;
      const checkpoint = session.checkpointSpawn;
      if (clearInput && !checkpoint) input.clear();
      state.current = {
        position: checkpoint ?? playerSpawnForProject(project),
        velocityY: 0,
      };
      followStateRef.current = state.current;
      resetAvatarSquash(squash);
      resetAvatarRig(avatarRig);
      if (checkpoint) s.set({ score: session.acceptedCollections });
      else if (!campaign?.paused)
        s.set({
          score: [],
          gameScore: session.state?.score ?? 0,
          won: false,
          lost: false,
        });
      return true;
    };
    resetAvatar(restartReason === "rules-changed");
    followStateRef.current = state.current;
    if (!s.playing || campaign?.paused || document.hidden) {
      inputs.current.clear();
      state.current = clearGridPressBuffer(state.current);
      countdownHud?.update();
      // A landing that won the level must not leave the avatar squashed
      // through the intermission: let the spring settle while paused.
      applyAvatarSquash(delta);
      advanceAvatarRig(
        avatarRig,
        clock.elapsedTime,
        delta,
        0,
        avatarAirborne(state.current),
        project.game?.controller?.type === "planet"
          ? undefined
          : flatFacing.current,
      );
      return;
    }
    const dt = Math.min(delta, 0.04);
    // Moving platforms and every other timed pose follow this clock, while
    // the avatar's step is capped. Below 25 fps, hold the clock back by the
    // part of the frame the avatar did not simulate so both advance together
    // and a jump lands where it would at full frame rate. This callback runs
    // first (priority -1): the gameplay step below and every later frame
    // callback read the same simulation time.
    if (delta > dt) clock.elapsedTime -= delta - dt;
    const pressed = input.consumePressed();
    if (pressed.length > 0)
      onInputLatencyRef.current?.(input.getLatencySnapshot());
    for (const action of pressed) session.queueInput(action);
    session.advanceFrame(dt, performance.now(), (delta - dt) * 1000);
    const didResetBeforeWorld = resetAvatar(true);
    const continuePhysics =
      !didResetBeforeWorld &&
      session.advanceWorld(
        project,
        state.current.position,
        dt,
        clock.elapsedTime,
        useOrb.getState().score,
      );
    const didReset = resetAvatar(true) || didResetBeforeWorld;
    const stepPhysics = continuePhysics && !didReset;
    const controller = project.game?.controller;
    const moveInput = playerGameplayInput(
      (action) => input.isHeld(action),
      didReset ? [] : pressed,
      controller,
      movementHeading,
    );
    const hierarchyScene = usesRuntimeSceneMatrices(project)
      ? resolveRuntimeScene(project)
      : undefined;
    const worldMatrices = hierarchyScene
      ? new Map(
          project.entities.map((entity) => [
            entity.id,
            runtimeEntityMatrix(
              hierarchyScene,
              entity,
              clock.elapsedTime,
              session.entityOverride(entity.id),
              session.entityOverride,
              session.catalogAttachmentPose,
            ),
          ]),
        )
      : undefined;
    const collected = useOrb.getState().score;
    const gameplayDelta =
      session.state && session.state.status !== "playing" ? 0 : dt;
    const result = stepPhysics
      ? stepGameplay(
          state.current,
          moveInput,
          project.entities
            .map((entity) =>
              gameplayEntityFromDisplayedRecipe(
                entity,
                displayedGameplayRecipes,
                recipeByEntity.get(entity.id) ?? "",
              ),
            )
            .map((entity) => session.effectiveEntity(entity))
            .filter((entity): entity is Entity => entity !== null),
          collected,
          clock.elapsedTime,
          gameplayDelta,
          session.collisionTargets,
          worldMatrices,
          controller,
          INTERACTIVE_GAMEPLAY_OPTIONS,
        )
      : settledGameplayFrame(state.current, collected);
    const facingX =
      controller?.type === "grid"
        ? result.position[0] - state.current.position[0]
        : moveInput.x;
    const facingZ =
      controller?.type === "grid"
        ? result.position[2] - state.current.position[2]
        : moveInput.z;
    if (stepPhysics)
      kickAvatarSquash(squash, state.current, result, gameplayDelta);
    const previousPosition = state.current.position;
    state.current = result;
    followStateRef.current = result;
    if (stepPhysics) {
      const beforeContacts = session.resetGeneration;
      session.emitContacts(result.contacts);
      if (session.resetGeneration === beforeContacts)
        session.emitCollections(result.collected);
    }
    const resetAfterEvents = resetAvatar(true);
    if (
      !resetAfterEvents &&
      result.collected.length !== useOrb.getState().score.length
    )
      s.set({ score: result.collected });
    if (campaign && !session.error) {
      const checkpoint = session.takeCheckpointUpdate();
      if (checkpoint !== undefined) campaign.onCheckpoint(checkpoint);
    }
    if (session.state) {
      const current = useOrb.getState();
      const won = session.state.status === "won",
        lost = session.state.status === "lost";
      if (
        current.gameScore !== session.state.score ||
        current.won !== won ||
        current.lost !== lost
      )
        s.set({ gameScore: session.state.score, won, lost });
      if (won && !session.error) campaign?.onWin(session.state);
      if (session.error && current.error !== session.error.message)
        s.set({ error: session.error.message });
    } else if (result.won && !s.won) s.set({ won: true });
    countdownHud?.update(session.error ? undefined : session.state);
    if (gameplayObservationRequested()) {
      const observedEntities = project.entities.flatMap((entity) => {
        const effective = session.effectiveEntity(entity);
        if (!effective) return [];
        const matrix = worldMatrices?.get(entity.id);
        const position = matrix
          ? ([
              matrix.elements[12],
              matrix.elements[13],
              matrix.elements[14],
            ] as [number, number, number])
          : movingEntityPosition(effective, clock.elapsedTime);
        return [
          {
            id: entity.id,
            behavior: entity.behavior?.type ?? null,
            stage: effective.stage,
            position,
            scale: [...effective.scale] as [number, number, number],
          },
        ];
      });
      const latest = useOrb.getState();
      publishGameplayObservation({
        renderer: "webgl",
        projectId: project.id,
        revision: project.revision,
        simulationDeltaMs: dt * 1000,
        playing: latest.playing,
        player: state.current,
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
    }
    if (inputsReady.current) {
      markExperience(s.project.id, "controls");
      if (
        hasExperienceMilestone(s.project.id, "submission") &&
        !hasExperienceMilestone(s.project.id, "objective")
      ) {
        const objectiveIds = s.project.game
          ? collectGameProgramEntityIds(s.project.game)
          : s.project.entities
              .filter(
                (entity) =>
                  entity.behavior?.type === "portal" ||
                  entity.behavior?.type === "collect",
              )
              .map((entity) => entity.id);
        const hasObjective = s.project.game
          ? s.project.game.rules.some((rule) =>
              rule.actions.some(
                (action) => action.type === "win" || action.type === "lose",
              ),
            )
          : s.project.entities.some(
              (entity) => entity.behavior?.type === "portal",
            );
        if (
          hasObjective &&
          !session.error &&
          objectiveIds.every((id) => {
            const entity = s.project.entities.find(
              (candidate) => candidate.id === id,
            );
            return displayedGameplayRecipeMatchesCurrent(
              displayedGameplayRecipes.get(id),
              entity ? formationRecipeIdentity(entity) : undefined,
              entity?.stage,
            );
          })
        )
          markExperience(s.project.id, "objective");
      }
    }
    if (inputsReady.current && !announcedReady.current) {
      announcedReady.current = true;
      onReady?.();
    }
    ref.current.position.set(...state.current.position);
    if (controller?.type === "planet") {
      ref.current.quaternion.set(
        ...planetPlayerQuaternion(state.current, controller),
      );
    } else {
      if (!resetAfterEvents && (facingX || facingZ))
        flatFacing.current = Math.atan2(facingX, facingZ);
      ref.current.rotation.set(0, flatFacing.current, 0);
    }
    applyAvatarSquash(delta);
    // The walk follows the distance walked under the player's own input (a
    // grid step is its own input); a respawn or a carried ride walks none.
    const walked =
      stepPhysics &&
      !resetAfterEvents &&
      (controller?.type === "grid" || moveInput.x || moveInput.z)
        ? controller?.type === "planet"
          ? Math.hypot(
              result.position[0] - previousPosition[0],
              result.position[1] - previousPosition[1],
              result.position[2] - previousPosition[2],
            )
          : Math.hypot(
              result.position[0] - previousPosition[0],
              result.position[2] - previousPosition[2],
            )
        : 0;
    advanceAvatarRig(
      avatarRig,
      clock.elapsedTime,
      delta,
      walked,
      avatarAirborne(state.current),
      controller?.type === "planet" ? undefined : flatFacing.current,
    );
  }, -1);
  return (
    <group ref={ref}>
      <mesh
        ref={anchorRef}
        name="player-anchor"
        geometry={avatarAnchor().geometry}
        material={avatarAnchor().material}
        raycast={ignoreRaycast}
      />
      <mesh
        ref={silhouetteRef}
        name="player-avatar-silhouette"
        geometry={avatarGeometry()}
        material={silhouetteMaterial}
        renderOrder={AVATAR_SILHOUETTE_RENDER_ORDER}
        raycast={ignoreRaycast}
      />
      <PlayerAvatar rig={avatarRig} accent={avatarAccent} meshRef={avatarRef} />
    </group>
  );
}
const WORLD_TERRAIN_GRID_SEGMENTS = 16;

function createWorldTerrainChunkGeometry(
  chunk: WorldTerrainChunkKey,
): THREE.BufferGeometry {
  const size = worldTerrainChunkSize(chunk.lod);
  const stride = WORLD_TERRAIN_GRID_SEGMENTS + 1;
  const vertexCount = stride * stride;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const indices: number[] = [];
  for (let row = 0; row <= WORLD_TERRAIN_GRID_SEGMENTS; row++) {
    for (let column = 0; column <= WORLD_TERRAIN_GRID_SEGMENTS; column++) {
      const u = column / WORLD_TERRAIN_GRID_SEGMENTS;
      const v = row / WORLD_TERRAIN_GRID_SEGMENTS;
      const sample = sampleWorldTerrainChunk(chunk, u, v);
      const vertex = row * stride + column;
      const offset = vertex * 3;
      positions[offset] = u * size;
      positions[offset + 1] = 0;
      positions[offset + 2] = v * size;
      const tone = 0.89 + sample.appearance * 0.22;
      colors[offset] = tone;
      colors[offset + 1] = tone;
      colors[offset + 2] = tone;

      if (
        column === WORLD_TERRAIN_GRID_SEGMENTS ||
        row === WORLD_TERRAIN_GRID_SEGMENTS
      )
        continue;
      const lowerLeft = vertex;
      const lowerRight = vertex + 1;
      const upperLeft = vertex + stride;
      const upperRight = upperLeft + 1;
      // X/Z coordinates are wound to face up toward world +Y.
      indices.push(
        lowerLeft,
        upperLeft,
        lowerRight,
        lowerRight,
        upperLeft,
        upperRight,
      );
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function WorldTerrainChunk({
  chunk,
  material,
}: {
  chunk: WorldTerrainChunkKey;
  material: THREE.MeshStandardMaterial;
}) {
  const size = worldTerrainChunkSize(chunk.lod);
  // Stable keyed chunks keep overlapping geometry. Geometry passed as a mesh
  // prop is not an R3F child, so dispose it when an evicted key unmounts.
  const geometry = useMemo(
    () => createWorldTerrainChunkGeometry(chunk),
    [chunk.lod, chunk.x, chunk.z],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh
      geometry={geometry}
      material={material}
      position={[chunk.x * size, 0, chunk.z * size]}
      receiveShadow
    />
  );
}

const perceptualFrom = { r: 0, g: 0, b: 0 };
const perceptualTo = { r: 0, g: 0, b: 0 };
/**
 * Mix two colours in sRGB rather than linear light, so a dark planet ground
 * settling into a bright project ground changes evenly to the eye instead of
 * brightening almost at once.
 */
function lerpColorPerceptual(
  out: THREE.Color,
  from: THREE.Color,
  to: THREE.Color,
  amount: number,
) {
  from.getRGB(perceptualFrom, THREE.SRGBColorSpace);
  to.getRGB(perceptualTo, THREE.SRGBColorSpace);
  const mix = THREE.MathUtils.lerp;
  return out.setRGB(
    mix(perceptualFrom.r, perceptualTo.r, amount),
    mix(perceptualFrom.g, perceptualTo.g, amount),
    mix(perceptualFrom.b, perceptualTo.b, amount),
    THREE.SRGBColorSpace,
  );
}

const landingGroundColors = new WeakMap<LandingOrbTheme, THREE.Color>();
/**
 * The planet colour under the landing parcel. The descent always lands on
 * the globe's front face (+Z in its art frame), so average a small cap there.
 */
function landingGroundColor(theme: LandingOrbTheme): THREE.Color {
  const cached = landingGroundColors.get(theme);
  if (cached) return cached;
  const art = landingOrbArt(theme);
  const sum = [0, 0, 0];
  const samples = 49;
  for (let index = 0; index < samples; index++) {
    const angle = index * 2.399963;
    const radius = 0.09 * Math.sqrt((index + 0.5) / samples);
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const { color } = sculptedOrbSurface(
      theme,
      art,
      x,
      y,
      Math.sqrt(1 - x * x - y * y),
    );
    for (let channel = 0; channel < 3; channel++)
      sum[channel] += color[channel];
  }
  const color = new THREE.Color().setRGB(
    sum[0] / samples / 255,
    sum[1] / samples / 255,
    sum[2] / samples / 255,
    THREE.SRGBColorSpace,
  );
  landingGroundColors.set(theme, color);
  return color;
}

/** Eases a rendered environment colour toward its target; reduced motion snaps. */
class EnvironmentColorTween {
  readonly shown = new THREE.Color();
  private readonly from = new THREE.Color();
  private readonly to = new THREE.Color();
  private target: string | undefined;
  private elapsed = Infinity;

  step(target: string, dt: number): THREE.Color {
    if (this.target === undefined) {
      this.target = target;
      this.shown.set(target);
      return this.shown;
    }
    if (target !== this.target) {
      this.target = target;
      this.from.copy(this.shown);
      this.to.set(target);
      this.elapsed = 0;
    }
    if (this.elapsed < ENVIRONMENT_TWEEN_SECONDS) {
      this.elapsed += dt;
      const amount = environmentTweenAmount(this.elapsed, reduced());
      if (amount >= 1) this.elapsed = Infinity;
      this.shown.lerpColors(this.from, this.to, amount);
    }
    return this.shown;
  }
}

/** Metres of clear ground kept around the content's footprint. */
const TERRAIN_HAZE_CONTENT_MARGIN = 2;

function WorkspaceTerrain({
  chunks,
  color,
  horizon,
  fogged,
  landingTheme,
  progress,
  focus,
  content,
  stageStrength,
}: {
  chunks: readonly WorldTerrainChunkKey[];
  color: string;
  /** Sky colour at the horizon; distant ground fades into it. */
  horizon: string;
  /** Scene fog already fades distant ground. */
  fogged: boolean;
  landingTheme: LandingOrbTheme;
  progress: React.RefObject<number>;
  focus: React.RefObject<CameraFocus | undefined>;
  /** World content footprint; the ground under it never takes haze. */
  content: ContentFootprint | undefined;
  /** How much the meadow beyond the content darkens (lighting profile). */
  stageStrength: number;
}) {
  const group = useRef<THREE.Group>(null);
  const {
    material,
    noiseTexture,
    haze,
    distance,
    patches,
    horizonUniform,
    stage,
  } = useMemo(() => {
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      // Ground takes less image-based fill than objects, so key-lit grass,
      // shade and contact shadows separate.
      envMapIntensity: 0.2,
      // A floor whose top sits at y = 0 is coplanar with the ground: push
      // the ground back in depth so it loses every tie instead of striping
      // through the floor. One unit covers depth rounding; a sixteenth of a
      // pixel's depth slope covers rasterizers that snap vertices to only
      // 1/16 px at grazing views. Anything just below the ground within the
      // offset shows through, so it stays this small: a whole pixel of slope
      // (factor 1) drew a sunk floor slab's side as a light line along every
      // wall base. Render state only; the program is unchanged.
      polygonOffset: true,
      polygonOffsetFactor: 1 / 16,
      polygonOffsetUnits: 1,
    });
    // Fade the distant plane into the sky while the camera approaches its
    // editing pose. The opaque terrain shader needs no extra fragment math.
    const haze = { value: 0 };
    // Aerial perspective: distant ground fades into the horizon colour (in
    // output colour space, after tone mapping, like scene fog) so the world
    // reads as a lit diorama with depth instead of a flat floor.
    const distance = { value: new THREE.Vector3(40, 180, 0) };
    const patches = { value: 0 };
    const horizonUniform = { value: new THREE.Color() };
    // The content stands in a pool of sunlit meadow; the ground beyond its
    // footprint darkens softly before the horizon haze. The footprint is a
    // world rectangle (centre x and z, half widths); the falloff runs from
    // x to y metres outside it, z is its strength.
    const stage = { value: new THREE.Vector4(0, 0, 0, 0) };
    const stageFalloff = { value: new THREE.Vector3(1, 2, 0) };
    const noise = { value: createTerrainNoiseTexture() };
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTerrainHaze = haze;
      shader.uniforms.uTerrainDistance = distance;
      shader.uniforms.uTerrainPatches = patches;
      shader.uniforms.uTerrainHorizon = horizonUniform;
      shader.uniforms.uTerrainStage = stage;
      shader.uniforms.uTerrainStageFalloff = stageFalloff;
      shader.uniforms.uTerrainNoise = noise;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vTerrainPlane;",
        )
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvTerrainPlane = (modelMatrix * vec4(transformed, 1.0)).xz;",
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform float uTerrainHaze;
uniform float uTerrainPatches;
uniform vec3 uTerrainDistance;
uniform vec3 uTerrainHorizon;
uniform vec4 uTerrainStage;
uniform vec3 uTerrainStageFalloff;
uniform sampler2D uTerrainNoise;
varying vec2 vTerrainPlane;
// Meadow patches. Every frequency is a whole number of cycles per 1024 m
// render-origin cell, so rebasing never shifts the pattern.
float orbsieTerrainPatch(vec2 p, float detail) {
  const float cycle = 6.283185307 / 1024.0;
  float broad = sin(p.x * cycle * 37.0 + sin(p.y * cycle * 23.0) * 1.7);
  float across = sin(p.y * cycle * 41.0 - p.x * cycle * 17.0);
  float mid = sin(p.x * cycle * 71.0 + p.y * cycle * 29.0 + sin(p.y * cycle * 53.0) * 1.3);
  float fine = sin((p.x + p.y) * cycle * 131.0) * sin((p.x - p.y) * cycle * 113.0);
  return smoothstep(-0.95, 0.95, broad * 0.42 + across * 0.28 + (mid * 0.3 + fine * 0.14) * detail);
}
// Grass clumps a few metres and a metre across, -1 to 1: a mipmapped noise
// tile sampled at two scales (16 m and 40.96 m tiles, whole numbers per
// 1024 m), so detail fades to neutral far away instead of shimmering.
float orbsieTerrainTufts(vec2 p) {
  float near = texture2D(uTerrainNoise, p * (1.0 / 16.0)).r;
  float broad = texture2D(uTerrainNoise, p * (1.0 / 40.96) + 0.37).r;
  return (near * 0.75 + broad * 0.25) * 2.0 - 1.0;
}`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
{
  float viewDistance = length(vViewPosition);
  float patchFade = 1.0 - smoothstep(80.0, 220.0, viewDistance);
  float detail = 1.0 - smoothstep(35.0, 100.0, viewDistance);
  float meadow = mix(0.5, orbsieTerrainPatch(vTerrainPlane, detail), patchFade * uTerrainPatches);
  // Deeper hollows and sunny swells around a neutral mean, so the ground's
  // own colour is unchanged on average.
  diffuseColor.rgb *= mix(vec3(0.76, 0.84, 0.92), vec3(1.2, 1.13, 1.02), meadow);
  // Light and dark grass clumps.
  diffuseColor.rgb *= 1.0 + 0.2 * orbsieTerrainTufts(vTerrainPlane) * uTerrainPatches;
  // The ground around what the camera looks at stays brightest.
  vec2 outside = max(abs(vTerrainPlane - uTerrainStage.xy) - uTerrainStage.zw, 0.0);
  diffuseColor.rgb *= 1.0 - uTerrainStageFalloff.z * smoothstep(uTerrainStageFalloff.x, uTerrainStageFalloff.y, length(outside));
}`,
        )
        .replace(
          "#include <lights_fragment_end>",
          // Grass scatters rather than reflects: a dielectric's 4% specular
          // would grey out dark and saturated grounds.
          "#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.2;\nreflectedLight.indirectSpecular *= 0.2;",
        )
        .replace(
          "#include <opaque_fragment>",
          `#ifndef OPAQUE
          diffuseColor.a *= 1.0 - uTerrainHaze * smoothstep(24.0, 80.0, length(vViewPosition));
          #endif
          #include <opaque_fragment>`,
        )
        .replace(
          "#include <fog_fragment>",
          `#include <fog_fragment>
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uTerrainHorizon, uTerrainDistance.z * smoothstep(uTerrainDistance.x, uTerrainDistance.y, length(vViewPosition)));`,
        );
    };
    material.customProgramCacheKey = () => "orbsie-workspace-terrain-v4";
    return {
      material,
      noiseTexture: noise.value,
      haze,
      distance,
      patches,
      horizonUniform,
      stage: { footprint: stage.value, falloff: stageFalloff.value },
    };
  }, []);
  const ground = useMemo(() => new EnvironmentColorTween(), []);
  const sky = useMemo(() => new EnvironmentColorTween(), []);
  useEffect(
    () => () => {
      material.dispose();
      noiseTexture.dispose();
    },
    [material, noiseTexture],
  );
  const scene = useThree((state) => state.scene);
  useEffect(() => () => void terrainLightness.delete(scene), [scene]);
  const focusPoint = useMemo(() => new THREE.Vector3(), []);
  const contentPoint = useMemo(() => new THREE.Vector3(), []);
  const stageRange = useMemo(
    () => content && terrainStageRange(content.radius),
    [content],
  );
  const [cameraPoint, contentCentre] = useMemo(
    (): [number, number, number][] => [
      [0, 0, 0],
      [0, 0, 0],
    ],
    [],
  );
  useFrame(({ camera }, dt) => {
    if (!group.current) return;
    const p = progress.current;
    // Clear through the framed content, then a bright band of horizon haze
    // behind it, measured from the camera's real distance to its focus.
    // Objects take no haze, so the band also starts past the content's far
    // edge (with room for the player and moving pieces) and nothing stands
    // on horizon-coloured ground.
    const target = focus.current?.target;
    const contentReach = content
      ? contentGroundReach(
          camera.position.toArray(cameraPoint),
          contentPoint
            .set(...content.center)
            .applyMatrix4(group.current.matrixWorld)
            .toArray(contentCentre),
          content.radius,
          TERRAIN_HAZE_CONTENT_MARGIN,
        )
      : 0;
    const [near, far] = terrainHazeRange(
      target
        ? camera.position.distanceTo(focusPoint.set(...target))
        : (focus.current?.distance ?? 0),
      contentReach,
    );
    const landed = landingGroundBlend(p);
    distance.value.set(near, far, fogged ? 0 : 0.9 * landed);
    sky.step(horizon, dt).getRGB(horizonUniform.value, THREE.SRGBColorSpace);
    // The parcel lands in the planet's own colour, then settles into the
    // project's ground; environment changes ease in.
    lerpColorPerceptual(
      material.color,
      landingGroundColor(landingTheme),
      ground.step(color, dt),
      landed,
    );
    const { r, g, b } = material.color.getRGB(
      terrainLightnessRgb,
      THREE.SRGBColorSpace,
    );
    terrainLightness.set(scene, 0.2126 * r + 0.7152 * g + 0.0722 * b);
    patches.value = landed;
    if (content && stageRange) {
      stage.footprint.set(
        contentPoint.x,
        contentPoint.z,
        content.halfExtent[0],
        content.halfExtent[1],
      );
      stage.falloff.set(
        stageRange[0],
        stageRange[1],
        stageStrength * landed,
      );
    } else stage.falloff.z = 0;
    const opacity = smoothTransition(p, 0.5, 0.94);
    group.current.visible = opacity > 0;
    if (!group.current.visible) return;
    haze.value = 1 - smoothTransition(p, 0.78, 0.94);
    setSurfaceOpacity(material, opacity);
  }, -0.25);

  return (
    <group ref={group} visible={false} renderOrder={-2}>
      {chunks.map((chunk) => (
        <WorldTerrainChunk
          key={`${chunk.lod}:${chunk.x}:${chunk.z}`}
          chunk={chunk}
          material={material}
        />
      ))}
    </group>
  );
}

function applyWebGLRenderOrigin(
  workspaceFrame: THREE.Group | null,
  origin: RenderOriginVec3,
) {
  workspaceFrame?.position.set(-origin[0], -origin[1], -origin[2]);
}

type GameplayRenderVisibility = {
  frustum: THREE.Frustum;
  projectionView: THREE.Matrix4;
  ready: boolean;
};

function finiteBox(box: THREE.Box3): boolean {
  return (
    Number.isFinite(box.min.x) &&
    Number.isFinite(box.min.y) &&
    Number.isFinite(box.min.z) &&
    Number.isFinite(box.max.x) &&
    Number.isFinite(box.max.y) &&
    Number.isFinite(box.max.z) &&
    box.min.x <= box.max.x &&
    box.min.y <= box.max.y &&
    box.min.z <= box.max.z
  );
}

function webGLGeometryBounds(
  geometry: THREE.BufferGeometry,
): THREE.Box3 | null {
  if (geometry.userData.orbsieCatalogArticulated)
    return geometry.boundingBox && finiteBox(geometry.boundingBox)
      ? geometry.boundingBox
      : null;
  if (webGLGeometryBoundsCache.has(geometry))
    return webGLGeometryBoundsCache.get(geometry) ?? null;
  let localBounds: THREE.Box3 | null = null;
  try {
    geometry.computeBoundingBox();
    if (geometry.boundingBox && finiteBox(geometry.boundingBox)) {
      localBounds = geometry.boundingBox.clone();
      const from = geometry.getAttribute("aFrom");
      if (from && from.itemSize >= 3) {
        const point = new THREE.Vector3();
        for (let index = 0; index < from.count; index++) {
          point.set(from.getX(index), from.getY(index), from.getZ(index));
          if (
            !Number.isFinite(point.x) ||
            !Number.isFinite(point.y) ||
            !Number.isFinite(point.z)
          ) {
            localBounds = null;
            break;
          }
          localBounds.expandByPoint(point);
        }
      }
      if (!localBounds || !finiteBox(localBounds)) localBounds = null;
    }
  } catch {
    // Unclassifiable bounds are retained for gameplay but cannot prove a draw.
  }
  webGLGeometryBoundsCache.set(geometry, localBounds);
  return localBounds;
}

/** Only a finite transformed geometry bound may suppress gameplay drawing. */
export function webGLGeometryVisibleInFrustum(
  geometry: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  frustum: THREE.Frustum,
  transformedBounds = new THREE.Box3(),
): boolean {
  const localBounds = webGLGeometryBounds(geometry);
  if (!localBounds || !worldMatrix.elements.every(Number.isFinite)) return true;
  try {
    transformedBounds.copy(localBounds).applyMatrix4(worldMatrix);
    if (!finiteBox(transformedBounds)) return true;
    return frustum.intersectsBox(transformedBounds);
  } catch {
    return true;
  }
}

/** Require a finite real geometry bound before using a frustum as draw evidence. */
function webGLGeometryIntersectsFrustum(
  geometry: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  frustum: THREE.Frustum,
  transformedBounds = new THREE.Box3(),
  margin = 0,
): boolean {
  const localBounds = webGLGeometryBounds(geometry);
  if (!localBounds || !worldMatrix.elements.every(Number.isFinite))
    return false;
  try {
    transformedBounds.copy(localBounds).applyMatrix4(worldMatrix);
    if (!finiteBox(transformedBounds)) return false;
    if (margin > 0) transformedBounds.expandByScalar(margin);
    return frustum.intersectsBox(transformedBounds);
  } catch {
    return false;
  }
}

function isWorkspaceWebGLRender(
  renderer: THREE.WebGLRenderer,
  renderCamera: THREE.Camera,
  mainCamera: THREE.Camera,
  expectedRenderFrame: WorkspaceRenderFrameRef,
): boolean {
  return (
    renderCamera === mainCamera &&
    expectedRenderFrame.current !== undefined &&
    renderer.info.render.frame === expectedRenderFrame.current &&
    renderer.getRenderTarget() === null &&
    renderer.domElement.isConnected
  );
}

function updateGameplayRenderVisibility(
  state: GameplayRenderVisibility,
  camera: THREE.Camera,
): boolean {
  try {
    camera.updateMatrixWorld(true);
    state.projectionView.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    if (!state.projectionView.elements.every(Number.isFinite)) return false;
    state.frustum.setFromProjectionMatrix(state.projectionView);
    return state.frustum.planes.every(
      (plane) =>
        Number.isFinite(plane.constant) &&
        Number.isFinite(plane.normal.x) &&
        Number.isFinite(plane.normal.y) &&
        Number.isFinite(plane.normal.z),
    );
  } catch {
    return false;
  }
}

type FormationResidencyView = Readonly<{
  visibleIds: ReadonlySet<string>;
  /** Visible objects tall enough on screen that a proxy box would show. */
  prominentIds: ReadonlySet<string>;
}>;

function prominentFormationIds(
  visibleIds: ReadonlySet<string>,
  proxyBoundsByEntity: ReadonlyMap<
    string,
    FormationProxyVisualBounds | undefined
  >,
  navigation: WorldNavigationProjectState["navigation"],
  viewportHeight: number,
): ReadonlySet<string> {
  const prominent = new Set<string>();
  const viewer = worldNavigationCameraPose(navigation).position;
  for (const id of visibleIds) {
    const bounds = proxyBoundsByEntity.get(id);
    if (
      bounds &&
      formationProjectedSizePx(
        bounds,
        viewer,
        ORB_LANDING_FOV,
        viewportHeight,
      ) >= FORMATION_PROMINENT_PROJECTED_PX
    )
      prominent.add(id);
  }
  return prominent;
}

// Visibility runs from the frame loop while the view moves; reuse one camera.
const navigationVisibilityCamera = new THREE.PerspectiveCamera();

/**
 * Use the same navigation pose and projection as the WebGL camera. A margin
 * widens the culling frustum (0.15 = 15% wider) so objects are drawable just
 * before a moving view reaches them.
 */
export function visibleWebGLNavigationEntityIds(
  project: Project,
  boundsByEntity: WorldNavigationEntityBounds,
  navigation: WorldNavigationProjectState["navigation"],
  viewportWidth: number,
  viewportHeight: number,
  frustumMargin = 0,
): ReadonlySet<string> {
  const allEntityIds = () => new Set(project.entities.map(({ id }) => id));
  if (
    !Number.isFinite(viewportWidth) ||
    viewportWidth <= 0 ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0
  )
    return allEntityIds();

  const aspect = viewportWidth / viewportHeight;
  let far = worldNavigationFarPlane(navigation);
  try {
    far = Math.max(
      far,
      navigation.distance +
        worldTerrainGroundViewRadius(
          navigation.distance,
          aspect,
          navigation.target[1],
          navigation.elevation,
        ),
    );
  } catch {
    // Fall back to the shared navigation far plane for unsupported viewports.
  }
  const camera = navigationVisibilityCamera;
  const margin =
    Number.isFinite(frustumMargin) && frustumMargin > 0 ? frustumMargin : 0;
  camera.fov =
    margin > 0
      ? (2 * Math.atan(Math.tan((43 * Math.PI) / 360) * (1 + margin)) * 180) /
        Math.PI
      : 43;
  camera.aspect = aspect;
  camera.near = 0.1;
  camera.far = far;
  camera.up.set(0, 1, 0);
  const pose = worldNavigationCameraPose(navigation);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  try {
    return selectVisibleWorldEntityIds(
      project.entities,
      boundsByEntity,
      camera,
    );
  } catch {
    return allEntityIds();
  }
}

/** What a rebuilt Scene needs to continue exactly where a lost one stopped. */
type ScenePlayResume = Readonly<{
  projectId: string;
  session: GameSessionSnapshot | undefined;
  player: PlayerState;
  elapsedTime: number;
  completionRecords: FormationCompletionRecords;
  displayedRecipes: DisplayedGameplayRecipeScope;
}>;


/** How a navigation command reached the world, for motion and commits. */
type NavigationDispatchOptions = Readonly<{
  /** Defaults to true; false for automatic framing and following. */
  userInitiated?: boolean;
  /** A frame_content of one selected object. */
  framesSelection?: boolean;
  /** frame_content that only re-centers and is not a whole-world overview. */
  keepsOverview?: boolean;
  /**
   * "gesture": direct manipulation, shown instantly and committed to React
   * after the gesture; "wheel": eased and committed after the wheel idles;
   * "discrete" (default): eased and committed immediately.
   */
  input?: "discrete" | "gesture" | "wheel";
  /** Overrides how the renderer presents the move (see `input`). */
  motion?: WorldNavigationMotionMode;
}>;
type NavigationDispatch = (
  command: WorldNavigationCommand,
  options?: NavigationDispatchOptions,
) => boolean;

/** Fraction by which visibility culling looks past the frame edges. */
const NAVIGATION_VISIBILITY_MARGIN = 0.15;
/**
 * While the view moves, the drawn set is chosen with a wider margin and is
 * refreshed only when an object enters the normal margin outside it, so a
 * pan re-renders the scene a few times instead of on every pointer move.
 */
const NAVIGATION_MOVING_VISIBILITY_MARGIN = 0.4;
/** Upper bound on visibility refreshes while the view moves (10 Hz). */
const NAVIGATION_VISIBILITY_INTERVAL_MS = 100;

function terrainChunksFor(
  navigation: WorldNavigationProjectState["navigation"],
  aspect: number,
): readonly WorldTerrainChunkKey[] {
  try {
    return selectWorldTerrainChunks({
      focus: navigation.target,
      distance: navigation.distance,
      elevation: navigation.elevation,
      aspect,
    });
  } catch (error) {
    if (error instanceof RangeError) return [];
    throw error;
  }
}

function terrainChunkSetKey(chunks: readonly WorldTerrainChunkKey[]) {
  return chunks.map(({ lod, x, z }) => `${lod}:${x}:${z}`).join("|");
}

const Scene = memo(function Scene({
  onReady,
  onInputLatency,
  countdownHud,
  onGameFeedback,
  onNavigationReady,
  onNavigationCommand,
  onNavigationClickSuppression,
  clearNavigationGestures,
  clearNavigationClickFallback,
  consumeNavigationClick,
  navigationGestureController,
  navigationEnabled,
  navigation,
  getNavigation,
  navigationMotion,
  landingTheme,
  resume,
  playResumeSource,
  frameIdleSource,
  playFrameViewport,
}: {
  onReady?: () => void;
  onInputLatency?: (snapshot: PlayerInputLatencySnapshot) => void;
  countdownHud?: GameCountdownHudStore;
  onGameFeedback: GameProgramFeedbackListener;
  onNavigationReady?: () => void;
  onNavigationCommand: NavigationDispatch;
  onNavigationClickSuppression: (pointerId: number) => void;
  clearNavigationGestures: () => void;
  clearNavigationClickFallback: () => void;
  consumeNavigationClick: (pointerId?: number) => boolean;
  navigationGestureController: WorldNavigationGestureController;
  navigationEnabled: boolean;
  /** Committed renderer navigation (play overrides applied). */
  navigation: WorldNavigationProjectState["navigation"];
  /** Live editor goal, read every frame without a React commit. */
  getNavigation: () => WorldNavigationProjectState["navigation"];
  /** Displayed editor pose easing toward the goal. */
  navigationMotion: WorldNavigationMotion;
  landingTheme: LandingOrbTheme;
  /** Present only on a Canvas rebuilt after a lost WebGL context. */
  resume?: ScenePlayResume;
  playResumeSource?: {
    current: (() => ScenePlayResume | undefined) | undefined;
  };
  frameIdleSource?: { current: (() => boolean) | undefined };
  /** The unobscured canvas in Play, measured by the editor shell. */
  playFrameViewport?: { current: WorldNavigationFrameViewport | undefined };
}) {
  const project = useOrb(renderedProject);
  const projectId = project.id;
  const [sceneResume] = useState(() =>
    resume?.projectId === projectId ? resume : undefined,
  );
  const { session, resumedPlayer } = useMemo(() => {
    const session = new GameSession(
      createBrowserRigidBodySession,
      onGameFeedback,
    );
    // A restored session keeps its reset generation, so the avatar stays put.
    const resumedPlayer =
      sceneResume?.session && session.restore(sceneResume.session)
        ? {
            player: structuredClone(sceneResume.player),
            generation: session.resetGeneration,
          }
        : undefined;
    return { session, resumedPlayer };
  }, [onGameFeedback, sceneResume]);
  useEffect(() => () => session.dispose(), [session]);
  const phase = useOrb((s) => s.phase),
    revision = project.revision,
    entities = project.entities,
    environment = project.environment,
    playing = useOrb((s) => s.playing),
    selectedId = useOrb((s) => s.selected);
  const lighting = useMemo(
    () =>
      getWorldLighting(
        environment.sky,
        environment.ground,
        environment.artDirection?.lighting,
      ),
    [environment.sky, environment.ground, environment.artDirection?.lighting],
  );
  const { camera, size, gl, scene } = useThree();
  const clock = useThree((state) => state.clock);
  useLayoutEffect(() => {
    if (!sceneResume) return;
    // Moving platforms and authored motion read this clock; keep their phase.
    if (!clock.running) clock.start();
    clock.elapsedTime = sceneResume.elapsedTime;
  }, [clock, sceneResume]);
  const orbOpening = useMemo(
    () =>
      landingOrbOpeningFrame(size.width, size.height, landingTheme.hasRings),
    [size.width, size.height, landingTheme.hasRings],
  );
  const [orbQuality] = useState(
    () =>
      new LandingOrbQuality(
        orbOpening.radius * 2,
        maximumLandingRenderDpr(
          size.width,
          size.height,
          window.devicePixelRatio || 1,
        ),
      ),
  );
  const [orbTier, setOrbTier] = useState(orbQuality.tier);
  const [initialPlayerPosition] = useState(
    () => resumedPlayer?.player.position ?? playerSpawnForProject(project),
  );
  const playerStateRef = useRef<PlayerState>(
    resumedPlayer?.player ?? {
      position: initialPlayerPosition,
      velocityY: 0,
    },
  );
  const planetController =
    project.game?.controller?.type === "planet"
      ? project.game.controller
      : undefined;
  // Play judges residency from the follow camera at the player, refreshed
  // after short moves rather than from the centre of a 128 m cell.
  const [playbackResidencyFocus, setPlaybackResidencyFocus] = useState(() =>
    playbackFormationResidencyFocus(initialPlayerPosition, undefined),
  );
  const playbackResidencyFocusRef = useRef(playbackResidencyFocus);
  const navigationRaycaster = useMemo(() => new THREE.Raycaster(), []);
  const navigationNdc = useMemo(() => new THREE.Vector2(), []);
  const [followTerrainChunks, setFollowTerrainChunks] = useState<
    readonly WorldTerrainChunkKey[] | undefined
  >();
  const followTerrainSelectionKey = useRef<string | undefined>(undefined);
  const followTerrainChunkKey = useRef<string | undefined>(undefined);
  const terrainAspect =
    size.width > 0 && size.height > 0 ? size.width / size.height : 1;
  // Terrain, visibility, and residency follow the displayed pose from the
  // frame loop. Moving the view commits React state only when the chunk
  // set, the visible set, or the settled pose changes.
  const [terrainView, setTerrainView] = useState(() => {
    const chunks = terrainChunksFor(getNavigation(), terrainAspect);
    return { key: terrainChunkSetKey(chunks), chunks };
  });
  const terrainChunks = terrainView.chunks;
  const terrainSourceRef = useRef<{
    navigation?: WorldNavigationProjectState["navigation"];
    aspect: number;
  }>({ aspect: terrainAspect });
  const [visibilityView, setVisibilityView] = useState(() => ({
    navigation: getNavigation(),
    margin: NAVIGATION_VISIBILITY_MARGIN,
  }));
  const boundsByEntity = useMemo(
    () => worldNavigationBoundsByEntity(project),
    [project],
  );
  const hazeContent = useMemo(
    () => contentFootprint(boundsByEntity.values()),
    [boundsByEntity],
  );
  const reviewBoundsByEntityRef = useRef(boundsByEntity);
  const visibleEntityIds = useMemo(() => {
    if (!navigationEnabled || phase !== "editing" || playing) return undefined;
    const shown = visibleWebGLNavigationEntityIds(
      project,
      boundsByEntity,
      visibilityView.navigation,
      size.width,
      size.height,
      visibilityView.margin,
    );
    if (visibilityView.navigation === navigation) return shown;
    // A committed view is drawn before the camera arrives, so a discrete
    // move never shows its destination culled while the view catches up.
    const destination = visibleWebGLNavigationEntityIds(
      project,
      boundsByEntity,
      navigation,
      size.width,
      size.height,
      NAVIGATION_VISIBILITY_MARGIN,
    );
    return new Set([...shown, ...destination]);
  }, [
    boundsByEntity,
    navigation,
    visibilityView,
    navigationEnabled,
    phase,
    playing,
    project,
    size.height,
    size.width,
  ]);
  const visibleEntityIdsRef = useRef(visibleEntityIds);
  visibleEntityIdsRef.current = visibleEntityIds;
  // Residency ranks what is actually on screen (no culling margin), so an
  // object just past the edge never takes a full slot from a visible one.
  const cullingEnabled = visibleEntityIds !== undefined;
  const shownNavigation = visibilityView.navigation;
  const onScreenEntityIds = useMemo(() => {
    if (!cullingEnabled) return undefined;
    const shown = visibleWebGLNavigationEntityIds(
      project,
      boundsByEntity,
      shownNavigation,
      size.width,
      size.height,
    );
    if (shownNavigation === navigation) return shown;
    const destination = visibleWebGLNavigationEntityIds(
      project,
      boundsByEntity,
      navigation,
      size.width,
      size.height,
    );
    return new Set([...shown, ...destination]);
  }, [
    boundsByEntity,
    cullingEnabled,
    navigation,
    project,
    shownNavigation,
    size.height,
    size.width,
  ]);
  const visibilityCheckRef = useRef<{
    at: number;
    navigation?: WorldNavigationProjectState["navigation"];
  }>({ at: 0 });
  const formationCompletionRecords = useRef<FormationCompletionRecords>(
    sceneResume?.completionRecords ?? new Map(),
  );
  // At the last commit: each entity's recipe and shape, and the shape it
  // completed while only its colour has changed since (completion records
  // keep only current recipes).
  const formationShapes = useRef({
    projectId,
    current: new Map<string, FormationRecipeShape>(),
    completed: new Map<string, string>(),
  });
  const recipeByEntity = useMemo(
    () =>
      new Map(
        entities.map((entity): [string, string] => [
          entity.id,
          formationRecipeIdentity(entity),
        ]),
      ),
    [entities],
  );
  const displayedRecipeScopeRef = useRef<DisplayedGameplayRecipeScope>(
    sceneResume?.displayedRecipes ?? {
      projectId,
      registry: new Map(),
    },
  );
  displayedRecipeScopeRef.current = displayedGameplayRecipeScopeForProject(
    displayedRecipeScopeRef.current,
    projectId,
  );
  const displayedGameplayRecipes = displayedRecipeScopeRef.current.registry;
  useLayoutEffect(() => {
    if (!playResumeSource) return;
    const capture = (): ScenePlayResume => ({
      projectId,
      session: session.snapshot(performance.now()),
      player: structuredClone(playerStateRef.current),
      elapsedTime: clock.elapsedTime,
      completionRecords: formationCompletionRecords.current,
      displayedRecipes: displayedRecipeScopeRef.current,
    });
    playResumeSource.current = capture;
    return () => {
      if (playResumeSource.current === capture)
        playResumeSource.current = undefined;
    };
  }, [clock, playResumeSource, projectId, session]);
  // Every first seed shows the shared placeholder: prepare it after the
  // first frames rather than inside the first streamed record. Read-only
  // views and the standalone player never stream a build.
  const readOnly = useOrb((s) => s.readOnly);
  useEffect(() => {
    if (
      readOnly ||
      (typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
        ORBSIE_STANDALONE_PLAYER)
    )
      return;
    return formationPreparation.enqueue(prepareSeedPlaceholder);
  }, [readOnly]);
  const [completionEpoch, setCompletionEpoch] = useState(0);
  const completionRefreshPending = useRef(false);
  const notifyFormationComplete = useCallback(() => {
    if (completionRefreshPending.current) return;
    completionRefreshPending.current = true;
    queueMicrotask(() => {
      completionRefreshPending.current = false;
      setCompletionEpoch((current) => current + 1);
    });
  }, []);
  // The frame cadence may throttle only an editor scene with nothing
  // forming, nothing waiting for an authoring draw, no play session and no
  // moving platform (those animate in the editor too, and in hierarchical
  // scenes only through group.matrix).
  const formationsSettled = useMemo(() => {
    const completed = formationCompletionRecords.current.get(projectId);
    return entities.every(
      (entity) =>
        entity.stage === "ready" &&
        completed?.get(entity.id) === recipeByEntity.get(entity.id),
    );
    // completionEpoch publishes changes to the completion records.
  }, [completionEpoch, entities, projectId, recipeByEntity]);
  useLayoutEffect(() => {
    if (!frameIdleSource) return;
    const idle = () =>
      phase === "editing" &&
      !playing &&
      formationsSettled &&
      !entities.some(
        (entity) =>
          entityMovesContinuously(entity) ||
          hasPendingAuthoringDraw(projectId, entity),
      );
    frameIdleSource.current = idle;
    return () => {
      if (frameIdleSource.current === idle) frameIdleSource.current = undefined;
    };
  }, [entities, formationsSettled, frameIdleSource, phase, playing, projectId]);
  const resolvedScene = useMemo(() => {
    try {
      return resolveRuntimeScene(project);
    } catch {
      return undefined;
    }
  }, [project]);
  // The play camera's framing for this Play session: the spawn and the
  // goals near it, which framing model 2 keeps in the first frame.
  const playFraming = useMemo(
    () =>
      playing
        ? worldNavigationPlayFraming(
            project,
            playerSpawnForProject(project),
            resolvedScene,
          )
        : undefined,
    [playing, project, resolvedScene],
  );
  // The play camera's eased look-ahead and line of sight, and the boxes of
  // the entities that stay put, which it keeps out from in front of the
  // avatar (collectibles and moving pieces are never in the way for long).
  const [playCamera] = useState(() => new PlayCamera());
  const playOccluders = useMemo(() => {
    if (!playing) return undefined;
    const bounds = worldNavigationBoundsByEntity(project, {
      includeMotion: false,
    });
    return playCameraOccluders(
      project.entities.flatMap((entity) =>
        entity.behavior?.type === "collect" || entityMovesContinuously(entity)
          ? []
          : [bounds.get(entity.id)],
      ),
    );
  }, [playing, project]);
  const hierarchicalScene = useMemo(
    () => usesRuntimeSceneMatrices(project),
    [project],
  );
  const proxyBoundsByEntity = useMemo(() => {
    const visualBounds = new Map<
      string,
      FormationProxyVisualBounds | undefined
    >();
    if (!resolvedScene) {
      for (const entity of entities) visualBounds.set(entity.id, undefined);
      return visualBounds;
    }
    for (const entity of entities)
      visualBounds.set(
        entity.id,
        formationProxyVisualBounds(
          boundsByEntity.get(entity.id),
          resolvedScene.entities.get(entity.id),
        ),
      );
    return visualBounds;
  }, [boundsByEntity, entities, resolvedScene]);
  const residencyCandidates = useMemo(() => {
    const completed = formationCompletionRecords.current.get(projectId);
    const shapes =
      formationShapes.current.projectId === projectId
        ? formationShapes.current
        : undefined;
    return entities.map((entity) => {
      const recipeIdentity = recipeByEntity.get(entity.id) ?? "";
      const completedRecipeIdentity = completed?.get(entity.id);
      const shapeIdentity = formationRecipeShape(entity);
      return {
        id: entity.id,
        stage: entity.stage,
        recipeIdentity,
        completedRecipeIdentity,
        shapeIdentity,
        completedShapeIdentity: completedFormationShape(
          completedRecipeIdentity,
          { recipeIdentity, shape: shapeIdentity },
          shapes?.current.get(entity.id),
          shapes?.completed.get(entity.id),
        ),
        worldCenter: proxyBoundsByEntity.get(entity.id)?.center,
      };
    });
  }, [
    completionEpoch,
    entities,
    projectId,
    proxyBoundsByEntity,
    recipeByEntity,
  ]);
  const previousResidentScope = useRef<{
    projectId: string;
    residentIds: ReadonlySet<string>;
  }>({
    projectId,
    residentIds: new Set<string>(),
  });
  const residencyFocus = playing ? playbackResidencyFocus : navigation.target;
  const allEntityIds = useMemo(
    () => new Set(entities.map((entity) => entity.id)),
    [entities],
  );
  // What play residency sees from the follow camera at a focus.
  const playbackResidencyView = useCallback(
    (focus: WorldNavigationVec3): FormationResidencyView => {
      // The play camera's drawn view (look-ahead and line of sight
      // included) once it draws; the plain follow view before that.
      const follow =
        playCamera.viewAt(focus) ??
        worldNavigationFollowState(
          navigation,
          focus,
          {
            width: size.width,
            height: size.height,
            frameViewport: playFrameViewport?.current,
          },
          playFraming,
        );
      const visibleIds = visibleWebGLNavigationEntityIds(
        project,
        boundsByEntity,
        follow,
        size.width,
        size.height,
      );
      return {
        visibleIds,
        prominentIds: prominentFormationIds(
          visibleIds,
          proxyBoundsByEntity,
          follow,
          size.height,
        ),
      };
    },
    [
      boundsByEntity,
      navigation,
      playCamera,
      playFrameViewport,
      playFraming,
      project,
      proxyBoundsByEntity,
      size.height,
      size.width,
    ],
  );
  const residencyView = useMemo<FormationResidencyView>(() => {
    if (playing) return playbackResidencyView(playbackResidencyFocus);
    const visibleIds = onScreenEntityIds ?? allEntityIds;
    return {
      visibleIds,
      prominentIds: prominentFormationIds(
        visibleIds,
        proxyBoundsByEntity,
        navigation,
        size.height,
      ),
    };
  }, [
    allEntityIds,
    navigation,
    onScreenEntityIds,
    playbackResidencyFocus,
    playbackResidencyView,
    playing,
    proxyBoundsByEntity,
    size.height,
  ]);
  const residencyVisibleIds = residencyView.visibleIds;
  const [residentCeiling] = useState(() =>
    formationResidentCeiling({
      coarsePointer: matchMedia("(pointer: coarse)").matches,
      deviceMemory: (navigator as Navigator & { deviceMemory?: number })
        .deviceMemory,
    }),
  );
  // Collectibles and goals stay full formations while visible, so their
  // glint and ground ring show however small they are on screen; so do
  // catalog copies that one instanced batch can draw, which cost a matrix.
  const residencyPreferredIds = useMemo(() => {
    const preferred = new Set(worldEmphasis(entities, project.game).keys());
    if (phase !== "editing") return preferred;
    const completed = formationCompletionRecords.current.get(projectId);
    const gameplayIds = new Set(
      project.game ? collectGameProgramEntityIds(project.game) : [],
    );
    for (const { ids } of catalogStaticInstanceGroups(
      entities.map((entity) => ({
        entity,
        complete: completed?.get(entity.id) === recipeByEntity.get(entity.id),
        selected: entity.id === selectedId,
        bound: gameplayIds.has(entity.id),
        paletteColor: paletteColorForEntity(environment.artDirection, entity),
      })),
    ))
      for (const id of ids) preferred.add(id);
    return preferred;
  }, [
    completionEpoch,
    entities,
    environment.artDirection,
    phase,
    project.game,
    projectId,
    recipeByEntity,
    selectedId,
  ]);
  const selectResidency = useCallback(
    (
      focus: WorldNavigationVec3,
      view: FormationResidencyView,
      previousResidentIds: ReadonlySet<string> | undefined,
    ) =>
      selectFormationResidencyPresentation({
        candidates: residencyCandidates,
        focus,
        visibleIds: view.visibleIds,
        prominentIds: view.prominentIds,
        preferredIds: residencyPreferredIds,
        hardMaxResidents: residentCeiling,
        requiredFullIds: resolvedScene?.attachmentFormationIds,
        selectedId,
        previousResidentIds,
        enabled: phase === "editing" && (playing || navigationEnabled),
      }),
    [
      navigationEnabled,
      phase,
      playing,
      residencyCandidates,
      residencyPreferredIds,
      residentCeiling,
      resolvedScene,
      selectedId,
    ],
  );
  const residencyPresentation = useMemo(
    () =>
      selectResidency(
        residencyFocus,
        residencyView,
        previousResidentScope.current.projectId === projectId
          ? previousResidentScope.current.residentIds
          : undefined,
      ),
    [projectId, residencyFocus, residencyView, selectResidency],
  );
  // Play probes each new follow focus off the React path and re-renders the
  // Scene only when that would turn an on-screen proxy box into its model,
  // or after a long move.
  const playbackResidencyNeedsRender = useRef<
    (focus: WorldNavigationVec3) => boolean
  >(() => true);
  useLayoutEffect(() => {
    playbackResidencyNeedsRender.current = (focus) => {
      const view = playbackResidencyView(focus);
      return playbackResidencyNeedsCommit(
        selectResidency(focus, view, residencyPresentation.residentIds),
        residencyPresentation,
        view.prominentIds,
        Math.hypot(
          focus[0] - residencyFocus[0],
          focus[1] - residencyFocus[1],
          focus[2] - residencyFocus[2],
        ),
      );
    };
  }, [
    playbackResidencyView,
    residencyFocus,
    residencyPresentation,
    selectResidency,
  ]);
  // Mounted with the first lit entity and kept: the fixed light count then
  // never changes a program key as lamps form, hide, go proxy or are taken.
  const hasEntityLights = entities.some(({ light }) => light);
  const [entityLightPoolSize, setEntityLightPoolSize] = useState(0);
  if (hasEntityLights && entityLightPoolSize === 0)
    setEntityLightPoolSize(
      entityLightPoolSizeForDevice(matchMedia("(pointer: coarse)").matches),
    );
  // A proxy that was on screen keeps drawing after its entity is promoted,
  // until the Formation shows real geometry, so there is no empty frame
  // while an asset lease loads (the software renderer's displayed-lease rule).
  const [proxyHandoffs, setProxyHandoffs] = useState<FormationProxyHandoffs>(
    () => ({ projectId, startedAt: new Map() }),
  );
  const asyncFormationIds = useMemo(
    () =>
      new Set(
        entities
          .filter(
            ({ geometry }) =>
              geometry?.kind === "asset" || geometry?.kind === "generated",
          )
          .map(({ id }) => id),
      ),
    [entities],
  );
  const [handoffPresentation, setHandoffPresentation] = useState({
    projectId,
    presentation: residencyPresentation,
  });
  if (handoffPresentation.presentation !== residencyPresentation) {
    const shown = handoffPresentation;
    setHandoffPresentation({ projectId, presentation: residencyPresentation });
    setProxyHandoffs((current) =>
      reconcileFormationProxyHandoffs(current, {
        projectId,
        shownProxyIds:
          shown.projectId === projectId
            ? shown.presentation.proxyIds
            : undefined,
        residentIds: residencyPresentation.residentIds,
        nowMs: performance.now(),
        asyncIds: asyncFormationIds,
      }),
    );
  }
  const entityById = useMemo(
    () => new Map(entities.map((entity) => [entity.id, entity])),
    [entities],
  );
  const emphasisById = useMemo(
    () => worldEmphasis(entities, project.game),
    [entities, project.game],
  );
  const catalogInstances = useMemo<CatalogInstanceRegistry>(
    () => new Map(),
    [projectId],
  );
  const catalogInstanceGroups = useMemo(() => {
    if (phase !== "editing") return [];
    const completed = formationCompletionRecords.current.get(projectId);
    const gameplayIds = new Set(
      project.game ? collectGameProgramEntityIds(project.game) : [],
    );
    return catalogStaticInstanceGroups(
      entities
        .filter(({ id }) => residencyPresentation.fullFormationIds.has(id))
        .map((entity) => ({
          entity,
          complete: completed?.get(entity.id) === recipeByEntity.get(entity.id),
          selected: entity.id === selectedId,
          bound: gameplayIds.has(entity.id),
          paletteColor: paletteColorForEntity(environment.artDirection, entity),
        })),
    );
  }, [
    completionEpoch,
    entities,
    environment.artDirection,
    phase,
    project.game,
    projectId,
    recipeByEntity,
    residencyPresentation.fullFormationIds,
    selectedId,
  ]);
  const catalogInstanceIds = useMemo(
    () => new Set(catalogInstanceGroups.flatMap(({ ids }) => ids)),
    [catalogInstanceGroups],
  );
  useLayoutEffect(() => {
    previousResidentScope.current = {
      projectId,
      residentIds: residencyPresentation.residentIds,
    };
  }, [projectId, residencyPresentation.residentIds]);
  const navigationEnabledRef = useRef(navigationEnabled);
  navigationEnabledRef.current =
    navigationEnabled && phase === "editing" && !playing;
  const reviewEntitiesRef = useRef(entities);
  useLayoutEffect(() => {
    // A completed shape is remembered across colour changes, and forgotten
    // when the shape itself changes.
    const records = formationCompletionRecords.current.get(projectId);
    const previous =
      formationShapes.current.projectId === projectId
        ? formationShapes.current
        : undefined;
    const current = new Map<string, FormationRecipeShape>();
    const completed = new Map<string, string>();
    for (const entity of entities) {
      const shown = {
        recipeIdentity: recipeByEntity.get(entity.id) ?? "",
        shape: formationRecipeShape(entity),
      };
      current.set(entity.id, shown);
      const shape = completedFormationShape(
        records?.get(entity.id),
        shown,
        previous?.current.get(entity.id),
        previous?.completed.get(entity.id),
      );
      if (shape !== undefined) completed.set(entity.id, shape);
    }
    formationShapes.current = { projectId, current, completed };
    reconcileFormationCompletionRecords(
      formationCompletionRecords.current,
      projectId,
      recipeByEntity,
    );
  }, [entities, projectId, recipeByEntity]);
  useLayoutEffect(() => {
    // A proxy box draws its entity's current colour: a recolored entity it
    // stands for has finished, and shows at once when it is promoted.
    const shapes = formationShapes.current;
    if (shapes.projectId !== projectId) return;
    let marked = false;
    for (const id of residencyPresentation.proxyIds) {
      const recipe = recipeByEntity.get(id);
      if (
        recipe === undefined ||
        shapes.current.get(id)?.recipeIdentity !== recipe ||
        !shapes.completed.has(id)
      )
        continue;
      let records = formationCompletionRecords.current.get(projectId);
      if (records?.get(id) === recipe) continue;
      if (!records) {
        records = new Map();
        formationCompletionRecords.current.set(projectId, records);
      }
      records.set(id, recipe);
      marked = true;
    }
    if (marked) notifyFormationComplete();
  }, [
    notifyFormationComplete,
    projectId,
    recipeByEntity,
    residencyPresentation,
  ]);
  useLayoutEffect(() => {
    const currentIds = new Set(entities.map((entity) => entity.id));
    for (const id of displayedGameplayRecipes.keys())
      if (!currentIds.has(id)) displayedGameplayRecipes.delete(id);
  }, [displayedGameplayRecipes, entities]);
  const reviewFrameRef = useRef<
    | {
        projectId: string;
        revision: number;
        workspaceSettled: boolean;
      }
    | undefined
  >(undefined);
  const reviewFramePendingRef = useRef<
    | { projectId: string; revision: number; workspaceSettled: boolean }
    | undefined
  >(undefined);
  const reviewMetaRef = useRef({ projectId, revision, phase });
  const currentRevision = useCallback(() => reviewMetaRef.current.revision, []);
  useLayoutEffect(() => {
    reviewEntitiesRef.current = entities;
    reviewBoundsByEntityRef.current = boundsByEntity;
    reviewMetaRef.current = { projectId, revision, phase };
    notifySceneReviewCaptureChanged();
  }, [boundsByEntity, entities, phase, projectId, revision]);
  const formationReviewStates = useRef(new Map<string, FormationReviewState>());
  const reviewMounted = useRef(false);
  const setFormationReviewState = useCallback(
    (id: string, state: FormationReviewState | undefined) => {
      if (state) formationReviewStates.current.set(id, state);
      else formationReviewStates.current.delete(id);
      notifySceneReviewCaptureChanged();
    },
    [],
  );
  useFrame(() => {
    if (!proxyHandoffs.startedAt.size) return;
    // Ready means the formation committed its geometry, so this frame draws
    // it alongside the proxy and the next commit removes the proxy.
    const displayed = (id: string) => {
      const state = formationReviewStates.current.get(id)?.();
      return Boolean(state && (state.ready || state.failed));
    };
    const nowMs = performance.now();
    if (
      releaseFormationProxyHandoffs(proxyHandoffs, displayed, nowMs) !==
      proxyHandoffs
    )
      setProxyHandoffs((current) =>
        releaseFormationProxyHandoffs(current, displayed, nowMs),
      );
  });
  useEffect(() => {
    reviewMounted.current = true;
    const source = {
      renderer: "webgl",
      getState: (): SceneReviewSourceState => {
        const meta = reviewMetaRef.current;
        const expectedIds = reviewEntitiesRef.current.map(
          (entity) => entity.id,
        );
        const states = expectedIds.map((id) =>
          formationReviewStates.current.get(id)?.(),
        );
        const pendingAssetIds = expectedIds.filter((_, index) => {
          const state = states[index];
          return !state || state.pending;
        });
        const failedAssetIds = expectedIds.filter(
          (_, index) => states[index]?.failed,
        );
        const readyAssetIds = expectedIds.filter(
          (_, index) => states[index]?.ready,
        );
        const errors = states.flatMap((state) =>
          state?.error ? [state.error] : [],
        );
        const formationsReady =
          states.length === expectedIds.length && states.every(Boolean);
        const formationRevision = formationsReady
          ? expectedIds.length > 0
            ? Math.min(...states.map((state) => state!.renderedRevision))
            : meta.revision
          : -1;
        const frame = reviewFrameRef.current;
        const frameMatches =
          frame?.projectId === meta.projectId &&
          frame.revision === meta.revision;
        return {
          renderer: "webgl",
          projectId: meta.projectId,
          revision: meta.revision,
          renderedRevision: frameMatches ? formationRevision : -1,
          transitionSettled:
            meta.phase === "editing" && frameMatches && frame.workspaceSettled,
          mounted: reviewMounted.current,
          readyAssetIds,
          pendingAssetIds,
          failedAssetIds,
          errors,
        };
      },
      capture: () => {
        gl.render(scene, camera);
        return captureSceneCanvas(gl.domElement, {
          boundsByEntity: reviewBoundsByEntityRef.current.values(),
          viewMatrix: camera.matrixWorldInverse.elements,
          projectionMatrix: camera.projectionMatrix.elements,
          renderOrigin: renderOrigin.current,
        });
      },
      captureModelViews:
        typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
        ORBSIE_STANDALONE_PLAYER
          ? undefined
          : async (
              selectedEntityId: string | undefined,
              signal: AbortSignal,
            ) => {
              const snapshot = renderedProject(useOrb.getState());
              const { captureModelReviewViews } =
                await import("@/lib/scene-review-views");
              return captureModelReviewViews(
                gl,
                snapshot,
                selectedEntityId,
                signal,
              );
            },
      getCameraView: () =>
        sceneReviewCameraViewFromMatrixWorld(
          camera.matrixWorld.elements,
          renderOrigin.current,
        ),
    } as const;
    const unregister = registerSceneReviewCaptureSource(source);
    const fixtureProbe = (
      globalThis as typeof globalThis & {
        __orbsieSceneReviewFixture?: {
          webgl?: {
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
    if (fixtureProbe) fixtureProbe.webgl = fixtureEntry;
    notifySceneReviewCaptureChanged();
    return () => {
      reviewMounted.current = false;
      reviewFramePendingRef.current = undefined;
      reviewFrameRef.current = undefined;
      if (fixtureProbe?.webgl === fixtureEntry) delete fixtureProbe.webgl;
      unregister();
      notifySceneReviewCaptureChanged();
    };
  }, [camera, gl, scene]);
  useEffect(
    () =>
      registerPublicationThumbnail(() => {
        gl.render(scene, camera);
        const thumbnail = document.createElement("canvas");
        thumbnail.width = 320;
        thumbnail.height = 180;
        const context = thumbnail.getContext("2d");
        if (!context) throw new Error("Could not capture a world preview.");
        const scale = Math.min(
          thumbnail.width / gl.domElement.width,
          thumbnail.height / gl.domElement.height,
        );
        const width = gl.domElement.width * scale;
        const height = gl.domElement.height * scale;
        context.fillStyle = "#07100f";
        context.fillRect(0, 0, thumbnail.width, thumbnail.height);
        context.drawImage(
          gl.domElement,
          (thumbnail.width - width) / 2,
          (thumbnail.height - height) / 2,
          width,
          height,
        );
        return thumbnail.toDataURL("image/png");
      }),
    [gl, scene, camera],
  );
  const progress = useRef(0);
  const spin = useRef(0);
  const island = useRef<THREE.Group>(null);
  const gameplayVisibility = useMemo<GameplayRenderVisibility>(
    () => ({
      frustum: new THREE.Frustum(),
      projectionView: new THREE.Matrix4(),
      ready: false,
    }),
    [],
  );
  const expectedWorkspaceRenderFrame = useRef<number | undefined>(undefined);
  const workspaceWorldFrame = useRef<THREE.Group>(null);
  const cameraFocus = useRef<CameraFocus | undefined>(undefined);
  const cameraFocusState = useMemo(
    () => ({ target: [0, 0, 0] as [number, number, number], distance: 0 }),
    [],
  );
  const renderOrigin = useRef<RenderOriginVec3>(ZERO_RENDER_ORIGIN);
  const initialized = useRef(false);
  // The globe's relief around the parcel, so seeds rest on the surface.
  const parcelSurface = useMemo(() => {
    const art = landingOrbArt(landingTheme);
    return parcelSurfaceProfile(
      (x, y, z) => sculptedOrbSurface(landingTheme, art, x, y, z).radius,
    );
  }, [landingTheme]);
  // The world's horizontal reach; a wide world is fitted onto the parcel.
  const worldRadiusTarget = useMemo(
    () => parcelWorldRadius(boundsByEntity.values()),
    [boundsByEntity],
  );
  const worldRadius = useRef(worldRadiusTarget);
  const worldRadiusProject = useRef(projectId);
  // Scene computes one descent pose per frame; Planet reads it afterwards.
  const descentPose = useRef<ParcelDescentPose>(parcelDescentPose(0));
  // The beacon hands the parcel over to the first seed once one arrives.
  const beaconHandoff = useRef(0);
  // Once built, the globe stays mounted (hidden) in the workspace, so 'Back
  // to planet' and the reopen arrival start from warm GPU textures and
  // programs instead of rebuilding them on the first frame. Phones, tablets
  // and devices that report little memory release it instead; a direct open
  // never builds it.
  const [planetBuilt, setPlanetBuilt] = useState(phase !== "editing");
  if (phase !== "editing" && !planetBuilt) setPlanetBuilt(true);
  const [planetKeptWarm] = useState(keepLandingPlanetWarm);
  const planetMounted = phase !== "editing" || (planetBuilt && planetKeptWarm);
  const navigationReadyNotified = useRef(false);
  const initializedScene = useRef(false);
  const previousProjectId = useRef(projectId);
  const previousPhase = useRef(phase);
  useLayoutEffect(() => {
    const firstMount = !initializedScene.current;
    const projectChanged = previousProjectId.current !== projectId;
    const openedFromPlanet =
      phase === "editing" && previousPhase.current === "landing";
    const arrivalRequested = parcelTransitionController.takeArrivalRequest();
    const transition = parcelTransitionController.snapshot;
    const sameProject = landingOrbMotion.setProject(projectId, phase);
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
    initializedScene.current = true;
    previousProjectId.current = projectId;
    previousPhase.current = phase;
    spin.current = landingOrbRoll(landingOrbMotion.time);
    progress.current = parcelTransitionController.snapshot.progress;
    initialized.current = false;
    renderOrigin.current = ZERO_RENDER_ORIGIN;
    applyWebGLRenderOrigin(workspaceWorldFrame.current, renderOrigin.current);
    navigationReadyNotified.current = false;
    notifySceneReviewCaptureChanged();
  }, [phase, projectId]);
  useEffect(() => parcelTransitionController.attachRenderer(), []);
  const objectInspectionRef = useRef(false);
  objectInspectionRef.current = usesObjectInspection(project);
  useEffect(() => {
    navigationGestureController.reset();
    if (!navigationEnabledRef.current) {
      clearNavigationGestures();
      return;
    }

    const canvas = gl.domElement;
    // The scene owns touch pan/pinch while editing; DOM overlays remain
    // separate targets and retain their own scroll and control behavior.
    const previousTouchAction = canvas.style.touchAction;
    canvas.style.touchAction = "none";
    const rotatingPointers = new Set<number>();
    let pendingContextMenuPointer: number | null = null;
    let contextMenuTimeout: ReturnType<typeof setTimeout> | undefined;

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
      // Gestures act on what the user sees; an eased move in progress is
      // adopted as the starting point (see dispatchNavigation).
      const currentNavigation =
        navigationMotion.displayed(projectId) ?? getNavigation();
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        verticalFovRadians:
          ((camera instanceof THREE.PerspectiveCamera ? camera.fov : 43) *
            Math.PI) /
          180,
        distance: currentNavigation.distance,
        heading: currentNavigation.heading,
        elevation:
          currentNavigation.elevation ??
          WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
        // An inspected object is held about its own center, not the ground.
        ...(objectInspectionRef.current
          ? {}
          : { targetHeight: currentNavigation.target[1] }),
      };
    };
    const hitNavigationObject = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return false;
      navigationNdc.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      navigationRaycaster.near = camera.near;
      navigationRaycaster.far = camera.far;
      navigationRaycaster.setFromCamera(navigationNdc, camera);
      // Hidden top-level groups, such as the globe kept warm in the
      // workspace, are never hits, so they are not intersected at all.
      const intersections = navigationRaycaster.intersectObjects(
        scene.children.filter((object) => object.visible),
        true,
      );
      const nearestRelevant = intersections.find((intersection) => {
        let object: THREE.Object3D | null = intersection.object;
        let entityHit = false;
        let visible = true;
        while (object && object !== scene) {
          if (!object.visible) visible = false;
          if (object.userData.orbsieNavigationHit === true) entityHit = true;
          object = object.parent;
        }
        if (!visible) return false;
        if (entityHit) return true;
        if (!(intersection.object instanceof THREE.Mesh)) return false;
        const materials = Array.isArray(intersection.object.material)
          ? intersection.object.material
          : [intersection.object.material];
        return materials.some(
          (material) => !material.transparent && material.opacity >= 0.95,
        );
      });
      if (!nearestRelevant) return false;
      let object: THREE.Object3D | null = nearestRelevant.object;
      while (object && object !== scene) {
        if (object.userData.orbsieNavigationHit === true) return true;
        object = object.parent;
      }
      return false;
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (!navigationEnabledRef.current) return;
      // A prior touch gesture may not synthesize a click. Expire its
      // pointer-less fallback when a later scene interaction begins.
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
    const handlePointerMove = (event: PointerEvent) => {
      if (!navigationEnabledRef.current) return;
      const result = navigationGestureController.pointerMove(
        { pointerId: event.pointerId, x: event.clientX, y: event.clientY },
        getViewport(),
      );
      if (result.suppressClick) onNavigationClickSuppression(event.pointerId);
      for (const command of result.commands) {
        if (command.type === "rotate_to_heading")
          rotatingPointers.add(event.pointerId);
        onNavigationCommand(command, { input: "gesture" });
      }
      if (result.handled && event.cancelable) event.preventDefault();
    };
    const handlePointerUp = (event: PointerEvent) => {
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
    const handlePointerCancel = (event: PointerEvent) => {
      navigationGestureController.pointerCancel(event.pointerId);
      rotatingPointers.delete(event.pointerId);
      if (pendingContextMenuPointer === event.pointerId) {
        pendingContextMenuPointer = null;
        if (contextMenuTimeout !== undefined) {
          clearTimeout(contextMenuTimeout);
          contextMenuTimeout = undefined;
        }
      }
    };
    const handleWheel = (event: WheelEvent) => {
      if (!navigationEnabledRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const pixelMultiplier =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? rect.height
            : 1;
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
        getViewport(),
      );
      // A trackpad scroll pans under the fingers like a drag; zoom eases.
      for (const command of result.commands)
        onNavigationCommand(command, {
          input: command.type === "pan" ? "gesture" : "wheel",
        });
      if (result.handled && event.cancelable) event.preventDefault();
    };
    const handleContextMenu = (event: MouseEvent) => {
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

    canvas.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("pointermove", handlePointerMove, {
      capture: true,
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerUp, true);
    window.addEventListener("pointercancel", handlePointerCancel, true);
    canvas.addEventListener("wheel", handleWheel, {
      capture: true,
      passive: false,
    });
    canvas.addEventListener("contextmenu", handleContextMenu, true);
    window.addEventListener("blur", resetGestureState);
    window.addEventListener("resize", resetGestureState);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    let observedCanvasSize: readonly [number, number] | undefined;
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

    return () => {
      canvas.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointermove", handlePointerMove, true);
      window.removeEventListener("pointerup", handlePointerUp, true);
      window.removeEventListener("pointercancel", handlePointerCancel, true);
      canvas.removeEventListener("wheel", handleWheel, true);
      canvas.removeEventListener("contextmenu", handleContextMenu, true);
      window.removeEventListener("blur", resetGestureState);
      window.removeEventListener("resize", resetGestureState);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      resizeObserver?.disconnect();
      canvas.style.touchAction = previousTouchAction;
      resetGestureState();
    };
  }, [
    camera,
    clearNavigationGestures,
    clearNavigationClickFallback,
    gl,
    getNavigation,
    navigationEnabled,
    navigationGestureController,
    navigationMotion,
    navigationNdc,
    navigationRaycaster,
    onNavigationClickSuppression,
    onNavigationCommand,
    projectId,
    scene,
  ]);
  useFrame(({ gl }, dt) => {
    expectedWorkspaceRenderFrame.current = gl.info.render.frame + 1;
    if (playing && phase === "editing") {
      const nextFocus = playbackFormationResidencyFocus(
        playerStateRef.current.position,
        playbackResidencyFocusRef.current,
      );
      if (nextFocus !== playbackResidencyFocusRef.current) {
        playbackResidencyFocusRef.current = nextFocus;
        if (playbackResidencyNeedsRender.current(nextFocus))
          setPlaybackResidencyFocus(nextFocus);
      }
    }
    gameplayVisibility.ready = false;
    cameraFocus.current = undefined;
    const target = phase === "landing" ? 0 : 1;
    parcelTransitionController.setTarget(target);
    const visible = document.visibilityState === "visible";
    const reducedMotion = reduced();
    const snapshot = parcelTransitionController.step(
      visible ? dt : 0,
      reducedMotion,
    );
    const stillOnLanding = phase === "landing" && snapshot.progress === 0;
    landingOrbMotion.step(dt, visible, reducedMotion, stillOnLanding);
    const nextOrbTier = orbQuality.sample(
      dt,
      orbOpening.radius * 2,
      gl.getPixelRatio(),
      visible && stillOnLanding,
    );
    if (nextOrbTier) setOrbTier(nextOrbTier);
    const workspaceSettled =
      phase === "editing" && snapshot.settled && snapshot.progress >= 1;
    // The goal lives in a ref; only the displayed pose moves per frame.
    const displayedNavigation = navigationMotion.update(
      projectId,
      getNavigation(),
      visible ? dt : 0,
      reducedMotion,
    );
    const navigationSettled = navigationMotion.settled;
    const settledAttribute = navigationSettled ? "true" : "false";
    if (gl.domElement.dataset.navigationSettled !== settledAttribute)
      gl.domElement.dataset.navigationSettled = settledAttribute;
    // Browser checks read the descent's final frame from this flag.
    const descentAttribute = snapshot.progress >= 1 ? "true" : "false";
    if (gl.domElement.dataset.descentComplete !== descentAttribute)
      gl.domElement.dataset.descentComplete = descentAttribute;
    const terrainSource = terrainSourceRef.current;
    if (
      terrainSource.navigation !== displayedNavigation ||
      terrainSource.aspect !== terrainAspect
    ) {
      terrainSource.navigation = displayedNavigation;
      terrainSource.aspect = terrainAspect;
      const chunks = terrainChunksFor(displayedNavigation, terrainAspect);
      const key = terrainChunkSetKey(chunks);
      if (key !== terrainView.key) setTerrainView({ key, chunks });
    }
    const visibilityCheck = visibilityCheckRef.current;
    const now = performance.now();
    if (visibilityCheck.navigation !== displayedNavigation) {
      if (
        navigationEnabledRef.current &&
        visibleEntityIdsRef.current &&
        now - visibilityCheck.at >= NAVIGATION_VISIBILITY_INTERVAL_MS
      ) {
        visibilityCheck.at = now;
        visibilityCheck.navigation = displayedNavigation;
        const drawn = visibleEntityIdsRef.current;
        const needed = visibleWebGLNavigationEntityIds(
          project,
          boundsByEntity,
          displayedNavigation,
          size.width,
          size.height,
          NAVIGATION_VISIBILITY_MARGIN,
        );
        for (const id of needed)
          if (!drawn.has(id)) {
            setVisibilityView({
              navigation: displayedNavigation,
              margin: NAVIGATION_MOVING_VISIBILITY_MARGIN,
            });
            break;
          }
      }
    } else if (
      navigationSettled &&
      (visibilityView.navigation !== displayedNavigation ||
        visibilityView.margin !== NAVIGATION_VISIBILITY_MARGIN) &&
      now - visibilityCheck.at >= NAVIGATION_VISIBILITY_INTERVAL_MS
    ) {
      // Once the view rests, refresh residency focus and exact visibility.
      visibilityCheck.at = now;
      setVisibilityView({
        navigation: displayedNavigation,
        margin: NAVIGATION_VISIBILITY_MARGIN,
      });
    }
    if (!workspaceSettled) {
      renderOrigin.current = ZERO_RENDER_ORIGIN;
      applyWebGLRenderOrigin(workspaceWorldFrame.current, renderOrigin.current);
    }
    progress.current = snapshot.progress;
    spin.current = landingOrbRoll(landingOrbMotion.time);
    const t = progress.current;
    // A world at rest, or a newly opened one, fits at once; seeds streaming
    // into a descent widen it smoothly.
    worldRadius.current =
      worldRadiusProject.current !== projectId ||
      (snapshot.settled && (t <= 0 || t >= 1))
        ? worldRadiusTarget
        : easeParcelWorldRadius(
            worldRadius.current,
            worldRadiusTarget,
            visible ? dt : 0,
            reducedMotion,
          );
    worldRadiusProject.current = projectId;
    const pose = (descentPose.current = parcelDescentPose(
      t,
      spin.current,
      parcelSurfaceRadius(parcelSurface, worldRadius.current),
      worldRadius.current,
    ));
    beaconHandoff.current = parcelBeaconHandoff(
      beaconHandoff.current,
      entities.length > 0,
      dt,
      reducedMotion,
    );
    pose.beacon *= 1 - beaconHandoff.current;
    if (
      camera instanceof THREE.PerspectiveCamera &&
      (phase === "landing" ||
        t < 1 ||
        !initialized.current ||
        camera.view?.enabled)
    ) {
      // Descent destination: the displayed editor pose. A new world aims it
      // at the unobscured canvas as the descent starts (follow construction),
      // so the parcel center lands beside the panel or above the sheet.
      const landingPose = worldNavigationCameraPose(displayedNavigation);
      applyLandingOrbCamera(
        camera,
        size.width,
        size.height,
        landingTheme.hasRings,
        t,
        landingPose,
        pose.islandPosition,
      );
      initialized.current = t > 0.99;
    }
    const playViewActive =
      playing &&
      phase === "editing" &&
      snapshot.settled &&
      snapshot.progress >= 1 &&
      initialized.current;
    if (!playViewActive) playCamera.reset();
    const activeNavigation = playViewActive
      ? playCamera.update({
          saved: navigation,
          player: playerStateRef.current.position,
          viewport: {
            width: size.width,
            height: size.height,
            frameViewport: playFrameViewport?.current,
          },
          framing: playFraming,
          collected: useOrb.getState().score,
          occluders: planetController ? undefined : playOccluders,
          delta: visible ? dt : 0,
          reducedMotion,
        })
      : displayedNavigation;
    const planetPose =
      playViewActive && planetController
        ? planetFollowCamera(playerStateRef.current, planetController)
        : undefined;
    if (playViewActive && !planetPose) {
      const terrainCell = worldTerrainChunkKeyAt(
        activeNavigation.target[0],
        activeNavigation.target[2],
        0,
      );
      // Chunk refreshes happen only after a world-aligned cell crossing (or
      // projection/zoom change), never for each player simulation tick.
      const conservativeHeightBucket = Math.ceil(
        activeNavigation.target[1] / 4,
      );
      // The play camera eases its distance and rise over seconds: the chunk
      // choice re-runs once per 0.1 m or 0.25 degree of that ease, and
      // React commits (re-rendering the Scene) only when the chunk set
      // itself changes.
      const selectionKey = [
        terrainCell.x,
        terrainCell.z,
        conservativeHeightBucket,
        Math.round(activeNavigation.distance * 10),
        Math.round(
          ((activeNavigation.elevation ??
            WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS) *
            720) /
            Math.PI,
        ),
        terrainAspect,
      ].join(":");
      if (followTerrainSelectionKey.current !== selectionKey) {
        followTerrainSelectionKey.current = selectionKey;
        let chunks: readonly WorldTerrainChunkKey[];
        try {
          chunks = selectWorldTerrainChunks({
            focus: [
              activeNavigation.target[0],
              conservativeHeightBucket * 4,
              activeNavigation.target[2],
            ],
            distance: activeNavigation.distance,
            elevation: activeNavigation.elevation,
            aspect: terrainAspect,
          });
        } catch {
          chunks = [];
        }
        const chunkKey = terrainChunkSetKey(chunks);
        if (followTerrainChunkKey.current !== chunkKey) {
          followTerrainChunkKey.current = chunkKey;
          setFollowTerrainChunks(chunks);
        }
      }
    } else if (followTerrainSelectionKey.current !== undefined) {
      followTerrainSelectionKey.current = undefined;
      followTerrainChunkKey.current = undefined;
      setFollowTerrainChunks(undefined);
    }
    if (
      phase === "editing" &&
      snapshot.settled &&
      snapshot.progress >= 1 &&
      initialized.current
    ) {
      if (!navigationReadyNotified.current) {
        navigationReadyNotified.current = true;
        onNavigationReady?.();
      }
      if (scene.fog instanceof THREE.Fog)
        [scene.fog.near, scene.fog.far] = worldFogRange(
          activeNavigation.distance,
        );
      const worldPose =
        planetPose ??
        worldNavigationCameraPose(
          activeNavigation,
          playViewActive ? WORLD_NAVIGATION_PLAY_MAX_ELEVATION_RADIANS : undefined,
        );
      let nextRenderOrigin = selectRenderOrigin(
        activeNavigation.target,
        renderOrigin.current,
      );
      let pose = worldCameraPoseToRenderLocal(worldPose, nextRenderOrigin);
      if (!pose) {
        nextRenderOrigin = ZERO_RENDER_ORIGIN;
        pose = worldPose;
      }
      renderOrigin.current = nextRenderOrigin;
      cameraFocusState.target[0] = pose.target[0];
      cameraFocusState.target[1] = pose.target[1];
      cameraFocusState.target[2] = pose.target[2];
      cameraFocusState.distance = activeNavigation.distance;
      cameraFocus.current = cameraFocusState;
      applyWebGLRenderOrigin(workspaceWorldFrame.current, nextRenderOrigin);
      camera.position.set(...pose.position);
      if (planetPose) camera.up.set(...planetPose.up);
      else camera.up.set(0, 1, 0);
      camera.lookAt(...pose.target);
      const perspectiveCamera = camera as THREE.PerspectiveCamera;
      let activeTerrainFarPlane = 0;
      if (!planetPose) {
        try {
          activeTerrainFarPlane =
            activeNavigation.distance +
            worldTerrainGroundViewRadius(
              activeNavigation.distance,
              terrainAspect,
              activeNavigation.target[1],
              activeNavigation.elevation,
            );
        } catch {
          activeTerrainFarPlane = worldNavigationFarPlane(activeNavigation);
        }
      }
      const far = Math.max(
        worldNavigationFarPlane(activeNavigation),
        activeTerrainFarPlane,
      );
      if (perspectiveCamera.far !== far) {
        perspectiveCamera.far = far;
        perspectiveCamera.updateProjectionMatrix();
      }
    }
    if (target === 1 && snapshot.settled) {
      const current = useOrb.getState();
      if (
        renderedProject(current).id === projectId &&
        current.phase === "descending"
      )
        current.set({ phase: "editing" });
    }
    const currentProject = renderedProject(useOrb.getState());
    const paintedFrame = reviewFrameRef.current;
    // Review captures wait for an eased camera move to arrive.
    const reviewSettled = workspaceSettled && (playing || navigationSettled);
    if (
      (paintedFrame?.projectId !== currentProject.id ||
        paintedFrame.revision !== currentProject.revision ||
        paintedFrame.workspaceSettled !== reviewSettled) &&
      !(
        reviewFramePendingRef.current?.projectId === currentProject.id &&
        reviewFramePendingRef.current.revision === currentProject.revision &&
        reviewFramePendingRef.current.workspaceSettled === reviewSettled
      )
    ) {
      const nextFrame = {
        projectId: currentProject.id,
        revision: currentProject.revision,
        workspaceSettled: reviewSettled,
      };
      reviewFramePendingRef.current = nextFrame;
      // R3F runs useFrame callbacks before its renderer call. Commit this
      // marker in a microtask so a source cannot claim a painted revision
      // before the current frame has reached the GPU.
      queueMicrotask(() => {
        if (reviewFramePendingRef.current !== nextFrame) return;
        reviewFramePendingRef.current = undefined;
        reviewFrameRef.current = nextFrame;
        notifySceneReviewCaptureChanged();
      });
    }
    if (island.current) {
      // The parcel rests on the turning planet, tilted only about +X, then
      // grows into the flat workspace once the globe has faded.
      island.current.visible =
        (t > 0 || phase !== "landing") && !parcelDescentProbe()?.hideIsland;
      island.current.position.set(...pose.islandPosition);
      island.current.quaternion.set(...pose.islandQuaternion);
      island.current.scale.setScalar(pose.islandScale);
    }
    const probe = parcelDescentProbe();
    if (probe) {
      island.current?.updateMatrixWorld();
      camera.updateMatrixWorld();
      const reach =
        Math.hypot(
          pose.islandPosition[0] - pose.planetCenter[0],
          pose.islandPosition[1] - pose.planetCenter[1],
          pose.islandPosition[2] - pose.planetCenter[2],
        ) /
        (pose.planetRadius * pose.surface);
      probe.webgl = {
        progress: t,
        planet: {
          center: pose.planetCenter,
          radius: pose.planetRadius,
          opacity: landingOrbOpacity(t),
        },
        islandOutsideGlobe: reach >= 1 - 1e-6,
        island: {
          position: pose.islandPosition,
          quaternion: pose.islandQuaternion,
          scale: pose.islandScale,
        },
        camera: {
          position: camera.position.toArray(),
          projectionView: new THREE.Matrix4()
            .multiplyMatrices(
              camera.projectionMatrix,
              camera.matrixWorldInverse,
            )
            .toArray(),
        },
      };
    }
    if (playViewActive)
      gameplayVisibility.ready = updateGameplayRenderVisibility(
        gameplayVisibility,
        camera,
      );
  }, -0.5);
  const landing = phase === "landing";
  useEffect(() => {
    if (landing) {
      scene.environment = null;
      return;
    }
    const handle = createWorkspaceEnvironmentTexture(
      gl,
      lighting.hemisphereSky,
      lighting.hemisphereGround,
      lighting.keyColor,
      lighting.fogColor ?? environment.sky,
    );
    if (!handle) return;
    scene.environment = handle.texture;
    return () => {
      if (scene.environment === handle.texture) scene.environment = null;
      handle.dispose();
    };
  }, [
    environment.sky,
    gl,
    landing,
    lighting.fogColor,
    lighting.hemisphereGround,
    lighting.hemisphereSky,
    lighting.keyColor,
    scene,
  ]);
  // A scalar: an intensity-only change must not rebuild the PMREM texture.
  useEffect(() => {
    scene.environmentIntensity = lighting.environmentIntensity;
  }, [lighting.environmentIntensity, scene]);
  return (
    <>
      {phase === "editing" && lighting.fogColor && (
        <fog
          attach="fog"
          args={[lighting.fogColor, ...worldFogRange(navigation.distance)]}
        />
      )}
      {/* The stars stay mounted (hidden) in the workspace, so 'Back to
          planet' does not rebuild them on its first frame. */}
      <group visible={phase !== "editing"}>
        <Stars
          radius={80}
          depth={50}
          count={360}
          factor={1.6}
          saturation={0.2}
          fade
          speed={0}
        />
      </group>
      <LandingSceneLights
        progress={progress}
        theme={landingTheme}
        tier={orbTier}
        workspace={lighting}
        focus={cameraFocus}
      />
      {planetMounted && (
        <Planet
          progress={progress}
          pose={descentPose}
          theme={landingTheme}
          tier={orbTier}
        />
      )}
      {/* One parent translation offsets world-space entities and terrain exactly once. */}
      <group ref={workspaceWorldFrame}>
        <group ref={island} visible={false}>
          {/* The same terrain grounds the forming objects while the tangent
              frame levels out. Its full-size flat chunks carry into editing. */}
          {!(playing && planetController) && (
            <WorkspaceTerrain
              chunks={followTerrainChunks ?? terrainChunks}
              color={environment.ground}
              horizon={lighting.horizon}
              fogged={Boolean(lighting.fogColor)}
              landingTheme={landingTheme}
              progress={progress}
              focus={cameraFocus}
              content={hazeContent}
              stageStrength={lighting.terrainStage}
            />
          )}
          {entities.map((e) => {
            const paletteColor = paletteColorForEntity(
              environment.artDirection,
              e,
            );
            const recipeIdentity = recipeByEntity.get(e.id) ?? "";
            const visualBounds = proxyBoundsByEntity.get(e.id);
            if (
              residencyPresentation.proxyIds.has(e.id) &&
              visualBounds &&
              resolvedScene
            )
              return (
                <MemoizedFormationProxy
                  key={`${projectId}/${e.id}`}
                  entity={e}
                  paletteColor={paletteColor}
                  expectedWorkspaceRenderFrame={expectedWorkspaceRenderFrame}
                  recipeIdentity={recipeIdentity}
                  visualBounds={visualBounds}
                  resolvedScene={resolvedScene}
                  hierarchical={hierarchicalScene}
                  projectId={projectId}
                  revision={revision}
                  visible={(visibleEntityIds ?? residencyVisibleIds).has(
                    e.id,
                  )}
                  session={session}
                  onReviewState={setFormationReviewState}
                  consumeNavigationClick={consumeNavigationClick}
                />
              );
            if (!residencyPresentation.fullFormationIds.has(e.id)) return null;
            return (
              <MemoizedFormation
                key={`${projectId}/${e.id}`}
                entity={e}
                paletteColor={paletteColor}
                expectedWorkspaceRenderFrame={expectedWorkspaceRenderFrame}
                visible={
                  Boolean(e.attachment) || (visibleEntityIds?.has(e.id) ?? true)
                }
                attachmentParent={
                  resolvedScene?.attachmentParentIds.has(e.id) ?? false
                }
                gameplayVisibility={gameplayVisibility}
                catalogReflectionIntensity={lighting.catalogReflectionIntensity}
                completionRecords={formationCompletionRecords.current}
                recipeIdentity={recipeIdentity}
                displayedGameplayRecipes={displayedGameplayRecipes}
                onFormationComplete={notifyFormationComplete}
                catalogInstances={
                  catalogInstanceIds.has(e.id) ? catalogInstances : undefined
                }
                session={session}
                currentRevision={currentRevision}
                onReviewState={setFormationReviewState}
                consumeNavigationClick={consumeNavigationClick}
                emphasis={emphasisById.get(e.id)}
              />
            );
          })}
          {[...proxyHandoffs.startedAt.keys()].map((id) => {
            const e = entityById.get(id);
            const visualBounds = proxyBoundsByEntity.get(id);
            if (!e || !visualBounds || !resolvedScene) return null;
            return (
              <MemoizedFormationProxy
                key={`${projectId}/${id}/handoff`}
                entity={e}
                paletteColor={paletteColorForEntity(
                  environment.artDirection,
                  e,
                )}
                expectedWorkspaceRenderFrame={expectedWorkspaceRenderFrame}
                recipeIdentity={recipeByEntity.get(id) ?? ""}
                visualBounds={visualBounds}
                resolvedScene={resolvedScene}
                hierarchical={hierarchicalScene}
                projectId={projectId}
                revision={revision}
                visible={residencyVisibleIds.has(id)}
                session={session}
                consumeNavigationClick={consumeNavigationClick}
                handoff
              />
            );
          })}
          {catalogInstanceGroups.map(({ assetId, ids }) => (
            <CatalogStaticBatch
              key={`${projectId}/${assetId}`}
              ids={ids}
              registry={catalogInstances}
            />
          ))}
          {entityLightPoolSize > 0 && (
            <EntityLightPool size={entityLightPoolSize} />
          )}
          <Player
            session={session}
            resume={resumedPlayer}
            countdownHud={countdownHud}
            followStateRef={playerStateRef}
            movementHeading={
              environment.artDirection?.camera
                ? navigation.heading
                : (STANDALONE_MOVEMENT_HEADING ?? navigation.heading)
            }
            displayedGameplayRecipes={displayedGameplayRecipes}
            recipeByEntity={recipeByEntity}
            onReady={onReady}
            onInputLatency={onInputLatency}
          />
          <PortalGates session={session} player={playerStateRef} />
          <GameplayCues3D session={session} player={playerStateRef} />
        </group>
      </group>
    </>
  );
});
const webglUnavailableMessage =
  "Your world needs WebGL2, but WebGL2 could not initialize in this browser.";
const webglInterruptedMessage =
  "The browser interrupted graphics and they could not be restored, so your world is using compatibility graphics. Check again to restore full graphics.";
export function isAndroidEmulatorSwiftShaderRenderer(
  rendererName: unknown,
): boolean {
  return (
    typeof rendererName === "string" &&
    /Android Emulator OpenGL ES Translator\s+\(Google SwiftShader\)/i.test(
      rendererName,
    )
  );
}
function hasAndroidEmulatorSwiftShaderRenderer(): boolean {
  if (typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  let context: WebGL2RenderingContext | null = null;
  try {
    context = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    if (!context) return false;
    const debugRendererInfo = context.getExtension(
      "WEBGL_debug_renderer_info",
    ) as { UNMASKED_RENDERER_WEBGL: number } | null;
    if (!debugRendererInfo) return false;
    return isAndroidEmulatorSwiftShaderRenderer(
      context.getParameter(debugRendererInfo.UNMASKED_RENDERER_WEBGL),
    );
  } catch {
    // Renderer identification is optional; keep WebGL when the browser hides
    // the debug extension or rejects the query.
    return false;
  } finally {
    try {
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Dropping the detached canvas below still releases the probe reference.
    }
    canvas.width = 0;
    canvas.height = 0;
    context = null;
  }
}
function CanvasFallback() {
  // Show this placeholder while selecting a renderer and inside R3F's canvas
  // fallback. Keep transient copy out of the accessibility tree; actionable
  // failures use Unavailable or GraphicsGuidance below.
  return (
    <div className="webgl-fallback" aria-hidden="true">
      <span>Preparing graphics…</span>
    </div>
  );
}
function RestoringGraphics() {
  // Play is paused while the browser gives the page a new graphics context.
  return (
    <div className="webgl-fallback" role="status" data-webgl-restoring="">
      <span>Restoring graphics…</span>
    </div>
  );
}
function Unavailable() {
  return (
    <div className="webgl-fallback">
      <strong>Graphics are unavailable</strong>
      <p>
        WebGL2 and the software canvas renderer could not initialize. The
        browser does not expose whether hardware acceleration is disabled.
      </p>
    </div>
  );
}
class Boundary extends Component<
  { children: ReactNode; onError?: (message: string) => void },
  { error: boolean }
> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidCatch() {
    this.props.onError?.(webglUnavailableMessage);
  }
  render() {
    return this.state.error ? (
      this.props.onError ? null : (
        <div className="webgl-fallback">
          <strong>Graphics are unavailable</strong>
          <p>
            WebGL2 and the software canvas renderer could not initialize. Your
            saved world is safe.
          </p>
        </div>
      )
    ) : (
      this.props.children
    );
  }
}

function navigationZoomLabel(state: WorldNavigationProjectState["navigation"]) {
  const percent = (WORLD_NAVIGATION_DEFAULT_DISTANCE / state.distance) * 100;
  if (!Number.isFinite(percent) || percent < 0.01) return "<0.01%";
  return `${percent >= 10 ? percent.toFixed(0) : percent.toFixed(1)}%`;
}

/**
 * Navigation for HUD labels. Gestures publish at most ten times a second and
 * discrete commands publish at once, so the world itself does not re-render
 * while the view moves.
 */
type NavigationHud = {
  get: () => EditorNavigationProjectState;
  subscribe: (listener: () => void) => () => void;
  publish: (next: EditorNavigationProjectState, throttled: boolean) => void;
  dispose: () => void;
};

const NAVIGATION_HUD_INTERVAL_MS = 125;
/** A wheel or gesture that pauses this long commits its view to React. */
const NAVIGATION_COMMIT_IDLE_MS = 160;
/** Following construction gathers a burst of reservations this long... */
const FOLLOW_CONSTRUCTION_DEBOUNCE_MS = 250;
/** ...but never holds a new object out of view longer than this. */
const FOLLOW_CONSTRUCTION_MAX_WAIT_MS = 500;
/** Heading beyond which the compass offers a way back to north. */
const COMPASS_VISIBLE_RADIANS = Math.PI / 180;

/** The composer moving between layouts counts where it will come to rest. */
function restingComposerRect(element: Element) {
  if (!element.hasAttribute("data-parcel-moving")) return undefined;
  const box = parcelTransitionController.uiDestination;
  return (
    box && {
      left: box.x,
      top: box.y,
      right: box.x + box.width,
      bottom: box.y + box.height,
    }
  );
}

function createNavigationHud(
  initial: EditorNavigationProjectState,
): NavigationHud {
  let value = initial;
  let pending: EditorNavigationProjectState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastPublished = -Infinity;
  const listeners = new Set<() => void>();
  const emit = (next: EditorNavigationProjectState) => {
    lastPublished = performance.now();
    if (next === value) return;
    value = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish(next, throttled) {
      if (!throttled) {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        pending = undefined;
        emit(next);
        return;
      }
      pending = next;
      if (timer !== undefined) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          const latest = pending;
          pending = undefined;
          if (latest) emit(latest);
        },
        Math.max(
          0,
          NAVIGATION_HUD_INTERVAL_MS - (performance.now() - lastPublished),
        ),
      );
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      listeners.clear();
    },
  };
}

function WorldNavigationControls({
  state,
  hud,
  projectId,
  notice,
  enabled,
  inactive = false,
  inline,
  onCommand,
  onFrame,
  onFrameSelected,
}: {
  /** Committed navigation; the HUD store supplies newer gesture values. */
  state: WorldNavigationProjectState["navigation"];
  hud: NavigationHud;
  projectId: string;
  notice: string;
  enabled: boolean;
  /** Keep the toolbar slot's size while descending or playing. */
  inactive?: boolean;
  inline: boolean;
  onCommand: (command: WorldNavigationCommand) => void;
  onFrame: () => void;
  onFrameSelected?: () => void;
}) {
  const live = useSyncExternalStore(hud.subscribe, hud.get, hud.get);
  const view = live.projectId === projectId ? live.navigation : state;
  const headingDegrees = Math.round((view.heading * 180) / Math.PI) % 360;
  const headingLabel = `${String(headingDegrees).padStart(3, "0")}°`;
  const signedHeadingDegrees =
    (worldNavigationHeadingDelta(0, view.heading) * 180) / Math.PI;
  const compassVisible =
    !inactive &&
    Math.abs(worldNavigationHeadingDelta(view.heading, 0)) >
      COMPASS_VISIBLE_RADIANS;
  const zoom = navigationZoomLabel(view);
  const framesSelected = inline && Boolean(onFrameSelected);
  const frameLabel = framesSelected ? "Frame selected object" : "Frame content";
  const usable = enabled && !inactive;
  const frameButton = useRef<HTMLButtonElement>(null);
  return (
    <div
      className={
        inline ? "editor-camera-controls" : "world-navigation-controls"
      }
      data-heading={
        inline && gameplayObservationRequested() ? headingDegrees : undefined
      }
      data-target={
        inline && gameplayObservationRequested()
          ? view.target.map((value) => value.toFixed(2)).join(",")
          : undefined
      }
      data-inactive={inactive ? "" : undefined}
      aria-hidden={inactive || undefined}
      role="group"
      aria-label="World navigation"
    >
      <button
        type="button"
        aria-label={`Zoom in, currently ${zoom}`}
        title={inline ? "Zoom in" : `Zoom in · ${zoom}`}
        disabled={!usable}
        onClick={() => onCommand({ type: "zoom", factor: 0.8 })}
      >
        <Plus size={17} aria-hidden="true" />
        {!inline && <span>{zoom}</span>}
      </button>
      <button
        type="button"
        aria-label={`Zoom out, currently ${zoom}`}
        title={inline ? "Zoom out" : `Zoom out · ${zoom}`}
        disabled={!usable}
        onClick={() => onCommand({ type: "zoom", factor: 1.25 })}
      >
        <Minus size={17} aria-hidden="true" />
        {!inline && <span>{zoom}</span>}
      </button>
      {!inline && (
        <button
          type="button"
          className="world-navigation-compass"
          aria-label={`Reset north. Current heading ${headingDegrees} degrees.`}
          title={`Reset north · ${headingLabel}`}
          disabled={!enabled}
          onClick={() => onCommand({ type: "north_reset" })}
        >
          <svg
            className="world-navigation-north-arrow"
            viewBox="0 0 20 20"
            style={{ transform: `rotate(${-headingDegrees}deg)` }}
            aria-hidden="true"
          >
            <path d="M10 1 15.5 19 10 15.8 4.5 19 10 1Z" />
          </svg>
          <span>{headingLabel}</span>
        </button>
      )}
      <button
        ref={frameButton}
        type="button"
        aria-label={frameLabel}
        title={frameLabel}
        disabled={!usable}
        onClick={framesSelected ? onFrameSelected : onFrame}
      >
        <Scan size={16} aria-hidden="true" />
        {!inline && <span>Frame</span>}
      </button>
      {inline && (
        // Turning the view without dragging (WCAG 2.5.7), in the same steps
        // as Shift+Left and Shift+Right on the focused world.
        <>
          <button
            type="button"
            className="editor-camera-turn"
            aria-label="Rotate view left"
            title="Rotate view left (Shift+Left with the world focused)"
            disabled={!usable}
            onClick={() => onCommand(worldNavigationTurn(state.heading, -1))}
          >
            <RotateCcw size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="editor-camera-turn"
            aria-label="Rotate view right"
            title="Rotate view right (Shift+Right with the world focused)"
            disabled={!usable}
            onClick={() => onCommand(worldNavigationTurn(state.heading, 1))}
          >
            <RotateCw size={16} aria-hidden="true" />
          </button>
        </>
      )}
      {inline && (
        // The compass floats under the toolbar, so the toolbar never shifts;
        // it fades in only when the view is turned away from north.
        <button
          type="button"
          className="editor-camera-compass"
          data-visible={compassVisible ? "" : undefined}
          aria-label={`Reset north. Current heading ${headingDegrees} degrees.`}
          aria-keyshortcuts="N"
          aria-hidden={compassVisible ? undefined : true}
          tabIndex={compassVisible ? undefined : -1}
          title={`Reset north (N) · ${headingLabel}`}
          disabled={!usable || !compassVisible}
          onClick={(event) => {
            const focused = document.activeElement === event.currentTarget;
            onCommand({ type: "north_reset" });
            // Facing north hides the compass; keep keyboard focus in the
            // camera controls rather than dropping it to the page.
            if (focused) frameButton.current?.focus();
          }}
        >
          <svg
            className="world-navigation-north-arrow"
            viewBox="0 0 20 20"
            style={{ transform: `rotate(${-signedHeadingDegrees}deg)` }}
            aria-hidden="true"
          >
            <path d="M10 1 15.5 19 10 15.8 4.5 19 10 1Z" />
          </svg>
        </button>
      )}
      {!inline && onFrameSelected && (
        <button
          type="button"
          className="world-navigation-frame-selected"
          aria-label="Frame selected object"
          title="Frame selected object"
          disabled={!enabled}
          onClick={onFrameSelected}
        >
          <Focus size={16} aria-hidden="true" />
          <span>Frame selected</span>
        </button>
      )}
      <span
        className="world-navigation-notice"
        role="status"
        aria-live="polite"
      >
        {notice}
      </span>
    </div>
  );
}

type EditorNavigationProjectState = WorldNavigationProjectState & {
  overviewDistance: boolean;
  headingChosen: boolean;
  userNavigated: boolean;
  authoredCamera?: CameraComposition;
};

function worldNavigationForProject(
  projectId: string,
  previous: EditorNavigationProjectState | undefined,
  initialDistance: number | undefined,
  authoredCamera: CameraComposition | undefined,
): EditorNavigationProjectState {
  const current = previous?.projectId === projectId ? previous : undefined;
  if (
    current &&
    (current.userNavigated || current.authoredCamera === authoredCamera)
  )
    return current;
  const composition = authoredCameraComposition(authoredCamera);
  return {
    projectId,
    navigation: createWorldNavigationState({
      distance: initialDistance,
      target: current?.navigation.target,
      ...composition,
    }),
    overviewDistance: current?.overviewDistance ?? false,
    headingChosen: false,
    userNavigated: false,
    authoredCamera,
  };
}

/**
 * CSS sky behind the canvas. A new environment fades in over the previous
 * sky (CSS animation, so reduced motion snaps) instead of popping.
 */
function WorkspaceSky({
  background,
  night,
  authored,
}: {
  background: string;
  night: boolean;
  authored: boolean;
}) {
  const [layers, setLayers] = useState(() => [{ id: 0, background }]);
  const latest = layers[layers.length - 1];
  // Keep a layer that is still fading in above the base, so a change that
  // arrives mid-fade does not snap that layer to full opacity.
  if (latest.background !== background)
    setLayers([...layers.slice(-2), { id: latest.id + 1, background }]);
  return (
    <div
      className="orb-workspace-sky"
      aria-hidden="true"
      data-world-lighting={night ? "night" : "daylight"}
      data-world-art-direction={authored ? "" : undefined}
    >
      {layers.map((layer, index) => (
        <div
          key={layer.id}
          className="orb-workspace-sky-layer"
          style={{ backgroundImage: layer.background }}
          onAnimationEnd={
            index === layers.length - 1 && index > 0
              ? () =>
                  setLayers((current) =>
                    current.at(-1) === layer ? [layer] : current,
                  )
              : undefined
          }
        />
      ))}
    </div>
  );
}

function World({
  onReady,
  onRendererReady,
  onError,
  onInputLatency,
  countdownHud,
  onRendererFallback,
  rendererRetryToken = 0,
  initialNavigationDistance,
  cameraControlsHost,
}: {
  onReady?: () => void;
  onRendererReady?: (renderer?: "webgl" | "software") => void;
  onError?: (message: string) => void;
  onInputLatency?: (snapshot: PlayerInputLatencySnapshot) => void;
  countdownHud?: GameCountdownHudStore;
  onRendererFallback?: (message: string) => void;
  rendererRetryToken?: number;
  initialNavigationDistance?: number;
  /** null waits for the editor slot; undefined uses the player overlay. */
  cameraControlsHost?: HTMLDivElement | null;
} = {}) {
  useEffect(
    () => () => countdownHud?.update(),
    [countdownHud, rendererRetryToken],
  );
  const project = useOrb(renderedProject);
  const [feedback] = useState(createGameProgramFeedbackSource);
  const lighting = useMemo(
    () =>
      getWorldLighting(
        project.environment.sky,
        project.environment.ground,
        project.environment.artDirection?.lighting,
      ),
    [
      project.environment.sky,
      project.environment.ground,
      project.environment.artDirection?.lighting,
    ],
  );
  // Both the editor canvas and standalone player mount on the client. Resolve
  // the theme before the first draw so the globe never flashes a default skin.
  const [landingTheme] = useState<LandingOrbTheme>(() => {
    if (typeof window === "undefined") return DEFAULT_LANDING_ORB_THEME;
    let previousThemeId: string | null = null;
    try {
      previousThemeId = window.sessionStorage.getItem(
        "orbsie.landing-orb-theme",
      );
    } catch {
      // Storage can be disabled; the current page still gets a random theme.
    }
    return selectRandomLandingOrbTheme(Math.random, previousThemeId);
  });
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        "orbsie.landing-orb-theme",
        landingTheme.id,
      );
    } catch {
      // Theme selection is local to this document when storage is unavailable.
    }
  }, [landingTheme]);
  const projectId = project.id;
  const artDirection = project.environment.artDirection;
  const authoredCamera = artDirection?.camera;
  const objectInspection = usesObjectInspection(project);
  const authoredAppearance = Boolean(
    authoredCamera || artDirection?.lighting || artDirection?.palette,
  );
  const phase = useOrb((state) => state.phase);
  const building = useOrb((state) => state.building);
  const playing = useOrb((state) => state.playing);
  const selected = useOrb((state) => state.selected);
  const error = useOrb((state) => state.error);
  const generationRecovery = useOrb((state) => state.generationRecovery);
  const pendingInitialFrameRef = useRef<InitialProjectFrameAttempt | null>(
    isExistingProjectFrameMount(
      { projectId, phase, building, entityCount: project.entities.length },
      playing,
    )
      ? { projectId, userNavigated: false }
      : null,
  );
  const previousInitialFrameLifecycleRef = useRef<InitialProjectFrameLifecycle>(
    {
      projectId,
      phase,
      building,
      entityCount: project.entities.length,
    },
  );
  const navigationGestureController = useMemo(
    () => new WorldNavigationGestureController(),
    [],
  );
  const suppressedClickPointerId = useRef<number | null>(null);
  const clearNavigationGestures = useCallback(() => {
    navigationGestureController.reset();
    suppressedClickPointerId.current = null;
  }, [navigationGestureController]);
  const markNavigationClickSuppressed = useCallback((pointerId: number) => {
    suppressedClickPointerId.current = pointerId;
  }, []);
  const clearNavigationClickFallback = useCallback(() => {
    suppressedClickPointerId.current = null;
  }, []);
  const consumeNavigationClick = useCallback(
    (pointerId?: number) => {
      const candidate =
        pointerId ?? suppressedClickPointerId.current ?? undefined;
      if (candidate === undefined) return false;
      const consumed =
        navigationGestureController.consumeClickSuppression(candidate);
      if (consumed && suppressedClickPointerId.current === candidate)
        suppressedClickPointerId.current = null;
      return consumed;
    },
    [navigationGestureController],
  );
  const [navigationProject, setNavigationProject] = useState(() =>
    worldNavigationForProject(
      projectId,
      undefined,
      initialNavigationDistance,
      authoredCamera,
    ),
  );
  const navigationProjectRef = useRef(navigationProject);
  // Gestures update the ref (and the HUD) first and commit React state when
  // they pause; never let an older committed value overwrite a newer one.
  const navigationCommitPendingRef = useRef(false);
  if (!navigationCommitPendingRef.current)
    navigationProjectRef.current = navigationProject;
  const [navigationMotion] = useState(() => new WorldNavigationMotion());
  const [navigationHud] = useState(() =>
    createNavigationHud(navigationProject),
  );
  useEffect(() => () => navigationHud.dispose(), [navigationHud]);
  const navigationCommitTimer = useRef<
    ReturnType<typeof setTimeout> | undefined
  >(undefined);
  const commitNavigation = useCallback(() => {
    if (navigationCommitTimer.current !== undefined)
      clearTimeout(navigationCommitTimer.current);
    navigationCommitTimer.current = undefined;
    navigationCommitPendingRef.current = false;
    const latest = navigationProjectRef.current;
    navigationHud.publish(latest, false);
    setNavigationProject(latest);
  }, [navigationHud]);
  useEffect(
    () => () => {
      if (navigationCommitTimer.current !== undefined)
        clearTimeout(navigationCommitTimer.current);
    },
    [],
  );
  // Both renderers ease the shown pose toward the goal, but only WebGL reads
  // the goal from the ref each frame; the software renderer also reads
  // committed React state, so its commits are not deferred.
  const webglNavigationRef = useRef(true);
  const followConstructionRef = useRef<{
    projectId: string;
    /** Entities present when the build began; following frames the rest. */
    baseline: ReadonlySet<string>;
    userNavigated: boolean;
    /** Following re-centered on new objects instead of the parcel. */
    moved: boolean;
  } | null>(null);
  const navigation = worldNavigationForProject(
    projectId,
    navigationProject,
    initialNavigationDistance,
    authoredCamera,
  ).navigation;
  // Whole-scene framing serves the editor. Play uses the same starting scale
  // as the independent player while the saved editor view stays available.
  const playFromOverview =
    playing &&
    navigationProject.projectId === projectId &&
    navigationProject.overviewDistance &&
    (!authoredCamera || !navigationProject.userNavigated);
  const playStartDistance =
    authoredCameraComposition(authoredCamera)?.distance ??
    WORLD_NAVIGATION_PLAY_MIN_DISTANCE;
  // Start continuous Play at the heading used by authored traversal checks.
  // A deliberate editor heading and the saved Edit pose take precedence.
  // Standalone players keep this fixed movement basis, so their camera must
  // start there too or Up would steer away from screen-up.
  const playWithDefaultHeading =
    playing &&
    !authoredCamera &&
    !project.game?.controller &&
    !(
      navigationProject.projectId === projectId &&
      navigationProject.headingChosen
    );
  const rendererNavigation = useMemo(
    () =>
      playFromOverview || playWithDefaultHeading
        ? {
            ...navigation,
            distance: playFromOverview
              ? playStartDistance
              : navigation.distance,
            heading: playWithDefaultHeading
              ? DEFAULT_MOVEMENT_HEADING
              : navigation.heading,
          }
        : navigation,
    [navigation, playFromOverview, playStartDistance, playWithDefaultHeading],
  );
  const getNavigation = useCallback(
    () =>
      worldNavigationForProject(
        projectId,
        navigationProjectRef.current,
        initialNavigationDistance,
        authoredCamera,
      ).navigation,
    [authoredCamera, initialNavigationDistance, projectId],
  );
  const [navigationNotice, setNavigationNoticeState] = useState("");
  const navigationNoticeRef = useRef("");
  const setNavigationNotice = useCallback((notice: string) => {
    navigationNoticeRef.current = notice;
    setNavigationNoticeState(notice);
  }, []);
  const [navigationReady, setNavigationReady] = useState(false);
  const selectedFrame = useMemo(() => {
    if (phase !== "editing" || playing || !selected) return undefined;
    const bounds = selectedWorldNavigationBounds(project, selected);
    return bounds && { project, id: selected, bounds };
  }, [phase, playing, project, selected]);
  const frameAnchorRef = useRef<HTMLDivElement>(null);
  const lastFrameRef = useRef<{
    projectId: string;
    selectedId?: string;
    viewport: EditorFrameViewport;
  } | null>(null);
  const previousRendererRetryToken = useRef(rendererRetryToken);
  useLayoutEffect(() => {
    const rendererAttemptChanged =
      previousRendererRetryToken.current !== rendererRetryToken;
    previousRendererRetryToken.current = rendererRetryToken;
    clearNavigationGestures();
    if (lastFrameRef.current?.projectId !== projectId)
      lastFrameRef.current = null;
    if (
      rendererAttemptChanged ||
      phase === "landing" ||
      phase === "descending" ||
      navigationProjectRef.current.projectId !== projectId
    ) {
      setNavigationReady(false);
      setNavigationNotice("");
    }
    const next = worldNavigationForProject(
      projectId,
      navigationProjectRef.current,
      initialNavigationDistance,
      authoredCamera,
    );
    navigationProjectRef.current = next;
    navigationCommitPendingRef.current = false;
    if (navigationCommitTimer.current !== undefined)
      clearTimeout(navigationCommitTimer.current);
    navigationCommitTimer.current = undefined;
    navigationHud.publish(next, false);
    setNavigationProject(next);
  }, [
    authoredCamera,
    clearNavigationGestures,
    initialNavigationDistance,
    navigationHud,
    phase,
    playing,
    projectId,
    rendererRetryToken,
  ]);
  const frameableSelectedId = selectedFrame?.id;
  useLayoutEffect(() => {
    const lastSelectedId = lastFrameRef.current?.selectedId;
    if (lastSelectedId && lastSelectedId !== frameableSelectedId)
      lastFrameRef.current = null;
  }, [frameableSelectedId]);
  useEffect(() => () => clearNavigationGestures(), [clearNavigationGestures]);
  const dispatchNavigation = useCallback<NavigationDispatch>(
    (
      command,
      {
        userInitiated = true,
        framesSelection = false,
        keepsOverview = false,
        input = "discrete",
        motion,
      } = {},
    ) => {
      const pendingInitialFrame = pendingInitialFrameRef.current;
      if (userInitiated && pendingInitialFrame?.projectId === projectId)
        pendingInitialFrame.userNavigated = true;
      // Any user navigation ends following construction for this build.
      if (
        userInitiated &&
        followConstructionRef.current?.projectId === projectId
      )
        followConstructionRef.current.userNavigated = true;
      if (userInitiated && command.type !== "frame_content")
        lastFrameRef.current = null;
      const webgl = webglNavigationRef.current;
      const committed = worldNavigationForProject(
        projectId,
        navigationProjectRef.current,
        initialNavigationDistance,
        authoredCamera,
      );
      // Grabbing the view during an eased move starts from what is shown.
      const shown =
        input === "gesture" && !navigationMotion.settled
          ? navigationMotion.displayed(projectId)
          : undefined;
      const current = shown ? { ...committed, navigation: shown } : committed;
      try {
        const composition = authoredCameraComposition(authoredCamera);
        const navigation = applyWorldNavigationCommand(
          current.navigation,
          command.type === "frame_content" &&
            !userInitiated &&
            !objectInspection &&
            composition &&
            !current.userNavigated
            ? {
                ...command,
                minimumDistance: Math.max(
                  command.minimumDistance ?? 0,
                  composition.distance,
                ),
              }
            : command,
        );
        const next = {
          ...current,
          navigation,
          userNavigated: current.userNavigated || userInitiated,
          headingChosen:
            current.headingChosen ||
            (userInitiated &&
              (command.type === "north_reset" ||
                navigation.heading !== current.navigation.heading)),
          overviewDistance:
            command.type === "frame_content" && !keepsOverview
              ? !framesSelection
              : current.overviewDistance &&
                !(
                  userInitiated &&
                  navigation.distance !== current.navigation.distance
                ),
        };
        navigationProjectRef.current = next;
        navigationMotion.retarget(
          projectId,
          navigation,
          motion ?? (input === "gesture" ? "instant" : "ease"),
        );
        // Report a started move at once rather than at the next frame, so
        // automation that waits for a settled view sees this one.
        const canvas =
          !navigationMotion.settled &&
          frameAnchorRef.current?.parentElement?.querySelector<HTMLElement>(
            "canvas[data-navigation-settled]",
          );
        if (canvas) canvas.dataset.navigationSettled = "false";
        if (webgl && input !== "discrete") {
          // Continuous input: the camera reads the ref every frame; React
          // state follows when the gesture or wheel pauses.
          navigationCommitPendingRef.current = true;
          navigationHud.publish(next, true);
          if (navigationCommitTimer.current !== undefined)
            clearTimeout(navigationCommitTimer.current);
          navigationCommitTimer.current = setTimeout(
            commitNavigation,
            NAVIGATION_COMMIT_IDLE_MS,
          );
        } else commitNavigation();
        if (navigationNoticeRef.current) setNavigationNotice("");
        return true;
      } catch {
        setNavigationNotice(
          command.type === "frame_content"
            ? "World content cannot fit in this view at the supported zoom."
            : "Navigation could not be applied.",
        );
        return false;
      }
    },
    [
      authoredCamera,
      commitNavigation,
      initialNavigationDistance,
      navigationHud,
      navigationMotion,
      objectInspection,
      projectId,
      setNavigationNotice,
    ],
  );
  const frameContent = useCallback(
    ({
      userInitiated = false,
      bounds,
      selection,
      refit = false,
    }: {
      userInitiated?: boolean;
      bounds?: readonly WorldNavigationBounds[];
      selection?: {
        project: Project;
        id: string;
        bounds: WorldNavigationBounds;
      };
      refit?: boolean;
    }) => {
      const current = useOrb.getState();
      const currentScene = renderedProject(current);
      if (
        currentScene.id !== projectId ||
        current.phase !== "editing" ||
        current.playing
      )
        return;
      const lastFrame = lastFrameRef.current;
      if (refit && lastFrame?.projectId !== projectId) return;
      // An activation from an older render must never frame a replacement
      // project or an object whose ID has since been reused.
      if (selection && currentScene !== selection.project) return;
      const selectedId = refit ? lastFrame?.selectedId : selection?.id;
      if (selectedId && current.selected !== selectedId) return;
      if (userInitiated) pendingInitialFrameRef.current = null;
      const host = frameAnchorRef.current?.parentElement;
      const viewport = host && measureEditorFrameViewport(host);
      if (!viewport) {
        if (!refit)
          setNavigationNotice(
            "There is no visible canvas space to frame content.",
          );
        return;
      }
      if (
        refit &&
        lastFrame &&
        sameEditorFrameViewport(lastFrame.viewport, viewport)
      )
        return;
      const selectedBounds = selectedId
        ? (selection?.bounds ??
          selectedWorldNavigationBounds(currentScene, selectedId))
        : undefined;
      if (selectedId && !selectedBounds) return;
      const applied = dispatchNavigation(
        {
          type: "frame_content",
          committedEntityBounds: selectedBounds
            ? [selectedBounds]
            : (bounds ?? committedWorldNavigationBounds(currentScene)),
          verticalFovRadians: (43 * Math.PI) / 180,
          ...viewport,
          minimumFramedSize: worldNavigationMinimumFramedSize(
            usesObjectInspection(currentScene)
              ? "inspection"
              : selectedBounds
                ? "selection"
                : "world",
          ),
        },
        { userInitiated, framesSelection: Boolean(selectedId) },
      );
      if (!applied && selectedId)
        setNavigationNotice(
          "The selected object cannot fit in this view at the supported zoom.",
        );
      // A failed refit still consumed this layout. Try again when it changes.
      if (applied || refit)
        lastFrameRef.current = { projectId, selectedId, viewport };
    },
    [dispatchNavigation, projectId, setNavigationNotice],
  );
  useEffect(() => {
    if (phase !== "editing" || playing) return;
    const host = frameAnchorRef.current?.parentElement;
    if (!host) return;
    const stop = observeEditorFrameViewport(host, () => {
      markEditorNoticeBand(host);
      frameContent({ refit: true });
    });
    return () => {
      stop();
      markEditorNoticeBand(host, true);
    };
  }, [frameContent, phase, playing]);
  // The unobscured canvas in Play, kept current as the shell lays out: the
  // play camera places the avatar in it and keeps the goals out from under
  // the panel, the toolbar and the game HUD. Browser checks read it from
  // the canvas's data-play-frame (left right bottom top, in NDC), and the
  // touch controls in it from data-play-controls.
  const playFrameViewportRef = useRef<
    WorldNavigationFrameViewport | undefined
  >(undefined);
  useEffect(() => {
    playFrameViewportRef.current = undefined;
    if (phase !== "editing" || !playing) return;
    const host = frameAnchorRef.current?.parentElement;
    if (!host) return;
    // Chrome shown once this session keeps covering while laid out.
    const seen = new WeakSet<Element>();
    const measure = () => {
      const frame = measurePlayFrameViewport(host, seen)?.frameViewport;
      playFrameViewportRef.current = frame;
      const canvas = host.querySelector("canvas");
      if (!canvas) return;
      const edges = (rect: WorldNavigationFrameViewport) =>
        [rect.left, rect.right, rect.bottom, rect.top]
          .map((edge) => edge.toFixed(4))
          .join(" ");
      canvas.dataset.playFrame = frame ? edges(frame) : "";
      // The touch controls the avatar keeps out from under, comma-separated.
      canvas.dataset.playControls = (frame?.controls ?? [])
        .map(edges)
        .join(",");
    };
    measure();
    const stop = observeEditorFrameViewport(host, measure, { play: true });
    return () => {
      stop();
      playFrameViewportRef.current = undefined;
      const canvas = host.querySelector("canvas");
      delete canvas?.dataset.playFrame;
      delete canvas?.dataset.playControls;
    };
  }, [phase, playing]);
  useEffect(() => {
    const previous = previousInitialFrameLifecycleRef.current;
    const current: InitialProjectFrameLifecycle = {
      projectId,
      phase,
      building,
      entityCount: project.entities.length,
    };
    if (pendingInitialFrameRef.current?.projectId !== projectId)
      pendingInitialFrameRef.current = null;
    // An undone first build leaves the parcel framed as a new world arrives.
    if (!playing && isProjectEmptiedFrame(previous, current)) {
      pendingInitialFrameRef.current = null;
      frameContent({ bounds: [] });
    }
    if (
      isInitialProjectFrameBuildStart(previous, current) ||
      isExistingProjectFrameOpen(previous, current) ||
      (authoredCamera && previous.phase === "landing" && phase === "editing")
    )
      pendingInitialFrameRef.current = {
        projectId,
        userNavigated: false,
      };

    const pending = pendingInitialFrameRef.current;
    // The composer is still moving during descent.
    if (pending && phase !== "descending") {
      const hasRecovery = generationRecovery?.projectId === projectId;
      const canReadCommittedBounds =
        !building && !playing && !pending.userNavigated && phase !== "landing";
      const committedBounds = canReadCommittedBounds
        ? committedWorldNavigationBounds(project)
        : [];
      const settlement = initialProjectFrameSettlement(pending, {
        projectId,
        phase,
        building,
        playing,
        hasError: Boolean(error),
        hasRecovery,
        hasCommittedBounds: committedBounds.length > 0,
        userNavigated: pending.userNavigated,
      });
      if (settlement === "discard") pendingInitialFrameRef.current = null;
      else if (settlement === "frame") {
        pendingInitialFrameRef.current = null;
        frameContent({ bounds: committedBounds });
      }
    }
    previousInitialFrameLifecycleRef.current = current;
  }, [
    authoredCamera,
    building,
    frameContent,
    error,
    generationRecovery,
    phase,
    playing,
    project,
    projectId,
  ]);
  // Follow construction: while a world builds and the user has not moved the
  // view, keep new objects in the unobscured canvas. Moves are non-user,
  // eased, zoom-out or re-center only, and debounced; play suspends them.
  useEffect(() => {
    if (!building) {
      followConstructionRef.current = null;
      return;
    }
    if (followConstructionRef.current?.projectId === projectId) return;
    followConstructionRef.current = {
      projectId,
      baseline: new Set(project.entities.map(({ id }) => id)),
      userNavigated: false,
      moved: false,
    };
    // The baseline is the world as the build begins (project.entities is read
    // once on purpose), not later reservations.
  }, [building, projectId]);
  const runFollowConstruction = useCallback(() => {
    const follow = followConstructionRef.current;
    const state = useOrb.getState();
    const scene = renderedProject(state);
    if (
      !follow ||
      follow.userNavigated ||
      follow.projectId !== projectId ||
      scene.id !== projectId ||
      !state.building ||
      state.playing ||
      state.phase === "landing"
    )
      return;
    const host = frameAnchorRef.current?.parentElement;
    if (!host) return;
    // During the descent the composer moves into place; frame against where
    // it will rest, so the parcel lands centered instead of sliding later.
    const viewport = measureEditorFrameViewport(host, restingComposerRect);
    if (!viewport) return;
    const current = worldNavigationForProject(
      projectId,
      navigationProjectRef.current,
      initialNavigationDistance,
      authoredCamera,
    );
    const boundsByEntity = worldNavigationBoundsByEntity(scene);
    const plan = planFollowConstruction({
      navigation: current.navigation,
      userNavigated: current.userNavigated,
      newWorld: follow.baseline.size === 0,
      recentered: follow.moved,
      bounds: scene.entities.flatMap(({ id }) => {
        if (follow.baseline.has(id)) return [];
        const box = boundsByEntity.get(id);
        return box ? [box] : [];
      }),
      verticalFovRadians: (43 * Math.PI) / 180,
      ...viewport,
    });
    if (plan.centering)
      dispatchNavigation(plan.centering, {
        userInitiated: false,
        keepsOverview: true,
        // Before the descent visibly starts, aim its destination outright,
        // so the descent itself is unchanged and lands on the safe center.
        motion:
          state.phase === "descending" &&
          parcelTransitionController.snapshot.progress < 0.01
            ? "instant"
            : undefined,
      });
    if (plan.follow) {
      // Zooming out about the safe center keeps the parcel centered; a
      // re-center on new objects ends the parcel centering for this build.
      if (plan.follow.type === "frame_content") follow.moved = true;
      dispatchNavigation(plan.follow, {
        userInitiated: false,
        keepsOverview: true,
      });
    }
  }, [
    authoredCamera,
    dispatchNavigation,
    initialNavigationDistance,
    projectId,
  ]);
  const followTimerRef = useRef<{
    timer?: ReturnType<typeof setTimeout>;
    firstRequest?: number;
  }>({});
  const scheduleFollowConstruction = useCallback(() => {
    const pending = followTimerRef.current;
    const now = performance.now();
    pending.firstRequest ??= now;
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    // Debounce bursts of reservations by a quarter second, but never hold a
    // new object out of view for more than half a second before moving.
    pending.timer = setTimeout(
      () => {
        pending.timer = undefined;
        pending.firstRequest = undefined;
        runFollowConstruction();
      },
      Math.max(
        0,
        Math.min(
          FOLLOW_CONSTRUCTION_DEBOUNCE_MS,
          pending.firstRequest + FOLLOW_CONSTRUCTION_MAX_WAIT_MS - now,
        ),
      ),
    );
  }, [runFollowConstruction]);
  useEffect(
    () => () => {
      const pending = followTimerRef.current;
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.timer = undefined;
      pending.firstRequest = undefined;
    },
    [],
  );
  // A new world's descent starts aimed at the unobscured canvas.
  const aimedDescentRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!building || phase !== "descending") return;
    if (aimedDescentRef.current === projectId) return;
    aimedDescentRef.current = projectId;
    runFollowConstruction();
  }, [building, phase, projectId, runFollowConstruction]);
  useEffect(() => {
    if (!building || playing || phase === "landing") return;
    scheduleFollowConstruction();
  }, [building, phase, playing, project, scheduleFollowConstruction]);
  useEffect(() => {
    if (!building || playing || phase === "landing") return;
    const host = frameAnchorRef.current?.parentElement;
    if (!host) return;
    // The panel finishing its move, a sheet opening, or a resize can push
    // building content under an overlay.
    return observeEditorFrameViewport(host, scheduleFollowConstruction);
  }, [building, phase, playing, scheduleFollowConstruction]);
  // "n" turns the editor view back to north, outside text entry.
  useEffect(() => {
    if (
      cameraControlsHost === undefined ||
      phase !== "editing" ||
      playing ||
      !navigationReady
    )
      return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.key !== "n" && event.key !== "N")
      )
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [aria-modal="true"]',
          ))
      )
        return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (navigationProjectRef.current.navigation.heading === 0) return;
      event.preventDefault();
      dispatchNavigation({ type: "north_reset" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cameraControlsHost, dispatchNavigation, navigationReady, phase, playing]);
  // With the world itself focused, the keyboard moves the editor camera:
  // arrows pan, Shift+Left and Shift+Right turn, + and - zoom. Only the
  // focused world listens, so the chat keeps its arrow keys for scrolling.
  useEffect(() => {
    if (
      cameraControlsHost === undefined ||
      phase !== "editing" ||
      playing ||
      !navigationReady
    )
      return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.defaultPrevented ||
        !(target instanceof HTMLElement) ||
        !target.classList.contains("gameplay-region") ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      const command = worldNavigationKeyCommand(
        event,
        navigationProjectRef.current.navigation,
      );
      if (!command) return;
      event.preventDefault();
      dispatchNavigation(command);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cameraControlsHost, dispatchNavigation, navigationReady, phase, playing]);
  const [failedAttempt, setFailedAttempt] = useState<string | null>(null);
  const [softwareFailedAttempt, setSoftwareFailedAttempt] = useState<
    string | null
  >(null);
  const [rendererProbe, setRendererProbe] = useState<{
    attempt: number;
    result: "pending" | "webgl" | "software";
  }>(() => ({ attempt: rendererRetryToken, result: "pending" }));
  const rendererProbeAttemptRef = useRef<number | null>(null);
  // A lost WebGL context rebuilds the Canvas as a new restore generation of
  // the same retry attempt, so navigation and play survive in this World.
  const [contextRecovery] = useState(() => new WebGLContextRecovery());
  const [contextRestore, setContextRestore] = useState<{
    token: number;
    generation: number;
    lost: boolean;
    resume?: ScenePlayResume;
  }>({ token: rendererRetryToken, generation: 0, lost: false });
  const currentRestore =
    contextRestore.token === rendererRetryToken
      ? contextRestore
      : { token: rendererRetryToken, generation: 0, lost: false };
  const playResumeRef = useRef<ScenePlayResume | undefined>(undefined);
  const playResumeSourceRef = useRef<
    (() => ScenePlayResume | undefined) | undefined
  >(undefined);
  const attempt = `${rendererRetryToken}:${currentRestore.generation}`;
  const attemptRef = useRef(attempt);
  const failedAttemptRef = useRef<string | null>(null);
  const softwareFailedAttemptRef = useRef<string | null>(null);
  const lostAttemptRef = useRef<string | null>(null);
  // A retry creates a new attempt. Late callbacks from the disposed Canvas
  // must not mark the new attempt ready or revive a failed one.
  attemptRef.current = attempt;
  if (failedAttemptRef.current !== failedAttempt)
    failedAttemptRef.current = failedAttempt;
  const restoringContext = currentRestore.generation > 0;
  const fallBack = useCallback(
    (message: string) => {
      failedAttemptRef.current = attempt;
      countdownHud?.update();
      clearNavigationGestures();
      setNavigationReady(false);
      setFailedAttempt(attempt);
      onRendererFallback?.(message);
    },
    [attempt, clearNavigationGestures, countdownHud, onRendererFallback],
  );
  /** A lost context, or a rebuilt renderer that failed to start. */
  const interruptContext = useCallback(
    (cause: "lost" | "failed-start" = "lost") => {
      if (
        attemptRef.current !== attempt ||
        failedAttemptRef.current === attempt ||
        lostAttemptRef.current === attempt
      )
        return;
      lostAttemptRef.current = attempt;
      // Capture play before anything else runs; a renderer that never started
      // keeps the capture from the interruption before it.
      const capture = playResumeSourceRef.current?.();
      if (capture) playResumeRef.current = capture;
      clearNavigationGestures();
      setNavigationReady(false);
      const decision = contextRecovery.interrupt(performance.now(), {
        failedStart: cause === "failed-start",
        hidden: document.visibilityState === "hidden",
      });
      if (decision === "fallback") {
        fallBack(webglInterruptedMessage);
        return;
      }
      setContextRestore((current) => ({
        ...(current.token === rendererRetryToken
          ? current
          : { token: rendererRetryToken, generation: 0 }),
        lost: true,
      }));
    },
    [
      attempt,
      clearNavigationGestures,
      contextRecovery,
      fallBack,
      rendererRetryToken,
    ],
  );
  const restoreContext = useCallback(() => {
    if (
      attemptRef.current !== attempt ||
      lostAttemptRef.current !== attempt ||
      failedAttemptRef.current === attempt
    )
      return;
    const resume = playResumeRef.current;
    setContextRestore((current) =>
      current.token === rendererRetryToken && current.lost
        ? {
            token: current.token,
            generation: current.generation + 1,
            lost: false,
            resume,
          }
        : current,
    );
  }, [attempt, rendererRetryToken]);
  const notifyPrimaryFailure = useCallback(
    (message: string) => {
      if (
        attemptRef.current !== attempt ||
        failedAttemptRef.current === attempt
      )
        return;
      // A rebuilt renderer that cannot start counts as a failed restore.
      if (restoringContext) {
        interruptContext("failed-start");
        return;
      }
      fallBack(message);
    },
    [attempt, fallBack, interruptContext, restoringContext],
  );
  useEffect(() => {
    if (!currentRestore.lost || lostAttemptRef.current !== attempt) return;
    // Rebuild when the browser restores the context, or soon after the page
    // is visible again if it never does (as after a failed rebuild).
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer =
        document.visibilityState === "visible"
          ? setTimeout(restoreContext, WEBGL_CONTEXT_RESTORE_DELAY_MS)
          : undefined;
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [attempt, currentRestore.lost, restoreContext]);
  // A rebuild that lasts until the page is hidden worked; the loss that
  // backgrounding brings next is not a failed restore.
  useEffect(() => {
    const changed = () =>
      contextRecovery.visibilityChanged(
        performance.now(),
        document.visibilityState === "visible",
      );
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, [contextRecovery]);
  const notifyPrimaryFailureRef = useRef(notifyPrimaryFailure);
  notifyPrimaryFailureRef.current = notifyPrimaryFailure;
  const notifySoftwareFailure = (message: string) => {
    if (
      attemptRef.current !== attempt ||
      failedAttemptRef.current !== attempt ||
      softwareFailedAttemptRef.current === attempt
    )
      return;
    softwareFailedAttemptRef.current = attempt;
    countdownHud?.update();
    setSoftwareFailedAttempt(attempt);
    onError?.(message);
  };
  const notifyRendererReady = (renderer: "webgl" | "software" = "webgl") => {
    if (
      attemptRef.current === attempt &&
      softwareFailedAttemptRef.current !== attempt &&
      (renderer === "software" || failedAttemptRef.current !== attempt)
    )
      onRendererReady?.(renderer);
  };
  const notifySceneReady = () => {
    if (
      attemptRef.current === attempt &&
      softwareFailedAttemptRef.current !== attempt
    )
      onReady?.();
  };
  const notifyNavigationReady = () => {
    setNavigationReady(true);
    // Standalone inspection has no avatar input loop to announce readiness.
    if (
      objectInspection &&
      !playing &&
      typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
      ORBSIE_STANDALONE_PLAYER
    )
      notifySceneReady();
  };
  // Scene is memoized; hand it stable callbacks that call the latest ones.
  const sceneCallbacksRef = useRef({ notifySceneReady, notifyNavigationReady });
  sceneCallbacksRef.current = { notifySceneReady, notifyNavigationReady };
  const notifySceneReadyStable = useCallback(
    () => sceneCallbacksRef.current.notifySceneReady(),
    [],
  );
  const notifyNavigationReadyStable = useCallback(
    () => sceneCallbacksRef.current.notifyNavigationReady(),
    [],
  );
  webglNavigationRef.current = failedAttempt !== attempt;
  // The SwiftShader probe runs once per explicit retry, not per restore.
  useEffect(() => {
    if (rendererProbeAttemptRef.current === rendererRetryToken) return;
    rendererProbeAttemptRef.current = rendererRetryToken;
    const useSoftwareRenderer = hasAndroidEmulatorSwiftShaderRenderer();
    if (attemptRef.current !== `${rendererRetryToken}:0`) return;
    setRendererProbe({
      attempt: rendererRetryToken,
      result: useSoftwareRenderer ? "software" : "webgl",
    });
    if (useSoftwareRenderer)
      notifyPrimaryFailureRef.current(webglUnavailableMessage);
  }, [rendererRetryToken]);
  const rendererProbePending =
    rendererProbe.attempt !== rendererRetryToken ||
    rendererProbe.result === "pending";
  // Canvas reapplies its DPR prop on parent renders. Keep it in sync with
  // adaptation so typing and scene revisions cannot restore full resolution.
  const [renderDpr, setRenderDpr] = useState(1);
  const renderBudgetsRef = useRef<AdaptiveRenderBudgets | undefined>(undefined);
  const frameIdleSourceRef = useRef<(() => boolean) | undefined>(undefined);
  const frameThrottledRef = useRef(false);
  // Keep gameplay's scene input exclusive to the player controls.
  const navigationGesturesEnabled =
    navigationReady && phase === "editing" && !playing;
  let renderer: ReactNode;
  if (rendererProbePending) {
    renderer = <CanvasFallback />;
  } else if (failedAttempt === attempt) {
    if (softwareFailedAttempt === attempt)
      renderer = onError ? null : <Unavailable />;
    else
      renderer = (
        <Boundary key={`software-${attempt}`} onError={notifySoftwareFailure}>
          <SoftwareWorld
            countdownHud={countdownHud}
            onGameFeedback={feedback.publish}
            navigation={rendererNavigation}
            getNavigation={getNavigation}
            navigationGestureController={navigationGestureController}
            navigationEnabled={navigationGesturesEnabled}
            navigationMotion={navigationMotion}
            onNavigationCommand={dispatchNavigation}
            onNavigationClickSuppression={markNavigationClickSuppressed}
            clearNavigationGestures={clearNavigationGestures}
            clearNavigationClickFallback={clearNavigationClickFallback}
            consumeNavigationClick={consumeNavigationClick}
            onReady={notifySceneReady}
            onRendererReady={() => notifyRendererReady("software")}
            onError={notifySoftwareFailure}
            onNavigationReady={notifyNavigationReady}
            landingTheme={landingTheme}
            playFrameViewport={playFrameViewportRef}
          />
        </Boundary>
      );
  } else {
    renderer = (
      <Boundary key={attempt} onError={notifyPrimaryFailure}>
        <Canvas
          key={attempt}
          // A lost context keeps its canvas only to hear the restore event;
          // nothing simulates or draws until the rebuilt Canvas resumes play.
          frameloop={currentRestore.lost ? "never" : "demand"}
          shadows={{ type: THREE.PCFShadowMap }}
          dpr={renderDpr}
          camera={{
            position: [0, 1.8, 10.4],
            fov: ORB_LANDING_FOV,
            near: 0.1,
            far: 250,
          }}
          gl={(defaults) => {
            try {
              return new THREE.WebGLRenderer({
                ...defaults,
                antialias: true,
                alpha: true,
                powerPreference: "high-performance",
              });
            } catch (error) {
              // R3F configures the renderer asynchronously, outside the
              // error boundary. Report renderer construction failure here.
              notifyPrimaryFailure(webglUnavailableMessage);
              throw error;
            }
          }}
          fallback={<CanvasFallback />}
          onCreated={({ gl }) => {
            gl.domElement.dataset.landingOrbTheme = landingTheme.id;
            if (attemptRef.current === attempt)
              contextRecovery.rendererStarted(
                performance.now(),
                document.visibilityState === "visible",
              );
            notifyRendererReady("webgl");
          }}
          onPointerMissed={(event) => {
            // R3F also reports context menus and double-clicks as misses.
            if (event.type !== "click" || event.button !== 0) return;
            if (consumeNavigationClick(pointerIdFromEvent(event))) return;
            if (!useOrb.getState().playing)
              useOrb.getState().set({ selected: undefined });
          }}
        >
          <WebGLContextLoss
            onLost={interruptContext}
            onRestored={restoreContext}
          />
          {/* The standalone player has no landing to warm up during. */}
          {!(
            typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
            ORBSIE_STANDALONE_PLAYER
          ) && (
            <ShaderWarmup
              materials={SHADER_WARMUP_MATERIALS}
              landing={phase === "landing"}
              enabled={!currentRestore.lost}
            />
          )}
          <AdaptiveResolution
            landing={
              phase !== "editing" &&
              Boolean(landingOrbVisualBase(landingTheme.id))
            }
            onChange={setRenderDpr}
            budgets={renderBudgetsRef}
            paused={frameThrottledRef}
          />
          <Scene
            countdownHud={countdownHud}
            onGameFeedback={feedback.publish}
            navigation={rendererNavigation}
            onReady={notifySceneReadyStable}
            onInputLatency={onInputLatency}
            onNavigationReady={notifyNavigationReadyStable}
            onNavigationCommand={dispatchNavigation}
            onNavigationClickSuppression={markNavigationClickSuppressed}
            clearNavigationGestures={clearNavigationGestures}
            clearNavigationClickFallback={clearNavigationClickFallback}
            consumeNavigationClick={consumeNavigationClick}
            navigationGestureController={navigationGestureController}
            navigationEnabled={navigationGesturesEnabled}
            getNavigation={getNavigation}
            navigationMotion={navigationMotion}
            landingTheme={landingTheme}
            resume={restoringContext ? currentRestore.resume : undefined}
            playResumeSource={playResumeSourceRef}
            frameIdleSource={frameIdleSourceRef}
            playFrameViewport={playFrameViewportRef}
          />
          <FrameCadence
            idleSource={frameIdleSourceRef}
            throttled={frameThrottledRef}
          />
        </Canvas>
      </Boundary>
    );
  }
  // The editor toolbar slot keeps its controls (hidden and disabled) while
  // descending or playing, so Edit and Play never move.
  const inlineControls = cameraControlsHost !== undefined;
  const navigationControlsActive =
    phase === "editing" && !playing && softwareFailedAttempt !== attempt;
  const navigationControls =
    cameraControlsHost !== null &&
    (navigationControlsActive || (inlineControls && phase !== "landing")) ? (
      <WorldNavigationControls
        state={navigation}
        hud={navigationHud}
        projectId={projectId}
        notice={navigationNotice}
        enabled={navigationReady}
        inactive={!navigationControlsActive}
        inline={inlineControls}
        onCommand={dispatchNavigation}
        onFrame={() => frameContent({ userInitiated: true })}
        onFrameSelected={
          selectedFrame
            ? () =>
                frameContent({
                  userInitiated: true,
                  selection: selectedFrame,
                })
            : undefined
        }
      />
    ) : null;
  return (
    <>
      {phase !== "landing" && (
        <WorkspaceSky
          background={`linear-gradient(155deg, ${lighting.skyTop}, ${lighting.horizon})`}
          night={lighting.night}
          authored={authoredAppearance}
        />
      )}
      <div
        className="orb-daybreak"
        ref={frameAnchorRef}
        aria-hidden="true"
        style={{
          backgroundImage: `radial-gradient(ellipse at 36% 23%, #fffdf3a8, transparent 49%), linear-gradient(152deg, ${(landingOrbArt(landingTheme)?.sky ?? ["#a3c5d3", "#cde4e2", "#f5e8cf"]).join(", ")})`,
        }}
      />
      {cameraControlsHost
        ? createPortal(navigationControls, cameraControlsHost)
        : navigationControls}
      {renderer}
      {currentRestore.lost && failedAttempt !== attempt && (
        <RestoringGraphics />
      )}
      <GameplayFeedback
        settings={project.environment.artDirection?.feedback}
        source={feedback}
      />
    </>
  );
}

// Typing in the composer and other shell updates must not re-render the
// world; every prop the editor passes is stable.
export default memo(World);
