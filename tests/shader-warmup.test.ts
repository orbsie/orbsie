import { describe, expect, it, vi, type Mock } from "vitest";
import * as THREE from "three";
import { SHADER_WARMUP_MATERIALS } from "../src/components/world";
import { entityLightPoolSize } from "../src/lib/entity-light";
import {
  createShaderWarmupVariants,
  isSoftwareWebGLRenderer,
  liveShaderWarmupRig,
  runShaderWarmupStep,
  SHADER_WARMUP_LINK_SETTLE_MS,
  SHADER_WARMUP_QUIET_MS,
  ShaderWarmupSession,
  shaderWarmupRigKey,
  shaderWarmupSession,
  shaderWarmupStages,
  type ShaderWarmupProgram,
  type ShaderWarmupRenderer,
  type ShaderWarmupRig,
} from "../src/lib/shader-warmup";

type FakeProgram = ShaderWarmupProgram & {
  key: string;
  getUniforms: Mock<() => unknown>;
};
type Compile = {
  material: THREE.Material;
  transparent: boolean;
  intoTarget: boolean;
  rig: string;
};

/**
 * Compiles like three: one program per material state and target-scene rig,
 * found again when the same key comes back. It cannot draw.
 */
function fakeRenderer({
  parallel = false,
  rendererName = "ANGLE (NVIDIA, NVIDIA GeForce RTX, Vulkan)",
  debugInfo = true,
  ready = () => true,
}: {
  parallel?: boolean;
  rendererName?: string;
  /** Firefox reports the renderer without the debug extension. */
  debugInfo?: boolean;
  ready?: () => boolean;
} = {}) {
  const programs: FakeProgram[] = [];
  const byKey = new Map<string, FakeProgram>();
  const compiles: Compile[] = [];
  const targets: (THREE.WebGLRenderTarget | null)[] = [];
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer: ShaderWarmupRenderer = {
    info: { programs },
    extensions: {
      has: (name) => parallel && name === "KHR_parallel_shader_compile",
    },
    getContext: () => ({
      isContextLost: () => false,
      getExtension: (name) =>
        debugInfo && name === "WEBGL_debug_renderer_info"
          ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
          : null,
      getParameter: (parameter) =>
        parameter === (debugInfo ? 0x9246 : 0x1f01) ? rendererName : null,
    }),
    getRenderTarget: () => target,
    setRenderTarget: (next) => {
      target = next;
      targets.push(next);
    },
    compile(scene, _camera, targetScene) {
      const rig = targetScene
        ? shaderWarmupRigKey(liveShaderWarmupRig(targetScene, _camera))
        : "none";
      const compiled = new Set<THREE.Material>();
      scene.traverse((object) => {
        const owned = (object as THREE.Mesh).material;
        if (!owned) return;
        for (const material of Array.isArray(owned) ? owned : [owned]) {
          compiled.add(material);
          compiles.push({
            material,
            transparent: material.transparent,
            intoTarget: target !== null,
            rig,
          });
          const key = [
            material.uuid,
            material.transparent,
            Boolean(target),
            (object as THREE.InstancedMesh).isInstancedMesh === true,
            rig,
          ].join("|");
          if (byKey.has(key)) continue;
          const program: FakeProgram = {
            key,
            program: {},
            isReady: ready,
            getUniforms: vi.fn<() => unknown>(),
          };
          byKey.set(key, program);
          programs.push(program);
        }
      });
      return compiled;
    },
  };
  return { renderer, programs, compiles, targets };
}

/** A landing planet: lit art, a hidden terrain and a transparent haze. */
function landingScene({ shadows = true } = {}) {
  const scene = new THREE.Scene();
  const key = new THREE.DirectionalLight();
  key.castShadow = shadows;
  scene.add(key, new THREE.HemisphereLight());
  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(),
    new THREE.MeshStandardMaterial(),
  );
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(),
    new THREE.MeshBasicMaterial(),
  );
  const haze = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({ transparent: true }),
  );
  const workspace = new THREE.Group();
  workspace.visible = false;
  const terrain = new THREE.Mesh(
    new THREE.PlaneGeometry(),
    new THREE.MeshStandardMaterial(),
  );
  workspace.add(terrain);
  scene.add(planet, glow, haze, workspace);
  return { scene, planet, glow, haze, terrain };
}

