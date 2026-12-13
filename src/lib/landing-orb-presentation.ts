import { MathUtils, Vector3, type PerspectiveCamera } from "three";
import {
  globeOffsetY,
  globeScale,
  smoothTransition,
  type Vec3,
} from "./parcel-transition";
import { ORB_DAYLIGHT } from "./landing-orb-visuals";
import { worldNavigationLandingLookTarget } from "./world-navigation";

export const ORB_PLANET_RADIUS = 3;
export const ORB_LANDING_FOV = 43;
export const ORB_RING_ROTATION = [-1.18, 0, 0.24, "ZYX"] as const;
export const ORB_RING_BANDS = [
  [3.39, 3.54, "#f0d3d5", "#dfb8be", 0.74],
  [3.62, 3.94, "#c9b5da", "#a994bd", 0.64],
  [4.07, 4.34, "#ffebbd", "#f2cf92", 0.84],
  [4.43, 4.66, "#d2c4e3", "#b4a4ca", 0.6],
] as const;
const outerRing = ORB_RING_BANDS.at(-1)![1];

export function landingOrbPortraitExtent(hasRings = false) {
  return hasRings ? 4.85 : 3.65;
}

type LandingOrbLighting = {
  [Key in keyof typeof ORB_DAYLIGHT]: (typeof ORB_DAYLIGHT)[Key] extends number
    ? number
    : (typeof ORB_DAYLIGHT)[Key] extends string
      ? string
      : Vec3;
} & {
  atmosphere: number;
  environment: number;
  normalScale: number;
  roughness: number;
};

const defaultLighting: LandingOrbLighting = {
  ...ORB_DAYLIGHT,
  atmosphere: 1,
  environment: 0.85,
  normalScale: 0.78,
  roughness: 1,
};

const themeLighting: Record<string, Partial<LandingOrbLighting>> = {
  "fern-archipelago": {
    keyPosition: [-11, 12, 8],
    keyColor: "#fff0d3",
    hemisphere: 0.66,
  },
  "deep-sea-currents": {
    keyPosition: [-6, 14, 8],
    keyColor: "#ecfaff",
    ambient: 0.3,
    environment: 0.9,
    roughness: 0.9,
  },
  "ice-fractures": {
    keyPosition: [-12, 9, 6],
    keyColor: "#fff3db",
    ambient: 0.27,
    hemisphere: 0.68,
    normalScale: 0.92,
    atmosphere: 0.78,
  },
  "desert-canyons": {
    keyPosition: [-13, 8, 5],
    keyColor: "#ffe4bc",
    ambient: 0.27,
    hemisphere: 0.59,
    normalScale: 0.92,
    atmosphere: 0.8,
  },
  "molten-cracks": {
    keyPosition: [-10, 11, 6],
    keyColor: "#ffd9bb",
    ambient: 0.29,
    hemisphere: 0.54,
    atmosphere: 0.85,
  },
  "lunar-impact": {
    keyPosition: [-13, 8, 6],
    keyColor: "#fff3dc",
    ambient: 0.27,
    hemisphere: 0.62,
    normalScale: 0.9,
  },
  "neon-circuitry": {
    keyPosition: [-10, 10, 7],
    keyColor: "#ffd7b7",
    key: 2.45,
    ambient: 0.24,
    hemisphere: 0.53,
    environment: 0.74,
    atmosphere: 0.85,
    roughness: 0.84,
  },
  "candy-strata": {
    keyPosition: [-10, 12, 7],
    keyColor: "#fff4df",
    ambient: 0.32,
    hemisphere: 0.68,
    roughness: 0.88,
  },
  "ringed-gas-giant": {
    keyPosition: [-10, 10, 7],
    keyColor: "#fff1d5",
    hemisphere: 0.66,
    atmosphere: 0.88,
  },
  "crystal-geode": {
    keyPosition: [-11, 10, 6],
    keyColor: "#ffe4d3",
    ambient: 0.26,
    hemisphere: 0.62,
    normalScale: 0.9,
    atmosphere: 0.86,
    roughness: 0.83,
  },
};

export function landingOrbLighting(themeId: string): LandingOrbLighting {
  return { ...defaultLighting, ...themeLighting[themeId] };
}

/** World point on the canonical ring plane, in the same order as its mesh Euler. */
export function landingOrbRingPoint(radius: number, angle: number): Vec3 {
  const [tilt, , roll] = ORB_RING_ROTATION;
  const x = radius * Math.cos(angle);
  const y = radius * Math.sin(angle) * Math.cos(tilt);
  return [
    x * Math.cos(roll) - y * Math.sin(roll),
    x * Math.sin(roll) + y * Math.cos(roll),
    radius * Math.sin(angle) * Math.sin(tilt),
  ];
}

