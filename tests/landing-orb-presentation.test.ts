import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  createOrbRingShadow,
  createOrbSurfaceAccent,
} from "../src/lib/landing-orb-environment";
import { landingOrbArt } from "../src/lib/landing-orb-art";
import {
  landingOrbGeometry,
  landingOrbLandmarkBatches,
  orbLandmarkGeometry,
  orbLandmarkMatrix,
} from "../src/lib/landing-orb-geometry";
import {
  applyLandingOrbCamera,
  landingOrbDetailOpacity,
  landingOrbLighting,
  LandingOrbMotion,
  landingOrbOpacity,
  landingOrbRoll,
  landingOrbOpeningFrame,
  landingOrbPortraitExtent,
  landingOrbRingPoint,
  ORB_LANDING_FOV,
  ORB_RING_BANDS,
  ORB_RING_ROTATION,
  projectLandingOrb,
} from "../src/lib/landing-orb-presentation";
import {
  landingLandmarkGeometry,
  landingPlanetGeometry,
  retainLandingGeometry,
} from "../src/lib/landing-orb-resource-cache";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";
import { parcelDescentPose, parcelFrame } from "../src/lib/parcel-transition";
import {
  LandingOrbQuality,
  maximumLandingRenderDpr,
} from "../src/lib/render-budget";

const destination = {
  position: [6.2, 5.3, 7.9],
  target: [0.2, 0.1, 1.6],
} as const;

