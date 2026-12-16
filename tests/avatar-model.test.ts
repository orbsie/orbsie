import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import {
  AVATAR_BLINK_SECONDS,
  AVATAR_COLORS,
  AVATAR_HALF_HEIGHT,
  AVATAR_LIMB,
  AVATAR_LIMB_COUNT,
  AVATAR_LIMB_PIVOTS,
  avatarBlink,
  avatarGeometry,
  buildAvatarGeometry,
  isSharedAvatarGeometry,
} from "../src/lib/avatar-model";
import {
  advanceAvatarRig,
  createAvatarDepthMaterial,
  createAvatarMaterial,
  createAvatarRig,
  resetAvatarRig,
} from "../src/components/player-avatar";

const { geometry } = buildAvatarGeometry();
const position = geometry.getAttribute("position");
const limb = geometry.getAttribute("aLimb");
const box = new THREE.Box3().setFromBufferAttribute(
  position as THREE.BufferAttribute,
);

describe("avatar model", () => {
  it("is one indexed mesh of 1,500 to 2,600 triangles", () => {
    expect(geometry.index).not.toBeNull();
    const triangles = geometry.index!.count / 3;
    expect(triangles).toBeGreaterThanOrEqual(1500);
    expect(triangles).toBeLessThanOrEqual(2600);
    expect(Object.keys(geometry.attributes).sort()).toEqual([
      "aLimb",
      "color",
      "normal",
      "position",
    ]);
  });

  it("stands 0.8 m tall within 0.3 m of its axis, centred like the old capsule", () => {
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    expect(Math.abs(size.y - 0.8)).toBeLessThanOrEqual(0.02);
    expect(box.min.y).toBeCloseTo(-AVATAR_HALF_HEIGHT, 2);
    expect(Math.abs(center.x)).toBeLessThan(0.01);
    expect(Math.abs(center.y)).toBeLessThan(0.02);
    // The backpack sits behind: the box's centre is a little back of the axis.
    expect(Math.abs(center.z)).toBeLessThan(0.05);
    let radius = 0;
    for (let index = 0; index < position.count; index++)
      radius = Math.max(
        radius,
        Math.hypot(position.getX(index), position.getZ(index)),
      );
    expect(radius).toBeLessThanOrEqual(0.3);
    // The culling sphere bounds the posed motion, not only the rest pose.
    expect(geometry.boundingSphere!.radius).toBeGreaterThanOrEqual(
      box.max.distanceTo(new THREE.Vector3()),
    );
  });

  it("builds the same arrays every time", () => {
    const again = buildAvatarGeometry().geometry;
    for (const name of ["position", "normal", "color", "aLimb"])
      expect(
        Array.from(
          (again.getAttribute(name) as THREE.BufferAttribute).array as ArrayLike<number>,
        ),
      ).toEqual(
        Array.from(
          (geometry.getAttribute(name) as THREE.BufferAttribute).array as ArrayLike<number>,
        ),
      );
    expect(Array.from(again.index!.array)).toEqual(
      Array.from(geometry.index!.array),
    );
  });

  it("gives every vertex a limb id, and every limb vertices", () => {
    expect(limb.count).toBe(position.count);
    expect((limb as THREE.BufferAttribute).array).toBeInstanceOf(Uint8Array);
    const counts = new Array(AVATAR_LIMB_COUNT).fill(0);
    for (let index = 0; index < limb.count; index++) {
      const id = limb.getX(index);
      expect(Number.isInteger(id) && id >= 0 && id < AVATAR_LIMB_COUNT).toBe(
        true,
      );
      counts[id] += 1;
    }
    expect(counts.every((count) => count > 0)).toBe(true);
    expect(Object.values(AVATAR_LIMB).sort()).toEqual(
      Array.from({ length: AVATAR_LIMB_COUNT }, (_, index) => index),
    );
  });

  it("keeps every limb pivot inside the model's box, and the limbs on their sides", () => {
    expect(AVATAR_LIMB_PIVOTS).toHaveLength(AVATAR_LIMB_COUNT);
    for (const pivot of AVATAR_LIMB_PIVOTS)
      expect(box.containsPoint(new THREE.Vector3(...pivot))).toBe(true);
    const sideOf = (id: number) => {
      let sum = 0;
      let count = 0;
      for (let index = 0; index < limb.count; index++)
        if (limb.getX(index) === id) {
          sum += position.getX(index);
          count += 1;
        }
      return sum / count;
    };
    expect(sideOf(AVATAR_LIMB.armLeft)).toBeGreaterThan(0.1);
    expect(sideOf(AVATAR_LIMB.armRight)).toBeLessThan(-0.1);
    expect(sideOf(AVATAR_LIMB.legLeft)).toBeGreaterThan(0.03);
    expect(sideOf(AVATAR_LIMB.legRight)).toBeLessThan(-0.03);
  });

  it("paints cream and teal with a face and a glowing antenna tip, in at least five colours", () => {
    const color = geometry.getAttribute("color");
    const seen = new Set<string>();
    for (let index = 0; index < color.count; index++)
      seen.add(
        [color.getX(index), color.getY(index), color.getZ(index)]
          .map((value) => value.toFixed(4))
          .join(","),
      );
    const linear = (hex: string) => {
      const value = new THREE.Color(hex);
      return [value.r, value.g, value.b].map((v) => v.toFixed(4)).join(",");
    };
    for (const hex of [
      AVATAR_COLORS.body,
      AVATAR_COLORS.accent,
      AVATAR_COLORS.ink,
      AVATAR_COLORS.sclera,
      AVATAR_COLORS.glow,
      AVATAR_COLORS.cheek,
    ])
      expect(seen).toContain(linear(hex));
    // The glow limb is the antenna tip, the top of the model.
    let glowTop = -Infinity;
    for (let index = 0; index < limb.count; index++)
      if (limb.getX(index) === AVATAR_LIMB.glow)
        glowTop = Math.max(glowTop, position.getY(index));
    expect(glowTop).toBeCloseTo(box.max.y, 5);
  });

  it("shares one geometry, and gives the world's accent only to the scarf and backpack", () => {
    const shared = avatarGeometry();
    expect(avatarGeometry()).toBe(shared);
    expect(isSharedAvatarGeometry(shared)).toBe(true);
    const accented = avatarGeometry("#e0563c");
    expect(isSharedAvatarGeometry(accented)).toBe(false);
    const base = shared.getAttribute("color");
    const tinted = accented.getAttribute("color");
    const red = new THREE.Color("#e0563c");
    let changed = 0;
    for (let index = 0; index < base.count; index++) {
      if (
        base.getX(index) === tinted.getX(index) &&
        base.getY(index) === tinted.getY(index) &&
        base.getZ(index) === tinted.getZ(index)
      )
        continue;
      changed += 1;
      expect(tinted.getX(index)).toBeCloseTo(red.r, 6);
      expect(limb.getX(index)).toBe(AVATAR_LIMB.body);
    }
    expect(changed).toBeGreaterThan(100);
    expect(changed).toBeLessThan(base.count / 4);
    expect(accented.getAttribute("aLimb")).not.toBe(undefined);
    accented.dispose();
  });
});

