import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";
import { entityLightPoolSize } from "@/lib/entity-light";
import { warmWorkspaceEnvironment } from "@/lib/landing-orb-environment";

declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;

/**
 * Shader warm-up: links, while the landing planet idles, every WebGL program
 * a first build, a selection and Play need, so nothing links while seeds and
 * shapes form. Three caches a program by a key made of the material's type
 * and flags, the drawn object's kind, the geometry's attributes and the
 * scene's lights, shadows, environment and fog, and shares it between every
 * material with that key. So the warm-up
 * - builds each workspace material with the factory its component uses, on
 *   tiny geometry with the same attributes, and keeps those materials for the
 *   renderer's lifetime (a disposed material releases its program);
 * - compiles under each light rig the descent and the workspace use, counted
 *   from the live scene's lights, in an environment of the workspace's kind:
 *   the descent's, the workspace's with shadows, with an authored horizon's
 *   fog, and with the fixed pool of point lights the first lit entity mounts;
 * - compiles, while the planet is shown, the live scene's materials too: the
 *   hidden workspace terrain and avatar, and the transparent twin each opaque
 *   material switches to as the planet fades out and the terrain fades in;
 * - compiles the shadow pass's depth program in a render target, as that
 *   pass does.
 * Programs link in the background with KHR_parallel_shader_compile; without
 * it, the link has a few frames to finish before the warm-up first uses the
 * program, in an idle moment instead of during the build.
 */

/** Factories the real components use; world.tsx passes them in. */
export type ShaderWarmupMaterials = Readonly<{
  formation: () => THREE.MeshStandardMaterial;
  /** Formation points, which reuse the formation material's shader hook. */
  formationParticles: (
    formation: THREE.MeshStandardMaterial,
  ) => THREE.PointsMaterial;
  formationGlow: () => THREE.Material;
  selectionOutline: () => THREE.Material;
  /**
   * A copy of the ground halo every selection shares: same shaders, so the
   * same program. Compiling the shared one would tie it to this renderer,
   * and it outlives a renderer lost with its context.
   */
  selectionHalo: () => THREE.Material;
  /** A shape's contact shadow and glow ring on the ground (each has one). */
  groundMark: () => THREE.Material;
  /** A portal's swirl (portal-swirl.tsx). */
  portal: () => THREE.Material;
  /** The Play avatar's posed material and its shadow-pass depth twin. */
  avatar: () => THREE.Material;
  avatarDepth: () => THREE.Material;
  /**
   * A winning portal's ring, arc, lock and motes (portal-gate.tsx), which
   * Play mounts on its first frame, with `map` standing in for their maps.
   */
  portalGate: (map: THREE.Texture) => Readonly<{
    ring: THREE.Material;
    arc: THREE.Material;
    lock: THREE.Material;
    motes: THREE.Material;
  }>;
}>;

/**
 * The scene state in every program key, lit or not: light and shadow counts,
 * and whether the scene has fog.
 */
export type ShaderWarmupRig = Readonly<{
  directional: number;
  directionalShadows: number;
  point: number;
  pointShadows: number;
  spot: number;
  spotShadows: number;
  hemisphere: number;
  fog: boolean;
}>;

/** A rig and where it lights the page, in the order the warm-up takes them. */
export type ShaderWarmupStage = Readonly<{
  rig: ShaderWarmupRig;
  /** Lights the descent, while the planet's art still fades out. */
  descent: boolean;
  /** Lights the workspace: selection, Play and catalog batches. */
  workspace: boolean;
}>;

export type ShaderWarmupVariant = Readonly<{
  id: string;
  object: THREE.Mesh | THREE.Points | THREE.Sprite;
  /** Compiled in a render target, as the shadow pass draws depth. */
  shadowPass?: boolean;
  /** Drawn only in the workspace, never while the planet still lights it. */
  workspaceOnly?: boolean;
}>;

/** The parts of WebGLRenderer the warm-up uses. */
export type ShaderWarmupRenderer = {
  compile(
    scene: THREE.Object3D,
    camera: THREE.Camera,
    targetScene?: THREE.Scene | null,
  ): Set<THREE.Material>;
  getRenderTarget(): THREE.WebGLRenderTarget | null;
  setRenderTarget(target: THREE.WebGLRenderTarget | null): void;
  readonly info: { readonly programs: readonly ShaderWarmupProgram[] | null };
  readonly extensions: { has(name: string): boolean };
  getContext(): {
    isContextLost(): boolean;
    getExtension(name: string): unknown;
    getParameter(name: number): unknown;
  };
};

/** Three's WebGLProgram; isReady() is not in its type declarations. */
export type ShaderWarmupProgram = {
  readonly program?: unknown;
  isReady?(): boolean;
  getUniforms(): unknown;
};