describe("landing orb framing", () => {
  it.each([
    [390, 844],
    [320, 568],
    [568, 320],
    [844, 390],
    [1440, 900],
  ])(
    "holds the full gas ring inside %i by %i and matches the fallback center",
    (width, height) => {
      const camera = new THREE.PerspectiveCamera(
        ORB_LANDING_FOV,
        width / height,
        0.1,
        250,
      );
      applyLandingOrbCamera(camera, width, height, true, 0, destination);
      const frame = landingOrbOpeningFrame(width, height, true);
      const projection = projectLandingOrb(camera, width, height, 0);
      expect(projection.x).toBeCloseTo(width / 2);
      expect(projection.y).toBeCloseTo(height / 2 - frame.shiftY);
      expect(projection.radius).toBeCloseTo(frame.radius);
      const level = ORB_RING_BANDS.at(-1)![1];

      for (let step = 0; step < 120; step++) {
        const angle = (Math.PI * 2 * step) / 120;
        const [x, y, z] = landingOrbRingPoint(level, angle);
        const rotation = new THREE.Euler(...ORB_RING_ROTATION);
        const actual = new THREE.Vector3(
          level * Math.cos(angle),
          level * Math.sin(angle),
          0,
        ).applyEuler(rotation);
        expect(actual.distanceTo(new THREE.Vector3(x, y, z))).toBeLessThan(
          1e-10,
        );
        const projected = actual.project(camera);
        expect(Math.abs(projected.x)).toBeLessThan(0.98);
        expect(Math.abs(projected.y)).toBeLessThan(1);
        expect(Math.abs(x)).toBeLessThan(landingOrbPortraitExtent(true));
        expect(Math.abs(y)).toBeLessThan(landingOrbPortraitExtent(true));
      }

      if (width === 390) expect(projection.radius * 2).toBeGreaterThan(220);
      if (width === 568) expect(projection.radius * 2).toBeGreaterThan(100);

      // In the authored opening, the foreground half crosses below center.
      const [, y, z] = landingOrbRingPoint(level, Math.PI * 1.5);
      expect(z).toBeGreaterThan(0);
      expect(y).toBeLessThan(0);
    },
  );

  it.each([
    [320, 568],
    [568, 320],
    [1440, 900],
  ])(
    "keeps the authored sail, balloon and foreground ring clear at %i by %i",
    (width, height) => {
      const theme = LANDING_ORB_THEMES.find(
        (entry) => entry.id === "ringed-gas-giant",
      )!;
      const art = landingOrbArt(theme)!;
      const camera = new THREE.PerspectiveCamera(
        ORB_LANDING_FOV,
        width / height,
        0.1,
        250,
      );
      applyLandingOrbCamera(camera, width, height, true, 0, destination);
      const projection = projectLandingOrb(camera, width, height, 0);
      const axisZ = new THREE.Vector3(0, 0, 1);
      const rolled = new THREE.Vector3();
      const screen = new THREE.Vector3();
      const bounds = (
        points: THREE.Vector3[],
        roll: number,
        portrait: boolean,
      ) => {
        const box = new THREE.Box2();
        const pixel = new THREE.Vector2();
        for (const point of points) {
          rolled.copy(point).applyAxisAngle(axisZ, roll);
          if (portrait)
            pixel.set(
              projection.x + (rolled.x * projection.radius) / 3,
              projection.y - (rolled.y * projection.radius) / 3,
            );
          else {
            screen.copy(rolled).project(camera);
            pixel.set(
              ((1 + screen.x) * width) / 2,
              ((1 - screen.y) * height) / 2,
            );
          }
          box.expandByPoint(pixel);
        }
        return box;
      };
      const landmarks = art.landmarks
        .filter(({ showcase }) => showcase)
        .map((landmark) => {
          const mesh = orbLandmarkGeometry(landmark.shape, false, true);
          const transform = orbLandmarkMatrix(landmark, theme, art);
          const position = mesh.getAttribute("position");
          const points = Array.from({ length: position.count }, (_, index) =>
            new THREE.Vector3()
              .fromBufferAttribute(position, index)
              .applyMatrix4(transform),
          );
          mesh.dispose();
          return { shape: landmark.shape, points };
        });
      const ring = Array.from(
        { length: 120 },
        (_, index) =>
          new THREE.Vector3(
            ...landingOrbRingPoint(
              ORB_RING_BANDS.at(-1)![1],
              (Math.PI * index) / 60,
            ),
          ),
      );
      for (const portrait of [false, true]) {
        for (const roll of [-0.09, -0.045, 0, 0.045, 0.09]) {
          for (const { shape, points } of landmarks) {
            const box = bounds(points, roll, portrait);
            expect(box.min.y).toBeGreaterThanOrEqual(8);
            expect(box.min.x).toBeGreaterThan(8);
            expect(box.max.x).toBeLessThan(width - 8);
            if (shape === "ring-satellite" && width === 320 && roll === 0)
              expect(box.getSize(new THREE.Vector2()).x).toBeGreaterThan(40);
          }
          const ringBox = bounds(ring, roll, portrait);
          expect(ringBox.min.x).toBeGreaterThan(12);
          expect(ringBox.max.x).toBeLessThan(width - 12);
          if (width === 568) {
            expect(ringBox.max.y).toBeLessThan(137);
            expect(ringBox.getSize(new THREE.Vector2()).x).toBeGreaterThan(140);
          }
        }
      }
    },
  );

  it("clears the lens shift into the parcel glide and reverses to the same composition", () => {
    const width = 390;
    const height = 844;
    const camera = new THREE.PerspectiveCamera(
      ORB_LANDING_FOV,
      width / height,
      0.1,
      250,
    );
    // The renderers always pass the descent pose's parcel.
    const pose = (progress: number) => {
      applyLandingOrbCamera(
        camera,
        width,
        height,
        true,
        progress,
        destination,
        parcelDescentPose(progress, 0.06, 1.02).islandPosition,
      );
      return camera.matrixWorld
        .toArray()
        .concat(camera.projectionMatrix.toArray());
    };
    const opening = pose(0);
    expect(camera.view?.enabled).toBe(true);
    const halfway = pose(0.16);
    const released = pose(0.32);
    expect(camera.view?.enabled).toBe(false);
    for (const nearby of [0.319999, 0.320001]) {
      const close = pose(nearby);
      expect(
        Math.max(
          ...close.map((value, index) => Math.abs(value - released[index])),
        ),
      ).toBeLessThan(0.0001);
    }
    pose(1);
    camera.position
      .toArray()
      .forEach((value, index) =>
        expect(value).toBeCloseTo(destination.position[index], 12),
      );
    const look = new THREE.Vector3(...destination.target)
      .sub(camera.position)
      .normalize();
    expect(
      camera.getWorldDirection(new THREE.Vector3()).distanceTo(look),
    ).toBeLessThan(1e-10);
    expect(pose(0.16)).toEqual(halfway);
    expect(pose(0)).toEqual(opening);
  });

  it("shares the surface and detail fade timing and keeps each theme's light bounded", () => {
    expect(landingOrbOpacity(0.46)).toBe(1);
    expect(landingOrbOpacity(0.84)).toBe(0);
    expect(landingOrbDetailOpacity(0.24)).toBe(1);
    expect(landingOrbDetailOpacity(0.49)).toBe(0);
    expect(landingOrbLighting("desert-canyons").keyPosition).not.toEqual(
      landingOrbLighting("deep-sea-currents").keyPosition,
    );
    for (const theme of LANDING_ORB_THEMES) {
      const light = landingOrbLighting(theme.id);
      expect(light.keyPosition[2]).toBeGreaterThan(0);
      expect(light.ambient).toBeGreaterThan(0.2);
      expect(light.atmosphere).toBeLessThanOrEqual(1);
      expect(light.roughness).toBeGreaterThanOrEqual(0.8);
    }
  });
});

