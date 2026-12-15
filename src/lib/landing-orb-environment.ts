import * as THREE from "three";
import type { OrbCloudLayer, OrbTerrain } from "./landing-orb-art-types";
import { orbDomainWarp, orbFbm, orbNoise } from "./landing-orb-noise";
import type { LandingOrbTheme } from "./landing-orb-themes";
import { landingOrbLighting, ORB_RING_BANDS } from "./landing-orb-presentation";
import { ORB_DAYLIGHT } from "./landing-orb-visuals";

export const ORB_SUN_DIRECTION = new THREE.Vector3(
  ...ORB_DAYLIGHT.keyPosition,
).normalize();

export const ORB_ATMOSPHERE_VERTEX_SHADER = `
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vWorldNormal;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * mvPosition;
}
`;

export const ORB_ATMOSPHERE_FRAGMENT_SHADER = `
uniform vec3 glowColor;
uniform vec3 sunColor;
uniform vec3 sunDirection;
uniform float visibility;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vWorldNormal;
void main() {
  float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
  float rim = pow(1.0 - ndotv, 2.7);
  float ndotl = dot(normalize(vWorldNormal), normalize(sunDirection));
  float dayMask = smoothstep(-0.35, 0.7, ndotl);
  float terminator = exp(-pow((ndotl - 0.06) / 0.34, 2.0));
  vec3 tint = mix(glowColor, mix(glowColor, sunColor, 0.42), terminator * 0.65);
  float alpha = rim * (0.14 + 0.56 * dayMask) * visibility;
  gl_FragColor = vec4(tint, alpha);
}
`;

export const ORB_RING_VERTEX_SHADER = `
varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ORB_RING_FRAGMENT_SHADER = `
uniform vec3 innerColor;
uniform vec3 outerColor;
uniform float innerRadius;
uniform float outerRadius;
uniform float baseOpacity;
uniform float visibility;
uniform vec3 sunDirection;
uniform vec3 planetCenter;
uniform float planetRadius;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
void main() {
  float r = length(vLocalPos.xy);
  float u = clamp((r - innerRadius) / max(0.0001, outerRadius - innerRadius), 0.0, 1.0);
  float edgeFade = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.92, 1.0, u));
  float fineBands = 0.78 + 0.22 * sin(r * 46.0) * cos(r * 19.0 + 0.7);
  float microDust = 0.88 + 0.12 * sin(r * 118.0);
  vec3 col = mix(innerColor, outerColor, u) * (0.9 + 0.14 * fineBands);

  // Analytic shadow cast by the planet sphere onto the ring plane
  vec3 rel = vWorldPos - planetCenter;
  vec3 sun = normalize(sunDirection);
  float proj = dot(rel, sun);
  float shadow = 1.0;
  if (proj < 0.0) {
    float distSq = dot(rel, rel) - proj * proj;
    float dist = sqrt(max(0.0, distSq));
    shadow = smoothstep(planetRadius * 0.94, planetRadius * 1.08, dist);
  }
  vec3 lit = col * (0.24 + 0.76 * shadow);
  float alpha = baseOpacity * edgeFade * fineBands * microDust * visibility;
  gl_FragColor = vec4(lit, alpha);
}
`;

/** Project the same ring bands onto the surface along the scene's key. */
export function createOrbRingShadow() {
  const worldToRing = { value: new THREE.Matrix4() };
  const sunlight = { value: new THREE.Vector3() };
  const visibility = { value: 0 };
  const bands = ORB_RING_BANDS.map(
    ([inner, outer, , , opacity]) =>
      `coverage += ${opacity.toFixed(3)} *
        smoothstep(${(inner - 0.025).toFixed(3)}, ${(inner + 0.025).toFixed(3)}, r) *
        (1.0 - smoothstep(${(outer - 0.025).toFixed(3)}, ${(outer + 0.025).toFixed(3)}, r));`,
  ).join("\n");
  return {
    apply(material: THREE.MeshStandardMaterial) {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, {
          uOrbWorldToRing: worldToRing,
          uOrbRingSunlight: sunlight,
          uOrbRingShadowVisibility: visibility,
        });
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nvarying vec3 vOrbSurfaceWorld;",
          )
          .replace(
            "#include <worldpos_vertex>",
            "#include <worldpos_vertex>\nvOrbSurfaceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
            uniform mat4 uOrbWorldToRing;
            uniform vec3 uOrbRingSunlight;
            uniform float uOrbRingShadowVisibility;
            varying vec3 vOrbSurfaceWorld;
            float orbRingShadow() {
              vec3 origin = (uOrbWorldToRing * vec4(vOrbSurfaceWorld, 1.0)).xyz;
              vec3 ray = (uOrbWorldToRing * vec4(uOrbRingSunlight, 0.0)).xyz;
              if (abs(ray.z) < 0.001) return 1.0;
              float t = -origin.z / ray.z;
              if (t <= 0.0) return 1.0;
              float r = length((origin + t * ray).xy);
              float coverage = 0.0;
              ${bands}
              return 1.0 - 0.57 * coverage * uOrbRingShadowVisibility;
            }
          `,
          )
          .replace(
            "#include <lights_fragment_end>",
            `#include <lights_fragment_end>
            float ringShadow = orbRingShadow();
            reflectedLight.directDiffuse *= ringShadow;
            reflectedLight.directSpecular *= ringShadow;
          `,
          );
      };
      material.customProgramCacheKey = () => "orbsie-orb-ring-shadow-v1";
    },
    update(
      matrixWorld: THREE.Matrix4,
      sunDirection: THREE.Vector3,
      strength: number,
    ) {
      worldToRing.value.copy(matrixWorld).invert();
      sunlight.value.copy(sunDirection);
      visibility.value = strength;
    },
  };
}