export type ShaderWarmupDeadline = Readonly<{
  didTimeout: boolean;
  timeRemaining(): number;
}>;

/**
 * The workspace environment is a PMREM of a 256 px wide equirect sky
 * (createWorkspaceEnvironmentTexture), so its cube-UV atlas is 256 px tall.
 * The atlas height is part of every environment-lit program key.
 */
export const SHADER_WARMUP_ENVIRONMENT_HEIGHT = 256;
/** Wait after page start, so the planet's own first programs link first. */
export const SHADER_WARMUP_START_DELAY_MS = 500;
/** Without parallel compile, the link time left to the driver before use. */
export const SHADER_WARMUP_LINK_SETTLE_MS = 160;
/**
 * Least time between steps while programs settle, so a program is first
 * used at most once a frame.
 */
export const SHADER_WARMUP_SETTLE_FRAME_MS = 16;
/** Idle time a step needs before it starts another link. */
export const SHADER_WARMUP_MIN_IDLE_MS = 6;
/**
 * Compiles a step may try when they find programs already linked; a step
 * still stops after the first compile that links one.
 */
export const SHADER_WARMUP_MAX_JOBS_PER_STEP = 64;
/**
 * An idle callback that fires on its timeout found no idle period for a
 * whole second, as on a busy low-end phone: its step takes this long at most
 * on the clock...
 */
export const SHADER_WARMUP_FORCED_STEP_MS = 4;
/** ...and this many compiles, should the clock be coarse. */
export const SHADER_WARMUP_MAX_FORCED_JOBS = 4;
/** How often the planet's live materials are checked for new arrivals. */
export const SHADER_WARMUP_SWEEP_INTERVAL_MS = 1200;
/**
 * Quiet time after a program the warm-up did not create, such as the
 * planet's own as its detail maps arrive: the warm-up never adds its links
 * to a burst of the page's own.
 */
export const SHADER_WARMUP_QUIET_MS = 250;

const SOFTWARE_RENDERER =
  /swiftshader|llvmpipe|softpipe|software|basic render driver/i;

/** Software rasterizers link on the CPU the landing draws with: skip them. */
export function isSoftwareWebGLRenderer(rendererName: unknown): boolean {
  return (
    typeof rendererName === "string" && SOFTWARE_RENDERER.test(rendererName)
  );
}

/** WebGL's RENDERER: Firefox reports the real renderer there. */
const WEBGL_RENDERER = 0x1f01;

function webglRendererName(renderer: ShaderWarmupRenderer): unknown {
  try {
    const context = renderer.getContext();
    const info = context.getExtension("WEBGL_debug_renderer_info") as {
      UNMASKED_RENDERER_WEBGL: number;
    } | null;
    return context.getParameter(
      info ? info.UNMASKED_RENDERER_WEBGL : WEBGL_RENDERER,
    );
  } catch {
    return "";
  }
}

function attributeGeometry(
  attributes: Readonly<Record<string, number>>,
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of Object.entries(attributes))
    geometry.setAttribute(
      name,
      new THREE.Float32BufferAttribute(new Float32Array(size * 3), size),
    );
  return geometry;
}

/**
 * One tiny object per workspace material variant, in the order a first build
 * needs them: seed points first, then solids, their glow, ground mark and
 * shadow, catalog models (a base-colour map, alone or in a static instanced
 * batch), the
 * portal swirl, the selection outline and ground halo, the plain lit
 * material of the loading proxies, and finally what Play mounts: the avatar,
 * its posed shadow and a winning portal's gate.
 */
