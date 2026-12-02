import {
  beginExperience,
  noteReservation,
  noteSceneUpdate,
  getExperienceMetrics,
} from "../src/lib/experience-metrics";
import * as THREE from "three";
import {
  formationParticles,
  prepareFormationParticles,
} from "../src/lib/formation-particles";
/** Test-only renderer fixture; never imported by the app or standalone player. */
import { capturePublicationThumbnail } from "../src/lib/publication-thumbnail";
import { createRoot } from "react-dom/client";
import { _roots, addAfterEffect, type RootState } from "@react-three/fiber";
import World from "../src/components/world";
import { useOrb } from "../src/lib/store";
import { blankProject, type Entity } from "../src/lib/protocol";

const entities: Entity[] = ["tree", "platform", "arch"].map((kind, index) => ({
  id: kind,
  label: kind,
  position: [(index - 1) * 3, 0, 0],
  scale: [1, 1, 1],
  color: "#42b894",
  stage: "ready",
  behavior: { type: "static" },
  geometry: { kind, detail: "coarse" } as Entity["geometry"],
}));
const fixtureProject = { ...blankProject(), entities };
useOrb.getState().load(fixtureProject);
const experienceToken = beginExperience(fixtureProject.id);
for (const entity of entities)
  noteReservation(fixtureProject.id, entity.id, experienceToken);
createRoot(document.getElementById("root")!).render(<World />);

const state = () =>
  _roots.get(document.querySelector("canvas")!)!.store.getState();
type SolidMesh = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
type ParticleMesh = THREE.Points<THREE.BufferGeometry, THREE.Material>;

function formations(scene: THREE.Scene) {
  const result: { mesh: SolidMesh; points: ParticleMesh; x: number }[] = [];
  scene.traverse((group) => {
    if (group.userData.orbsieNavigationHit !== true) return;
    const morphs = group.children.filter((object) => {
      const geometry = (object as SolidMesh | ParticleMesh).geometry;
      return (
        geometry?.hasAttribute("aFrom") &&
        geometry.hasAttribute("aFromColor") &&
        geometry.getAttribute("position").count > 0
      );
    });
    const mesh = morphs.find((object) => (object as SolidMesh).isMesh) as
      SolidMesh | undefined;
    const points = morphs.find(
      (object) => (object as ParticleMesh).isPoints,
    ) as ParticleMesh | undefined;
    if (mesh && points) result.push({ mesh, points, x: group.position.x });
  });
  return result.sort((a, b) => a.x - b.x);
}

const uniforms = new WeakMap<THREE.Material, { value: number }>();
function progress(object: SolidMesh | ParticleMesh) {
  const material = object.material;
  const cached = uniforms.get(material);
  if (cached) return cached;
  const shader = {
    uniforms: {},
    vertexShader: "#include <color_vertex>\n#include <begin_vertex>",
    fragmentShader: "#include <color_fragment>",
  } as Parameters<THREE.Material["onBeforeCompile"]>[0];
  material.onBeforeCompile(shader, state().gl);
  const vertex = shader.vertexShader.replace(/\s/g, "");
  for (const expression of ["mix(aFrom,position,", "mix(aFromColor,color.rgb,"])
    if (!vertex.includes(`${expression}smoothstep(0.0,1.0,uFormation))`))
      throw Error(
        `Formation interpolation missing from ${material.type}: ${expression}`,
      );
  const uniform = shader.uniforms.uFormation as { value: number } | undefined;
  if (!uniform || !Number.isFinite(uniform.value))
    throw Error(`Formation progress missing from ${material.type}`);
  uniforms.set(material, uniform);
  return uniform;
}

function rendererInfo(root: RootState) {
  const context = root.gl.getContext();
  const extension = context.getExtension("WEBGL_debug_renderer_info");
  return {
    contextVersion: context.getParameter(context.VERSION),
    debugRenderer: extension
      ? context.getParameter(extension.UNMASKED_RENDERER_WEBGL)
      : "unavailable",
    meshes: formations(root.scene).map(({ mesh, points }, index) => ({
      family: entities[index].id,
      solidProgramKey: mesh.material.customProgramCacheKey(),
      particleProgramKey: points.material.customProgramCacheKey(),
    })),
  };
}

const samples = (mesh: SolidMesh | ParticleMesh, amount: number) => {
  const geometry = mesh.geometry;
  const eased = amount * amount * (3 - 2 * amount);
  return ["position", "color"].map((name) => {
    const to = geometry.getAttribute(name);
    const from = geometry.getAttribute(
      name === "position" ? "aFrom" : "aFromColor",
    );
    return Array.from(
      { length: to.count * 3 },
      (_, index) =>
        from.array[index] + (to.array[index] - from.array[index]) * eased,
    );
  });
};
function revisedEntities(
  entities: Entity[],
  detail: "coarse" | "refined",
  tint?: string,
): Entity[] {
  return entities.map((entity) =>
    entity.geometry && entity.geometry.kind !== "decal"
      ? {
          ...entity,
          ...(tint ? { color: tint } : {}),
          geometry: {
            ...entity.geometry,
            detail,
            ...(tint ? { tint } : {}),
          },
        }
      : entity,
  );
}