describe("avatar blink", () => {
  it("blinks every 3 to 5 s on a seeded schedule, the same every run", () => {
    const starts: number[] = [];
    let previous = 0;
    for (let time = 0; time < 120; time += 0.005) {
      const amount = avatarBlink(time);
      expect(amount).toBeGreaterThanOrEqual(0);
      expect(amount).toBeLessThanOrEqual(1);
      if (amount > 0 && previous === 0) starts.push(time);
      previous = amount;
    }
    expect(starts.length).toBeGreaterThanOrEqual(28);
    for (let index = 1; index < starts.length; index++) {
      const gap = starts[index] - starts[index - 1];
      expect(gap).toBeGreaterThanOrEqual(3 - 0.01);
      expect(gap).toBeLessThanOrEqual(5 + 0.01);
    }
    expect(avatarBlink(starts[3] + AVATAR_BLINK_SECONDS / 2)).toBeCloseTo(
      1,
      1,
    );
    expect(avatarBlink(-1)).toBe(0);
    expect(avatarBlink(Number.NaN)).toBe(0);
  });
});

describe("avatar pose shaders", () => {
  /** GLSL without whitespace, so compact and spaced sources compare. */
  const tight = (source: string) => source.replace(/\s+/g, "");
  /** Statements, blocks and calls are balanced. */
  const balanced = (source: string) => {
    const pairs: Record<string, string> = { ")": "(", "}": "{", "]": "[" };
    const open: string[] = [];
    for (const char of source.replace(/#include <[^>]+>/g, "")) {
      if ("({[".includes(char)) open.push(char);
      else if (char in pairs && open.pop() !== pairs[char]) return false;
    }
    return open.length === 0;
  };
  const chunks = (source: string) => ({
    common: source.includes("#include <common>"),
    beginNormal: source.includes("#include <beginnormal_vertex>"),
    begin: source.includes("#include <begin_vertex>"),
  });
  const compile = (material: THREE.Material, kind: "physical" | "depth") => {
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib[kind].vertexShader,
      fragmentShader: THREE.ShaderLib[kind].fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader;
  };

  it("poses the lit avatar's position and normal, and lights its antenna tip", () => {
    expect(chunks(THREE.ShaderLib.physical.vertexShader)).toEqual({
      common: true,
      beginNormal: true,
      begin: true,
    });
    const shader = compile(createAvatarMaterial(), "physical");
    expect(shader.vertexShader).toContain("attribute float aLimb;");
    expect(tight(shader.vertexShader)).toContain(
      tight("vec3 avatarPosed = avatarPose(position, avatarTurn);"),
    );
    expect(tight(shader.vertexShader)).toContain(
      tight("objectNormal = avatarTurn * objectNormal;"),
    );
    expect(tight(shader.vertexShader)).toContain(
      tight("transformed = avatarPosed;"),
    );
    expect(tight(shader.fragmentShader)).toContain(
      tight("totalEmissiveRadiance += vAvatarGlow"),
    );
    expect(balanced(shader.vertexShader)).toBe(true);
    expect(balanced(shader.fragmentShader)).toBe(true);
    // Every pose uniform is declared, and the pose function defined once.
    for (const uniform of Object.keys(createAvatarRig().uniforms))
      expect(shader.vertexShader).toMatch(
        new RegExp(`uniform \\w+ [\\w,]*\\b${uniform}\\b`),
      );
    expect(shader.vertexShader.match(/vec3 avatarPose\(/g)).toHaveLength(1);
    expect(Object.keys(shader.uniforms).sort()).toEqual([
      "uAvAir",
      "uAvBlink",
      "uAvBreath",
      "uAvLean",
      "uAvPhase",
      "uAvPivot",
      "uAvSwing",
    ]);
  });

  it("poses the shadow pass with the same function", () => {
    expect(chunks(THREE.ShaderLib.depth.vertexShader).begin).toBe(true);
    const shader = compile(createAvatarDepthMaterial(), "depth");
    expect(tight(shader.vertexShader)).toContain(
      tight("transformed = avatarPose(position, avatarTurn);"),
    );
    expect(balanced(shader.vertexShader)).toBe(true);
    expect(createAvatarDepthMaterial().customProgramCacheKey()).toBe(
      "orbsie-avatar-depth-v1",
    );
  });
});

describe("avatar rig", () => {
  type MotionWindow = { matchMedia: (query: string) => { matches: boolean } };
  const motion = { matches: false };
  (globalThis as unknown as { window?: MotionWindow }).window ??= {
    matchMedia: () => motion,
  };
  afterEach(() => {
    motion.matches = false;
  });

  it("rests when still and swings at walking speed, a cycle per 1.3 m", () => {
    const rig = createAvatarRig();
    const { uniforms } = rig;
    for (let frame = 0; frame < 30; frame++)
      advanceAvatarRig(rig, frame / 60, 1 / 60, 0, false, 0);
    expect(uniforms.uAvSwing.value).toBe(0);
    expect(uniforms.uAvPhase.value).toBe(0);
    for (let frame = 0; frame < 60; frame++)
      advanceAvatarRig(rig, 1 + frame / 60, 1 / 60, 4 / 60, false, 0);
    expect(uniforms.uAvSwing.value).toBeGreaterThan(0.99);
    // 4 m walked: 4 / 1.3 cycles.
    const cycles = 4 / 1.3;
    expect(uniforms.uAvPhase.value).toBeCloseTo(
      (cycles % 1) * Math.PI * 2,
      5,
    );
    expect(uniforms.uAvBreath.value).toBeCloseTo(0, 2);
  });

  it("raises the arms only after a moment off the ground", () => {
    const rig = createAvatarRig();
    advanceAvatarRig(rig, 0, 1 / 60, 0, true, 0);
    expect(rig.uniforms.uAvAir.value).toBe(0);
    for (let frame = 0; frame < 40; frame++)
      advanceAvatarRig(rig, frame / 60, 1 / 60, 0, true, 0);
    expect(rig.uniforms.uAvAir.value).toBeGreaterThan(0.95);
    for (let frame = 0; frame < 60; frame++)
      advanceAvatarRig(rig, 1 + frame / 60, 1 / 60, 0, false, 0);
    expect(rig.uniforms.uAvAir.value).toBe(0);
  });

  it("leans into turns by 8 degrees at most, and not on planets", () => {
    const rig = createAvatarRig();
    let largest = 0;
    for (let frame = 0; frame < 120; frame++) {
      advanceAvatarRig(rig, frame / 60, 1 / 60, 4 / 60, false, frame * 0.2);
      largest = Math.max(largest, Math.abs(rig.uniforms.uAvLean.value));
    }
    expect(largest).toBeGreaterThan(0.1);
    expect(largest).toBeLessThanOrEqual((8 * Math.PI) / 180 + 1e-9);
    for (let frame = 0; frame < 120; frame++)
      advanceAvatarRig(rig, 2 + frame / 60, 1 / 60, 4 / 60, false, undefined);
    expect(rig.uniforms.uAvLean.value).toBe(0);
    resetAvatarRig(rig);
    expect(rig.uniforms.uAvSwing.value).toBe(0);
    expect(rig.uniforms.uAvPhase.value).toBe(0);
  });

  it("holds still under reduced motion: no swing, raised arms, blink, breath or lean", () => {
    motion.matches = true;
    const rig = createAvatarRig();
    const { uniforms } = rig;
    const seen = new Set<string>();
    for (let frame = 0; frame < 600; frame++) {
      // Walking, turning, and off the ground for whole seconds at a time.
      advanceAvatarRig(
        rig,
        frame / 60,
        1 / 60,
        4 / 60,
        frame % 120 < 60,
        frame * 0.1,
      );
      seen.add(
        [
          uniforms.uAvPhase.value,
          uniforms.uAvSwing.value,
          uniforms.uAvAir.value,
          uniforms.uAvLean.value,
          uniforms.uAvBlink.value,
          uniforms.uAvBreath.value,
        ].join(","),
      );
    }
    expect([...seen]).toEqual(["0,0,0,0,0,0"]);
  });

  it("is driven by the clock it is given, so a frozen clock freezes it", () => {
    const a = createAvatarRig();
    const b = createAvatarRig();
    for (let frame = 0; frame < 300; frame++) {
      advanceAvatarRig(a, 7.3, 0, 0, false, 0);
      advanceAvatarRig(b, 7.3, 0, 0, false, 0);
    }
    expect(a.uniforms.uAvBlink.value).toBe(b.uniforms.uAvBlink.value);
    expect(a.uniforms.uAvBreath.value).toBe(
      b.uniforms.uAvBreath.value,
    );
    const breath = a.uniforms.uAvBreath.value;
    advanceAvatarRig(a, 7.3, 0, 0, false, 0);
    expect(a.uniforms.uAvBreath.value).toBe(breath);
  });
});
