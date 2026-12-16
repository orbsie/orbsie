import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import * as THREE from "three";
import { createPortalGateMaterials } from "../src/components/portal-gate";
import { SHADER_WARMUP_MATERIALS } from "../src/components/world";
import { entityLightPoolSize } from "../src/lib/entity-light";
import {
  createShaderWarmupVariants,
  isSoftwareWebGLRenderer,
  liveShaderWarmupRig,
  objectProgramKind,
  runShaderWarmupStep,
  SHADER_WARMUP_FORCED_STEP_MS,
  SHADER_WARMUP_LINK_SETTLE_MS,
  SHADER_WARMUP_MAX_FORCED_JOBS,
  SHADER_WARMUP_QUIET_MS,
  SHADER_WARMUP_SETTLE_FRAME_MS,
  SHADER_WARMUP_START_DELAY_MS,
  ShaderWarmupSession,
  shaderWarmupRigKey,
  shaderWarmupSession,
  shaderWarmupStages,
  startShaderWarmup,
  type ShaderWarmupDeadline,
  type ShaderWarmupProgram,
  type ShaderWarmupRenderer,
  type ShaderWarmupRig,
} from "../src/lib/shader-warmup";

type FakeProgram = ShaderWarmupProgram & {
  key: string;
  getUniforms: Mock<() => unknown>;
};
type Compile = {
  /** The object compile() was called with. */
  root: THREE.Object3D;
  material: THREE.Material;
  transparent: boolean;
  instanced: boolean;
  intoTarget: boolean;
  rig: string;
};

/**
 * Compiles like three: one program per material state and target-scene rig,
 * found again when the same key comes back, and a transparent double-sided
 * material prepared once per side, marked for update each time. It cannot
 * draw.
 */
