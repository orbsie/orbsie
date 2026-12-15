"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import * as THREE from "three";
import { renderedProject } from "@/lib/campaign-world";
import type { GameSession } from "@/lib/game-session";
import { movingEntityPosition, type PlayerState } from "@/lib/gameplay";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  usesRuntimeSceneMatrices,
} from "@/lib/scene-runtime";
import { useOrb } from "@/lib/store";

/**
 * Built-in in-world celebration for every game: a sparkle burst and a rising
 * "+1" where a collectible is picked up, and a confetti burst around the
 * avatar on a win. Under reduced motion each becomes one static glint.
 *
 * Everything is pooled when the component mounts: two instanced meshes of 64
 * particles, three label sprites and two glints. A frame with no cue touches
 * nothing; a frame with cues writes into preallocated buffers only.
 */

const SPARKLES = 64;
const CONFETTI = 64;
const LABELS = 3;
const GLINTS = 2;
const PICKUP_SPARKLES = 28;
const WIN_SPARKLES = 24;
const WIN_CONFETTI = CONFETTI;
const PICKUP_SECONDS = 0.6;
const LABEL_SECONDS = 0.72;
const WIN_SECONDS = 1.2;
const PICKUP_GLINT_SECONDS = 0.45;
const WIN_GLINT_SECONDS = 0.8;
const LABEL_SIZE = 0.5;
/** Frames at the start of Play in which idle cue objects are drawn. */
const PRIME_FRAMES = 2;
/**
 * Bursts are sized for a camera that draws a scene unit at least this many
 * CSS pixels tall. Farther cameras (phones) scale them up, to at most
 * MAX_CUE_SCALE, so they keep a readable size on screen.
 */
const REFERENCE_PIXELS_PER_UNIT = 70;
const MAX_CUE_SCALE = 2.4;
const CONFETTI_COLORS = [
  "#fff6c9",
  "#ffd36b",
  "#ff9f8a",
  "#c9b6ff",
  "#9ff0d2",
  "#ffffff",
];

type CueKind = "pickup" | "win";
type CueProbeEvent = {
  kind: CueKind;
  entityId?: string;
  atMs: number;
  reducedMotion: boolean;
  /** CSS pixels from the canvas's top-left corner. */
  screen: [number, number];
  /** CSS pixels per scene unit at the cue, and the burst scale it chose. */
  pixelsPerUnit: number;
  scale: number;
};
type CueProbeGlobal = typeof globalThis & {
  __ORBSIE_GAMEPLAY_READ_REQUESTED__?: boolean;
  __orbsieGameplayCues?: CueProbeEvent[];
};