export function createShaderWarmupVariants(
  materials: ShaderWarmupMaterials,
): ShaderWarmupVariant[] {
  // Formation solids and points carry the morph source next to the shape.
  const formationGeometry = attributeGeometry({
    position: 3,
    normal: 3,
    color: 3,
    aFrom: 3,
    aFromColor: 3,
  });
  const planeGeometry = attributeGeometry({ position: 3, normal: 3, uv: 2 });
  // Only the presence of a map enters a program key; nothing is drawn, so
  // this texture is never uploaded.
  const catalogMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const formation = materials.formation();
  const catalogFormation = materials.formation();
  catalogFormation.map = catalogMap;
  // Shadow casters with front-side materials draw their back faces, and the
  // shadow pass's depth material takes the caster's map.
  const depth = (map: THREE.Texture | null) =>
    new THREE.MeshDepthMaterial({ side: THREE.BackSide, map });
  const instanced = (material: THREE.Material) =>
    new THREE.InstancedMesh(formationGeometry, material, 1);
  const avatarGeometry = attributeGeometry({
    position: 3,
    normal: 3,
    color: 3,
    aLimb: 1,
  });
  // The shadow pass draws a front-sided caster's back faces.
  const avatarDepth = materials.avatarDepth();
  avatarDepth.side = THREE.BackSide;
  const gate = materials.portalGate(catalogMap);
  return [
    {
      id: "formation-particles",
      object: new THREE.Points(
        formationGeometry,
        materials.formationParticles(formation),
      ),
    },
    { id: "formation", object: new THREE.Mesh(formationGeometry, formation) },
    {
      id: "formation-glow",
      object: new THREE.Mesh(formationGeometry, materials.formationGlow()),
    },
    {
      // Seeds' contact pools appear with the first seeds, during the descent.
      id: "ground-mark",
      object: new THREE.Mesh(planeGeometry, materials.groundMark()),
    },
    {
      id: "shadow-depth",
      object: new THREE.Mesh(formationGeometry, depth(null)),
      shadowPass: true,
    },
    {
      id: "catalog-formation",
      object: new THREE.Mesh(formationGeometry, catalogFormation),
    },
    {
      id: "catalog-shadow-depth",
      object: new THREE.Mesh(formationGeometry, depth(catalogMap)),
      shadowPass: true,
    },
    // CatalogStaticBatch draws three or more copies of a static model in one
    // instanced batch, textured or with vertex colours only.
    ...[catalogMap, null].flatMap((map) => {
      const suffix = map ? "" : "-untextured";
      return [
        {
          id: `catalog-batch${suffix}`,
          object: instanced(
            new THREE.MeshStandardMaterial({ vertexColors: true, map }),
          ),
          workspaceOnly: true,
        },
        {
          id: `catalog-batch${suffix}-shadow-depth`,
          object: instanced(depth(map)),
          shadowPass: true,
        },
      ];
    }),
    {
      // Formation's portal swirl.
      id: "portal",
      object: new THREE.Mesh(planeGeometry, materials.portal()),
    },
    {
      // The planet's parcel beacon: hidden on the landing, so the live sweep
      // never draws it, and shown from the first frame of the descent.
      id: "parcel-beacon",
      object: new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: catalogMap,
          blending: THREE.AdditiveBlending,
          transparent: true,
          depthWrite: false,
        }),
      ),
    },
    {
      id: "selection-outline",
      object: new THREE.Mesh(formationGeometry, materials.selectionOutline()),
      workspaceOnly: true,
    },
    {
      id: "selection-halo",
      object: new THREE.Mesh(planeGeometry, materials.selectionHalo()),
      workspaceOnly: true,
    },
    {
      // The loading proxies' meshStandardMaterial.
      id: "standard",
      object: new THREE.Mesh(planeGeometry, new THREE.MeshStandardMaterial()),
      workspaceOnly: true,
    },
    {
      // The Play avatar: one mesh whose limbs carry a limb id.
      id: "avatar",
      object: new THREE.Mesh(avatarGeometry, materials.avatar()),
      workspaceOnly: true,
    },
    {
      // Its shadow pass, posed by the same vertex shader.
      id: "avatar-shadow-depth",
      object: new THREE.Mesh(avatarGeometry, avatarDepth),
      shadowPass: true,
    },
    // A winning portal's gate: ring and arc share a program; the
    // double-sided lock links one per side, as its transparent pass draws.
    ...(["ring", "arc", "lock"] as const).map((part) => ({
      id: `portal-gate-${part}`,
      object: new THREE.Mesh(planeGeometry, gate[part]),
      workspaceOnly: true,
    })),
    {
      id: "portal-gate-motes",
      object: new THREE.Points(attributeGeometry({ position: 3 }), gate.motes),
      workspaceOnly: true,
    },
  ];
}

function isLight(object: THREE.Object3D): object is THREE.Light {
  return (object as THREE.Light).isLight === true;
}

/** Light counts of the scene as three gathers them for a frame. */
export function liveShaderWarmupRig(
  scene: THREE.Object3D,
  camera: THREE.Camera,
): ShaderWarmupRig {
  const rig = {
    directional: 0,
    directionalShadows: 0,
    point: 0,
    pointShadows: 0,
    spot: 0,
    spotShadows: 0,
    hemisphere: 0,
    fog: Boolean((scene as THREE.Scene).fog),
  };
  scene.traverseVisible((object) => {
    if (!isLight(object) || !object.layers.test(camera.layers)) return;
    if ((object as THREE.DirectionalLight).isDirectionalLight) {
      rig.directional += 1;
      if (object.castShadow) rig.directionalShadows += 1;
    } else if ((object as THREE.PointLight).isPointLight) {
      rig.point += 1;
      if (object.castShadow) rig.pointShadows += 1;
    } else if ((object as THREE.SpotLight).isSpotLight) {
      rig.spot += 1;
      if (object.castShadow) rig.spotShadows += 1;
    } else if ((object as THREE.HemisphereLight).isHemisphereLight)
      rig.hemisphere += 1;
  });
  return rig;
}

