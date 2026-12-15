import * as THREE from "three";
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import World, {
  visibleWebGLNavigationEntityIds,
} from "../src/components/world";
import SoftwareWorld, {
  softwareProxyBoundsByEntity,
} from "../src/components/software-world";
import { useOrb } from "../src/lib/store";
import {
  applyOperation,
  blankProject,
  type Cursor,
  type Entity,
} from "../src/lib/protocol";
import {
  beginExperience,
  getExperienceMetrics,
  noteSceneUpdate,
} from "../src/lib/experience-metrics";
import { formationRecipeIdentity } from "../src/lib/formation-completion";
import {
  committedWorldNavigationBounds,
  worldNavigationBoundsByEntity,
} from "../src/lib/world-navigation-bounds";
import {
  applyWorldNavigationCommand,
  createWorldNavigationState,
} from "../src/lib/world-navigation";
import { selectFormationResidencyPresentation } from "../src/lib/formation-residency-presentation";
import { selectSoftwareFormationResidency } from "../src/lib/software-formation-residency";
import { WorldNavigationGestureController } from "../src/lib/world-navigation-gestures";
import { _roots, addAfterEffect } from "@react-three/fiber";

const COLUMN_COUNT = 10;
const ROW_COUNT = 5;
const LOCAL_SPACING = 0.72;
const CLUSTER_CENTERS = { home: -600, distant: 600 } as const;
const GROWING_WORLD_CENTER_X = 1000;
const LOCAL_Z_CENTER = -4;

function colorFor(index: number): string {
  const red = ((55 + index * 73) % 220) + 24;
  const green = ((90 + index * 47) % 190) + 35;
  const blue = ((130 + index * 61) % 175) + 55;
  return `#${[red, green, blue]
    .map((component) => component.toString(16).padStart(2, "0"))
    .join("")}`;
}

function makeEntity(
  id: string,
  index: number,
  position: readonly [number, number, number],
): Entity {
  const color = colorFor(index);
  return {
    id,
    label: id,
    position: [...position],
    scale: [1, 1, 1],
    color,
    stage: "ready",
    behavior: { type: "static" },
    geometry: {
      kind: "custom",
      detail: "coarse",
      parts: [
        {
          shape: "box",
          position: [0, 0.45, 0],
          scale: [0.48, 0.48, 0.48],
          color,
        },
      ],
    },
  };
}

function visibleCluster(
  prefix: string,
  centerX: number,
  indexOffset: number,
  count = COLUMN_COUNT * ROW_COUNT,
) {
  return Array.from({ length: count }, (_, index) => {
    const column = index % COLUMN_COUNT;
    const row = Math.floor(index / COLUMN_COUNT);
    return makeEntity(
      `${prefix}-visible-${String(index).padStart(2, "0")}`,
      indexOffset + index,
      [
        centerX + (column - (COLUMN_COUNT - 1) / 2) * LOCAL_SPACING,
        0,
        LOCAL_Z_CENTER + (row - (ROW_COUNT - 1) / 2) * LOCAL_SPACING,
      ],
    );
  });
}

function nearbyCluster(prefix: string, centerX: number, indexOffset: number) {
  return Array.from({ length: 10 }, (_, index) =>
    makeEntity(
      `${prefix}-near-${String(index).padStart(2, "0")}`,
      indexOffset + index,
      [centerX + 180, 0, LOCAL_Z_CENTER + (index - 4.5) * 0.9],
    ),
  );
}

const baseEntities = [
  ...visibleCluster("home", CLUSTER_CENTERS.home, 0),
  ...nearbyCluster("home", CLUSTER_CENTERS.home, 50),
  ...visibleCluster("distant", CLUSTER_CENTERS.distant, 60),
  ...nearbyCluster("distant", CLUSTER_CENTERS.distant, 110),
];
const growingWorldEnabled =
  new URLSearchParams(location.search).get("entities") === "160";
const requestedSoftwareDistance = Number(
  new URLSearchParams(location.search).get("distance"),
);
const softwareFixtureDistance =
  Number.isFinite(requestedSoftwareDistance) &&
  requestedSoftwareDistance >= 100 &&
  requestedSoftwareDistance <= 10000
    ? requestedSoftwareDistance
    : 100;