describe("landing orb detail budgets", () => {
  function sample(
    quality: LandingOrbQuality,
    fps: number,
    seconds: number,
    diameter: number,
    dpr: number,
    active = true,
  ) {
    return Array.from({ length: Math.ceil(fps * seconds) }, () =>
      quality.sample(1 / fps, diameter, dpr, active),
    ).filter(Boolean);
  }

  it("starts compact on the reference phone and high on the reference desktop", () => {
    for (const [width, height, tier] of [
      [390, 844, "compact"],
      [1440, 900, "high"],
    ] as const) {
      const frame = landingOrbOpeningFrame(width, height, false);
      const budget = new LandingOrbQuality(
        frame.radius * 2,
        maximumLandingRenderDpr(width, height, 2),
      );
      expect(budget.tier).toBe(tier);
    }
  });

  it("waits for headroom to promote and downgrades at most once through sustained load", () => {
    const quality = new LandingOrbQuality(390, 2);
    expect(sample(quality, 60, 3, 450, 2)).toEqual([]);
    expect(sample(quality, 60, 1, 650, 1.5)).toEqual([]);
    expect(sample(quality, 60, 3, 650, 1.5)).toEqual(["high"]);
    expect(sample(quality, 60, 3, 465, 1.3)).toEqual([]);
    expect(sample(quality, 24, 8, 650, 1.5, false)).toEqual([]);
    expect(sample(quality, 24, 1, 650, 1.5)).toEqual([]);
    expect(sample(quality, 24, 3, 650, 1.5)).toEqual(["compact"]);
    expect(sample(quality, 60, 12, 650, 1.5)).toEqual([]);
    expect(quality.tier).toBe("compact");
  });

  it("keeps the showcase meshes in compact and submits fewer terrain and prop triangles", () => {
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme)!;
      const compact = landingOrbGeometry(
        theme,
        art,
        true,
        undefined,
        "compact",
      );
      const high = landingOrbGeometry(theme, art, true);
      expect(compact.index!.count / 3).toBe(12096);
      expect(high.index!.count / 3).toBe(24320);
      compact.dispose();
      high.dispose();
      const submittedWork = (tier: "compact" | "high") => {
        const detailed = tier === "high";
        // Include the terrain, atmosphere and starfield, then count both
        // cloud/ring passes and every cast shadow conservatively.
        let draws = 3;
        let triangles = detailed ? 24320 + 6016 : 12096 + 2976;
        if (art.clouds) {
          draws++;
          triangles += detailed ? 6768 : 2976;
        }
        if ("hasRings" in theme && theme.hasRings) {
          draws += 8;
          triangles += 8 * (detailed ? 256 : 160);
        }
        for (const batch of landingOrbLandmarkBatches(art.landmarks, tier)) {
          const first = batch.landmarks[0];
          const geometry = orbLandmarkGeometry(
            first.shape,
            batch.compact,
            first.showcase,
          );
          const count =
            (geometry.index?.count ?? geometry.attributes.position.count) / 3;
          const passes = batch.castShadow ? 2 : 1;
          draws += Math.max(1, geometry.groups.length) * passes;
          triangles += count * batch.landmarks.length * passes;
          geometry.dispose();
        }
        return { draws, triangles };
      };
      const major = art.landmarks.filter(({ showcase }) => showcase);
      const compactBatches = landingOrbLandmarkBatches(
        art.landmarks,
        "compact",
      );
      expect(
        compactBatches
          .flatMap(({ landmarks }) => landmarks)
          .filter(({ showcase }) => showcase),
      ).toEqual(major);
      expect(compactBatches.some(({ castShadow }) => castShadow)).toBe(false);
      const compactWork = submittedWork("compact");
      const highWork = submittedWork("high");
      expect(compactWork.draws, theme.id).toBeLessThanOrEqual(26);
      expect(compactWork.triangles, theme.id).toBeLessThanOrEqual(80000);
      expect(highWork.draws, theme.id).toBeLessThanOrEqual(32);
      expect(highWork.triangles, theme.id).toBeLessThanOrEqual(120000);
      expect(compactWork.triangles).toBeLessThan(highWork.triangles);
    }
  });
});