/**
 * The stages to compile, most needed first. The descent starts under the
 * planet's rig; on lower planet tiers the key light starts casting shadows
 * halfway down, and in the workspace it always does. Once the descent ends,
 * an authored horizon adds fog, and the first lit entity mounts a fixed pool
 * of `entityLights` point lights (EntityLightPool) that stays.
 */
export function shaderWarmupStages(
  live: ShaderWarmupRig,
  entityLights: number,
): ShaderWarmupStage[] {
  const workspace = {
    ...live,
    directionalShadows: live.directional,
    fog: false,
  };
  const lit = { ...workspace, point: Math.max(workspace.point, entityLights) };
  const stages = new Map<string, ShaderWarmupStage>();
  const add = (rig: ShaderWarmupRig, descent: boolean, workspace: boolean) => {
    const key = shaderWarmupRigKey(rig);
    const known = stages.get(key);
    stages.set(key, {
      rig,
      descent: descent || Boolean(known?.descent),
      workspace: workspace || Boolean(known?.workspace),
    });
  };
  add(live, true, false);
  add(workspace, true, true);
  add({ ...workspace, fog: true }, false, true);
  add(lit, false, true);
  add({ ...lit, fog: true }, false, true);
  return [...stages.values()];
}

export function shaderWarmupRigKey(rig: ShaderWarmupRig): string {
  return [
    rig.directional,
    rig.directionalShadows,
    rig.point,
    rig.pointShadows,
    rig.spot,
    rig.spotShadows,
    rig.hemisphere,
    rig.fog ? "fog" : "clear",
  ].join(",");
}

function createRigScene(
  rig: ShaderWarmupRig,
  environment: THREE.Texture,
): THREE.Scene {
  const scene = new THREE.Scene();
  scene.environment = environment;
  // Only the fog's kind enters a program key: the workspace uses linear fog.
  if (rig.fog) scene.fog = new THREE.Fog(0xffffff);
  const add = (light: THREE.Light, shadows: boolean) => {
    light.castShadow = shadows;
    scene.add(light);
  };
  for (let index = 0; index < rig.directional; index++)
    add(new THREE.DirectionalLight(), index < rig.directionalShadows);
  for (let index = 0; index < rig.point; index++)
    add(new THREE.PointLight(), index < rig.pointShadows);
  for (let index = 0; index < rig.spot; index++)
    add(new THREE.SpotLight(), index < rig.spotShadows);
  for (let index = 0; index < rig.hemisphere; index++)
    add(new THREE.HemisphereLight(), false);
  return scene;
}

/**
 * Stands in for the workspace environment: three keys environment-lit
 * programs on the mapping and atlas height only, and the warm-up never draws.
 */
function createEnvironmentStandIn(): THREE.Texture {
  const texture = new THREE.Texture();
  texture.mapping = THREE.CubeUVReflectionMapping;
  texture.image = {
    width: 3 * SHADER_WARMUP_ENVIRONMENT_HEIGHT,
    height: SHADER_WARMUP_ENVIRONMENT_HEIGHT,
  };
  return texture;
}

/** Three's own test for materials whose program depends on the lights. */
export function materialNeedsLights(material: THREE.Material): boolean {
  return Boolean(
    (material as THREE.MeshStandardMaterial).isMeshStandardMaterial ||
    (material as THREE.MeshLambertMaterial).isMeshLambertMaterial ||
    (material as THREE.MeshPhongMaterial).isMeshPhongMaterial ||
    (material as THREE.MeshToonMaterial).isMeshToonMaterial ||
    (material as THREE.ShadowMaterial).isShadowMaterial ||
    ((material as THREE.ShaderMaterial).isShaderMaterial &&
      (material as THREE.ShaderMaterial).lights),
  );
}

type Renderable = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;

function isRenderable(object: THREE.Object3D): object is Renderable {
  const { isMesh, isPoints, isLine, isSprite } = object as unknown as Partial<
    Record<"isMesh" | "isPoints" | "isLine" | "isSprite", boolean>
  >;
  return Boolean(isMesh || isPoints || isLine || isSprite);
}

function objectMaterials(object: Renderable): THREE.Material[] {
  const material = object.material as THREE.Material | THREE.Material[];
  if (!material) return [];
  return Array.isArray(material) ? material : [material];
}