const growingWorldEntities = growingWorldEnabled
  ? [
      ...visibleCluster("outer", GROWING_WORLD_CENTER_X, 120, 30),
      ...nearbyCluster("outer", GROWING_WORLD_CENTER_X, 150),
    ]
  : [];
const entities = [...baseEntities, ...growingWorldEntities];
const fixtureProject = {
  ...blankProject(),
  title: "Formation residency browser fixture",
  entities,
};
const entityById = new Map(entities.map((entity) => [entity.id, entity]));
const entityIdByColor = new Map(
  entities.map((entity) => [entity.color, entity.id]),
);
const worldBounds = worldNavigationBoundsByEntity(fixtureProject);
const softwareBounds = softwareProxyBoundsByEntity(fixtureProject);
const recipes = new Map(
  entities.map((entity) => [entity.id, formationRecipeIdentity(entity)]),
);

const paintProbe = {
  frames: 0,
  currentProxyRadii: [] as number[],
  currentProxyIds: [] as string[],
  width: 0,
  height: 0,
  reset() {
    this.frames = 0;
    this.currentProxyRadii = [];
    this.currentProxyIds = [];
  },
  snapshot() {
    return {
      frames: this.frames,
      proxyArcCount: this.currentProxyRadii.length,
      proxyArcRadii: [...this.currentProxyRadii],
      proxyIds: [...this.currentProxyIds].sort(),
      canvas: { width: this.width, height: this.height },
    };
  },
};
(window as any).__formationResidencyPaintProbe = paintProbe;
const contextPrototype = window.CanvasRenderingContext2D?.prototype;
if (contextPrototype) {
  const clearRect = contextPrototype.clearRect;
  const arc = contextPrototype.arc;
  const stroke = contextPrototype.stroke;
  let lastArcRadius: number | undefined;
  contextPrototype.clearRect = function (
    ...args: Parameters<typeof clearRect>
  ) {
    if ((this as CanvasRenderingContext2D).canvas.closest(".software-world")) {
      paintProbe.frames += 1;
      paintProbe.currentProxyRadii = [];
      paintProbe.currentProxyIds = [];
      paintProbe.width = this.canvas.width;
      paintProbe.height = this.canvas.height;
      lastArcRadius = undefined;
    }
    return clearRect.apply(this, args);
  };
  contextPrototype.arc = function (...args: Parameters<typeof arc>) {
    if (this.canvas.closest(".software-world")) lastArcRadius = args[2];
    return arc.apply(this, args);
  };
  contextPrototype.stroke = function (path?: Path2D) {
    if (lastArcRadius !== undefined && this.canvas.closest(".software-world")) {
      // Proxy markers are circles filled with the fixture entity's own color
      // and outlined, unlike selection rings or the orbital background.
      const id =
        typeof this.fillStyle === "string"
          ? entityIdByColor.get(this.fillStyle)
          : undefined;
      if (
        id &&
        this.strokeStyle === "rgba(255, 255, 245, 0.9)" &&
        this.lineWidth === 1.5
      ) {
        paintProbe.currentProxyIds.push(id);
        paintProbe.currentProxyRadii.push(lastArcRadius);
      }
      lastArcRadius = undefined;
    }
    return Reflect.apply(stroke, this, path === undefined ? [] : [path]);
  };
}

function visibleIdsAt(targetX: number, width: number, height: number) {
  const navigation = createWorldNavigationState({
    target: [targetX, 0, 0],
    distance: 100,
  });
  return visibleWebGLNavigationEntityIds(
    fixtureProject,
    worldBounds,
    navigation,
    width,
    height,
  );
}