/** Deterministic, allocation-free random numbers for repeatable bursts. */
function createRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function cueTexture(draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 160;
  const context = canvas.getContext("2d");
  if (context) draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function plusOneTexture() {
  return cueTexture((context) => {
    context.font = "800 104px Manrope, system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    context.lineWidth = 18;
    context.strokeStyle = "#2f5a4b";
    context.strokeText("+1", 128, 84);
    context.fillStyle = "#ffffff";
    context.fillText("+1", 128, 84);
  });
}

function glintTexture() {
  return cueTexture((context) => {
    const glow = context.createRadialGradient(128, 80, 0, 128, 80, 78);
    glow.addColorStop(0, "rgba(255,255,255,1)");
    glow.addColorStop(0.18, "rgba(255,252,226,0.9)");
    glow.addColorStop(1, "rgba(255,246,200,0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, 256, 160);
    context.fillStyle = "rgba(255,255,255,0.95)";
    for (const [width, height] of [
      [118, 7],
      [7, 74],
    ]) {
      context.beginPath();
      context.ellipse(128, 80, width, height, 0, 0, Math.PI * 2);
      context.fill();
    }
  });
}

type Particles = {
  mesh: THREE.InstancedMesh;
  count: number;
  position: Float32Array;
  velocity: Float32Array;
  up: Float32Array;
  /** Angular velocity per axis, radians per second. */
  spin: Float32Array;
  color: Float32Array;
  age: Float32Array;
  life: Float32Array;
  size: Float32Array;
  gravity: Float32Array;
  next: number;
  active: number;
};

function createParticles(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
): Particles {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 4;
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const white = new THREE.Color(1, 1, 1);
  for (let index = 0; index < count; index++) {
    mesh.setMatrixAt(index, hidden);
    mesh.setColorAt(index, white);
  }
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
  const age = new Float32Array(count).fill(1);
  return {
    mesh,
    count,
    position: new Float32Array(count * 3),
    velocity: new Float32Array(count * 3),
    up: new Float32Array(count * 3),
    spin: new Float32Array(count * 3),
    color: new Float32Array(count * 3),
    age,
    life: new Float32Array(count).fill(1),
    size: new Float32Array(count),
    gravity: new Float32Array(count),
    next: 0,
    active: 0,
  };
}

type Sprite = {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  origin: THREE.Vector3;
  up: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  /** A held glint does not move, grow or fade until it disappears. */
  held: boolean;
};

function createSprites(map: THREE.Texture, count: number, additive: boolean) {
  return Array.from({ length: count }, (): Sprite => {
    const material = new THREE.SpriteMaterial({
      map,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = 6;
    sprite.frustumCulled = false;
    return {
      sprite,
      material,
      origin: new THREE.Vector3(),
      up: new THREE.Vector3(0, 1, 0),
      age: 1,
      life: 1,
      size: 1,
      held: false,
    };
  });
}

function nextSprite(sprites: Sprite[]) {
  let oldest = sprites[0];
  for (const candidate of sprites) {
    if (!candidate.sprite.visible || candidate.age >= candidate.life)
      return candidate;
    if (candidate.age / candidate.life > oldest.age / oldest.life)
      oldest = candidate;
  }
  return oldest;
}

function anyLive(sprites: readonly Sprite[]): boolean {
  for (const { sprite, age, life } of sprites)
    if (sprite.visible && age < life) return true;
  return false;
}

export class GameplayCuePool {
  readonly root = new THREE.Group();
  private readonly sparkles: Particles;
  private readonly confetti: Particles;
  private readonly labels: Sprite[];
  private readonly glints: Sprite[];
  private readonly textures: THREE.Texture[];
  private readonly disposables: { dispose(): void }[];
  /** Frames left in which every idle cue object is drawn, invisibly. */
  private primeFrames = 0;
  private readonly random = createRandom(0x5eed);
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly scale = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  private readonly palette = CONFETTI_COLORS.map(
    (color) => new THREE.Color(color),
  );

  constructor() {
    this.root.name = "gameplay-cues";
    const sparkleGeometry = new THREE.OctahedronGeometry(1, 0);
    const sparkleMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const confettiGeometry = new THREE.PlaneGeometry(1, 0.62);
    const confettiMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    const label = plusOneTexture();
    const glint = glintTexture();
    this.sparkles = createParticles(sparkleGeometry, sparkleMaterial, SPARKLES);
    this.confetti = createParticles(
      confettiGeometry,
      confettiMaterial,
      CONFETTI,
    );
    this.labels = createSprites(label, LABELS, false);
    this.glints = createSprites(glint, GLINTS, true);
    this.textures = [label, glint];
    this.root.add(this.sparkles.mesh, this.confetti.mesh);
    for (const { sprite } of [...this.labels, ...this.glints])
      this.root.add(sprite);
    this.disposables = [
      sparkleGeometry,
      sparkleMaterial,
      confettiGeometry,
      confettiMaterial,
      label,
      glint,
      ...this.labels.map(({ material }) => material),
      ...this.glints.map(({ material }) => material),
    ];
  }

  /**
   * Prepare every cue as Play starts, so the first pickup and the win cost
   * no more than any later one: compile the programs and upload the
   * textures now, then draw every cue object invisibly (empty instances,
   * transparent sprites) for the first frames, which links anything the
   * real render pass needs and uploads the instance buffers.
   */
  warm(
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera,
    scene: THREE.Scene,
  ) {
    const shown = this.root.children.map((child) => child.visible);
    for (const child of this.root.children) child.visible = true;
    try {
      renderer.compile(this.root, camera, scene);
      for (const texture of this.textures) renderer.initTexture(texture);
    } catch {
      // Anything that fails here is prepared on first use instead.
    } finally {
      this.root.children.forEach((child, index) => {
        child.visible = shown[index];
      });
    }
    this.primeFrames = PRIME_FRAMES;
    this.showIdle();
  }

  /** Once per frame, after the cues have advanced. */
  prime() {
    if (this.primeFrames <= 0) return;
    this.primeFrames -= 1;
    this.showIdle();
  }

  /** Idle cue objects are drawn, invisibly, only while priming. */
  private showIdle() {
    const priming = this.primeFrames > 0;
    for (const particles of [this.sparkles, this.confetti])
      if (particles.active === 0) particles.mesh.visible = priming;
    for (const sprite of [...this.labels, ...this.glints])
      if (sprite.age >= sprite.life) {
        sprite.sprite.visible = priming;
        if (priming) sprite.material.opacity = 0;
      }
  }

  get busy(): boolean {
    return (
      this.sparkles.active > 0 ||
      this.confetti.active > 0 ||
      anyLive(this.labels) ||
      anyLive(this.glints)
    );
  }

  clear() {
    for (const particles of [this.sparkles, this.confetti]) {
      particles.age.fill(1);
      particles.life.fill(1);
      particles.active = 0;
      particles.mesh.visible = false;
    }
    for (const { sprite } of [...this.labels, ...this.glints])
      sprite.visible = false;
  }

  /**
   * Celebrate a collection at `origin`, with a rising "+1" when `plusOne`.
   * `scale` enlarges the whole burst (size, spread and fall together) so it
   * still reads when the camera is far away, as on a phone.
   */
  pickup(
    origin: THREE.Vector3,
    up: THREE.Vector3,
    color: string,
    reduced: boolean,
    scale = 1,
    plusOne = true,
  ) {
    if (reduced) {
      this.glint(origin, up, 0.55 * scale, PICKUP_GLINT_SECONDS);
      return;
    }
    this.tint.set(color).lerp(this.palette[5], 0.35);
    for (let index = 0; index < PICKUP_SPARKLES; index++) {
      const white = index % 3 !== 0;
      this.emitSparkle(
        origin,
        up,
        white ? this.palette[5] : this.tint,
        1.5 + this.random() * 1.3,
        0.06 + this.random() * 0.05,
        PICKUP_SECONDS * (0.72 + this.random() * 0.28),
        0.6,
        scale,
      );
    }
    if (!plusOne) return;
    const label = nextSprite(this.labels);
    label.origin.copy(origin);
    label.up.copy(up);
    label.age = 0;
    label.life = LABEL_SECONDS;
    label.size = LABEL_SIZE * scale;
    label.held = false;
    label.material.opacity = 1;
    label.sprite.visible = true;
  }

  win(origin: THREE.Vector3, up: THREE.Vector3, reduced: boolean, scale = 1) {
    if (reduced) {
      this.glint(origin, up, 1.1 * scale, WIN_GLINT_SECONDS);
      return;
    }
    const confetti = this.confetti;
    for (let index = 0; index < WIN_CONFETTI; index++) {
      const slot = confetti.next;
      confetti.next = (slot + 1) % confetti.count;
      if (confetti.age[slot] >= confetti.life[slot]) confetti.active++;
      const angle = this.random() * Math.PI * 2;
      const outward = 1.1 + this.random() * 1.9;
      const rise = 3 + this.random() * 2.6;
      this.direction(up, angle, outward * scale, rise * scale);
      this.setParticle(
        confetti,
        slot,
        origin,
        up,
        this.palette[index % this.palette.length],
        (0.16 + this.random() * 0.08) * scale,
        WIN_SECONDS * (0.82 + this.random() * 0.18),
        6.2 * scale,
      );
      confetti.spin[slot * 3] = (this.random() - 0.5) * 18;
      confetti.spin[slot * 3 + 1] = (this.random() - 0.5) * 14;
      confetti.spin[slot * 3 + 2] = (this.random() - 0.5) * 18;
    }
    confetti.mesh.visible = true;
    for (let index = 0; index < WIN_SPARKLES; index++)
      this.emitSparkle(
        origin,
        up,
        this.palette[index % 2 ? 5 : 1],
        2.2 + this.random() * 1.4,
        0.08 + this.random() * 0.05,
        0.9,
        1.4,
        scale,
      );
  }

  /** Advance every live cue; returns false once nothing is left to draw. */
  update(delta: number): boolean {
    const dt = Math.min(Math.max(delta, 0), 0.05);
    this.advance(this.sparkles, dt, false);
    this.advance(this.confetti, dt, true);
    for (const label of this.labels) {
      if (!label.sprite.visible || label.age >= label.life) continue;
      label.age += dt;
      const t = label.age / label.life;
      if (t >= 1) {
        label.sprite.visible = false;
        continue;
      }
      const reach = label.size / LABEL_SIZE;
      const rise = (0.3 + 0.75 * (1 - (1 - t) * (1 - t))) * reach;
      label.sprite.position.copy(label.origin).addScaledVector(label.up, rise);
      const pop = Math.min(1, 0.6 + t * 4);
      label.sprite.scale.set(label.size * 1.6 * pop, label.size * pop, 1);
      label.material.opacity = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    }
    for (const glint of this.glints) {
      if (!glint.sprite.visible || glint.age >= glint.life) continue;
      glint.age += dt;
      if (glint.age >= glint.life) glint.sprite.visible = false;
    }
    return this.busy;
  }

  dispose() {
    this.clear();
    for (const resource of this.disposables) resource.dispose();
    this.sparkles.mesh.dispose();
    this.confetti.mesh.dispose();
  }

  private glint(
    origin: THREE.Vector3,
    up: THREE.Vector3,
    size: number,
    seconds: number,
  ) {
    const glint = nextSprite(this.glints);
    glint.origin.copy(origin);
    glint.up.copy(up);
    glint.age = 0;
    glint.life = seconds;
    glint.size = size;
    glint.held = true;
    glint.sprite.position.copy(origin).addScaledVector(up, 0.15);
    glint.sprite.scale.set(size * 1.6, size, 1);
    glint.material.opacity = 1;
    glint.sprite.visible = true;
  }

  private emitSparkle(
    origin: THREE.Vector3,
    up: THREE.Vector3,
    color: THREE.Color,
    speed: number,
    size: number,
    life: number,
    gravity: number,
    scale: number,
  ) {
    const sparkles = this.sparkles;
    const slot = sparkles.next;
    sparkles.next = (slot + 1) % sparkles.count;
    if (sparkles.age[slot] >= sparkles.life[slot]) sparkles.active++;
    // A sphere of directions, biased upward so the burst fountains.
    const angle = this.random() * Math.PI * 2;
    const height = this.random() * 1.4 - 0.4;
    const radius = Math.sqrt(Math.max(0, 1 - Math.min(1, height) ** 2));
    this.direction(
      up,
      angle,
      radius * speed * scale,
      (height * speed + 0.6) * scale,
    );
    this.setParticle(
      sparkles,
      slot,
      origin,
      up,
      color,
      size * scale,
      life,
      gravity * scale,
    );
    sparkles.spin[slot * 3 + 1] = (this.random() - 0.5) * 12;
    sparkles.mesh.visible = true;
  }

  /** Write a velocity into `point` from an up axis, an azimuth and speeds. */
  private direction(
    up: THREE.Vector3,
    angle: number,
    outward: number,
    rise: number,
  ) {
    // Any two axes perpendicular to `up` give an even ring of directions.
    const ax = Math.abs(up.y) < 0.9 ? 0 : 1;
    const ay = Math.abs(up.y) < 0.9 ? 1 : 0;
    // tangent = normalize(cross(up, axis)), bitangent = cross(up, tangent)
    let tx = up.y * 0 - up.z * ay;
    let ty = up.z * ax - up.x * 0;
    let tz = up.x * ay - up.y * ax;
    const length = Math.hypot(tx, ty, tz) || 1;
    tx /= length;
    ty /= length;
    tz /= length;
    const bx = up.y * tz - up.z * ty;
    const by = up.z * tx - up.x * tz;
    const bz = up.x * ty - up.y * tx;
    const cos = Math.cos(angle) * outward;
    const sin = Math.sin(angle) * outward;
    this.point.set(
      tx * cos + bx * sin + up.x * rise,
      ty * cos + by * sin + up.y * rise,
      tz * cos + bz * sin + up.z * rise,
    );
  }

  private setParticle(
    particles: Particles,
    slot: number,
    origin: THREE.Vector3,
    up: THREE.Vector3,
    color: THREE.Color,
    size: number,
    life: number,
    gravity: number,
  ) {
    const offset = slot * 3;
    particles.position[offset] = origin.x;
    particles.position[offset + 1] = origin.y;
    particles.position[offset + 2] = origin.z;
    particles.velocity[offset] = this.point.x;
    particles.velocity[offset + 1] = this.point.y;
    particles.velocity[offset + 2] = this.point.z;
    particles.up[offset] = up.x;
    particles.up[offset + 1] = up.y;
    particles.up[offset + 2] = up.z;
    particles.spin[offset] = 0;
    particles.spin[offset + 1] = 0;
    particles.spin[offset + 2] = 0;
    particles.color[offset] = color.r;
    particles.color[offset + 1] = color.g;
    particles.color[offset + 2] = color.b;
    particles.age[slot] = 0;
    particles.life[slot] = life;
    particles.size[slot] = size;
    particles.gravity[slot] = gravity;
  }

  private advance(particles: Particles, dt: number, tumble: boolean) {
    if (particles.active === 0) return;
    const { mesh } = particles;
    const drag = Math.exp(-dt * (tumble ? 1.6 : 2.4));
    let active = 0;
    for (let slot = 0; slot < particles.count; slot++) {
      const life = particles.life[slot];
      let age = particles.age[slot];
      if (age >= life) continue;
      age += dt;
      particles.age[slot] = age;
      const offset = slot * 3;
      if (age >= life) {
        mesh.setMatrixAt(slot, this.matrix.makeScale(0, 0, 0));
        continue;
      }
      active++;
      const t = age / life;
      const gravity = particles.gravity[slot] * dt;
      for (let axis = 0; axis < 3; axis++) {
        const index = offset + axis;
        particles.velocity[index] =
          particles.velocity[index] * drag - particles.up[index] * gravity;
        particles.position[index] += particles.velocity[index] * dt;
      }
      // Pop in over the first frames, then shrink away.
      const grow = Math.min(1, t / 0.08);
      const fade = tumble
        ? t < 0.75
          ? 1
          : 1 - (t - 0.75) / 0.25
        : (1 - t) * (1 - t * 0.35);
      const size = particles.size[slot] * grow * fade;
      if (tumble)
        this.euler.set(
          particles.spin[offset] * age,
          particles.spin[offset + 1] * age,
          particles.spin[offset + 2] * age,
        );
      else this.euler.set(0, particles.spin[offset + 1] * age, 0);
      this.quaternion.setFromEuler(this.euler);
      this.scale.set(size, size * (tumble ? 1 : 1.5), size);
      this.point.set(
        particles.position[offset],
        particles.position[offset + 1],
        particles.position[offset + 2],
      );
      mesh.setMatrixAt(
        slot,
        this.matrix.compose(this.point, this.quaternion, this.scale),
      );
      const brightness = tumble ? 1 : Math.min(1, 1.6 - t);
      this.tint.setRGB(
        particles.color[offset] * brightness,
        particles.color[offset + 1] * brightness,
        particles.color[offset + 2] * brightness,
      );
      mesh.setColorAt(slot, this.tint);
    }
    particles.active = active;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (!active) mesh.visible = false;
  }
}

const motionQuery = () =>
  typeof window === "undefined"
    ? undefined
    : window.matchMedia?.("(prefers-reduced-motion: reduce)");

/** Write the local up axis at a point into `target`: +Y, or off a planet. */
function upAt(
  target: THREE.Vector3,
  planet: { center: readonly number[] } | undefined,
  x: number,
  y: number,
  z: number,
) {
  if (!planet) return target.set(0, 1, 0);
  target.set(x - planet.center[0], y - planet.center[1], z - planet.center[2]);
  return target.lengthSq() > 1e-8 ? target.normalize() : target.set(0, 1, 0);
}

/**
 * Mount once inside the play scene, in the entities' frame, next to the
 * avatar: it watches the round each frame and celebrates collections and
 * wins. It needs the session for runtime poses and the avatar's state.
 */
export function GameplayCues3D({
  session,
  player,
}: {
  session: GameSession;
  player: { current: PlayerState };
}) {
  const playing = useOrb((state) => state.playing);
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const scene = useThree((state) => state.scene);
  const size = useThree((state) => state.size);
  const [pool] = useState(() => new GameplayCuePool());
  // One live query, read each frame.
  const [motion] = useState(motionQuery);
  const [round] = useState(() => ({
    projectId: "",
    reset: -1,
    generation: -1,
    collected: [] as readonly string[],
    gameScore: 0,
    won: false,
    origin: new THREE.Vector3(),
    up: new THREE.Vector3(0, 1, 0),
    world: new THREE.Vector3(),
    eye: new THREE.Vector3(),
  }));
  /**
   * CSS pixels per scene unit at `origin` (in the cues' frame), for sizing a
   * burst so it reads on screen. Undefined for non-perspective cameras.
   */
  const pixelsPerUnit = (origin: THREE.Vector3) => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return undefined;
    const parent = pool.root.parent;
    parent?.updateWorldMatrix(true, false);
    round.world.copy(origin);
    if (parent) round.world.applyMatrix4(parent.matrixWorld);
    const distance = camera.getWorldPosition(round.eye).distanceTo(round.world);
    const unit = parent ? parent.matrixWorld.getMaxScaleOnAxis() : 1;
    const view =
      (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) /
      camera.zoom;
    return view > 0 ? (size.height / view) * unit : undefined;
  };
  const scaleFor = (perUnit: number | undefined) =>
    perUnit === undefined
      ? 1
      : THREE.MathUtils.clamp(
          REFERENCE_PIXELS_PER_UNIT / perUnit,
          1,
          MAX_CUE_SCALE,
        );
  // Opt-in browser acceptance probe (scripts/verify-play-feel.mjs), as in
  // gameplay-observation.ts: absent unless a test asks for gameplay reads.
  const probe = (
    kind: CueKind,
    reducedMotion: boolean,
    perUnit: number | undefined,
    scale: number,
    entityId?: string,
  ) => {
    const target = globalThis as CueProbeGlobal;
    if (target.__ORBSIE_GAMEPLAY_READ_REQUESTED__ !== true) return;
    // pixelsPerUnit() left the cue's world position in round.world.
    const point = round.world.clone().project(camera);
    const events = (target.__orbsieGameplayCues ??= []);
    events.push({
      kind,
      ...(entityId ? { entityId } : {}),
      atMs: performance.now(),
      reducedMotion,
      screen: [
        ((point.x + 1) / 2) * size.width,
        ((1 - point.y) / 2) * size.height,
      ],
      pixelsPerUnit: perUnit ?? 0,
      scale,
    });
    if (events.length > 64) events.splice(0, events.length - 64);
  };
  useEffect(() => () => pool.dispose(), [pool]);
  // Link the cue programs as Play starts, never at the first pickup.
  useEffect(() => {
    if (playing) pool.warm(gl, camera, scene);
  }, [camera, gl, playing, pool, scene]);

  const advanceCues = (clock: THREE.Clock, delta: number) => {
    const state = useOrb.getState();
    const project = renderedProject(state);
    const generation = session.resetGeneration;
    if (
      !state.playing ||
      project.id !== round.projectId ||
      state.reset !== round.reset ||
      generation !== round.generation
    ) {
      // Entering Play, a restart or another world starts with a clean slate.
      if (pool.busy) pool.clear();
      round.projectId = project.id;
      round.reset = state.reset;
      round.generation = generation;
      round.collected = state.score;
      round.gameScore = state.gameScore;
      round.won = state.won;
      return;
    }
    const reduced = motion?.matches === true;
    const planet =
      project.game?.controller?.type === "planet"
        ? project.game.controller
        : undefined;
    if (state.score !== round.collected) {
      const previous = round.collected;
      round.collected = state.score;
      // "+1" only when it is true: each pickup counts one in a world without
      // a program; with one, only if this frame's pickups scored one each.
      const fresh = state.score.filter((id) => !previous.includes(id)).length;
      const plusOne =
        !project.game || state.gameScore - round.gameScore === fresh;
      for (const id of state.score) {
        if (previous.includes(id)) continue;
        const entity = project.entities.find(
          (candidate) => candidate.id === id,
        );
        if (!entity) continue;
        if (usesRuntimeSceneMatrices(project)) {
          const matrix = runtimeEntityMatrix(
            resolveRuntimeScene(project),
            entity,
            clock.elapsedTime,
            session.entityOverride(entity.id),
            session.entityOverride,
            session.catalogAttachmentPose,
          );
          round.origin.setFromMatrixPosition(matrix);
        } else {
          const effective = session.effectiveEntity(entity) ?? entity;
          round.origin.fromArray(
            movingEntityPosition(effective, clock.elapsedTime),
          );
        }
        const up = upAt(
          round.up,
          planet,
          round.origin.x,
          round.origin.y,
          round.origin.z,
        );
        round.origin.addScaledVector(up, 0.15);
        const perUnit = pixelsPerUnit(round.origin);
        const scale = scaleFor(perUnit);
        pool.pickup(round.origin, up, entity.color, reduced, scale, plusOne);
        probe("pickup", reduced, perUnit, scale, entity.id);
      }
    }
    if (state.won && !round.won) {
      const [x, y, z] = player.current.position;
      const up = upAt(round.up, planet, x, y, z);
      round.origin.set(x, y, z).addScaledVector(up, 0.55);
      const perUnit = pixelsPerUnit(round.origin);
      const scale = scaleFor(perUnit);
      pool.win(round.origin, up, reduced, scale);
      probe("win", reduced, perUnit, scale);
    }
    round.won = state.won;
    round.gameScore = state.gameScore;
    if (pool.busy) pool.update(delta);
  };
  useFrame(({ clock }, delta) => {
    advanceCues(clock, delta);
    pool.prime();
  });

  return <primitive object={pool.root} />;
}