const camera = new THREE.PerspectiveCamera();
const idle = { didTimeout: false, timeRemaining: () => 40 };

/** Steps the warm-up on a fake clock until it has nothing left to do. */
function warmUp(
  session: ShaderWarmupSession,
  renderer: ShaderWarmupRenderer,
  scene: THREE.Scene,
  { landing = true, start = 0 } = {},
) {
  let now = start;
  const statuses: string[] = [];
  for (let step = 0; step < 2000; step++) {
    const status = runShaderWarmupStep(
      session,
      renderer,
      scene,
      camera,
      landing,
      idle,
      () => now,
    );
    statuses.push(status);
    if (status === "idle" || status === "done") break;
    now += status === "busy" ? 17 : SHADER_WARMUP_LINK_SETTLE_MS;
  }
  return { now, statuses };
}

const desktopRig: ShaderWarmupRig = {
  directional: 1,
  directionalShadows: 1,
  point: 0,
  pointShadows: 0,
  spot: 0,
  spotShadows: 0,
  hemisphere: 1,
  fog: false,
};

describe("shader warm-up variant inventory", () => {
  const variants = createShaderWarmupVariants(SHADER_WARMUP_MATERIALS);
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  const material = (id: string) =>
    byId.get(id)!.object.material as THREE.Material;

  it("covers every material a first build, a selection and Play draw", () => {
    expect(variants.map(({ id }) => id)).toEqual([
      "formation-particles",
      "formation",
      "formation-glow",
      "shadow-depth",
      "catalog-formation",
      "catalog-shadow-depth",
      "catalog-batch",
      "catalog-batch-shadow-depth",
      "catalog-batch-untextured",
      "catalog-batch-untextured-shadow-depth",
      "portal",
      "selection-outline",
      "selection-halo",
      "standard",
    ]);
  });

  it("builds formation variants with the components' own shaders", () => {
    for (const id of ["formation", "catalog-formation"]) {
      const solid = material(id) as THREE.MeshStandardMaterial;
      expect(solid).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect(solid.customProgramCacheKey()).toBe("orbsie-formation-v7");
      expect(solid.vertexColors).toBe(true);
    }
    expect(
      (material("formation") as THREE.MeshStandardMaterial).map,
    ).toBeNull();
    expect(
      (material("catalog-formation") as THREE.MeshStandardMaterial).map,
    ).toBeInstanceOf(THREE.Texture);
    const points = byId.get("formation-particles")!.object;
    expect(points).toBeInstanceOf(THREE.Points);
    expect(
      (points.material as THREE.PointsMaterial).customProgramCacheKey(),
    ).toBe("orbsie-formation-particles-v4");
    expect(material("formation-glow")).toBeInstanceOf(THREE.ShaderMaterial);
    expect(material("selection-outline")).toBeInstanceOf(THREE.ShaderMaterial);
    // Formation geometry carries the morph source next to the shape.
    expect(
      Object.keys(byId.get("formation")!.object.geometry.attributes).sort(),
    ).toEqual(["aFrom", "aFromColor", "color", "normal", "position"]);
  });

  it("draws shadow depth from back faces into a render target", () => {
    const depth = variants.filter(({ shadowPass }) => shadowPass);
    expect(depth.map(({ id }) => id)).toEqual([
      "shadow-depth",
      "catalog-shadow-depth",
      "catalog-batch-shadow-depth",
      "catalog-batch-untextured-shadow-depth",
    ]);
    for (const { object } of depth) {
      expect(object.material).toBeInstanceOf(THREE.MeshDepthMaterial);
      expect((object.material as THREE.Material).side).toBe(THREE.BackSide);
    }
    expect(byId.get("catalog-batch-shadow-depth")!.object).toBeInstanceOf(
      THREE.InstancedMesh,
    );
    expect(
      (
        material(
          "catalog-batch-untextured-shadow-depth",
        ) as THREE.MeshDepthMaterial
      ).map,
    ).toBeNull();
  });

  it("matches CatalogStaticBatch's instanced material", () => {
    for (const id of ["catalog-batch", "catalog-batch-untextured"]) {
      const batch = byId.get(id)!;
      expect(batch.object).toBeInstanceOf(THREE.InstancedMesh);
      expect(batch.workspaceOnly).toBe(true);
      const standard = batch.object.material as THREE.MeshStandardMaterial;
      expect(standard.vertexColors).toBe(true);
      expect(Boolean(standard.map)).toBe(id === "catalog-batch");
    }
  });

  it("keeps workspace-only and shared materials apart", () => {
    expect(
      variants.filter(({ workspaceOnly }) => workspaceOnly).map(({ id }) => id),
    ).toEqual([
      "catalog-batch",
      "catalog-batch-untextured",
      "selection-outline",
      "selection-halo",
      "standard",
    ]);
    // The halo is World's shared material: compiled, never owned.
    expect(byId.get("selection-halo")!.shared).toBe(true);
    expect(material("selection-halo")).toBe(
      SHADER_WARMUP_MATERIALS.selectionHalo(),
    );
    const again = createShaderWarmupVariants(SHADER_WARMUP_MATERIALS);
    expect(again[1].object.material).not.toBe(material("formation"));
  });
});

