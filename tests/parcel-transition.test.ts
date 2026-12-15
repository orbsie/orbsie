import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { landingOrbArt, sculptedOrbSurface } from "../src/lib/landing-orb-art";
import {
  applyLandingOrbCamera,
  landingOrbOpacity,
  ORB_PLANET_RADIUS,
  projectLandingOrb,
} from "../src/lib/landing-orb-presentation";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";
import {
  createParcelArrival,
  createParcelTransition,
  easeParcelWorldRadius,
  PARCEL_ARRIVAL_FROM,
  PARCEL_ARRIVAL_SECONDS,
  PARCEL_FOOTPRINT_RADIANS,
  PARCEL_PLANET_RADIUS,
  parcelBeaconHandoff,
  parcelBeaconIntensity,
  parcelDescentPose,
  parcelFootprint,
  parcelFrame,
  parcelSurfaceProfile,
  parcelSurfaceRadius,
  parcelWorldRadius,
  stepParcelTransition,
  type ParcelDescentPose,
} from "../src/lib/parcel-transition";

const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, index) => sum + value * b[index], 0);
const length = (value: readonly number[]) => Math.hypot(...value);
const cross = (a: readonly number[], b: readonly number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

describe("parcel transition", () => {
  it("maps a project to a deterministic orthonormal tangent frame", () => {
    const first = parcelFrame("project-a");
    const second = parcelFrame("project-a");
    expect(second).toEqual(first);
    expect(parcelFrame("project-b").normal).not.toEqual(first.normal);
    for (const axis of [first.normal, first.east, first.north])
      expect(length(axis)).toBeCloseTo(1, 8);
    expect(dot(first.normal, first.east)).toBeCloseTo(0, 8);
    expect(dot(first.normal, first.north)).toBeCloseTo(0, 8);
    expect(dot(first.east, first.north)).toBeCloseTo(0, 8);
    const tangentNormal = cross(first.east, first.north);
    tangentNormal.forEach((value, index) =>
      expect(value).toBeCloseTo(first.normal[index], 8),
    );
  });

  it("eases the parcel into the flat workspace", () => {
    let state = createParcelTransition();
    let previous = state.progress;
    for (let i = 0; i < 228; i++) {
      state = stepParcelTransition(state, 1, 1 / 60);
      expect(state.progress).toBeGreaterThanOrEqual(previous);
      previous = state.progress;
    }
    expect(state.progress).toBe(1);
    expect(state.settled).toBe(true);
  });

  it("completes immediately when reduced motion is requested", () => {
    const state = stepParcelTransition(
      createParcelTransition(),
      1,
      1 / 60,
      true,
    );
    expect(state.progress).toBe(1);
    expect(state.settled).toBe(true);
  });

  it("plays a short arrival from the end of the descent", () => {
    let state = createParcelArrival();
    expect(state.progress).toBe(PARCEL_ARRIVAL_FROM);
    expect(state.settled).toBe(false);
    const frames = Math.ceil(PARCEL_ARRIVAL_SECONDS * 60);
    for (let i = 0; i < frames - 1; i++)
      state = stepParcelTransition(state, 1, 1 / 60);
    expect(state.progress).toBeGreaterThan(0.99);
    expect(state.progress).toBeLessThan(1);
    state = stepParcelTransition(state, 1, 1 / 60);
    expect(state.progress).toBe(1);
    expect(state.settled).toBe(true);
    // Leaving mid-arrival climbs back at the full descent pace.
    let back = stepParcelTransition(createParcelArrival(), 1, 0.2);
    back = stepParcelTransition(back, 0, 1 / 60);
    expect(back.duration).toBeGreaterThan(PARCEL_ARRIVAL_SECONDS);
    expect(
      stepParcelTransition(createParcelArrival(), 1, 1 / 60, true).progress,
    ).toBe(1);
  });

  it("coordinates the camera settle and composer arrival windows", () => {
    let state = createParcelTransition();
    for (let i = 0; i < 51; i++) state = stepParcelTransition(state, 1, 1 / 60);
    expect(state.uiProgress).toBeCloseTo(1, 5);
    expect(state.progress).toBeLessThan(1);
    expect(state.settled).toBe(false);
    for (let i = 0; i < 177; i++)
      state = stepParcelTransition(state, 1, 1 / 60);
    expect(state.progress).toBe(1);
    expect(state.settled).toBe(true);
  });

  it("finishes the descent using elapsed time when frames are slow", () => {
    let state = createParcelTransition();
    for (let frame = 0; frame < 3; frame++)
      state = stepParcelTransition(state, 1, 0.4);
    expect(state.uiProgress).toBe(1);
    expect(state.settled).toBe(false);
    for (let frame = 3; frame < 10; frame++)
      state = stepParcelTransition(state, 1, 0.4);
    expect(state.progress).toBe(1);
    expect(state.settled).toBe(true);
  });

  it("reverses without carrying stale completion state", () => {
    let state = createParcelTransition(1);
    for (let i = 0; i < 51; i++) state = stepParcelTransition(state, 0, 1 / 60);
    expect(state.uiProgress).toBeCloseTo(0, 5);
    expect(state.progress).toBeGreaterThan(0);
    expect(state.settled).toBe(false);
    for (let i = 0; i < 177; i++)
      state = stepParcelTransition(state, 0, 1 / 60);
    expect(state.progress).toBe(0);
    expect(state.settled).toBe(true);
  });
});

const ROLLS = [-0.09, 0, 0.09];
// The lowest and highest parcel relief of the shipped themes, and a sphere.
const SURFACES = [0.94, 1, 1.047];
const steps = Array.from({ length: 101 }, (_, index) => index / 100);
const sub = (a: readonly number[], b: readonly number[]) =>
  a.map((value, index) => value - b[index]);
const quaternion = (pose: ParcelDescentPose["islandQuaternion"]) =>
  new THREE.Quaternion(...pose);

describe("parcel descent pose", () => {
  it("keeps the parcel on or above the globe surface while the globe shows", () => {
    for (const roll of ROLLS)
      for (const surface of SURFACES)
        for (const progress of steps) {
          const pose = parcelDescentPose(progress, roll, surface);
          if (landingOrbOpacity(progress) <= 0.05) continue;
          const reach = length(sub(pose.islandPosition, pose.planetCenter));
          expect(reach).toBeGreaterThanOrEqual(
            pose.planetRadius * surface - 1e-9,
          );
          // The parcel rests on the surface instead of hovering in space.
          expect(reach).toBeLessThanOrEqual(pose.planetRadius * surface + 1e-9);
        }
  });

  it("flattens the parcel with a pure tilt and never a yaw", () => {
    for (const roll of ROLLS)
      for (const progress of steps) {
        const pose = parcelDescentPose(progress, roll, 1.02);
        const rotation = quaternion(pose.islandQuaternion);
        const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(rotation);
        const yaw = Math.atan2(forward.x, Math.hypot(forward.y, forward.z));
        expect(Math.abs(yaw)).toBeLessThan(1e-6);
        const east = new THREE.Vector3(1, 0, 0).applyQuaternion(rotation);
        expect(east.distanceTo(new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-9);
        // The island's up axis is the surface normal under it.
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
        expect(
          up.distanceTo(new THREE.Vector3(...pose.parcelNormal)),
        ).toBeLessThan(1e-9);
      }
  });

  it("holds the landing pose through the opening, then turns the parcel to the top", () => {
    for (const roll of ROLLS) {
      const opening = parcelDescentPose(0.1, roll);
      expect(opening.parcelNormal).toEqual([0, 0, 1]);
      const landing = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        roll,
      );
      expect(
        quaternion(opening.planetQuaternion).angleTo(landing),
      ).toBeLessThan(1e-9);
      const turned = parcelDescentPose(0.55, roll);
      expect(turned.parcelNormal[1]).toBeCloseTo(1, 12);
      // The idle roll is unwound, so every globe lands north-up.
      const top = new THREE.Vector3(0, 0, 1).applyQuaternion(
        quaternion(turned.planetQuaternion),
      );
      expect(top.distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-9);
      const north = new THREE.Vector3(0, 1, 0).applyQuaternion(
        quaternion(turned.planetQuaternion),
      );
      expect(north.distanceTo(new THREE.Vector3(0, 0, -1))).toBeLessThan(1e-9);
    }
  });

  it("ends exactly in the flat workspace frame", () => {
    for (const roll of ROLLS)
      for (const surface of SURFACES) {
        const pose = parcelDescentPose(1, roll, surface);
        pose.islandPosition.forEach((value) =>
          expect(Math.abs(value)).toBeLessThan(1e-12),
        );
        expect(pose.islandQuaternion).toEqual([0, 0, 0, 1]);
        expect(pose.islandScale).toBe(1);
        expect(pose.beacon).toBe(0);
      }
  });

  it("moves continuously with no jump between neighbouring frames", () => {
    for (const roll of ROLLS)
      for (const surface of SURFACES) {
        let previous = parcelDescentPose(0, roll, surface);
        for (let index = 1; index <= 1000; index++) {
          const pose = parcelDescentPose(index / 1000, roll, surface);
          expect(
            length(sub(pose.islandPosition, previous.islandPosition)),
          ).toBeLessThan(0.08);
          expect(
            Math.abs(Math.log(pose.islandScale / previous.islandScale)),
          ).toBeLessThan(0.02);
          expect(
            quaternion(pose.planetQuaternion).angleTo(
              quaternion(previous.planetQuaternion),
            ),
          ).toBeLessThan(0.01);
          if (landingOrbOpacity(index / 1000) > 0.05)
            expect(
              Math.abs(Math.log(pose.planetRadius / previous.planetRadius)),
            ).toBeLessThan(0.02);
          previous = pose;
        }
      }
  });

  it("keeps the parcel in view without rolling the horizon", () => {
    const destination = {
      position: [0, 12, 20.78] as const,
      target: [0, 0, 0] as const,
    };
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ])
      for (const roll of ROLLS) {
        const camera = new THREE.PerspectiveCamera(
          43,
          width / height,
          0.1,
          250,
        );
        for (const progress of steps) {
          const pose = parcelDescentPose(progress, roll, 1);
          applyLandingOrbCamera(
            camera,
            width,
            height,
            false,
            progress,
            destination,
            pose.islandPosition,
          );
          const parcel = new THREE.Vector3(...pose.islandPosition).project(
            camera,
          );
          expect(Math.abs(parcel.x)).toBeLessThan(0.6);
          expect(Math.abs(parcel.y)).toBeLessThan(0.6);
          expect(parcel.z).toBeLessThan(1);
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
            camera.quaternion,
          );
          expect(Math.abs(right.y)).toBeLessThan(1e-9);
          // The parcel is never seen edge-on: at least 25 degrees above its
          // own horizon, against the destination's 30.
          const view = camera.position
            .clone()
            .sub(new THREE.Vector3(...pose.islandPosition))
            .normalize();
          expect(
            view.dot(new THREE.Vector3(...pose.parcelNormal)),
          ).toBeGreaterThan(Math.sin((25 * Math.PI) / 180));
        }
      }
  });

  it("moves the camera continuously through the lens-shift release", () => {
    const destinations = [
      { position: [0, 12, 20.78] as const, target: [0, 0, 0] as const },
      { position: [6.2, 5.3, 7.9] as const, target: [0.2, 0.1, 1.6] as const },
      { position: [-14, 9, -3] as const, target: [1, 0, 2] as const },
    ];
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ])
      for (const destination of destinations) {
        const camera = new THREE.PerspectiveCamera(
          43,
          width / height,
          0.1,
          250,
        );
        const frame = (progress: number) => {
          const pose = parcelDescentPose(progress, 0.09, 1.03);
          applyLandingOrbCamera(
            camera,
            width,
            height,
            true,
            progress,
            destination,
            pose.islandPosition,
          );
          return {
            matrices: camera.matrixWorld
              .toArray()
              .concat(camera.projectionMatrix.toArray()),
            direction: camera.getWorldDirection(new THREE.Vector3()),
          };
        };
        frame(0.1);
        expect(camera.view?.enabled).toBe(true);
        const released = frame(0.32);
        expect(camera.view?.enabled).toBe(false);
        for (const nearby of [0.319999, 0.320001]) {
          const { matrices } = frame(nearby);
          expect(
            Math.max(
              ...matrices.map((value, index) =>
                Math.abs(value - released.matrices[index]),
              ),
            ),
          ).toBeLessThan(1e-4);
        }
        // The turn rate never jumps between neighbouring frames.
        let previous = frame(0).direction;
        let previousTurn: number | undefined;
        for (let index = 1; index <= 1000; index++) {
          const { direction } = frame(index / 1000);
          const turn = direction.angleTo(previous);
          expect(turn).toBeLessThan(0.01);
          if (previousTurn !== undefined)
            expect(Math.abs(turn - previousTurn)).toBeLessThan(5e-4);
          previous = direction;
          previousTurn = turn;
        }
      }
  });

  it("frames the opening and the destination exactly as before", () => {
    const destination = {
      position: [0, 12, 20.78] as const,
      target: [0, 0, 0] as const,
    };
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ])
      for (const rings of [false, true]) {
        const plain = new THREE.PerspectiveCamera(43, width / height, 0.1, 250);
        const parcel = plain.clone();
        for (const progress of [0, 1]) {
          applyLandingOrbCamera(
            plain,
            width,
            height,
            rings,
            progress,
            destination,
          );
          applyLandingOrbCamera(
            parcel,
            width,
            height,
            rings,
            progress,
            destination,
            parcelDescentPose(progress, 0.05, 1.03).islandPosition,
          );
          parcel.matrixWorld.elements.forEach((value, index) =>
            expect(value).toBeCloseTo(plain.matrixWorld.elements[index], 9),
          );
          parcel.projectionMatrix.elements.forEach((value, index) =>
            expect(value).toBeCloseTo(
              plain.projectionMatrix.elements[index],
              9,
            ),
          );
        }
      }
  });

  it("lights a beacon on submit and hands the parcel to the first seed", () => {
    expect(parcelBeaconIntensity(0)).toBe(0);
    expect(parcelBeaconIntensity(0.03)).toBe(1);
    expect(parcelBeaconIntensity(0.52)).toBe(0);
    let handoff = 0;
    for (let frame = 0; frame < 10; frame++)
      handoff = parcelBeaconHandoff(handoff, false, 1 / 60);
    expect(handoff).toBe(0);
    handoff = parcelBeaconHandoff(handoff, true, 0.2);
    expect(handoff).toBeGreaterThan(0);
    expect(handoff).toBeLessThan(1);
    handoff = parcelBeaconHandoff(handoff, true, 0.3);
    expect(handoff).toBe(1);
    expect(parcelBeaconHandoff(0, true, 1 / 60, true)).toBe(1);
    expect(parcelBeaconHandoff(0.5, true, Number.NaN)).toBe(0.5);
  });

  it("rests seeds on the highest relief of the parcel footprint", () => {
    expect(parcelSurfaceRadius(parcelSurfaceProfile(() => 1))).toBe(1);
    expect(parcelSurfaceRadius(parcelSurfaceProfile(() => Number.NaN))).toBe(1);
    const ramp = parcelSurfaceProfile((x) => 1 + 0.05 * Math.max(0, x));
    expect(parcelSurfaceRadius(ramp)).toBeCloseTo(1 + 0.05 * Math.sin(0.18), 9);
    // A small world rests on the same relief; a wide world's flat sheet also
    // clears a ridge beyond the resting footprint.
    const ridge = parcelSurfaceProfile((x, y, z) =>
      Math.acos(Math.min(1, z)) > 0.19 ? 1.1 : 1,
    );
    expect(parcelSurfaceRadius(ridge)).toBe(1);
    expect(parcelSurfaceRadius(ridge, 6.5)).toBe(1);
    expect(parcelSurfaceRadius(ridge, 60)).toBeCloseTo(1.1 * Math.cos(0.21), 9);
    expect(PARCEL_PLANET_RADIUS).toBe(ORB_PLANET_RADIUS);
  });

  it("keeps every shipped globe's relief under a world's flat parcel", () => {
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme);
      const sample = (x: number, y: number, z: number) =>
        sculptedOrbSurface(theme, art, x, y, z).radius;
      const profile = parcelSurfaceProfile(sample);
      for (const worldRadius of [0, 6.5, 14, 30, 60, 200]) {
        const surface = parcelSurfaceRadius(profile, worldRadius);
        // The sheet reaches past the nominal arc where the relief is low.
        const arc = parcelFootprint(worldRadius) / 0.94;
        for (let angle = 0; angle <= arc + 1e-9; angle += 0.005)
          for (let step = 0; step < 72; step++) {
            const around = (step / 72) * Math.PI * 2;
            const relief = sample(
              Math.sin(angle) * Math.cos(around),
              Math.sin(angle) * Math.sin(around),
              Math.cos(angle),
            );
            // The flat sheet resting at `surface` stands surface/cos(angle)
            // from the centre there; the relief stays beneath it, to within
            // the profile's ring sampling.
            expect(relief * Math.cos(angle)).toBeLessThanOrEqual(
              surface + 0.002,
            );
          }
      }
    }
  });

  it("fits a wide world onto the parcel instead of overhanging the globe", () => {
    expect(parcelWorldRadius([])).toBe(0);
    expect(
      parcelWorldRadius([
        undefined,
        { min: [-3, 0, -4], max: [1, 9, 2] },
        { min: [40, 0, -1], max: [44, 2, 3] },
        { min: [Number.NaN, 0, 0], max: [1, 1, 1] },
      ]),
    ).toBeCloseTo(Math.hypot(44, 3), 12);
    expect(parcelFootprint(6.5)).toBeLessThan(PARCEL_FOOTPRINT_RADIANS);
    expect(parcelFootprint(60)).toBeCloseTo(PARCEL_FOOTPRINT_RADIANS, 12);
    // The farthest rim of a flat sheet over a sphere it touches at its
    // centre: 1/cos(footprint) - 1, with the lowest relief multiplier.
    const allowed = Math.hypot(1, PARCEL_FOOTPRINT_RADIANS / 0.94) - 1 + 1e-6;
    const hover = (worldRadius: number, fitted: boolean) => {
      let highest = -Infinity;
      let lowest = Infinity;
      for (const roll of ROLLS)
        for (const surface of SURFACES)
          for (const progress of steps) {
            if (landingOrbOpacity(progress) <= 0.05) continue;
            const pose = parcelDescentPose(
              progress,
              roll,
              surface,
              fitted ? worldRadius : 0,
            );
            const rotation = quaternion(pose.islandQuaternion);
            const center = new THREE.Vector3(...pose.planetCenter);
            for (let step = 0; step < 16; step++) {
              const around = (step / 16) * Math.PI * 2;
              const rim = new THREE.Vector3(
                worldRadius * Math.cos(around),
                0,
                worldRadius * Math.sin(around),
              )
                .multiplyScalar(pose.islandScale)
                .applyQuaternion(rotation)
                .add(new THREE.Vector3(...pose.islandPosition));
              const height =
                rim.distanceTo(center) / (pose.planetRadius * pose.surface) - 1;
              highest = Math.max(highest, height);
              lowest = Math.min(lowest, height);
            }
          }
      return { highest, lowest };
    };
    for (const worldRadius of [6.5, 14, 30, 45, 60, 200]) {
      const { highest, lowest } = hover(worldRadius, true);
      expect(lowest).toBeGreaterThanOrEqual(-1e-9);
      expect(highest).toBeLessThanOrEqual(allowed);
    }
    // Without the fit, a 45 m world's rim floated a third of a radius out.
    expect(hover(45, false).highest).toBeGreaterThan(0.3);
  });

  it("keeps a wide world inside the globe's screen disc", () => {
    const destination = {
      position: [0, 12, 20.78] as const,
      target: [0, 0, 0] as const,
    };
    const outside = (worldRadius: number, fitted: boolean) => {
      let farthest = -Infinity;
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ]) {
        const camera = new THREE.PerspectiveCamera(
          43,
          width / height,
          0.1,
          250,
        );
        for (const progress of steps) {
          if (landingOrbOpacity(progress) <= 0.05) continue;
          const pose = parcelDescentPose(
            progress,
            0.09,
            1,
            fitted ? worldRadius : 0,
          );
          applyLandingOrbCamera(
            camera,
            width,
            height,
            true,
            progress,
            destination,
            pose.islandPosition,
          );
          const disc = projectLandingOrb(camera, width, height, progress, {
            center: pose.planetCenter,
            radius: pose.planetRadius,
          });
          const rotation = quaternion(pose.islandQuaternion);
          for (let step = 0; step < 16; step++) {
            const around = (step / 16) * Math.PI * 2;
            const point = new THREE.Vector3(
              worldRadius * Math.cos(around),
              0,
              worldRadius * Math.sin(around),
            )
              .multiplyScalar(pose.islandScale)
              .applyQuaternion(rotation)
              .add(new THREE.Vector3(...pose.islandPosition))
              .project(camera);
            const x = ((point.x + 1) * width) / 2;
            const y = ((1 - point.y) * height) / 2;
            farthest = Math.max(
              farthest,
              (Math.hypot(x - disc.x, y - disc.y) - disc.radius) / disc.radius,
            );
          }
        }
      }
      return farthest;
    };
    for (const worldRadius of [14, 45, 60, 200])
      expect(outside(worldRadius, true)).toBeLessThan(0);
    // The unfitted 45 m world's rim projected well outside the globe.
    expect(outside(45, false)).toBeGreaterThan(0.2);
  });

  it("eases the fitted world radius instead of jumping when seeds widen it", () => {
    expect(easeParcelWorldRadius(10, 60, 0)).toBe(10);
    const step = easeParcelWorldRadius(10, 60, 1 / 60);
    expect(step).toBeGreaterThan(10);
    expect(step).toBeLessThan(15);
    let radius = 10;
    for (let frame = 0; frame < 200; frame++)
      radius = easeParcelWorldRadius(radius, 60, 1 / 60);
    expect(radius).toBe(60);
    expect(easeParcelWorldRadius(10, 60, 1 / 60, true)).toBe(60);
    expect(easeParcelWorldRadius(Number.NaN, 60, 1 / 60)).toBe(60);
    expect(easeParcelWorldRadius(10, Number.NaN, 1 / 60)).toBeLessThan(10);
  });
});
