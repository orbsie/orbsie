import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyLandingOrbCamera,
  landingOrbOpacity,
  ORB_PLANET_RADIUS,
} from "../src/lib/landing-orb-presentation";
import {
  createParcelArrival,
  createParcelTransition,
  PARCEL_ARRIVAL_FROM,
  PARCEL_ARRIVAL_SECONDS,
  PARCEL_PLANET_RADIUS,
  parcelBeaconHandoff,
  parcelBeaconIntensity,
  parcelDescentPose,
  parcelFrame,
  parcelSurfaceRadius,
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
    expect(parcelSurfaceRadius(() => 1)).toBe(1);
    expect(parcelSurfaceRadius(() => Number.NaN)).toBe(1);
    expect(parcelSurfaceRadius((x) => 1 + 0.05 * Math.max(0, x))).toBeCloseTo(
      1 + 0.05 * Math.sin(0.18),
      9,
    );
    expect(PARCEL_PLANET_RADIUS).toBe(ORB_PLANET_RADIUS);
  });
});