/** A single small moving highlight on a section of the authored terrain. */
export function createOrbSurfaceAccent(
  from: readonly [number, number],
  to: readonly [number, number],
  width: number,
  color: string,
  speed: number,
  portrait: THREE.Quaternion,
) {
  const curve = { value: new THREE.Vector2(...from) };
  const end = { value: new THREE.Vector2(...to) };
  const artFrame = {
    value: new THREE.Matrix4().makeRotationFromQuaternion(portrait),
  };
  const tint = { value: new THREE.Color(color) };
  const time = { value: 0 };
  const arcWidth = { value: width };

  return {
    apply(material: THREE.MeshStandardMaterial) {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, {
          uOrbAccentArtFrame: artFrame,
          uOrbAccentColor: tint,
          uOrbAccentFrom: curve,
          uOrbAccentTo: end,
          uOrbAccentTime: time,
          uOrbAccentWidth: arcWidth,
        });
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            `#include <common>
            varying vec3 vOrbAccentPosition;
            uniform mat4 uOrbAccentArtFrame;
          `,
          )
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            vOrbAccentPosition = mat3(uOrbAccentArtFrame) * normalize(position);
          `,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
            varying vec3 vOrbAccentPosition;
            uniform vec3 uOrbAccentColor;
            uniform vec2 uOrbAccentFrom;
            uniform vec2 uOrbAccentTo;
            uniform float uOrbAccentTime;
            uniform float uOrbAccentWidth;
          `,
          )
          .replace(
            "#include <emissivemap_fragment>",
            `#include <emissivemap_fragment>
            float phase = fract(uOrbAccentTime);
            vec2 origin = mix(uOrbAccentFrom, uOrbAccentTo, phase);
            vec2 direction = normalize(uOrbAccentTo - uOrbAccentFrom);
            vec2 delta = vOrbAccentPosition.xy - origin;
            vec2 offset = vec2(dot(delta, direction) * 0.25,
              dot(delta, vec2(-direction.y, direction.x))) / uOrbAccentWidth;
            float envelope = sin(3.14159265 * phase);
            float sheen = exp(-dot(offset, offset)) * envelope * envelope;
            totalEmissiveRadiance += uOrbAccentColor * sheen *
              smoothstep(0.2, 0.45, vOrbAccentPosition.z) * 0.19;
          `,
          );
      };
      material.customProgramCacheKey = () => "orbsie-orb-surface-accent-v1";
    },
    update(activeSeconds: number) {
      time.value = activeSeconds * speed;
    },
  };
}