function expectedResidency(
  targetX: number,
  selectedId: string,
  width: number,
  height: number,
) {
  const visibleIds = visibleIdsAt(targetX, width, height);
  const focus = [targetX, 0, 0] as const;
  const webgl = selectFormationResidencyPresentation({
    candidates: entities.map((entity) => ({
      id: entity.id,
      stage: entity.stage,
      recipeIdentity: recipes.get(entity.id)!,
      completedRecipeIdentity: recipes.get(entity.id)!,
      worldCenter: softwareBounds.get(entity.id)?.center,
    })),
    focus,
    visibleIds,
    selectedId,
    enabled: true,
  });
  const software = selectSoftwareFormationResidency({
    entities,
    completedRecipeByEntity: recipes,
    proxyBoundsByEntity: softwareBounds,
    focus,
    visibleIds,
    selectedId,
    enabled: true,
  });
  return {
    readyCount: entities.filter((entity) => entity.stage === "ready").length,
    visibleCount: visibleIds.size,
    visibleMainCount: [...visibleIds].filter((id) => id.includes("-visible-"))
      .length,
    residentCount: webgl.residentIds.size,
    selectedReason: webgl.selection.reasonById.get(selectedId),
    webglResidentIds: [...webgl.residentIds].sort(),
    webglPlaceholderIds: [...webgl.proxyIds].sort(),
    softwareResidentIds: [...software.residentIds].sort(),
    softwareProxyIds: [...software.proxyIds].sort(),
    nearbyReasons: entities
      .filter((entity) => entity.id.includes("-near-"))
      .map((entity) => [entity.id, webgl.selection.reasonById.get(entity.id)]),
  };
}

function cloneNavigation(value: ReturnType<typeof createWorldNavigationState>) {
  return { ...value, target: [...value.target] as [number, number, number] };
}

function mapScenePosition(position: THREE.Vector3) {
  let nearest: Entity | undefined;
  let best = Number.POSITIVE_INFINITY;
  for (const entity of entities) {
    const distance = Math.hypot(
      position.x - entity.position[0],
      position.z - entity.position[2],
    );
    if (distance < best) {
      nearest = entity;
      best = distance;
    }
  }
  return best <= 0.02 ? nearest?.id : undefined;
}

function webglRoot() {
  const canvas = document.querySelector("canvas");
  return canvas ? _roots.get(canvas)?.store.getState() : undefined;
}

type FormationMesh = THREE.Mesh<
  THREE.BufferGeometry,
  THREE.Material | THREE.Material[]
>;
type FormationPoints = THREE.Points<THREE.BufferGeometry, THREE.Material>;

// Formation draws its seed glow shell and the selection outline with the
// formation geometry itself (so they carry aFrom/aFromColor). They are
// presentation overlays, not formation solids.
const FORMATION_OVERLAY_NAMES = new Set([
  "formation-glow",
  "formation-selection-outline",
]);
// The selection outline renders whenever a full formation is selected in edit
// mode; the ground halo ("formation-selection") renders when the shape has
// bounds.
const FORMATION_SELECTION_NAMES = new Set([
  "formation-selection-outline",
  "formation-selection",
]);

function navigationGroups(scene: THREE.Scene) {
  const groups: {
    id: string | undefined;
    solids: FormationMesh[];
    points: FormationPoints[];
    hasSelectionRing: boolean;
  }[] = [];
  scene.traverse((group) => {
    if (group.userData.orbsieNavigationHit !== true) return;
    const solids: FormationMesh[] = [];
    const points: FormationPoints[] = [];
    let hasSelectionRing = false;
    for (const child of group.children) {
      const mesh = child as FormationMesh;
      const particles = child as FormationPoints;
      if (mesh.isMesh && FORMATION_SELECTION_NAMES.has(mesh.name))
        hasSelectionRing = true;
      if (FORMATION_OVERLAY_NAMES.has(child.name)) continue;
      const geometry = mesh.geometry;
      if (
        !geometry?.hasAttribute("aFrom") ||
        !geometry.hasAttribute("aFromColor")
      )
        continue;
      if (mesh.isMesh) solids.push(mesh);
      if (particles.isPoints) points.push(particles);
    }
    groups.push({
      id: mapScenePosition(group.position),
      solids,
      points,
      hasSelectionRing,
    });
  });
  return groups;
}