function revise(detail: "coarse" | "refined", tint: string) {
  const project = useOrb.getState().project;
  useOrb.setState({
    project: {
      ...project,
      revision: project.revision + 1,
      entities: revisedEntities(project.entities, detail, tint),
    },
  });
}

const render = () => {
  // Only these frozen snapshots control visibility. Real-time sampling leaves
  // the frame loop and visibility entirely to World.
  const { scene, gl, camera } = state();
  for (const { mesh, points } of formations(scene)) {
    mesh.visible =
      !mesh.geometry.userData.particleBridge || progress(mesh).value >= 1;
    points.visible =
      !!points.geometry.userData.particleBridge && progress(points).value < 1;
  }
  gl.render(scene, camera);
};
let expected: number[][][];
let expectedParticles: number[][][];
let oldGeometries: THREE.BufferGeometry[];
let resumeFrameLoop: (() => void) | undefined;
const stopWatchingInitialFrame = addAfterEffect(() => {
  const root = _roots.get(document.querySelector("canvas")!)?.store.getState();
  if (!root || formations(root.scene).length !== entities.length) return;
  if (
    getExperienceMetrics(fixtureProject.id)[0].milestones.visibleSeed === null
  )
    return;
  const { set, setFrameloop } = root;
  setFrameloop("never");
  // Canvas recomputes its default frameloop on project revisions. Keep it
  // frozen until the deterministic snapshots are complete.
  set({ setFrameloop: () => {} });
  resumeFrameLoop = () => {
    set({ setFrameloop });
    setFrameloop("always");
    resumeFrameLoop = undefined;
  };
  stopWatchingInitialFrame();
});
(window as any).formationFixture = {
  renderer() {
    const root = _roots
      .get(document.querySelector("canvas")!)
      ?.store.getState();
    return root ? rendererInfo(root) : null;
  },
  thumbnail: capturePublicationThumbnail,
  async metrics() {
    useOrb.setState({ playing: true });
    const started = performance.now();
    while (
      getExperienceMetrics(fixtureProject.id)[0].milestones.controls === null
    ) {
      if (performance.now() - started > 2000)
        throw Error("Usable controls milestone missing");
      await new Promise(requestAnimationFrame);
    }
    const snapshot = getExperienceMetrics(fixtureProject.id)[0];
    useOrb.setState({ playing: false });
    return {
      milestones: snapshot.milestones,
      outcome: snapshot.outcome,
      sceneUpdates: snapshot.sceneUpdates,
    };
  },
  benchmark() {
    const dense = new THREE.SphereGeometry(1, 256, 128);
    const cases = [
      ...formations(state().scene).map(({ mesh }, index) => ({
        name: entities[index].id,
        geometry: mesh.geometry,
      })),
      { name: "dense-indexed-sphere", geometry: dense },
    ];
    const results = cases.map(({ name, geometry }) => {
      const times = [];
      for (let repeat = 0; repeat < 5; repeat++) {
        const started = performance.now();
        const points = formationParticles(geometry);
        times.push(performance.now() - started);
        points.dispose();
      }
      return {
        name,
        vertices: geometry.getAttribute("position").count,
        triangles:
          (geometry.index?.count ?? geometry.getAttribute("position").count) /
          3,
        samples: 2048,
        milliseconds: times,
      };
    });
    prepareFormationParticles(dense);
    const preparedTimes = [];
    for (let repeat = 0; repeat < 5; repeat++) {
      const started = performance.now();
      const points = formationParticles(dense);
      preparedTimes.push(performance.now() - started);
      points.dispose();
    }
    results.push({
      name: "dense-prepared-reuse",
      vertices: dense.getAttribute("position").count,
      triangles: dense.index!.count / 3,
      samples: 2048,
      milliseconds: preparedTimes,
    });
    dense.dispose();
    return {
      renderer: rendererInfo(state()).debugRenderer,
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      results,
    };
  },
  ready: () => Boolean(resumeFrameLoop),
  prime() {
    const current = formations(state().scene);
    if (
      current.some(
        ({ mesh }) =>
          progress(mesh).value >= 1 || !mesh.geometry.userData.particleBridge,
      )
    )
      throw Error("Initial morph already finished before the snapshot");
    oldGeometries = current.map(({ mesh }) => mesh.geometry);
    revise("coarse", "#fdb84a");
  },
  begin() {
    const current = formations(state().scene);
    for (const { mesh, points } of current) {
      if (progress(mesh) !== progress(points))
        throw Error("Solid and particle morphs do not share progress");
      for (const object of [mesh, points]) {
        const source = object.geometry.getAttribute("aFromColor").array;
        const target = object.geometry.getAttribute("color").array;
        if (
          !source.some((value, index) => Math.abs(value - target[index]) > 0.01)
        )
          throw Error(
            "Interrupted morph needs visibly different source and target colors",
          );
      }
      progress(mesh).value = 0.4;
    }
    expected = current.map(({ mesh }) => samples(mesh, 0.4));
    expectedParticles = current.map(({ points }) => samples(points, 0.4));
    oldGeometries = current.map(({ mesh }) => mesh.geometry);
    render();
    revise("refined", "#ff44aa");
  },
  updated() {
    const current = formations(state().scene);
    return (
      current.length === entities.length &&
      current.every(({ mesh }, index) => mesh.geometry !== oldGeometries[index])
    );
  },
  verify() {
    const result = formations(state().scene).map(
      ({ mesh, points }, entityIndex) => {
        if (progress(mesh).value !== 0 || progress(points).value !== 0)
          throw Error("New morph did not begin at zero");
        let maxPositionError = 0,
          maxColorError = 0;
        for (const [attributeIndex, name] of [
          "aFrom",
          "aFromColor",
        ].entries()) {
          const actual = mesh.geometry.getAttribute(name).array;
          const prior = expected[entityIndex][attributeIndex];
          for (let index = 0; index < actual.length; index++) {
            const delta = Math.abs(actual[index] - prior[index % prior.length]);
            if (attributeIndex === 0)
              maxPositionError = Math.max(maxPositionError, delta);
            else maxColorError = Math.max(maxColorError, delta);
          }
        }
        if (!(maxPositionError <= 0.00001 && maxColorError <= 0.00001))
          throw Error("Morph restarted from an endpoint");
        let maxParticleError = 0;
        for (const [attributeIndex, name] of [
          "aFrom",
          "aFromColor",
        ].entries()) {
          const actual = points.geometry.getAttribute(name).array;
          const prior = expectedParticles[entityIndex][attributeIndex];
          for (let index = 0; index < actual.length; index++)
            maxParticleError = Math.max(
              maxParticleError,
              Math.abs(actual[index] - prior[index % prior.length]),
            );
        }
        if (!(maxParticleError <= 0.00001))
          throw Error("Surface particles lost visible continuity");
        return {
          particleCount: points.geometry.getAttribute("position").count,
          maxParticleError,
          family: entities[entityIndex].id,
          particleBridge: !!mesh.geometry.userData.particleBridge,
          maxPositionError,
          maxColorError,
        };
      },
    );
    render();
    return result;
  },
  async realtime(tint?: string) {
    const root = state();
    const { gl, scene, camera } = root;
    const prior = formations(scene).map(({ mesh }) => mesh.geometry);
    const project = useOrb.getState().project;
    const updatedEntities = revisedEntities(project.entities, "coarse", tint);
    const frames: {
      time: number;
      bridges: number;
      particles: number;
      solids: number;
      complete: boolean;
      entities: {
        id: string;
        bridge: boolean;
        progress: number;
        solid: boolean;
        points: boolean;
      }[];
    }[] = [];
    const draws = new Set<THREE.Object3D>();
    const renderBufferDirect = gl.renderBufferDirect;
    const onAfterRender = scene.onAfterRender;
    const started = performance.now();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        timeout = setTimeout(
          () => reject(Error("Real-time formation did not settle")),
          10000,
        );
        gl.renderBufferDirect = function (...args) {
          if (
            args[0] === camera &&
            args[1] === scene &&
            gl.getRenderTarget() === null
          )
            draws.add(args[4]);
          renderBufferDirect.apply(this, args);
        };
        scene.onAfterRender = function (...args) {
          const [renderer, , renderCamera] = args;
          onAfterRender.apply(this, args);
          if (renderCamera !== camera || renderer.getRenderTarget() !== null)
            return;
          try {
            const current = formations(scene);
            if (current.length !== entities.length)
              throw Error("Formation pair disappeared from the scene");
            if (
              current.every(({ mesh }, index) => mesh.geometry !== prior[index])
            ) {
              const samples = current.map(({ mesh, points }, index) => ({
                id: entities[index].id,
                bridge: Boolean(mesh.geometry.userData.particleBridge),
                progress: progress(mesh).value,
                solid: draws.has(mesh),
                points: draws.has(points),
              }));
              const complete = samples.every((sample) => sample.progress === 1);
              frames.push({
                time: performance.now() - started,
                bridges: samples.filter((sample) => sample.bridge).length,
                particles: samples.filter((sample) => sample.points).length,
                solids: samples.filter((sample) => sample.solid).length,
                complete,
                entities: samples,
              });
              if (complete) resolve();
            }
          } catch (error) {
            reject(error);
          } finally {
            draws.clear();
          }
        };
        for (const entity of updatedEntities)
          noteSceneUpdate(project.id, entity, experienceToken);
        useOrb.setState({
          project: {
            ...project,
            revision: project.revision + 1,
            entities: updatedEntities,
          },
        });
        resumeFrameLoop?.();
      });
    } finally {
      clearTimeout(timeout);
      scene.onAfterRender = onAfterRender;
      gl.renderBufferDirect = renderBufferDirect;
    }
    return frames;
  },
  frame(value: number) {
    for (const { mesh } of formations(state().scene))
      progress(mesh).value = value;
    render();
  },
};
