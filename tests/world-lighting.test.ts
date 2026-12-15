import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DataTexture, MeshStandardMaterial } from "three";
import { applyCatalogReflections } from "../src/lib/catalog-reflections";
import {
  contentFootprint,
  contentGroundReach,
  ENVIRONMENT_TWEEN_SECONDS,
  environmentTweenAmount,
  getWorldLighting,
  keyLightFollow,
  keyShadowExtent,
  landingGroundBlend,
  terrainHazeRange,
  terrainStageRange,
} from "../src/lib/world-lighting";
import { artDirectionSchema } from "../src/lib/art-direction";

describe("shared world lighting", () => {
  it("uses the default authored environment as daylight", () => {
    const lighting = getWorldLighting("#dceee9", "#91b977");

    expect(lighting.night).toBe(false);
    expect(lighting.skyTop).toBe("#dceee9");
    expect(lighting.horizon).not.toBe(lighting.skyTop);
    // A warm sun over a modest fill: under ACES the default meadow renders
    // near its authored #91b977 instead of washing out to #c8dbad.
    expect(lighting.keyColor).toBe("#ffe1b5");
    expect(lighting.ambient + lighting.hemisphereIntensity).toBeLessThan(0.7);
    expect(lighting.keyIntensity / lighting.ambient).toBeGreaterThan(6);
    expect(lighting.environmentIntensity).toBeLessThan(0.72);
    expect(lighting.softwareExposure).toBeLessThanOrEqual(1);
    expect(lighting.softwareExposure).toBeGreaterThan(0.9);
    expect(lighting.catalogReflectionIntensity).toBeGreaterThan(1);
  });

  it("darkens the meadow beyond the content most in daylight on a mid-tone ground", () => {
    const day = getWorldLighting("#dceee9", "#91b977").terrainStage;
    expect(day).toBeCloseTo(0.6, 5);
    // A night sky and a dark ground (lava, basalt) keep their outskirts out
    // of black, and dusk takes part of it.
    expect(getWorldLighting("#111927", "#91b977").terrainStage).toBeLessThan(
      0.02,
    );
    expect(getWorldLighting("#dceee9", "#3a2a2a").terrainStage).toBeLessThan(
      0.05,
    );
    const dusk = getWorldLighting("#4a5a8a", "#91b977").terrainStage;
    expect(dusk).toBeGreaterThan(0.1);
    expect(dusk).toBeLessThan(day);
    const brown = getWorldLighting("#dceee9", "#5b4a3a").terrainStage;
    expect(brown).toBeGreaterThan(0.1);
    expect(brown).toBeLessThan(day);
  });

  it("preserves intentionally dark authored skies", () => {
    const lighting = getWorldLighting("#111927", "#91b977");

    expect(lighting.night).toBe(true);
    expect(lighting.skyTop).toBe("#111927");
    expect(lighting.horizon).not.toBe(lighting.skyTop);
    expect(lighting.horizon).not.toBe("#dceee9");
    expect(lighting.softwareExposure).toBeLessThan(0.85);
    expect(lighting.catalogReflectionIntensity).toBeLessThan(0.25);
  });

  it("keeps bright authored skies in daylight without pushing exposure above neutral", () => {
    const lighting = getWorldLighting("#ffffff", "#44a966");

    expect(lighting.night).toBe(false);
    expect(lighting.skyTop).toBe("#ffffff");
    expect(lighting.hemisphereGround).not.toBe("#44a966");
    expect(lighting.softwareExposure).toBe(0.94);
    expect(lighting.keyIntensity).toBe(1.75);
  });

  it("keeps the earlier fill-heavy balance for art directions that set light intensities", () => {
    const authored = artDirectionSchema.parse({
      lighting: { ambient: 1.1, keyIntensity: 1.9 },
    }).lighting;
    const lighting = getWorldLighting("#dceee9", "#91b977", authored);
    expect(lighting.ambient).toBe(1.1);
    expect(lighting.keyIntensity).toBe(1.9);
    expect(lighting.hemisphereIntensity).toBeCloseTo(1.24, 2);
    expect(lighting.environmentIntensity).toBe(0.72);
    expect(lighting.keyColor).toBe("#ffe1b5");
    // The software renderer keeps its daylight exposure: the WebGL rebalance
    // does not leak into it.
    expect(getWorldLighting("#dceee9", "#91b977").softwareExposure).toBe(0.94);
  });

  it("keeps the ground under the content in its sunlit pool", () => {
    for (const radius of [2, 8, 45]) {
      const [inner, outer] = terrainStageRange(radius);
      // Distances outside the footprint: clear under every object and a
      // step past it, then a falloff at least a few metres wide.
      expect(inner).toBeGreaterThan(0);
      expect(outer - inner).toBeGreaterThanOrEqual(6);
    }
    expect(terrainStageRange(45)[1]).toBeGreaterThan(terrainStageRange(8)[1]);
    for (const malformed of [Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      const [inner, outer] = terrainStageRange(malformed);
      expect(Number.isFinite(inner) && Number.isFinite(outer)).toBe(true);
      expect(outer).toBeGreaterThan(inner);
    }
  });

  it("falls back safely for malformed colors", () => {
    const malformed = getWorldLighting("navy", "#12");
    const defaults = getWorldLighting("#dceee9", "#91b977");

    expect(malformed).toEqual(defaults);
    expect(() =>
      getWorldLighting(
        undefined as unknown as string,
        null as unknown as string,
      ),
    ).not.toThrow();
  });

  it("changes numeric lighting smoothly while the mode remains night", () => {
    const profiles = ["#111927", "#343434", "#383838", "#3c3c3c"].map((sky) =>
      getWorldLighting(sky, "#91b977"),
    );

    expect(profiles.every((profile) => profile.night)).toBe(true);
    for (const key of [
      "ambient",
      "hemisphereIntensity",
      "keyIntensity",
      "catalogReflectionIntensity",
      "softwareExposure",
    ] as const) {
      const values = profiles.map((profile) => profile[key]);
      expect(values[1]).toBeGreaterThan(values[0]);
      expect(values[2]).toBeGreaterThan(values[1]);
      expect(values[3]).toBeGreaterThan(values[2]);
      expect(
        Math.max(
          ...values.slice(1).map((value, index) => value - values[index]),
        ),
      ).toBeLessThan(0.1);
    }
  });

  it("shares one reflection texture for mapped metal and clears it after a material change", () => {
    const packed = new DataTexture();
    const day = new MeshStandardMaterial({
      metalnessMap: packed,
      metalness: 1,
    });
    const night = new MeshStandardMaterial({
      metalnessMap: packed,
      metalness: 1,
    });
    applyCatalogReflections(
      day,
      getWorldLighting("#dceee9", "#91b977").catalogReflectionIntensity,
    );
    applyCatalogReflections(
      night,
      getWorldLighting("#111927", "#91b977").catalogReflectionIntensity,
    );
    expect(day.envMap).toBeInstanceOf(DataTexture);
    expect(night.envMap).toBe(day.envMap);
    expect(night.envMapIntensity).toBeLessThan(day.envMapIntensity);

    day.metalnessMap = null;
    applyCatalogReflections(day);
    expect(day.envMap).toBeNull();
    day.dispose();
    night.dispose();
    packed.dispose();
  });
});

describe("rendered environment transitions", () => {
  it("eases environment changes over about 700 ms and snaps under reduced motion", () => {
    expect(ENVIRONMENT_TWEEN_SECONDS).toBeGreaterThanOrEqual(0.6);
    expect(ENVIRONMENT_TWEEN_SECONDS).toBeLessThanOrEqual(0.8);
    expect(environmentTweenAmount(0)).toBe(0);
    expect(environmentTweenAmount(ENVIRONMENT_TWEEN_SECONDS)).toBe(1);
    expect(environmentTweenAmount(0.01, true)).toBe(1);
    expect(environmentTweenAmount(Number.NaN)).toBe(1);
    // Per 60 Hz frame the eased share never jumps by more than 4%.
    let previous = 0;
    for (let frame = 1; frame <= 60; frame++) {
      const amount = environmentTweenAmount(frame / 60);
      expect(amount).toBeGreaterThanOrEqual(previous);
      expect(amount - previous).toBeLessThan(0.04);
      previous = amount;
    }
  });

  it("lands in the planet colour and settles into the project ground at arrival", () => {
    expect(landingGroundBlend(0)).toBe(0);
    expect(landingGroundBlend(0.88)).toBe(0);
    expect(landingGroundBlend(0.9)).toBeLessThan(0.1);
    expect(landingGroundBlend(1)).toBe(1);
    expect(landingGroundBlend(Number.NaN)).toBe(1);
  });

  it("keeps the framed content clear of horizon haze", () => {
    const [near, far] = terrainHazeRange(40);
    expect(near).toBeGreaterThan(40);
    expect(far).toBeGreaterThan(near);
    expect(terrainHazeRange(Number.NaN)).toEqual(terrainHazeRange(40));
    // A close chase camera keeps the surrounding play area clear.
    expect(terrainHazeRange(8)[0]).toBeGreaterThanOrEqual(36);
  });

  it("starts the ground haze past the content so no object stands on horizon-coloured ground", () => {
    // Content inside the usual clear range leaves the band unchanged.
    expect(terrainHazeRange(40, 30)).toEqual(terrainHazeRange(40));
    expect(terrainHazeRange(8, Number.NaN)).toEqual(terrainHazeRange(8));
    // A close play camera on a 120 m world: the band moves past the far edge
    // of the content and keeps its width.
    const [baseNear, baseFar] = terrainHazeRange(8);
    const [near, far] = terrainHazeRange(8, 130);
    expect(near).toBeGreaterThanOrEqual(130);
    expect(far - near).toBeCloseTo(baseFar - baseNear, 9);
  });

  it("reaches the farthest ground point of the content footprint", () => {
    const camera = [3, 12, 30] as const;
    const center = [0, 0, -5] as const;
    const radius = 9;
    const reach = contentGroundReach(camera, center, radius);
    let farthest = 0;
    for (let i = 0; i < 360; i++) {
      const angle = (i / 360) * Math.PI * 2;
      const x = center[0] + Math.cos(angle) * radius;
      const z = center[2] + Math.sin(angle) * radius;
      farthest = Math.max(
        farthest,
        Math.hypot(camera[0] - x, camera[1], camera[2] - z),
      );
    }
    expect(reach).toBeGreaterThanOrEqual(farthest - 1e-9);
    // Tight: within the 1 degree sampling of the circle.
    expect(reach).toBeLessThan(farthest + 1e-3);
    expect(contentGroundReach(camera, center, radius, 2)).toBeCloseTo(
      reach + 2,
      9,
    );
    expect(contentGroundReach([Number.NaN, 0, 0], center, radius)).toBe(0);
  });

  it("measures the content footprint around every finite bound", () => {
    expect(contentFootprint([])).toBeUndefined();
    expect(contentFootprint([undefined])).toBeUndefined();
    const footprint = contentFootprint([
      { min: [-50, 0, -10], max: [-46, 3, -6] },
      undefined,
      { min: [40, 0, 6], max: [44, 8, 10] },
      { min: [Number.NaN, 0, 0], max: [1, 1, 1] },
    ]);
    expect(footprint?.center).toEqual([-3, 0, 0]);
    expect(footprint?.halfExtent).toEqual([47, 10]);
    // Every corner of every bound lies inside the circle.
    for (const [x, z] of [
      [-50, -10],
      [44, 10],
      [-50, 10],
      [44, -10],
    ])
      expect(
        Math.hypot(x - footprint!.center[0], z - footprint!.center[2]),
      ).toBeLessThanOrEqual(footprint!.radius + 1e-9);
  });
});

describe("key light shadow follow", () => {
  const direction = [-8, 14, 7] as const;
  const length = Math.hypot(...direction);
  const unit = direction.map((value) => value / length);

  /** Focus position in the light's shadow camera frame (x, y, depth). */
  function inShadowFrame(
    point: readonly [number, number, number],
    placement: ReturnType<typeof keyLightFollow>,
  ) {
    const camera = new THREE.OrthographicCamera(
      -placement.extent,
      placement.extent,
      placement.extent,
      -placement.extent,
      0.5,
      500,
    );
    camera.position.set(...placement.position);
    camera.lookAt(new THREE.Vector3(...placement.target));
    camera.updateMatrixWorld();
    return new THREE.Vector3(...point).applyMatrix4(camera.matrixWorldInverse);
  }

  it("keeps the focus inside the shadow frustum after a 40 m pan", () => {
    for (const focus of [
      [0, 0, 0],
      [40, 0, 0],
      [0, 0, -40],
      [28.3, 1.5, 28.3],
    ] as const) {
      const placement = keyLightFollow(focus, direction, 24, 2048);
      const local = inShadowFrame(focus, placement);
      expect(Math.abs(local.x)).toBeLessThan(placement.extent);
      expect(Math.abs(local.y)).toBeLessThan(placement.extent);
      expect(-local.z).toBeGreaterThan(0);
      // Light direction is unchanged by the pan.
      const offset = placement.position.map(
        (value, axis) => value - placement.target[axis],
      );
      const offsetLength = Math.hypot(...offset);
      offset.forEach((value, axis) =>
        expect(value / offsetLength).toBeCloseTo(unit[axis], 6),
      );
    }
  });

  it("keeps the whole shadow box, ground and casters, between the shadow near and far planes", () => {
    // Shadow-camera axes for this direction, as in keyLightFollow.
    const d = new THREE.Vector3(...unit);
    const xAxis = new THREE.Vector3(d.z, 0, -d.x).normalize();
    const yAxis = new THREE.Vector3().crossVectors(d, xAxis);
    for (const viewDistance of [4, 24, 52, 64, 80, 200, 2000]) {
      for (const focus of [
        [0, 0, 0],
        [40, 0, 0],
        [28.3, 1.5, 28.3],
      ] as const) {
        const placement = keyLightFollow(focus, direction, viewDistance, 2048);
        expect(placement.near).toBeGreaterThan(0);
        expect(placement.far).toBeGreaterThan(placement.near);
        const target = new THREE.Vector3(...placement.target);
        for (const sx of [-1, 0, 1])
          for (const sy of [-1, 0, 1])
            // Ground at the focus height and 6 m below it (a player on a
            // platform), with a 6 m caster standing on it.
            for (const drop of [0, 6])
              for (const height of [0, 6]) {
                // The point on the ground plane at this light-space x/y.
                const lateral = new THREE.Vector3()
                  .addScaledVector(xAxis, sx * placement.extent)
                  .addScaledVector(yAxis, sy * placement.extent)
                  .add(target);
                const groundY = focus[1] - drop;
                const along = (groundY - lateral.y) / d.y;
                const ground = lateral.addScaledVector(d, along);
                const point: [number, number, number] = [
                  ground.x,
                  ground.y + height,
                  ground.z,
                ];
                const depth = -inShadowFrame(point, placement).z;
                expect(
                  depth,
                  `view ${viewDistance}, focus ${focus}, corner ${sx},${sy}, drop ${drop}, height ${height}`,
                ).toBeGreaterThanOrEqual(placement.near);
                expect(depth).toBeLessThanOrEqual(placement.far);
              }
      }
    }
  });

  it("snaps the box to whole shadow texels so panning does not shimmer", () => {
    const a = keyLightFollow([10, 0, 3], direction, 24, 2048);
    const b = keyLightFollow([10.001, 0, 3.001], direction, 24, 2048);
    // Only depth along the light may change; the light-view plane offset,
    // which decides where texels fall, stays put for a sub-texel pan.
    const delta = new THREE.Vector3(...b.target).sub(
      new THREE.Vector3(...a.target),
    );
    const along = new THREE.Vector3(...unit);
    expect(
      delta
        .clone()
        .sub(along.multiplyScalar(delta.dot(along)))
        .length(),
    ).toBeLessThan(1e-9);
  });

  it("sizes the shadow box to the view, between 10 and 48 m", () => {
    expect(keyShadowExtent(4)).toBe(10);
    expect(keyShadowExtent(40)).toBe(30);
    expect(keyShadowExtent(400)).toBe(48);
    expect(keyShadowExtent(Number.NaN)).toBe(10);
  });
});