function fakeRenderer({
  parallel = false,
  rendererName = "ANGLE (NVIDIA, NVIDIA GeForce RTX, Vulkan)",
  debugInfo = true,
  ready = () => true,
  contextLost = () => false,
  sharedPrograms = false,
  onCompile = () => {},
}: {
  parallel?: boolean;
  rendererName?: string;
  /** Firefox reports the renderer without the debug extension. */
  debugInfo?: boolean;
  ready?: () => boolean;
  contextLost?: () => boolean;
  /** Key programs by material type, as materials with the same flags are. */
  sharedPrograms?: boolean;
  /** Called once per compile() call, to charge its time to a clock. */
  onCompile?: () => void;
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
      isContextLost: contextLost,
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
      onCompile();
      const rig = targetScene
        ? shaderWarmupRigKey(liveShaderWarmupRig(targetScene, _camera))
        : "none";
      const compiled = new Set<THREE.Material>();
      scene.traverse((object) => {
        const owned = (object as THREE.Mesh).material;
        if (!owned) return;
        for (const material of Array.isArray(owned) ? owned : [owned]) {
          compiled.add(material);
          const instanced =
            (object as THREE.InstancedMesh).isInstancedMesh === true;
          compiles.push({
            root: scene,
            material,
            transparent: material.transparent,
            instanced,
            intoTarget: target !== null,
            rig,
          });
          const side = material.side;
          const sides =
            material.transparent &&
            side === THREE.DoubleSide &&
            !material.forceSinglePass
              ? [THREE.BackSide, THREE.FrontSide]
              : [side];
          for (const prepared of sides) {
            if (prepared !== side) {
              material.side = prepared;
              material.needsUpdate = true;
            }
            const key = [
              sharedPrograms ? material.type : material.uuid,
              material.transparent,
              Boolean((material as THREE.MeshStandardMaterial).map),
              Boolean(target),
              instanced,
              rig,
              prepared,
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
          material.side = side;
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
      "ground-mark",
      "shadow-depth",
      "catalog-formation",
      "catalog-shadow-depth",
      "catalog-batch",
      "catalog-batch-shadow-depth",
      "catalog-batch-untextured",
      "catalog-batch-untextured-shadow-depth",
      "portal",
      "parcel-beacon",
      "selection-outline",
      "selection-halo",
      "standard",
      "avatar",
      "avatar-shadow-depth",
      "portal-gate-ring",
      "portal-gate-arc",
      "portal-gate-lock",
      "portal-gate-motes",
    ]);
  });

  it("warms the portal swirl and the posed avatar with their own shaders", () => {
    const portal = material("portal") as THREE.ShaderMaterial;
    const live = SHADER_WARMUP_MATERIALS.portal() as THREE.ShaderMaterial;
    expect(portal).toBeInstanceOf(THREE.ShaderMaterial);
    expect(portal).not.toBe(live);
    expect(portal.fragmentShader).toBe(live.fragmentShader);
    expect(portal.customProgramCacheKey()).toBe("orbsie-portal-swirl-v1");
    expect([portal.transparent, portal.depthWrite, portal.side]).toEqual([
      true,
      false,
      THREE.DoubleSide,
    ]);
    expect(byId.get("portal")!.workspaceOnly).toBeFalsy();

    const avatar = byId.get("avatar")!;
    expect(avatar.workspaceOnly).toBe(true);
    const standard = avatar.object.material as THREE.MeshStandardMaterial;
    expect(standard).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(standard.vertexColors).toBe(true);
    expect(standard.customProgramCacheKey()).toBe("orbsie-avatar-v1");
    expect(Object.keys(avatar.object.geometry.attributes).sort()).toEqual([
      "aLimb",
      "color",
      "normal",
      "position",
    ]);
    const depth = byId.get("avatar-shadow-depth")!;
    expect(depth.shadowPass).toBe(true);
    expect(
      (depth.object.material as THREE.Material).customProgramCacheKey(),
    ).toBe("orbsie-avatar-depth-v1");
    expect(depth.object.geometry).toBe(avatar.object.geometry);
  });

  it("warms a winning portal's gate with its own materials, as Play mounts it", () => {
    const map = new THREE.Texture();
    const live = createPortalGateMaterials({ lock: map, mote: map });
    for (const part of ["ring", "arc", "lock"] as const) {
      const variant = byId.get(`portal-gate-${part}`)!;
      expect(variant.workspaceOnly).toBe(true);
      expect(variant.object).toBeInstanceOf(THREE.Mesh);
      const warm = variant.object.material as THREE.MeshBasicMaterial;
      expect(warm).toBeInstanceOf(THREE.MeshBasicMaterial);
      expect(warm).not.toBe(live[part]);
      const flags = (value: THREE.MeshBasicMaterial) => [
        value.transparent,
        value.side,
        value.toneMapped,
        Boolean(value.map),
      ];
      expect(flags(warm)).toEqual(flags(live[part]));
    }
    // The lock is double-sided: its transparent pass draws each side.
    expect(material("portal-gate-lock").side).toBe(THREE.DoubleSide);
    const motes = byId.get("portal-gate-motes")!;
    expect(motes.workspaceOnly).toBe(true);
    expect(motes.object).toBeInstanceOf(THREE.Points);
    const points = motes.object.material as THREE.PointsMaterial;
    expect(points).toBeInstanceOf(THREE.PointsMaterial);
    expect([
      points.transparent,
      points.toneMapped,
      Boolean(points.map),
    ]).toEqual([
      live.motes.transparent,
      live.motes.toneMapped,
      Boolean(live.motes.map),
    ]);
  });

  it("warms the parcel beacon the descent shows, which the landing hides", () => {
    const beacon = byId.get("parcel-beacon")!;
    expect(beacon.object).toBeInstanceOf(THREE.Sprite);
    expect(beacon.workspaceOnly).toBeFalsy();
    const sprite = beacon.object.material as THREE.SpriteMaterial;
    expect(Boolean(sprite.map)).toBe(true);
    expect(sprite.blending).toBe(THREE.AdditiveBlending);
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

  it("warms the ground mark the first seeds draw during the descent", () => {
    const mark = byId.get("ground-mark")!;
    expect(mark.workspaceOnly).toBeFalsy();
    expect(mark.shadowPass).toBeFalsy();
    const shader = mark.object.material as THREE.ShaderMaterial;
    // Formation builds each mark's material with the same factory, so a
    // warmed program serves every mark.
    const live = SHADER_WARMUP_MATERIALS.groundMark() as THREE.ShaderMaterial;
    expect(shader).toBeInstanceOf(THREE.ShaderMaterial);
    expect(live).not.toBe(shader);
    expect(shader.vertexShader).toBe(live.vertexShader);
    expect(shader.fragmentShader).toBe(live.fragmentShader);
    expect([
      shader.transparent,
      shader.depthWrite,
      shader.toneMapped,
      shader.blending,
    ]).toEqual([true, false, false, THREE.CustomBlending]);
    // A plane with uvs, like the quad each mark scales to its footprint.
    expect(Object.keys(mark.object.geometry.attributes).sort()).toEqual([
      "normal",
      "position",
      "uv",
    ]);
  });

  it("draws shadow depth from back faces into a render target", () => {
    const depth = variants.filter(({ shadowPass }) => shadowPass);
    expect(depth.map(({ id }) => id)).toEqual([
      "shadow-depth",
      "catalog-shadow-depth",
      "catalog-batch-shadow-depth",
      "catalog-batch-untextured-shadow-depth",
      "avatar-shadow-depth",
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

  it("keeps workspace-only materials apart and owns every material", () => {
    expect(
      variants.filter(({ workspaceOnly }) => workspaceOnly).map(({ id }) => id),
    ).toEqual([
      "catalog-batch",
      "catalog-batch-untextured",
      "selection-outline",
      "selection-halo",
      "standard",
      "avatar",
      "portal-gate-ring",
      "portal-gate-arc",
      "portal-gate-lock",
      "portal-gate-motes",
    ]);
    // A copy of World's shared halo: the same shaders, so the same program,
    // without tying the shared one to a renderer a context loss replaces.
    const halo = material("selection-halo") as THREE.ShaderMaterial;
    const copy =
      SHADER_WARMUP_MATERIALS.selectionHalo() as THREE.ShaderMaterial;
    expect(halo).toBeInstanceOf(THREE.ShaderMaterial);
    expect(copy).not.toBe(halo);
    expect(halo.vertexShader).toBe(copy.vertexShader);
    expect(halo.fragmentShader).toBe(copy.fragmentShader);
    expect(halo.fragmentShader).toContain("uniform vec3 uColor;");
    expect(halo.customProgramCacheKey()).toBe(copy.customProgramCacheKey());
    expect([halo.transparent, halo.depthWrite, halo.toneMapped]).toEqual([
      true,
      false,
      false,
    ]);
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
    // (22), its fog (17: depth is drawn without fog), the light pool (22)
    // and the pool with fog (17).
    expect(session.compiled.size).toBe(78);
    for (const stage of shaderWarmupStages(desktopRig, 8))
      expect(session.compiled).toContain(
        `formation@${shaderWarmupRigKey(stage.rig)}`,
      );
    expect(programs.length).toBeGreaterThan(78);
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

  it("skips the rigs without the light pool once it has mounted", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      4,
    );
    // Planned on the planet: its rig, the workspace's and the pool's.
    expect(session.nextJob(scene, camera, true)).toBeDefined();
    // The descent begins and the first lamp mounts the pool, which stays,
    // before any of it has linked.
    const pool = new THREE.Group();
    for (let index = 0; index < 4; index++)
      pool.add(new THREE.PointLight(0xffffff, 0));
    scene.add(pool);
    const { statuses } = warmUp(session, renderer, scene, { landing: false });
    expect(statuses.at(-1)).toBe("done");
    // Nothing links for a rig that can no longer light the page.
    expect(new Set(compiles.map(({ rig }) => rig))).toEqual(
      new Set(["1,1,4,0,0,0,1,clear", "1,1,4,0,0,0,1,fog"]),
    );
    expect(session.compiled).toContain("formation@1,1,4,0,0,0,1,clear");
    expect(session.compiled).not.toContain("formation@1,1,0,0,0,0,1,clear");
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

  it("steps again as soon as the oldest link has had its time", () => {
    const { renderer } = fakeRenderer();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const linked = (at: number): FakeProgram => {
      const program: FakeProgram = {
        key: String(at),
        program: {},
        getUniforms: vi.fn<() => unknown>(),
      };
      (renderer.info.programs as FakeProgram[]).push(program);
      session.track([program], at);
      return program;
    };
    const uses = (programs: FakeProgram[]) =>
      programs.map(({ getUniforms }) => getUniforms.mock.calls.length);
    // The last compiles link a frame apart.
    const programs = [linked(0), linked(17), linked(34)];
    expect(session.settleDelay(34)).toBe(SHADER_WARMUP_LINK_SETTLE_MS - 34);
    // Without parallel compile, a step first uses one program. The next is
    // due once its own link has had its time, not a whole link time later.
    const one = () => {
      let used = 0;
      return () => used++ < 1;
    };
    session.settle(SHADER_WARMUP_LINK_SETTLE_MS, one());
    expect(uses(programs)).toEqual([1, 0, 0]);
    expect(session.settleDelay(SHADER_WARMUP_LINK_SETTLE_MS)).toBe(17);
    session.settle(SHADER_WARMUP_LINK_SETTLE_MS + 17, one());
    expect(uses(programs)).toEqual([1, 1, 0]);
    expect(session.settleDelay(SHADER_WARMUP_LINK_SETTLE_MS + 17)).toBe(17);
    session.settle(SHADER_WARMUP_LINK_SETTLE_MS + 34, one());
    expect(uses(programs)).toEqual([1, 1, 1]);
    expect(session.pending).toBe(0);
    // Links that have all had their time still settle a frame apart.
    const ready = [linked(200), linked(201)];
    session.settle(400, one());
    expect(uses(ready)).toEqual([1, 0]);
    expect(session.settleDelay(400)).toBe(SHADER_WARMUP_SETTLE_FRAME_MS);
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

describe("shader warm-up budget", () => {
  /** A landing crowded with lit art whose materials share their programs. */
  function crowdedLanding(meshes: number) {
    const { scene } = landingScene();
    for (let index = 0; index < meshes; index++)
      scene.add(
        new THREE.Mesh(
          new THREE.BoxGeometry(),
          new THREE.MeshStandardMaterial(),
        ),
      );
    return scene;
  }

  /** Steps until warm; each compile() call costs `cost` ms on the clock. */
  function stepUntilWarm(deadline: ShaderWarmupDeadline, cost: number) {
    let now = 0;
    let calls = 0;
    const { renderer, programs } = fakeRenderer({
      sharedPrograms: true,
      onCompile: () => {
        calls += 1;
        now += cost;
      },
    });
    const scene = crowdedLanding(200);
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const perStep: number[] = [];
    let status = "";
    for (let step = 0; step < 5000 && status !== "idle"; step++) {
      const before = calls;
      status = runShaderWarmupStep(
        session,
        renderer,
        scene,
        camera,
        true,
        deadline,
        () => now,
      );
      perStep.push(calls - before);
      now += SHADER_WARMUP_LINK_SETTLE_MS;
    }
    return { status, perStep, calls, programs: programs as FakeProgram[] };
  }

  const forced = { didTimeout: true, timeRemaining: () => 0 };

  it("keeps a step forced by the idle timeout to a small budget", () => {
    // Each compile takes 2 ms: the forced step's clock budget allows two.
    const timed = stepUntilWarm(forced, 2);
    expect(timed.status).toBe("idle");
    expect(Math.max(...timed.perStep)).toBe(
      Math.ceil(SHADER_WARMUP_FORCED_STEP_MS / 2),
    );
    // A coarse clock that does not move within a step: the job cap holds.
    const coarse = stepUntilWarm(forced, 0);
    expect(coarse.status).toBe("idle");
    expect(Math.max(...coarse.perStep)).toBe(SHADER_WARMUP_MAX_FORCED_JOBS);
    // Smaller steps, the same work: every program still gets its first use.
    expect(coarse.calls).toBe(timed.calls);
    for (const program of coarse.programs)
      expect(program.getUniforms).toHaveBeenCalledOnce();
  });

  it("still compiles found programs back to back in a real idle period", () => {
    const { status, perStep, calls } = stepUntilWarm(idle, 0);
    expect(status).toBe("idle");
    expect(Math.max(...perStep)).toBeGreaterThan(SHADER_WARMUP_MAX_FORCED_JOBS);
    expect(calls).toBe(stepUntilWarm(forced, 0).calls);
  });
});

describe("shader warm-up live sweep", () => {
  /** compile() calls made for this object's own material. */
  const callsFor = (compiles: Compile[], mesh: THREE.Mesh) =>
    compiles.filter(
      ({ root, material }) => root === mesh && material === mesh.material,
    ).length;

  it("sweeps a live material again after a change of its own", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene, planet } = landingScene();
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    const { now } = warmUp(session, renderer, scene);
    // Shown and lit: as it is and as its fade twin, under the descent rig.
    expect(callsFor(compiles, planet)).toBe(2);
    // The warm-up's own updates are no change: nothing to do.
    const total = compiles.length;
    warmUp(session, renderer, scene, { start: now + 5000 });
    expect(compiles).toHaveLength(total);
    // A detail map arrives: the material's programs change, so it is swept
    // again, and only it.
    const material = planet.material as THREE.MeshStandardMaterial;
    material.map = new THREE.Texture();
    material.needsUpdate = true;
    warmUp(session, renderer, scene, { start: now + 10_000 });
    expect(callsFor(compiles, planet)).toBe(4);
    expect(compiles).toHaveLength(total + 2);
  });

  it("does not sweep a child again when its parent's compile updates it", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const parent = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial(),
    );
    const child = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial(),
    );
    parent.add(child);
    // Hidden workspace art is drawn under every workspace rig, so the
    // parent's later passes update the child after the child's own.
    parent.visible = false;
    scene.add(parent);
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      8,
    );
    warmUp(session, renderer, scene);
    // Four workspace rigs, plus the fade twin under the descent's.
    expect(callsFor(compiles, parent)).toBe(5);
    expect(callsFor(compiles, child)).toBe(5);
  });

  it("finishes a double-sided material that three prepares once per side", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    // Play's confetti, hidden until a win: opaque and double-sided, so its
    // transparent fade twin is prepared once per side.
    const confetti = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
      4,
    );
    confetti.setColorAt(0, new THREE.Color());
    confetti.visible = false;
    // Shown, lit, transparent and double-sided: prepared per side as it is.
    const veil = new THREE.Mesh(
      new THREE.PlaneGeometry(),
      new THREE.MeshStandardMaterial({
        transparent: true,
        side: THREE.DoubleSide,
      }),
    );
    scene.add(confetti, veil);
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      8,
    );
    const { now, statuses } = warmUp(session, renderer, scene);
    // Three's per-side updates are no change of the material's own: the
    // sweep ends instead of compiling the same passes forever.
    expect(statuses.at(-1)).toBe("idle");
    expect(session.nextJob(scene, camera, true)).toBeUndefined();
    // Four workspace rigs, plus the fade twin under the descent's.
    expect(callsFor(compiles, confetti)).toBe(5);
    // The descent's rig only, as it is: it is transparent already.
    expect(callsFor(compiles, veil)).toBe(1);
    for (const { material } of [confetti, veil])
      expect((material as THREE.Material).side).toBe(THREE.DoubleSide);
    const total = compiles.length;
    warmUp(session, renderer, scene, { start: now + 5000 });
    expect(compiles).toHaveLength(total);
  });

  it("compiles a material shared by a mesh and an instanced batch for each", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const shared = new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), shared);
    const batch = new THREE.InstancedMesh(new THREE.BoxGeometry(), shared, 3);
    scene.add(mesh, batch);
    const session = new ShaderWarmupSession(
      renderer,
      SHADER_WARMUP_MATERIALS,
      0,
    );
    warmUp(session, renderer, scene);
    expect(
      compiles
        .filter(
          ({ material, transparent }) => material === shared && !transparent,
        )
        .map(({ instanced }) => instanced)
        .sort(),
    ).toEqual([false, true]);
    expect(objectProgramKind(mesh)).toBe("plain");
    expect(objectProgramKind(batch)).toBe("instanced");
    batch.setColorAt(0, new THREE.Color());
    expect(objectProgramKind(batch)).toBe("instanced+color");
    expect(objectProgramKind(new THREE.SkinnedMesh())).toBe("skinned");
  });
});

describe("shader warm-up scheduling", () => {
  let idleCallbacks: Map<number, (deadline: ShaderWarmupDeadline) => void>;
  let requestIdle: Mock<(callback: () => void) => number>;
  let cancelIdle: Mock<(id: number) => void>;

  beforeEach(() => {
    vi.useFakeTimers();
    idleCallbacks = new Map();
    let next = 1;
    requestIdle = vi.fn((callback) => {
      const id = next++;
      idleCallbacks.set(id, callback);
      return id;
    });
    cancelIdle = vi.fn((id) => {
      idleCallbacks.delete(id);
    });
    vi.stubGlobal("requestIdleCallback", requestIdle);
    vi.stubGlobal("cancelIdleCallback", cancelIdle);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Steps still pending: a timer or an idle callback. */
  const pending = () => vi.getTimerCount() + idleCallbacks.size;

  /** Frames with an idle period after each; at most one step is pending. */
  function run(ms: number) {
    for (let elapsed = 0; elapsed < ms; elapsed += 16) {
      vi.advanceTimersByTime(16);
      const due = [...idleCallbacks.values()];
      idleCallbacks.clear();
      for (const callback of due) callback(idle);
      expect(pending()).toBeLessThanOrEqual(1);
    }
  }

  function start(
    renderer: ShaderWarmupRenderer,
    scene: THREE.Scene,
    { landing = true, enabled = true } = {},
  ) {
    return startShaderWarmup({
      renderer,
      scene,
      camera,
      materials: SHADER_WARMUP_MATERIALS,
      landing,
      enabled,
    });
  }

  it("warms up in idle steps after the start delay", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    start(renderer, scene);
    run(SHADER_WARMUP_START_DELAY_MS - 16);
    expect(requestIdle).not.toHaveBeenCalled();
    run(30_000);
    expect(compiles.length).toBeGreaterThan(48);
    // Warm on the planet: a sweep for new art stays scheduled.
    expect(pending()).toBe(1);
    expect(shaderWarmupSession(renderer, SHADER_WARMUP_MATERIALS).pending).toBe(
      0,
    );
  });

  it("stops once warm in the workspace", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    start(renderer, scene, { landing: false });
    run(30_000);
    expect(compiles.length).toBeGreaterThan(0);
    expect(pending()).toBe(0);
  });

  it("schedules nothing while context-loss recovery is active", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    const cleanup = start(renderer, scene, { enabled: false });
    expect(pending()).toBe(0);
    run(5000);
    expect(requestIdle).not.toHaveBeenCalled();
    expect(compiles).toHaveLength(0);
    cleanup();
  });

  it("schedules nothing in the standalone player or on a software renderer", () => {
    const { scene } = landingScene();
    const software = fakeRenderer({
      rendererName: "llvmpipe (LLVM 15.0.7, 256 bits)",
    });
    start(software.renderer, scene);
    expect(pending()).toBe(0);
    vi.stubGlobal("ORBSIE_STANDALONE_PLAYER", true);
    const player = fakeRenderer();
    start(player.renderer, scene);
    expect(pending()).toBe(0);
    run(5000);
    expect(requestIdle).not.toHaveBeenCalled();
    expect([...software.compiles, ...player.compiles]).toHaveLength(0);
  });

  it("cancels the pending step on cleanup, as on a phase change", () => {
    const { renderer, compiles } = fakeRenderer();
    const { scene } = landingScene();
    // Unmounted before the start delay ends: the timer is cleared.
    start(renderer, scene)();
    expect(pending()).toBe(0);
    // Unmounted with an idle callback requested: it is cancelled.
    const cleanup = start(renderer, scene);
    vi.advanceTimersByTime(SHADER_WARMUP_START_DELAY_MS);
    expect(idleCallbacks.size).toBe(1);
    const [id] = idleCallbacks.keys();
    cleanup();
    expect(cancelIdle).toHaveBeenCalledWith(id);
    expect(pending()).toBe(0);
    run(5000);
    expect(compiles).toHaveLength(0);
    // The planet left mid-way: the landing's steps stop, and the workspace's
    // continue in the same session, one step at a time (run checks it).
    const landing = start(renderer, scene);
    run(1000);
    const before = compiles.length;
    expect(before).toBeGreaterThan(0);
    landing();
    start(renderer, scene, { landing: false });
    run(30_000);
    expect(compiles.length).toBeGreaterThan(before);
    expect(pending()).toBe(0);
  });

  it("stops stepping while the context is lost", () => {
    let lost = false;
    const { renderer, compiles } = fakeRenderer({ contextLost: () => lost });
    const { scene } = landingScene();
    start(renderer, scene);
    run(1000);
    expect(compiles.length).toBeGreaterThan(0);
    lost = true;
    const before = compiles.length;
    run(5000);
    expect(compiles).toHaveLength(before);
    expect(pending()).toBe(0);
  });
});