describe("landing orb motion", () => {
  it("warms up, pauses in hidden tabs and during descent, and adopts a live reduced preference", () => {
    const motion = new LandingOrbMotion();
    expect(motion.setProject("parcel-a")).toBe(false);
    expect(motion.step(0.2, true, false, true)).toBe(0);
    motion.step(0.2, true, false, true);
    expect(motion.time).toBe(0.2);
    motion.step(0.2, false, false, true);
    motion.step(0.2, true, false, false);
    motion.step(3, true, false, true);
    expect(motion.time).toBe(0.2);
    expect(motion.setProject("parcel-a")).toBe(true);
    expect(motion.time).toBe(0.2);
    motion.step(0.1, true, true, true);
    expect(motion.time).toBe(0);
    motion.step(0.05, true, false, true);
    expect(motion.time).toBe(0.05);
    // Any project change outside the landing-to-descending handoff restarts.
    expect(motion.setProject("parcel-b")).toBe(false);
    expect(motion.time).toBe(0);
  });

  it("keeps the landing pose when a submit starts a new project, then freezes it", () => {
    const motion = new LandingOrbMotion();
    expect(motion.setProject("landing-a", "landing")).toBe(false);
    for (let frame = 0; frame < 30 * 60 + 30; frame++)
      motion.step(1 / 60, true, false, true);
    const landingTime = motion.time;
    expect(landingTime).toBeGreaterThan(29.5);
    const roll = landingOrbRoll(landingTime);

    // Submitting creates a new project id and starts descending in one commit.
    // A changed project still reports false for the transition carry-over.
    expect(motion.setProject("submitted-b", "descending")).toBe(false);
    expect(motion.time).toBe(landingTime);
    expect(landingOrbRoll(motion.time)).toBe(roll);
    motion.step(1 / 60, true, false, false);
    expect(motion.time).toBe(landingTime);
    expect(motion.setProject("submitted-b", "editing")).toBe(true);
    expect(motion.time).toBe(landingTime);

    // Leaving the workspace for a fresh landing project starts a fresh loop.
    expect(motion.setProject("landing-c", "landing")).toBe(false);
    expect(motion.time).toBe(0);
    // Opening another project directly from landing is not a descent handoff.
    motion.step(0.2, true, false, true);
    motion.step(0.2, true, false, true);
    expect(motion.setProject("saved-d", "editing")).toBe(false);
    expect(motion.time).toBe(0);
  });
});