/** Build a lightweight procedural PMREM environment map matched to a theme's sky and key sun. */
export function createOrbEnvironmentTexture(
  gl: THREE.WebGLRenderer,
  art: OrbTerrain | undefined,
  theme: LandingOrbTheme,
): { texture: THREE.Texture; dispose: () => void } | undefined {
  if (typeof document === "undefined") return undefined;
  const width = 256;
  const height = 128;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;

  const [skyTop, skyMid, skyHorizon] = art?.sky ?? [
    theme.skyTop,
    theme.skyMiddle,
    theme.skyBottom,
  ];
  const groundFill = art?.fill ?? theme.skyBottom;

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0.0, skyTop);
  grad.addColorStop(0.36, skyMid);
  grad.addColorStop(0.5, skyHorizon);
  grad.addColorStop(0.62, groundFill);
  grad.addColorStop(1.0, groundFill);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Match the reflection lobe to the orb's directional key.
  const sun = new THREE.Vector3(
    ...landingOrbLighting(theme.id).keyPosition,
  ).normalize();
  const sunPhi = Math.atan2(sun.z, -sun.x);
  const sunU = (((sunPhi / (2 * Math.PI)) % 1) + 1) % 1;
  const sunV = Math.acos(THREE.MathUtils.clamp(sun.y, -1, 1)) / Math.PI;
  const sx = sunU * width;
  const sy = sunV * height;

  for (const offset of [-width, 0, width]) {
    const halo = ctx.createRadialGradient(
      sx + offset,
      sy,
      2,
      sx + offset,
      sy,
      height * 0.42,
    );
    halo.addColorStop(0, "rgba(255, 250, 232, 0.95)");
    halo.addColorStop(0.18, "rgba(255, 240, 206, 0.55)");
    halo.addColorStop(0.55, "rgba(255, 236, 200, 0.14)");
    halo.addColorStop(1, "rgba(255, 236, 200, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
  }

  // Subtle cool-sky rim bounce on opposite azimuth for sculptural fill
  const fillX = ((sunU + 0.5) % 1) * width;
  const fillY = height * 0.42;
  const bounce = ctx.createRadialGradient(
    fillX,
    fillY,
    4,
    fillX,
    fillY,
    height * 0.45,
  );
  bounce.addColorStop(0, "rgba(220, 242, 255, 0.35)");
  bounce.addColorStop(1, "rgba(220, 242, 255, 0)");
  ctx.fillStyle = bounce;
  ctx.fillRect(0, 0, width, height);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(gl);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();

  return {
    texture: target.texture,
    dispose: () => target.dispose(),
  };
}

// One PMREM generator per renderer for the workspace sky. Disposing it after
// each map deleted its equirect-to-cube-UV and GGX programs, so the descent
// and every later sky change linked them again on the main thread.
const workspacePmremGenerators = new WeakMap<
  THREE.WebGLRenderer,
  THREE.PMREMGenerator
>();

function workspacePmremGenerator(gl: THREE.WebGLRenderer) {
  let generator = workspacePmremGenerators.get(gl);
  if (!generator) {
    generator = new THREE.PMREMGenerator(gl);
    generator.compileEquirectangularShader();
    workspacePmremGenerators.set(gl, generator);
  }
  return generator;
}

/**
 * Link the workspace sky's PMREM programs ahead of the descent by building
 * and discarding one map; later maps reuse the same generator and programs.
 */
export function warmWorkspaceEnvironment(gl: THREE.WebGLRenderer) {
  createWorkspaceEnvironmentTexture(
    gl,
    "#cfe3ee",
    "#8da36f",
    "#fff3dc",
  )?.dispose();
}