/**
 * The drawn object's part of a program key: a material shared by a plain
 * mesh and an instanced, batched or skinned one has a program for each.
 */
export function objectProgramKind(object: THREE.Object3D): string {
  const { isInstancedMesh, isBatchedMesh, isSkinnedMesh, instanceColor } =
    object as unknown as Partial<{
      isInstancedMesh: boolean;
      isBatchedMesh: boolean;
      isSkinnedMesh: boolean;
      instanceColor: unknown;
    }>;
  if (isInstancedMesh) return instanceColor ? "instanced+color" : "instanced";
  if (isBatchedMesh) return "batched";
  return isSkinnedMesh ? "skinned" : "plain";
}

/** A live material's compiled passes, at the version they were made for. */
export type ShaderWarmupSwept = {
  version: number;
  readonly passes: Set<string>;
};

export type ShaderWarmupJob = Readonly<{ key: string; run: () => void }>;

/**
 * Per-renderer warm-up state. Each variant and live material is compiled
 * once per stage; a second pass over the same scene finds nothing to do.
 */
export class ShaderWarmupSession {
  /** Synthetic variant and rig pairs already compiled. */
  readonly compiled = new Set<string>();
  /**
   * Live materials already compiled, with the passes they had. A change of
   * the material's own since (a map, its side, any needsUpdate) may change
   * its programs, so it is swept again.
   */
  readonly swept = new WeakMap<THREE.Material, ShaderWarmupSwept>();
  private variants: ShaderWarmupVariant[] | undefined;
  private readonly rigScenes = new Map<string, THREE.Scene>();
  private readonly environment = createEnvironmentStandIn();
  private shadowTarget: THREE.WebGLRenderTarget | undefined;
  private readonly settling: { program: ShaderWarmupProgram; at: number }[] =
    [];
  /** Set while the planet is not shown: its sweep pauses, stages hold. */
  descended = false;
  private stages: ShaderWarmupStage[] | undefined;
  readonly parallel: boolean;
  readonly skipped: boolean;

  constructor(
    private readonly renderer: ShaderWarmupRenderer,
    private readonly materials: ShaderWarmupMaterials,
    /** Point lights in the pool the first lit entity mounts. */
    private readonly entityLights = 0,
  ) {
    this.parallel = safeHas(renderer, "KHR_parallel_shader_compile");
    this.skipped = isSoftwareWebGLRenderer(webglRendererName(renderer));
  }

  private rigScene(rig: ShaderWarmupRig): THREE.Scene {
    const key = shaderWarmupRigKey(rig);
    let scene = this.rigScenes.get(key);
    if (!scene) {
      scene = createRigScene(rig, this.environment);
      this.rigScenes.set(key, scene);
    }
    return scene;
  }

  private warmupVariants(): ShaderWarmupVariant[] {
    this.variants ??= createShaderWarmupVariants(this.materials);
    return this.variants;
  }

  /**
   * The next compile still to do, or undefined when everything is warm. The
   * stages are read from the planet's lights; while it is left they stay
   * fixed, so lights a build adds never start new links while it forms.
   * Once the first lit entity has mounted the light pool, which stays, the
   * stages without it can no longer light the page: they are skipped
   * rather than linked while the build forms.
   */
  nextJob(
    scene: THREE.Object3D,
    camera: THREE.Camera,
    landing: boolean,
  ): ShaderWarmupJob | undefined {
    this.descended = !landing;
    const live = liveShaderWarmupRig(scene, camera);
    if (!this.descended || !this.stages)
      this.stages = shaderWarmupStages(live, this.entityLights);
    const pooled = this.entityLights > 0 && live.point >= this.entityLights;
    for (const stage of this.stages) {
      if (pooled && stage.rig.point < this.entityLights) continue;
      const job =
        this.nextVariantJob(stage, camera) ??
        (this.descended ? undefined : this.nextLiveJob(scene, camera, stage));
      if (job) return job;
    }
    return undefined;
  }

  private nextVariantJob(
    stage: ShaderWarmupStage,
    camera: THREE.Camera,
  ): ShaderWarmupJob | undefined {
    const { rig } = stage;
    for (const variant of this.warmupVariants()) {
      if (variant.workspaceOnly && !stage.workspace) continue;
      // The shadow pass draws without fog, and only for shadowed lights.
      if (variant.shadowPass && (rig.directionalShadows === 0 || rig.fog))
        continue;
      const key = `${variant.id}@${shaderWarmupRigKey(rig)}`;
      if (this.compiled.has(key)) continue;
      return {
        key,
        run: () => {
          this.compiled.add(key);
          this.compileVariant(variant, rig, camera);
        },
      };
    }
    return undefined;
  }