function readWebGLScene() {
  const state = webglRoot();
  const renderer = (window as any).__formationResidencyRenderer;
  if (!state)
    return {
      available: false,
      renderer: renderer ?? "software-fallback-or-not-ready",
      projectEntityCount: useOrb.getState().project.entities.length,
    };
  const canvas = state.gl.domElement;
  const fullIds = new Set<string>();
  const proxyIds = new Set<string>();
  const selectedFullIds = new Set<string>();
  const hydratedIds = new Set<string>();
  const solidProgramKeys = new Set<string>();
  const particleProgramKeys = new Set<string>();
  let formationMeshCount = 0;
  let particleMeshCount = 0;
  let visibleFormationMeshCount = 0;
  let activeParticleTransitionCount = 0;
  let sceneObjectCount = 0;
  let fullGroupCount = 0;
  let proxyGroupCount = 0;
  let selectedFullRingCount = 0;
  let workspaceFrame: THREE.Object3D | undefined;
  state.scene.traverse((object) => {
    sceneObjectCount++;
    if (!workspaceFrame && object.userData.orbsieNavigationHit === true)
      workspaceFrame = object.parent?.parent ?? undefined;
  });
  const viewPosition = state.camera.getWorldPosition(new THREE.Vector3());
  const viewDirection = state.camera.getWorldDirection(new THREE.Vector3());
  const worldOrigin = workspaceFrame?.getWorldPosition(new THREE.Vector3());
  if (worldOrigin) viewPosition.sub(worldOrigin);
  const cameraTargetX =
    Math.abs(viewDirection.y) > 1e-6
      ? viewPosition.x - (viewPosition.y / viewDirection.y) * viewDirection.x
      : null;
  for (const { id, solids, points, hasSelectionRing } of navigationGroups(
    state.scene,
  )) {
    for (const solid of solids) {
      formationMeshCount++;
      if (solid.visible) visibleFormationMeshCount++;
      for (const material of Array.isArray(solid.material)
        ? solid.material
        : [solid.material])
        solidProgramKeys.add(material.customProgramCacheKey());
    }
    for (const particles of points) {
      particleMeshCount++;
      if (particles.visible) activeParticleTransitionCount++;
      particleProgramKeys.add(particles.material.customProgramCacheKey());
    }
    if (solids.length > 0) {
      fullGroupCount += 1;
      if (id) fullIds.add(id);
      if (
        id &&
        solids.every(
          (solid) => solid.geometry.userData.particleBridge === false,
        )
      )
        hydratedIds.add(id);
      if (hasSelectionRing) {
        selectedFullRingCount += 1;
        if (id) selectedFullIds.add(id);
      }
    } else {
      proxyGroupCount += 1;
      if (id) proxyIds.add(id);
    }
  }
  const context = state.gl.getContext();
  const extension = context.getExtension("WEBGL_debug_renderer_info");
  const debugRenderer = extension
    ? context.getParameter(extension.UNMASKED_RENDERER_WEBGL)
    : "unavailable";
  return {
    available: true,
    renderer: renderer ?? "webgl",
    contextVersion: context.getParameter(context.VERSION),
    debugRenderer,
    projectEntityCount: useOrb.getState().project.entities.length,
    selectedId: useOrb.getState().selected,
    fullFormationCount: fullGroupCount,
    fullIds: [...fullIds].sort(),
    hydratedIds: [...hydratedIds].sort(),
    selectedFullIds: [...selectedFullIds].sort(),
    selectedFullRingCount,
    proxyGroupCount,
    proxyIds: [...proxyIds].sort(),
    formationMeshCount,
    particleMeshCount,
    visibleFormationMeshCount,
    activeParticleTransitionCount,
    sceneObjectCount,
    cameraTargetX,
    solidProgramKeys: [...solidProgramKeys].sort(),
    particleProgramKeys: [...particleProgramKeys].sort(),
    resources: {
      geometries: state.gl.info.memory.geometries,
      textures: state.gl.info.memory.textures,
      programs: state.gl.info.programs?.length ?? 0,
    },
    canvas: { width: canvas.width, height: canvas.height },
  };
}