export function landingOrbOpeningFrame(
  width: number,
  height: number,
  hasRings = false,
) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const focalPixels =
    h / (2 * Math.tan(MathUtils.degToRad(ORB_LANDING_FOV / 2)));
  const radius = Math.min(w * 0.46, h * 0.385);
  const sphereDistance =
    ORB_PLANET_RADIUS * Math.hypot(1, focalPixels / radius);
  let distance = sphereDistance;
  if (hasRings) {
    const horizontal = w / 2 - Math.min(16, w * 0.045);
    const vertical = h * 0.41;
    const edgeA = landingOrbRingPoint(outerRing, 0);
    const edgeB = landingOrbRingPoint(outerRing, Math.PI / 2);
    // For each edge of the safe area, bound the maximum of z ± focal * x/y.
    // The sine and cosine coefficients include the near side of the ring.
    for (const [axis, halfSize] of [
      [0, horizontal],
      [1, vertical],
    ] as const) {
      const k = focalPixels / halfSize;
      distance = Math.max(
        distance,
        Math.hypot(k * edgeA[axis], edgeB[2] + k * edgeB[axis]),
        Math.hypot(k * edgeA[axis], edgeB[2] - k * edgeB[axis]),
      );
    }
  }
  return {
    distance,
    shiftY: h * 0.06,
    radius:
      (focalPixels * ORB_PLANET_RADIUS) /
      Math.sqrt(distance ** 2 - ORB_PLANET_RADIUS ** 2),
  };
}

/** Both renderers ease from the front-on art pose into the same parcel descent. */
export function applyLandingOrbCamera(
  camera: PerspectiveCamera,
  width: number,
  height: number,
  hasRings: boolean | undefined,
  progress: number,
  destination: { position: Vec3; target: Vec3 },
) {
  const opening = landingOrbOpeningFrame(width, height, hasRings);
  const ease = smoothTransition(progress, 0, 0.32);
  const openingAmount = 1 - ease;
  const original = width < 700 ? 14.5 : 10.2;
  const previous = worldNavigationLandingLookTarget(
    progress,
    destination.target,
  );
  camera.position.set(
    destination.position[0] * progress,
    MathUtils.lerp(1.8 * ease, destination.position[1], progress),
    MathUtils.lerp(
      MathUtils.lerp(opening.distance, original, ease),
      destination.position[2],
      progress,
    ),
  );
  camera.lookAt(
    previous[0],
    previous[1] - 0.35 * (1 - progress) * openingAmount,
    previous[2],
  );
  if (openingAmount > 0 && width > 0 && height > 0) {
    camera.setViewOffset(
      width,
      height,
      0,
      opening.shiftY * openingAmount,
      width,
      height,
    );
  } else if (camera.view?.enabled) {
    camera.clearViewOffset();
  }
  camera.updateMatrixWorld();
}

export function landingOrbOpacity(progress: number) {
  return 1 - smoothTransition(progress, 0.46, 0.84);
}

export function landingOrbDetailOpacity(progress: number) {
  return 1 - smoothTransition(progress, 0.24, 0.49);
}

const projectionScratch = new Vector3();

export function projectLandingOrb(
  camera: PerspectiveCamera,
  width: number,
  height: number,
  progress: number,
) {
  const radius = ORB_PLANET_RADIUS * globeScale(progress);
  const center = projectionScratch
    .set(0, globeOffsetY(progress), 0)
    .applyMatrix4(camera.matrixWorldInverse);
  const depth = -center.z;
  center.applyMatrix4(camera.projectionMatrix);
  const focalPixels = (camera.projectionMatrix.elements[5] * height) / 2;
  return {
    x: ((center.x + 1) * width) / 2,
    y: ((1 - center.y) * height) / 2,
    radius: Math.min(
      2 * Math.max(width, height),
      (focalPixels * radius) /
        Math.sqrt(Math.max(0.25, depth ** 2 - radius ** 2)),
    ),
  };
}

/** Use active frame time so returning to a tab or desktop preference cannot jump a loop. */
export class LandingOrbMotion {
  time = 0;
  private warmup = 0;
  private projectId: string | undefined;

  setProject(projectId: string) {
    if (this.projectId === projectId) return true;
    this.projectId = projectId;
    this.time = 0;
    this.warmup = 0;
    return false;
  }
  step(delta: number, visible: boolean, reduced: boolean, landing: boolean) {
    if (reduced) this.time = 0;
    if (
      !visible ||
      reduced ||
      !landing ||
      delta > 0.25 ||
      delta <= 0 ||
      !Number.isFinite(delta)
    )
      return 0;
    this.warmup += delta;
    if (this.warmup < 0.35) return 0;
    this.time += delta;
    return delta;
  }
}

export const landingOrbMotion = new LandingOrbMotion();

export function landingOrbRoll(activeSeconds: number) {
  return Math.sin(activeSeconds * 0.28) * 0.09;
}