describe("landing planet resources", () => {
  it("reuses one globe mesh per theme and tier, whatever the project", () => {
    const theme = LANDING_ORB_THEMES[0];
    const art = landingOrbArt(theme);
    const projects = ["landing-a", "submitted-b", "saved-c"];
    const meshes = projects.map(() =>
      landingPlanetGeometry(theme, art, true, "compact"),
    );
    expect(new Set(meshes).size).toBe(1);
    expect(landingPlanetGeometry(theme, art, true, "high")).not.toBe(meshes[0]);
    expect(landingPlanetGeometry(theme, art, true, "compact")).toBe(meshes[0]);
    const landmark = art!.landmarks[0];
    expect(landingLandmarkGeometry(landmark.shape, true, false)).toBe(
      landingLandmarkGeometry(landmark.shape, true, false),
    );
  });

  it("shows the same world-space globe as the per-project portrait pose", () => {
    const theme = LANDING_ORB_THEMES[0];
    const art = landingOrbArt(theme);
    const canonical = landingPlanetGeometry(theme, art, true, "compact");
    const canonicalPosition = canonical.getAttribute("position");
    const roll = 0.07;
    const rollPose = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      roll,
    );
    for (const projectId of ["landing-a", "submitted-b", "saved-c"]) {
      // The previous Planet: geometry turned into the parcel portrait, group
      // posed by the parcel alignment and spin phase plus the roll.
      const frame = parcelFrame(projectId);
      const normal = new THREE.Vector3(...frame.normal);
      const alignment = new THREE.Quaternion().setFromUnitVectors(
        normal,
        new THREE.Vector3(0, 0, 1),
      );
      const portrait = alignment
        .clone()
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(normal, frame.spinPhase),
        );
      const posed = landingOrbGeometry(theme, art, true, portrait, "compact");
      const group = alignment
        .clone()
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(
            normal,
            frame.spinPhase + roll,
          ),
        );
      const position = posed.getAttribute("position");
      const previous = new THREE.Vector3();
      const current = new THREE.Vector3();
      for (let index = 0; index < position.count; index += 97) {
        previous.fromBufferAttribute(position, index).applyQuaternion(group);
        current
          .fromBufferAttribute(canonicalPosition, index)
          .applyQuaternion(rollPose);
        expect(previous.distanceTo(current)).toBeLessThan(1e-4);
      }
      posed.dispose();
    }
  });

  it("frees a shared landmark mesh only after its last batch releases it", async () => {
    const art = landingOrbArt(LANDING_ORB_THEMES[0])!;
    const geometry = landingLandmarkGeometry(
      art.landmarks[0].shape,
      true,
      true,
    );
    let disposed = 0;
    const count = () => disposed++;
    geometry.addEventListener("dispose", count);
    const lit = retainLandingGeometry(geometry);
    const shadowed = retainLandingGeometry(geometry);
    lit();
    lit(); // A repeated cleanup releases only once.
    await Promise.resolve();
    expect(disposed).toBe(0);
    // Unmount and remount in one commit keeps the buffers.
    shadowed();
    const remounted = retainLandingGeometry(geometry);
    await Promise.resolve();
    expect(disposed).toBe(0);
    remounted();
    await Promise.resolve();
    expect(disposed).toBe(1);
    // The CPU mesh stays cached for reuse.
    expect(landingLandmarkGeometry(art.landmarks[0].shape, true, true)).toBe(
      geometry,
    );
    geometry.removeEventListener("dispose", count);
  });

  it("keeps an evicted globe drawable until its mesh releases it", async () => {
    const [first, ...others] = LANDING_ORB_THEMES;
    const held = landingPlanetGeometry(first, undefined, false, "compact");
    let disposed = 0;
    const count = () => disposed++;
    held.addEventListener("dispose", count);
    const release = retainLandingGeometry(held);
    // Four newer globes push the held one out of the cache.
    for (const theme of others.slice(0, 4))
      landingPlanetGeometry(theme, undefined, false, "compact");
    expect(landingPlanetGeometry(first, undefined, false, "compact")).not.toBe(
      held,
    );
    await Promise.resolve();
    expect(disposed).toBe(0);
    release();
    await Promise.resolve();
    expect(disposed).toBe(1);
    held.removeEventListener("dispose", count);
  });
});

describe("landing orb shaders", () => {
  function compile(material: THREE.MeshStandardMaterial) {
    const shader = {
      ...THREE.ShaderLib.standard,
      uniforms: {},
    } as unknown as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    return shader;
  }

  it("uses the actual ring plane, positions and gaps to shadow directional light", () => {
    const shadow = createOrbRingShadow();
    const material = new THREE.MeshStandardMaterial();
    shadow.apply(material);
    const shader = compile(material);
    const ring = new THREE.Object3D();
    ring.rotation.set(...ORB_RING_ROTATION);
    ring.position.y = -1;
    ring.scale.setScalar(1.2);
    ring.updateMatrixWorld();
    shadow.update(
      ring.matrixWorld,
      new THREE.Vector3(0.1, 0.8, 0.5).normalize(),
      0.75,
    );
    const local = new THREE.Vector3(0.3, -0.6, 0.2);
    const worldToRing = shader.uniforms.uOrbWorldToRing.value as THREE.Matrix4;
    expect(
      local
        .clone()
        .applyMatrix4(ring.matrixWorld)
        .applyMatrix4(worldToRing)
        .distanceTo(local),
    ).toBeLessThan(1e-10);
    expect(shader.uniforms.uOrbRingShadowVisibility.value).toBe(0.75);
    expect(shader.fragmentShader).toContain(
      "reflectedLight.directDiffuse *= ringShadow",
    );
    expect(shader.fragmentShader).toContain("coverage += 0.840");
    material.dispose();
  });

  it("starts local highlights dark and updates the shader from active time", () => {
    const accent = createOrbSurfaceAccent(
      [0, 0.2],
      [0.3, 0.2],
      0.012,
      "#7fffe7",
      0.25,
      new THREE.Quaternion(),
    );
    const material = new THREE.MeshStandardMaterial();
    accent.apply(material);
    const shader = compile(material);
    expect(shader.uniforms.uOrbAccentTime.value).toBe(0);
    accent.update(2);
    expect(shader.uniforms.uOrbAccentTime.value).toBe(0.5);
    accent.update(0);
    expect(shader.uniforms.uOrbAccentTime.value).toBe(0);
    expect(shader.fragmentShader).toContain(
      "totalEmissiveRadiance += uOrbAccentColor",
    );
    material.dispose();
  });
});