function installWebGLFixture() {
  let predictedNavigation = createWorldNavigationState();
  let updateCursor: Cursor | undefined;
  let navigationInputMs: number | null = null;
  let tracked: {
    id: string;
    resources: { disposed: boolean; stop: () => void }[];
  }[] = [];
  const fixture = {
    ready() {
      const sample = readWebGLScene();
      const navButton = document.querySelector<HTMLButtonElement>(
        'button[aria-label="Frame content"]',
      );
      return (
        sample.available &&
        navButton !== null &&
        !navButton.disabled &&
        sample.projectEntityCount === entities.length
      );
    },
    renderer: readWebGLScene,
    armNavigationInput(buttonName: string) {
      navigationInputMs = null;
      const button = document.querySelector(`[aria-label="${buttonName}"]`);
      if (!button) throw Error(`Navigation button is missing: ${buttonName}`);
      button.addEventListener(
        "click",
        (event) => {
          if (!event.isTrusted) return;
          const state = webglRoot()!;
          const before = state.camera.position.clone();
          const initialFrame = state.gl.info.render.frame;
          const stop = addAfterEffect(() => {
            if (
              state.gl.info.render.frame <= initialFrame ||
              state.camera.position.equals(before)
            )
              return;
            navigationInputMs = performance.now() - event.timeStamp;
            stop();
          });
        },
        { capture: true, once: true },
      );
    },
    navigationInputMs: () => navigationInputMs,
    applyTransformUpdate(id: string) {
      const state = useOrb.getState();
      const { project } = state;
      const entity = project.entities.find((candidate) => candidate.id === id);
      if (!entity) throw Error(`Unknown fixture entity: ${id}`);
      updateCursor ??= {
        runId: beginExperience(project.id),
        sequence: 0,
        seen: new Set(),
      };
      const sequence = updateCursor.sequence + 1;
      const [x, y, z] = entity.position;
      const applied = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: updateCursor.runId,
          operationId: `transform-${sequence}`,
          sequence,
          baseRevision: project.revision,
          command: {
            type: "set_transform",
            id,
            position: [x, y === 0 ? 0.12 : 0, z],
          },
        },
        updateCursor,
      );
      updateCursor = applied.cursor;
      const updated = applied.project.entities.find(
        (candidate) => candidate.id === id,
      )!;
      noteSceneUpdate(project.id, updated, updateCursor.runId);
      state.set({ project: applied.project });
      return sequence;
    },
    transformUpdateSample(sequence: number) {
      return (
        getExperienceMetrics(useOrb.getState().project.id)[0]?.sceneUpdates[
          sequence - 1
        ] ?? null
      );
    },
    watchResidentResources() {
      for (const group of tracked)
        for (const resource of group.resources) resource.stop();
      tracked = [];
      for (const { id, solids, points } of navigationGroups(
        webglRoot()!.scene,
      )) {
        if (!id || solids.length === 0) continue;
        const owned = new Set(
          [...solids, ...points].flatMap(({ geometry, material }) => [
            geometry,
            ...[material].flat(),
          ]),
        );
        const resources = [...owned].map((resource) => {
          const entry = {
            disposed: false,
            stop: () => resource.removeEventListener("dispose", onDispose),
          };
          const onDispose = () => {
            entry.disposed = true;
          };
          resource.addEventListener("dispose", onDispose);
          return entry;
        });
        tracked.push({ id, resources });
      }
    },
    finishResourceWatch() {
      const sample = readWebGLScene();
      const evicted = tracked
        .filter(({ id }) => !sample.fullIds?.includes(id))
        .map(({ id, resources }) => ({
          id,
          trackedResources: resources.length,
          disposedResources: resources.filter((resource) => resource.disposed)
            .length,
        }));
      for (const group of tracked)
        for (const resource of group.resources) resource.stop();
      tracked = [];
      return evicted;
    },
    expectedAt(targetX: number, selectedId: string) {
      return expectedResidency(
        targetX,
        selectedId,
        window.innerWidth,
        window.innerHeight,
      );
    },
    select(id: string) {
      if (!entityById.has(id)) throw Error(`Unknown fixture entity: ${id}`);
      useOrb.getState().set({ selected: id });
    },
    afterFrameContent() {
      predictedNavigation = applyWorldNavigationCommand(predictedNavigation, {
        type: "frame_content",
        committedEntityBounds: committedWorldNavigationBounds(fixtureProject),
        viewportAspect: window.innerWidth / Math.max(1, window.innerHeight),
        verticalFovRadians: (43 * Math.PI) / 180,
      });
      return cloneNavigation(predictedNavigation);
    },
    zoomInSteps(targetDistance = 100) {
      const steps = Math.max(
        0,
        Math.ceil(
          Math.log(targetDistance / predictedNavigation.distance) /
            Math.log(0.8),
        ),
      );
      for (let step = 0; step < steps; step++)
        predictedNavigation = applyWorldNavigationCommand(predictedNavigation, {
          type: "zoom",
          factor: 0.8,
        });
      return steps;
    },
    panPlanTo(targetX: number) {
      const canvas = document.querySelector("canvas");
      if (!canvas) throw Error("WebGL world canvas is missing.");
      const rect = canvas.getBoundingClientRect();
      const metersPerPixel =
        (2 * predictedNavigation.distance * Math.tan((43 * Math.PI) / 360)) /
        Math.max(1, rect.height);
      const dx = (predictedNavigation.target[0] - targetX) / metersPerPixel;
      const startX = dx < 0 ? rect.width / 2 : 20;
      const startY = rect.height / 2;
      const endX = startX + dx;
      if (endX < 4 || endX > rect.width - 4)
        throw Error(`Predicted pan exceeds viewport (${startX} to ${endX}).`);
      const controller = new WorldNavigationGestureController();
      controller.pointerDown({
        pointerId: 901,
        pointerType: "mouse",
        x: startX,
        y: startY,
        button: "primary",
        objectHit: false,
      });
      const movement = controller.pointerMove(
        { pointerId: 901, x: endX, y: startY },
        {
          width: rect.width,
          height: rect.height,
          verticalFovRadians: (43 * Math.PI) / 180,
          distance: predictedNavigation.distance,
          heading: predictedNavigation.heading,
        },
      );
      const command = movement.commands.find((item) => item.type === "pan");
      if (!command || command.type !== "pan")
        throw Error("Could not calculate a navigation pan gesture.");
      predictedNavigation = applyWorldNavigationCommand(
        predictedNavigation,
        command,
      );
      return {
        entityCount: entities.length,
        start: { x: rect.left + startX, y: rect.top + startY },
        end: { x: rect.left + endX, y: rect.top + startY },
        expectedNavigation: cloneNavigation(predictedNavigation),
      };
    },
  };
  (window as any).formationResidencyFixture = fixture;
}