  /**
   * The planet's art fades out through transparency while the descent's
   * rigs light it; the hidden terrain fades in through it and, like the
   * hidden avatar, is then drawn under every workspace rig. Compile each
   * live material as it will be drawn, in the workspace's environment, and
   * each opaque one's transparent twin while it fades. A shown unlit
   * material keeps its program when the lights change, so only lit ones are
   * compiled as they are.
   */
  private nextLiveJob(
    scene: THREE.Object3D,
    camera: THREE.Camera,
    stage: ShaderWarmupStage,
  ): ShaderWarmupJob | undefined {
    const { rig } = stage;
    const rigKey = shaderWarmupRigKey(rig);
    const visit = (
      object: THREE.Object3D,
      parentVisible: boolean,
    ): ShaderWarmupJob | undefined => {
      const visible = parentVisible && object.visible;
      const drawn = visible ? stage.descent : stage.workspace;
      if (drawn && isRenderable(object))
        for (const material of objectMaterials(object))
          for (const twin of [false, true]) {
            if (
              twin
                ? material.transparent || !stage.descent
                : visible && !materialNeedsLights(material)
            )
              continue;
            const pass = `${objectProgramKind(object)}:${twin ? "twin" : "as-is"}@${rigKey}`;
            if (this.sweptPasses(material)?.has(pass)) continue;
            return {
              key: `${material.uuid}:${pass}`,
              run: () => {
                const passes = this.sweptPasses(material) ?? new Set<string>();
                passes.add(pass);
                this.swept.set(material, {
                  version: material.version,
                  passes,
                });
                this.compileLive(object, material, twin, rig, camera);
              },
            };
          }
      for (const child of object.children) {
        const job = visit(child, visible);
        if (job) return job;
      }
      return undefined;
    };
    return visit(scene, true);
  }

  private compileVariant(
    variant: ShaderWarmupVariant,
    rig: ShaderWarmupRig,
    camera: THREE.Camera,
  ) {
    const target = this.rigScene(rig);
    if (!variant.shadowPass) {
      this.renderer.compile(variant.object, camera, target);
    } else {
      // The shadow pass draws depth into a render target: linear output and
      // no tone mapping are part of that program's key.
      this.shadowTarget ??= new THREE.WebGLRenderTarget(1, 1);
      const previous = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.shadowTarget);
      try {
        this.renderer.compile(variant.object, camera, target);
      } finally {
        this.renderer.setRenderTarget(previous);
      }
    }
  }

  private compileLive(
    object: Renderable,
    material: THREE.Material,
    twin: boolean,
    rig: ShaderWarmupRig,
    camera: THREE.Camera,
  ) {
    // Which swept materials are current is read before the compile: three
    // prepares a transparent double-sided material once per side, marking
    // it for update each time, and those marks are no change of its own
    // either. Read after, they would drop its passes and sweep it forever
    // (an opaque double-sided material's twin, such as Play's confetti).
    const current = new Set<THREE.Material>();
    object.traverse((child) => {
      if (!isRenderable(child)) return;
      for (const each of objectMaterials(child))
        if (this.swept.get(each)?.version === each.version) current.add(each);
    });
    const transparent = material.transparent;
    if (twin) material.transparent = true;
    let compiled: Set<THREE.Material> | undefined;
    try {
      compiled = this.renderer.compile(object, camera, this.rigScene(rig));
    } finally {
      material.transparent = transparent;
      // Each live material goes back to its own program, for its own scene,
      // at its next draw: three finds it among the programs it already has.
      // That is no change of the material's own: its passes still count.
      for (const other of new Set([material, ...(compiled ?? [])])) {
        other.needsUpdate = true;
        const swept = this.swept.get(other);
        if (swept && current.has(other)) swept.version = other.version;
      }
    }
  }

  /** The passes a live material has had since it last changed. */
  private sweptPasses(material: THREE.Material): Set<string> | undefined {
    const swept = this.swept.get(material);
    return swept?.version === material.version ? swept.passes : undefined;
  }

  /** Link time already given to a newly created program. */
  track(programs: readonly ShaderWarmupProgram[], now: number) {
    for (const program of programs) this.settling.push({ program, at: now });
  }

  /**
   * The first use of a program waits for its link and reads its uniforms.
   * Do it here, in an idle moment, once the link has had time to finish.
   */
  settle(now: number, budget: () => boolean): boolean {
    let index = 0;
    while (index < this.settling.length) {
      const { program, at } = this.settling[index];
      const live = this.renderer.info.programs?.includes(program);
      if (!live || program.program === undefined) {
        this.settling.splice(index, 1);
        continue;
      }
      const ready = this.parallel
        ? program.isReady?.() !== false
        : now - at >= SHADER_WARMUP_LINK_SETTLE_MS;
      if (!ready || !budget()) {
        index += 1;
        continue;
      }
      this.settling.splice(index, 1);
      program.getUniforms();
    }
    return this.settling.length > 0;
  }

  get pending(): number {
    return this.settling.length;
  }

  /**
   * When to step again while programs settle. A parallel compiler is asked
   * each frame; otherwise the next step is due once the oldest link has had
   * its time, a frame apart at least: programs linked a frame apart settle a
   * frame apart, not a whole link time each.
   */
  settleDelay(now: number): number {
    if (this.parallel || this.settling.length === 0)
      return SHADER_WARMUP_SETTLE_FRAME_MS;
    let wait = SHADER_WARMUP_LINK_SETTLE_MS;
    for (const { at } of this.settling)
      wait = Math.min(wait, at + SHADER_WARMUP_LINK_SETTLE_MS - now);
    return Math.max(SHADER_WARMUP_SETTLE_FRAME_MS, Math.ceil(wait));
  }

  private programCount: number | undefined;
  private foreignAt = -Infinity;

  /**
   * Note the renderer's program count before a step. A change since the
   * last step was the page's own: wait until it has been quiet a while.
   * The very first step waits too, for the planet's first programs.
   */
  observe(count: number, now: number): boolean {
    if (count !== this.programCount) {
      this.programCount = count;
      this.foreignAt = now;
    }
    return now - this.foreignAt < SHADER_WARMUP_QUIET_MS;
  }

  /** The program count after a step, the warm-up's own programs included. */
  observed(count: number) {
    this.programCount = count;
  }

  private readonly marks = new Set<string>();

  /** A performance mark, once per renderer, for traces and verifiers. */
  mark(name: string) {
    if (this.marks.has(name)) return;
    this.marks.add(name);
    globalThis.performance?.mark?.(name);
  }

  /** Free what is no longer needed once warm; keep the materials. */
  release() {
    this.shadowTarget?.dispose();
    this.shadowTarget = undefined;
  }
}