describe("shader warm-up stages", () => {
  it("covers the desktop workspace, its fog and the light pool", () => {
    const stages = shaderWarmupStages(desktopRig, entityLightPoolSize(false));
    expect(
      stages.map(({ rig, descent, workspace }) => ({
        key: shaderWarmupRigKey(rig),
        descent,
        workspace,
      })),
    ).toEqual([
      { key: "1,1,0,0,0,0,1,clear", descent: true, workspace: true },
      { key: "1,1,0,0,0,0,1,fog", descent: false, workspace: true },
      { key: "1,1,8,0,0,0,1,clear", descent: false, workspace: true },
      { key: "1,1,8,0,0,0,1,fog", descent: false, workspace: true },
    ]);
  });

  it("starts a phone descent without shadows", () => {
    const phone = { ...desktopRig, directionalShadows: 0 };
    const stages = shaderWarmupStages(phone, entityLightPoolSize(true));
    expect(stages.map(({ rig }) => shaderWarmupRigKey(rig))).toEqual([
      "1,0,0,0,0,0,1,clear",
      "1,1,0,0,0,0,1,clear",
      "1,1,0,0,0,0,1,fog",
      "1,1,4,0,0,0,1,clear",
      "1,1,4,0,0,0,1,fog",
    ]);
    expect(stages[0]).toMatchObject({ descent: true, workspace: false });
    expect(stages[1]).toMatchObject({ descent: true, workspace: true });
  });

  it("drops the light pool without lit entities and repeated rigs", () => {
    expect(shaderWarmupStages(desktopRig, 0)).toHaveLength(2);
    // A canvas restored in the workspace already has fog and the pool.
    const restored = { ...desktopRig, point: 8, fog: true };
    const keys = shaderWarmupStages(restored, 8).map(({ rig }) =>
      shaderWarmupRigKey(rig),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys[0]).toBe("1,1,8,0,0,0,1,fog");
  });

  it("counts the live scene's visible lights and fog", () => {
    const { scene } = landingScene({ shadows: false });
    const hidden = new THREE.PointLight();
    hidden.visible = false;
    scene.add(hidden);
    expect(liveShaderWarmupRig(scene, camera)).toEqual({
      ...desktopRig,
      directionalShadows: 0,
    });
    scene.fog = new THREE.Fog(0xffffff);
    expect(liveShaderWarmupRig(scene, camera).fog).toBe(true);
  });
});