function ignoreNavigationClick() {}

function doNotConsumeNavigationClick() {
  return false;
}

function SoftwareFixtureHost() {
  const [navigation, setNavigation] = useState(() =>
    createWorldNavigationState({
      target: [CLUSTER_CENTERS.home, 0, 0],
      distance: softwareFixtureDistance,
    }),
  );
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const controller = useMemo(() => new WorldNavigationGestureController(), []);
  const dispatchNavigation = useCallback(
    (command: Parameters<typeof applyWorldNavigationCommand>[1]) =>
      setNavigation((current) => applyWorldNavigationCommand(current, command)),
    [],
  );
  const getNavigation = useCallback(() => navigationRef.current, []);
  // Keep the renderer's pointer listeners attached across pan updates.
  const clearNavigationGestures = useCallback(
    () => controller.reset(),
    [controller],
  );
  useEffect(() => {
    (window as any).formationResidencyFixture = {
      ready() {
        const source = (window as any).__orbsieSceneReviewFixture?.software;
        if (!source) return false;
        const state = source.read();
        return (
          state.mounted &&
          state.transitionSettled &&
          state.renderedRevision === fixtureProject.revision
        );
      },
      renderer() {
        const source = (window as any).__orbsieSceneReviewFixture?.software;
        return source?.read() ?? null;
      },
      entityCount: () => entities.length,
      focus(targetX: number) {
        const current = navigationRef.current;
        dispatchNavigation({
          type: "pan",
          delta: [targetX - current.target[0], 0],
        });
      },
      panPlanTo(targetX: number) {
        const canvas = document.querySelector("canvas");
        if (!canvas) throw Error("Software world canvas is missing.");
        const rect = canvas.getBoundingClientRect();
        const current = navigationRef.current;
        const metersPerPixel =
          (2 * current.distance * Math.tan((43 * Math.PI) / 360)) /
          Math.max(1, rect.height);
        const dx = (current.target[0] - targetX) / metersPerPixel;
        const startX = dx < 0 ? rect.width - 16 : 16;
        // Start above the ground-level objects and their touch hit areas.
        const startY = rect.height / 4;
        const endX = startX + dx;
        if (endX < 4 || endX > rect.width - 4)
          throw Error(
            `Predicted touch pan exceeds viewport (${startX} to ${endX}).`,
          );
        const gesture = new WorldNavigationGestureController();
        gesture.pointerDown({
          pointerId: 902,
          pointerType: "touch",
          x: startX,
          y: startY,
          button: "primary",
          objectHit: false,
        });
        const movement = gesture.pointerMove(
          { pointerId: 902, x: endX, y: startY },
          {
            width: rect.width,
            height: rect.height,
            verticalFovRadians: (43 * Math.PI) / 180,
            distance: current.distance,
            heading: current.heading,
          },
        );
        const command = movement.commands.find((item) => item.type === "pan");
        if (!command || command.type !== "pan")
          throw Error("Could not calculate a software-world touch pan.");
        return {
          start: { x: rect.left + startX, y: rect.top + startY },
          end: { x: rect.left + endX, y: rect.top + startY },
          expectedNavigation: cloneNavigation(
            applyWorldNavigationCommand(current, command),
          ),
        };
      },
      select(id: string) {
        if (!entityById.has(id)) throw Error(`Unknown fixture entity: ${id}`);
        useOrb.getState().set({ selected: id });
      },
      expectedAt(targetX: number, selectedId: string) {
        return expectedResidency(
          targetX,
          selectedId,
          window.innerWidth,
          window.innerHeight,
        );
      },
      paint: () => paintProbe.snapshot(),
      resetPaint: () => paintProbe.reset(),
      navigation: () => cloneNavigation(navigationRef.current),
    };
  }, [dispatchNavigation]);
  return (
    <div className="software-fixture">
      <SoftwareWorld
        navigation={navigation}
        getNavigation={getNavigation}
        navigationGestureController={controller}
        navigationEnabled
        onNavigationCommand={dispatchNavigation}
        onNavigationClickSuppression={ignoreNavigationClick}
        clearNavigationGestures={clearNavigationGestures}
        clearNavigationClickFallback={ignoreNavigationClick}
        consumeNavigationClick={doNotConsumeNavigationClick}
        onRendererReady={() => {
          (window as any).__formationResidencyRenderer = "software";
        }}
      />
    </div>
  );
}

async function boot() {
  (window as any).__formationResidencyRenderer = "booting";
  (window as any).__orbsieSceneReviewFixture = {};
  const loaded = await useOrb.getState().load(fixtureProject, false);
  if (!loaded) throw Error("Could not load the deterministic fixture project.");
  const software =
    new URLSearchParams(location.search).get("renderer") === "software";
  if (software)
    createRoot(document.getElementById("root")!).render(
      <SoftwareFixtureHost />,
    );
  else {
    installWebGLFixture();
    createRoot(document.getElementById("root")!).render(
      <World
        onRendererReady={(renderer) => {
          (window as any).__formationResidencyRenderer = renderer ?? "webgl";
        }}
        onRendererFallback={() => {
          (window as any).__formationResidencyRenderer = "software-fallback";
        }}
        onError={(message) => {
          (window as any).__formationResidencyError = message;
        }}
      />,
    );
  }
}

void boot().catch((error) => {
  (window as any).__formationResidencyBootError =
    error instanceof Error ? error.message : String(error);
});
