import * as THREE from "three";
import { sculptedOrbSurface } from "./landing-orb-art";
import type {
  OrbArt,
  OrbLandmark,
  OrbMiniatureShape,
} from "./landing-orb-art-types";
import { ORB_MODEL_FINISHES } from "./landing-orb-model-parts";
import { orbMiniatureGeometry } from "./landing-orb-miniatures";
import type { LandingOrbTheme } from "./landing-orb-themes";
import { ORB_PLANET_RADIUS } from "./landing-orb-presentation";
import type { LandingOrbTier } from "./render-budget";

const up = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3(1, 0, 0);
const forward = new THREE.Vector3(0, 0, 1);

export function landingOrbGeometry(
  theme: LandingOrbTheme,
  art: OrbArt | undefined,
  mapped: boolean,
  portrait?: THREE.Quaternion,
  tier: LandingOrbTier = "high",
) {
  const segments =
    tier === "compact" ? ([96, 64] as const) : ([128, 96] as const);
  const geometry = new THREE.SphereGeometry(ORB_PLANET_RADIUS, ...segments);
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  const colorValue = new THREE.Color();
  const direction = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    direction
      .fromBufferAttribute(position, i)
      .multiplyScalar(1 / ORB_PLANET_RADIUS);
    // Textured orbs share the sphere's native UVs. Rotate the completed mesh
    // so the opening camera still sees the authored art-board orientation.
    if (!mapped && portrait && art) direction.applyQuaternion(portrait);
    const { radius, color } = sculptedOrbSurface(
      theme,
      art,
      direction.x,
      direction.y,
      direction.z,
    );
    colorValue.setRGB(
      color[0] / 255,
      color[1] / 255,
      color[2] / 255,
      THREE.SRGBColorSpace,
    );
    colorValue.toArray(colors, i * 3);
    position.setXYZ(
      i,
      position.getX(i) * radius,
      position.getY(i) * radius,
      position.getZ(i) * radius,
    );
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  if (mapped && portrait) geometry.applyQuaternion(portrait.clone().invert());
  return geometry;
}

export { orbMiniatureGeometry as orbLandmarkGeometry };

export function compactOrbLandmark(landmark: OrbLandmark) {
  return !landmark.showcase && Math.max(...landmark.scale) < 0.095;
}

export function landingOrbLandmarkBatches(
  landmarks: readonly OrbLandmark[],
  tier: LandingOrbTier,
  fineDetailReady = true,
) {
  const batches = new Map<
    string,
    {
      key: string;
      compact: boolean;
      castShadow: boolean;
      landmarks: OrbLandmark[];
    }
  >();
  for (const landmark of landmarks) {
    const tiny = compactOrbLandmark(landmark);
    if (tiny && !fineDetailReady) continue;
    const compact =
      tiny ||
      (tier === "compact" &&
        !landmark.showcase &&
        Math.max(...landmark.scale) < 0.14);
    if (tier === "compact" && tiny && !landmark.drift) {
      const [x, y, z] = landmark.direction;
      const sample = Math.sin(x * 127.1 + y * 283.1 + z * 311.7) * 41758.5453;
      if (sample - Math.floor(sample) >= 0.5) continue;
    }
    // Contact shadows are also baked into the terrain maps for compact.
    const castShadow = tier === "high" && Boolean(landmark.castsShadow);
    const key = [
      landmark.shape,
      compact,
      Boolean(landmark.showcase),
      Boolean(landmark.light),
      Boolean(landmark.drift),
      castShadow,
    ].join(":");
    const batch = batches.get(key);
    if (batch) batch.landmarks.push(landmark);
    else batches.set(key, { key, compact, castShadow, landmarks: [landmark] });
  }
  return [...batches.values()];
}

const landmarkRoughness: Partial<Record<OrbMiniatureShape, number>> = {
  manta: 0.43,
  "pressure-dome": 0.48,
  "ice-observatory": 0.48,
  "lunar-lander": 0.5,
  "neon-core": 0.46,
  relay: 0.5,
  "ring-satellite": 0.46,
  "crystal-grotto": 0.37,
  "crystal-cluster": 0.37,
  "frost-spires": 0.37,
  "sand-monument": 0.83,
  "dune-ruin": 0.83,
  "basalt-cluster": 0.82,
};

export function orbLandmarkMaterial(
  geometry: THREE.BufferGeometry,
  landmark: OrbLandmark,
) {
  if (landmark.light) {
    return new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: Boolean(landmark.drift),
    });
  }
  const matte = new THREE.MeshStandardMaterial({
    roughness: landmarkRoughness[landmark.shape] ?? 0.72,
    vertexColors: true,
  });
  if (!geometry.groups.length) return matte;
  return ORB_MODEL_FINISHES.map((finish) => {
    if (finish === "matte") return matte;
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: finish === "glaze" ? 0.25 : 0.41,
      metalness: finish === "metal" ? 0.32 : 0.02,
    });
  });
}

export function orbLandmarkMatrix(
  landmark: OrbLandmark,
  theme: LandingOrbTheme,
  art: OrbArt,
  inverse?: THREE.Quaternion,
) {
  const { direction, lift, scale, turn, tilt = 0 } = landmark;
  const normal = new THREE.Vector3(...direction).normalize();
  const position = normal
    .clone()
    .multiplyScalar(
      3 * (sculptedOrbSurface(theme, art, ...direction).radius + lift),
    );
  const worldScale = new THREE.Vector3(...scale).multiplyScalar(3);
  const rotation = new THREE.Quaternion().setFromUnitVectors(up, normal);
  if (landmark.castsShadow && lift < 0) {
    // Follow the slope at the size of the base, damping terrain detail that
    // would otherwise tip a small building around on one rock.
    const span = Math.max(0.035, Math.min(scale[0], scale[2]) * 0.45);
    const tangentX = right.clone().applyQuaternion(rotation);
    const tangentZ = forward.clone().applyQuaternion(rotation);
    const sample = (tangent: THREE.Vector3, distance: number) => {
      const sampleDirection = normal
        .clone()
        .addScaledVector(tangent, distance)
        .normalize();
      return sculptedOrbSurface(theme, art, ...sampleDirection.toArray())
        .radius;
    };
    const slope = tangentX
      .multiplyScalar(
        (sample(tangentX, -span) - sample(tangentX, span)) / (2 * span),
      )
      .addScaledVector(
        tangentZ,
        (sample(tangentZ, -span) - sample(tangentZ, span)) / (2 * span),
      )
      .clampLength(0, 0.14);
    const surfaceUp = normal.clone().add(slope).normalize();
    rotation.premultiply(
      new THREE.Quaternion().setFromUnitVectors(normal, surfaceUp),
    );
  }
  rotation.multiply(new THREE.Quaternion().setFromAxisAngle(up, turn));
  if (tilt)
    rotation.multiply(new THREE.Quaternion().setFromAxisAngle(right, tilt));
  if (inverse) {
    // Move the authored tangent frame into the spinning globe's local space.
    position.applyQuaternion(inverse);
    rotation.premultiply(inverse);
  }
  return new THREE.Matrix4().compose(position, rotation, worldScale);
}