describe("shader warm-up session", () => {
  it("compiles each variant once per stage and nothing on a second pass", () => {
    const { renderer, programs, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      8,
    );
    const { now, statuses } = warmUp(session, renderer, scene);
    expect(statuses[0]).toBe("waiting");
    expect(statuses.at(-1)).toBe("idle");
    // Every variant under every stage it is drawn in: the desktop workspace
    // (14), its fog (10: depth is drawn without fog), the light pool (14)
    // and the pool with fog (10).
    expect(session.compiled.size).toBe(48);
    for (const stage of shaderWarmupStages(desktopRig, 8))
      expect(session.compiled).toContain(
        `formation@${shaderWarmupRigKey(stage.rig)}`,
      );
    expect(programs.length).toBeGreaterThan(48);
    // Every program got its first use in an idle step, exactly once.
    for (const program of programs)
      expect(program.getUniforms).toHaveBeenCalledTimes(1);
    expect(session.pending).toBe(0);
    const compiled = compiles.length;
    expect(session.nextJob(scene, camera, true)).toBeUndefined();
    warmUp(session, renderer, scene, { start: now + 5000 });
    expect(compiles).toHaveLength(compiled);
    // One session per renderer; a restored context brings a new renderer.
    expect(shaderWarmupSession(renderer, SHADER_WARMUP_MATERIALS)).toBe(
      shaderWarmupSession(renderer, SHADER_WARMUP_MATERIALS),
    );
    expect(
      shaderWarmupSession(fakeRenderer().renderer, SHADER_WARMUP_MATERIALS),
    ).not.toBe(shaderWarmupSession(renderer, SHADER_WARMUP_MATERIALS));
  });

  it("compiles the planet's art as it will fade and the hidden terrain", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene, planet, glow, haze, terrain } = landingScene();
    const versions = new Map(
      [planet, glow, haze, terrain].map(({ material }) => [
        material,
        (material as THREE.Material).version,
      ]),
    );
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      8,
    );
    warmUp(session, renderer, scene);
    const passes = (mesh: THREE.Mesh) =>
      compiles
        .filter(({ material }) => material === mesh.material)
        .map(
          ({ transparent, rig }) => `${transparent ? "twin" : "as-is"}@${rig}`,
        )
        .sort();
    // Lit art under the descent's rig, and its transparent fade-out twin.
    expect(passes(planet)).toEqual([
      "as-is@1,1,0,0,0,0,1,clear",
      "twin@1,1,0,0,0,0,1,clear",
    ]);
    // A shown unlit material keeps its program when the lights change.
    expect(passes(glow)).toEqual(["twin@1,1,0,0,0,0,1,clear"]);
    expect(passes(haze)).toEqual([]);
    // The hidden terrain fades in, then is drawn under every workspace rig.
    expect(passes(terrain)).toEqual([
      "as-is@1,1,0,0,0,0,1,clear",
      "as-is@1,1,0,0,0,0,1,fog",
      "as-is@1,1,8,0,0,0,1,clear",
      "as-is@1,1,8,0,0,0,1,fog",
      "twin@1,1,0,0,0,0,1,clear",
    ]);
    // Each material is back as it was and resolves its own program again.
    for (const [material, version] of versions) {
      const untouched = material === haze.material;
      expect(material.transparent).toBe(untouched);
      expect(material.version > version).toBe(!untouched);
    }
  });

  it("compiles shadow depth in a render target and restores the target", () => {
    const { renderer, compiles, targets } = fakeRenderer();
    const previous = new THREE.WebGLRenderTarget(4, 4);
    renderer.setRenderTarget(previous);
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    warmUp(session, renderer, scene);
    expect(renderer.getRenderTarget()).toBe(previous);
    const depth = compiles.filter(
      ({ material }) => material instanceof THREE.MeshDepthMaterial,
    );
    expect(depth.length).toBeGreaterThan(0);
    expect(
      depth.every(({ intoTarget, rig }) => intoTarget && !rig.endsWith("fog")),
    ).toBe(true);
    const shadowTarget = targets.find(
      (target) => target !== previous && target !== null,
    )!;
    const disposed = vi.fn();
    shadowTarget.addEventListener("dispose", disposed);
    session.release();
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("keeps its stages while the planet is left", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const { now } = warmUp(session, renderer, scene, { landing: false });
    expect(session.descended).toBe(true);
    const compiled = compiles.length;
    // The descent's environment, a build's lamps and new art never start
    // new links while the world forms.
    scene.add(new THREE.PointLight());
    const art = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial(),
    );
    scene.add(art);
    const { statuses } = warmUp(session, renderer, scene, {
      landing: false,
      start: now + 5000,
    });
    expect(statuses.at(-1)).toBe("done");
    expect(compiles).toHaveLength(compiled);
    // Back on the planet, its new art is swept under the planet's lights.
    warmUp(session, renderer, scene, { start: now + 10_000 });
    expect(session.descended).toBe(false);
    expect(
      compiles.filter(({ material }) => material === art.material).length,
    ).toBeGreaterThan(0);
  });

  it("waits while the page links programs of its own", () => {
    const { renderer, programs } = fakeRenderer();
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const step = (now: number) =>
      runShaderWarmupStep(
        session,
        renderer,
        scene,
        camera,
        true,
        idle,
        () => now,
      );
    expect(step(0)).toBe("waiting");
    expect(step(SHADER_WARMUP_QUIET_MS - 1)).toBe("waiting");
    expect(step(SHADER_WARMUP_QUIET_MS)).toBe("busy");
    programs.push({ program: {}, getUniforms: vi.fn() } as never);
    expect(step(SHADER_WARMUP_QUIET_MS + 1)).toBe("waiting");
  });

  it("first uses a program only once its link has had time", () => {
    const { renderer, programs } = fakeRenderer();
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const step = (now: number) =>
      runShaderWarmupStep(
        session,
        renderer,
        scene,
        camera,
        true,
        idle,
        () => now,
      );
    step(0);
    step(SHADER_WARMUP_QUIET_MS);
    const [first] = programs as FakeProgram[];
    expect(first.getUniforms).not.toHaveBeenCalled();
    step(SHADER_WARMUP_QUIET_MS + SHADER_WARMUP_LINK_SETTLE_MS - 1);
    expect(first.getUniforms).not.toHaveBeenCalled();
    step(SHADER_WARMUP_QUIET_MS + SHADER_WARMUP_LINK_SETTLE_MS);
    expect(first.getUniforms).toHaveBeenCalledOnce();
  });

  it("asks a parallel compiler whether a link has finished", () => {
    let ready = false;
    const { renderer, programs } = fakeRenderer({
      parallel: true,
      ready: () => ready,
    });
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    expect(session.parallel).toBe(true);
    const step = (now: number) =>
      runShaderWarmupStep(
        session,
        renderer,
        scene,
        camera,
        true,
        idle,
        () => now,
      );
    step(0);
    step(SHADER_WARMUP_QUIET_MS);
    step(10_000);
    expect(
      (programs as FakeProgram[]).some(
        ({ getUniforms }) => getUniforms.mock.calls.length,
      ),
    ).toBe(false);
    ready = true;
    const linked = programs.length;
    step(10_001);
    // With parallel compile, every finished link is used in the same step.
    expect(
      (programs as FakeProgram[]).filter(
        ({ getUniforms }) => getUniforms.mock.calls.length,
      ).length,
    ).toBe(linked);
  });

  it("stops when idle time runs out", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const busy = { didTimeout: false, timeRemaining: () => 2 };
    runShaderWarmupStep(session, renderer, scene, camera, true, busy, () => 0);
    expect(
      runShaderWarmupStep(
        session,
        renderer,
        scene,
        camera,
        true,
        busy,
        () => SHADER_WARMUP_QUIET_MS,
      ),
    ).toBe("busy");
    expect(compiles).toHaveLength(0);
  });

  it("skips software renderers", () => {
    for (const name of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "llvmpipe (LLVM 15.0.7, 256 bits)",
      "Microsoft Basic Render Driver",
    ]) {
      expect(isSoftwareWebGLRenderer(name)).toBe(true);
      const { renderer } = fakeRenderer({ rendererName: name });
      expect(
        new ShaderWarmupSession(renderer, SHADER_WARMUP_MATERIALS).skipped,
      ).toBe(true);
    }
    const firefox = fakeRenderer({
      rendererName: "llvmpipe, or similar",
      debugInfo: false,
    });
    expect(
      new ShaderWarmupSession(firefox.renderer, SHADER_WARMUP_MATERIALS)
        .skipped,
    ).toBe(true);
    expect(
      isSoftwareWebGLRenderer(
        "ANGLE (NVIDIA, NVIDIA GeForce RTX 5080, Vulkan)",
      ),
    ).toBe(false);
    expect(isSoftwareWebGLRenderer(undefined)).toBe(false);
  });
});