function safeHas(renderer: ShaderWarmupRenderer, name: string) {
  try {
    return renderer.extensions.has(name);
  } catch {
    return false;
  }
}

export type ShaderWarmupStatus =
  /** More to compile. */
  | "busy"
  /** Programs still linking before their first use. */
  | "settling"
  /** The page is linking programs of its own. */
  | "waiting"
  /** Warm; the planet is still shown and may bring new materials. */
  | "idle"
  | "done";

/**
 * Run one idle step: settle linked programs, then compile while idle time
 * lasts, stopping after the first compile that created a program. A step
 * forced by the idle callback's timeout has no idle time: it keeps to a
 * small budget of its own instead.
 */
export function runShaderWarmupStep(
  session: ShaderWarmupSession,
  renderer: ShaderWarmupRenderer,
  scene: THREE.Object3D,
  camera: THREE.Camera,
  landing: boolean,
  deadline: ShaderWarmupDeadline,
  now: () => number,
): ShaderWarmupStatus {
  const programs = () => renderer.info.programs ?? [];
  const start = now();
  if (session.observe(programs().length, start)) return "waiting";
  const hasTime = deadline.didTimeout
    ? () => now() - start < SHADER_WARMUP_FORCED_STEP_MS
    : () => deadline.timeRemaining() >= SHADER_WARMUP_MIN_IDLE_MS;
  const maxJobs = deadline.didTimeout
    ? SHADER_WARMUP_MAX_FORCED_JOBS
    : SHADER_WARMUP_MAX_JOBS_PER_STEP;
  // Without parallel compile a first use may still wait: one per step.
  let used = 0;
  session.settle(now(), () => {
    if (!hasTime() || used >= (session.parallel ? maxJobs : 1)) return false;
    used += 1;
    return true;
  });
  let linked = false;
  for (let jobs = 0; !linked && jobs < maxJobs && hasTime(); jobs++) {
    const job = session.nextJob(scene, camera, landing);
    if (!job) break;
    session.mark("orbsie-shader-warmup-start");
    const before = new Set(programs());
    job.run();
    const created = programs().filter((program) => !before.has(program));
    session.track(created, now());
    linked = created.length > 0;
  }
  session.observed(programs().length);
  if (session.nextJob(scene, camera, landing)) return "busy";
  if (session.pending > 0) return "settling";
  session.mark("orbsie-shader-warmup-warm");
  return landing ? "idle" : "done";
}

const sessions = new WeakMap<object, ShaderWarmupSession>();
/** Renderers whose workspace sky PMREM programs are already linked. */
const environmentWarmed = new WeakSet<object>();