/** Build a lightweight sky-matched PMREM environment map for the editing workspace. */
export function createWorkspaceEnvironmentTexture(
  gl: THREE.WebGLRenderer,
  skyHex: string,
  groundHex: string,
  keyHex: string,
  horizonHex?: string,
): { texture: THREE.Texture; dispose: () => void } | undefined {
  if (typeof document === "undefined") return undefined;
  const width = 256;
  const height = 128;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;

  const sky = new THREE.Color(skyHex);
  const ground = new THREE.Color(groundHex);
  const horizon = horizonHex
    ? new THREE.Color(horizonHex)
    : sky.clone().lerp(new THREE.Color("#ffffff"), 0.28);
  const key = new THREE.Color(keyHex);
  const zenith = sky.clone().multiplyScalar(0.86);
  const nadir = ground.clone().multiplyScalar(0.72);

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0.0, `#${zenith.getHexString()}`);
  grad.addColorStop(0.38, `#${sky.getHexString()}`);
  grad.addColorStop(0.5, `#${horizon.getHexString()}`);
  grad.addColorStop(0.6, `#${ground.getHexString()}`);
  grad.addColorStop(1.0, `#${nadir.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const sun = ORB_SUN_DIRECTION;
  const sunPhi = Math.atan2(sun.z, -sun.x);
  const sunU = (((sunPhi / (2 * Math.PI)) % 1) + 1) % 1;
  const sunV = Math.acos(THREE.MathUtils.clamp(sun.y, -1, 1)) / Math.PI;
  const sx = sunU * width;
  const sy = sunV * height;
  const kr = Math.round(key.r * 255);
  const kg = Math.round(key.g * 255);
  const kb = Math.round(key.b * 255);

  for (const offset of [-width, 0, width]) {
    const halo = ctx.createRadialGradient(
      sx + offset,
      sy,
      2,
      sx + offset,
      sy,
      height * 0.44,
    );
    halo.addColorStop(0, `rgba(${kr}, ${kg}, ${kb}, 0.92)`);
    halo.addColorStop(0.22, `rgba(${kr}, ${kg}, ${kb}, 0.45)`);
    halo.addColorStop(0.6, `rgba(${kr}, ${kg}, ${kb}, 0.1)`);
    halo.addColorStop(1, `rgba(${kr}, ${kg}, ${kb}, 0)`);
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
  }

  const fillX = ((sunU + 0.5) % 1) * width;
  const fillY = height * 0.4;
  const bounce = ctx.createRadialGradient(
    fillX,
    fillY,
    4,
    fillX,
    fillY,
    height * 0.48,
  );
  bounce.addColorStop(0, "rgba(224, 240, 255, 0.3)");
  bounce.addColorStop(1, "rgba(224, 240, 255, 0)");
  ctx.fillStyle = bounce;
  ctx.fillRect(0, 0, width, height);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.needsUpdate = true;

  const target = workspacePmremGenerator(gl).fromEquirectangular(equirect);
  equirect.dispose();

  return {
    texture: target.texture,
    dispose: () => target.dispose(),
  };
}

/** Generate a seamless equirectangular translucent cloud/mist/ember texture in 3D sphere space. */
export function createOrbCloudTexture(
  theme: LandingOrbTheme,
  clouds: OrbCloudLayer,
): THREE.CanvasTexture | undefined {
  if (typeof document === "undefined") return undefined;
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;

  const image = ctx.createImageData(width, height);
  const color = new THREE.Color(clouds.color);
  const r = Math.round(color.r * 255);
  const g = Math.round(color.g * 255);
  const b = Math.round(color.b * 255);

  for (let row = 0; row < height; row++) {
    const theta = (Math.PI * (row + 0.5)) / height;
    const sinT = Math.sin(theta);
    const y = Math.cos(theta);
    for (let col = 0; col < width; col++) {
      const phi = (2 * Math.PI * (col + 0.5)) / width;
      const x = -Math.cos(phi) * sinT;
      const z = Math.sin(phi) * sinT;

      let density = 0;
      if (clouds.style === "wisps") {
        const [wx, wy, wz] = orbDomainWarp(
          x * 1.15,
          y * 1.55,
          z * 1.15,
          3.4,
          0.26,
          theme.seed + 311,
        );
        const n = orbFbm(wx, wy, wz, 5.2, theme.seed + 353, 3);
        density = THREE.MathUtils.smoothstep(n, 0.52, 0.78);
      } else if (clouds.style === "bands") {
        const [wx, wy, wz] = orbDomainWarp(
          x * 0.7,
          y * 2.1,
          z * 0.7,
          3.2,
          0.2,
          theme.seed + 373,
        );
        const band = orbFbm(wx * 0.65, wy * 2.4, wz * 0.65, 4.6, theme.seed + 389, 3);
        density = THREE.MathUtils.smoothstep(band, 0.48, 0.76);
      } else if (clouds.style === "mist") {
        const [wx, wy, wz] = orbDomainWarp(x, y, z, 2.8, 0.22, theme.seed + 401);
        const n = orbFbm(wx, wy, wz, 4.2, theme.seed + 419, 3);
        density = THREE.MathUtils.smoothstep(n, 0.5, 0.82) * 0.85;
      } else {
        // embers / volcanic ash haze
        const [wx, wy, wz] = orbDomainWarp(x, y, z, 4.5, 0.25, theme.seed + 431);
        const plume = orbFbm(wx, wy, wz, 6.0, theme.seed + 443, 3);
        const sparks = orbNoise(x, y, z, 44, theme.seed + 457);
        density =
          THREE.MathUtils.smoothstep(plume, 0.56, 0.82) * 0.7 +
          THREE.MathUtils.smoothstep(sparks, 0.86, 0.96) * 0.8;
      }

      const idx = (row * width + col) * 4;
      image.data[idx] = r;
      image.data[idx + 1] = g;
      image.data[idx + 2] = b;
      image.data[idx + 3] = Math.round(Math.min(1, density) * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