export function shaderWarmupSession(
  renderer: ShaderWarmupRenderer,
  materials: ShaderWarmupMaterials,
  entityLights = 0,
): ShaderWarmupSession {
  let session = sessions.get(renderer);
  if (!session) {
    session = new ShaderWarmupSession(renderer, materials, entityLights);
    sessions.set(renderer, session);
  }
  return session;
}

function scheduleIdle(
  callback: (deadline: ShaderWarmupDeadline) => void,
  delay: number,
): () => void {
  let cancelled = false;
  let idle: number | undefined;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const request = () => {
    if (cancelled) return;
    if (typeof requestIdleCallback === "function") {
      idle = requestIdleCallback(callback, { timeout: 1000 });
      return;
    }
    // No idle callbacks (Safari): run just after a frame, when the most
    // time is left before the next one.
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        const start = performance.now();
        callback({
          didTimeout: false,
          timeRemaining: () => Math.max(0, 10 - (performance.now() - start)),
        });
      }, 0);
    });
  };
  if (delay > 0) timer = setTimeout(request, delay);
  else request();
  return () => {
    cancelled = true;
    if (idle !== undefined) cancelIdleCallback(idle);
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}

export type ShaderWarmupOptions = Readonly<{
  renderer: ShaderWarmupRenderer;
  scene: THREE.Object3D;
  camera: THREE.Camera;
  materials: ShaderWarmupMaterials;
  /** The planet is shown: sweep its live materials too. */
  landing: boolean;
  /** False while context-loss recovery is active. */
  enabled: boolean;
}>;

/**
 * Schedules the warm-up's idle steps for one renderer, scene and phase, and
 * returns what cancels the pending step. Nothing runs while it is disabled,
 * in the standalone player, which has no landing to warm up during, or on a
 * software renderer; a lost context stops the steps, and the renderer
 * rebuilt after it warms up again in a session of its own.
 */
export function startShaderWarmup({
  renderer,
  scene,
  camera,
  materials,
  landing,
  enabled,
}: ShaderWarmupOptions): () => void {
  if (
    !enabled ||
    (typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
      ORBSIE_STANDALONE_PLAYER)
  )
    return () => {};
  // The same pool size World mounts with its first lit entity.
  const session = shaderWarmupSession(
    renderer,
    materials,
    entityLightPoolSize(
      typeof matchMedia === "function" &&
        matchMedia("(pointer: coarse)").matches,
    ),
  );
  if (session.skipped) return () => {};
  let cancel = () => {};
  const step = (deadline: ShaderWarmupDeadline) => {
    if (renderer.getContext().isContextLost()) return;
    const status = runShaderWarmupStep(
      session,
      renderer,
      scene,
      camera,
      landing,
      deadline,
      () => performance.now(),
    );
    if (
      (status === "idle" || status === "done") &&
      !environmentWarmed.has(renderer)
    ) {
      // The workspace sky's PMREM programs link on first use. Give them their
      // own idle slot here instead of the first frames of the descent.
      environmentWarmed.add(renderer);
      cancel = scheduleIdle(() => {
        if (!renderer.getContext().isContextLost())
          warmWorkspaceEnvironment(renderer as unknown as THREE.WebGLRenderer);
        if (status === "done") session.release();
        else cancel = scheduleIdle(step, SHADER_WARMUP_SWEEP_INTERVAL_MS);
      }, SHADER_WARMUP_LINK_SETTLE_MS);
      return;
    }
    if (status === "done") {
      session.release();
      return;
    }
    cancel = scheduleIdle(
      step,
      status === "busy"
        ? 0
        : status === "waiting"
          ? SHADER_WARMUP_QUIET_MS
          : status === "settling"
            ? session.settleDelay(performance.now())
            : SHADER_WARMUP_SWEEP_INTERVAL_MS,
    );
  };
  cancel = scheduleIdle(step, SHADER_WARMUP_START_DELAY_MS);
  return () => cancel();
}

/**
 * Mounted inside the Canvas. Warms up once per renderer, so a renderer
 * rebuilt after a context loss warms up again; a lost context pauses it.
 */
export function ShaderWarmup({
  materials,
  landing,
  enabled,
}: {
  materials: ShaderWarmupMaterials;
  /** The planet is shown: sweep its live materials too. */
  landing: boolean;
  enabled: boolean;
}): null {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  useEffect(
    () =>
      startShaderWarmup({
        renderer: gl as unknown as ShaderWarmupRenderer,
        scene,
        camera,
        materials,
        landing,
        enabled,
      }),
    [camera, enabled, gl, landing, materials, scene],
  );
  return null;
}
