import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DataTexture, MeshStandardMaterial } from "three";
import { applyCatalogReflections } from "../src/lib/catalog-reflections";
import {
  AUTHORED_LIGHTING_MODEL,
  AUTHORED_MAX_EXPOSURE_GAIN,
  AUTHORED_MIN_KEY_CONTRAST,
  authoredFill,
  contentFootprint,
  contentGroundReach,
  ENVIRONMENT_TWEEN_SECONDS,
  environmentTweenAmount,
  getWorldLighting,
  KEY_SHADOW_NORMAL_BIAS_PER_RADIUS,
  KEY_TOP_COSINE,
  KEY_WALL_COSINE,
  keyDominantLighting,
  keyLightFollow,
  keyShadowExtent,
  keyShadowNormalBias,
  landingGroundBlend,
  terrainHazeRange,
  terrainStageRange,
} from "../src/lib/world-lighting";
import {
  artDirectionSchema,
  type ArtDirection,
} from "../src/lib/art-direction";
import { ORB_DAYLIGHT } from "../src/lib/landing-orb-visuals";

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

  it("lights art directions that set light intensities key-first at model 1's exposure, keeping every hue", () => {
    expect(AUTHORED_LIGHTING_MODEL).toBe(2);
    const authored = artDirectionSchema.parse({
      lighting: { ambient: 1.1, keyIntensity: 1.9 },
    }).lighting;
    const lighting = getWorldLighting("#dceee9", "#91b977", authored);
    // Model 1, the revert, is the earlier fill-heavy balance as authored.
    const earlier = getWorldLighting("#dceee9", "#91b977", authored, 1);
    expect(earlier.ambient).toBe(1.1);
    expect(earlier.keyIntensity).toBe(1.9);
    expect(earlier.hemisphereIntensity).toBeCloseTo(1.24, 2);
    expect(earlier.environmentIntensity).toBe(0.72);
    // Ambient 1.1 sits 52% of the way along the schema's 0.45-1.7 range.
    const mapped = authoredFill(1.1);
    expect(mapped.ambient).toBeCloseTo(0.18 + 0.22 * 0.52, 9);
    expect(mapped.hemisphere).toBeCloseTo(0.3 + 0.3 * 0.52, 9);
    expect(mapped.environment).toBe(0.42);
    // Every light, the key included, takes one exposure gain; the fill is
    // the mapped fill, dimmed evenly.
    const gain = lighting.keyIntensity / 1.9;
    expect(gain).toBeGreaterThan(1);
    expect(gain).toBeLessThanOrEqual(AUTHORED_MAX_EXPOSURE_GAIN);
    const share = lighting.ambient / (mapped.ambient * gain);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThanOrEqual(1);
    expect(
      lighting.hemisphereIntensity / (mapped.hemisphere * gain),
    ).toBeCloseTo(share, 12);
    expect(
      lighting.environmentIntensity / (mapped.environment * gain),
    ).toBeCloseTo(share, 12);
    // The key now outweighs the fill: under half model 1's ambient per unit
    // of key.
    expect(lighting.ambient / lighting.keyIntensity).toBeLessThan(
      earlier.ambient / earlier.keyIntensity / 2,
    );
    // Hues, reflections, shadow softness and the software renderer's own
    // exposure are model 1's: only the WebGL intensities changed.
    const { ambient, hemisphereIntensity, environmentIntensity, keyIntensity, ...rest } =
      lighting;
    const {
      ambient: _ambient,
      hemisphereIntensity: _hemisphere,
      environmentIntensity: _environment,
      keyIntensity: _key,
      ...earlierRest
    } = earlier;
    expect([ambient, hemisphereIntensity, environmentIntensity, keyIntensity].every(Number.isFinite)).toBe(true);
    expect(rest).toEqual(earlierRest);
    expect(lighting.keyColor).toBe("#ffe1b5");
    expect(lighting.hemisphereSky).toBe("#d3eae9");
    expect(lighting.hemisphereGround).toBe("#95b476");
    expect(lighting.softwareExposure).toBeCloseTo(
      0.94 * ((1.1 * 0.65 + 1.9 * 0.35) / (1.18 * 0.65 + 2.14 * 0.35)),
      12,
    );
    expect(getWorldLighting("#dceee9", "#91b977").softwareExposure).toBe(0.94);
  });

  it("maps the authored ambient range linearly onto model 2's fill", () => {
    expect(authoredFill(0.45)).toEqual({
      ambient: 0.18,
      hemisphere: 0.3,
      environment: 0.42,
    });
    expect(authoredFill(1.7).ambient).toBeCloseTo(0.4, 12);
    expect(authoredFill(1.7).hemisphere).toBeCloseTo(0.6, 12);
    // Clamped at the ends and safe for malformed input.
    expect(authoredFill(3)).toEqual(authoredFill(1.7));
    expect(authoredFill(0)).toEqual(authoredFill(0.45));
    expect(authoredFill(Number.NaN)).toEqual(authoredFill(0.45));
    // More authored ambient never means less fill.
    let previous = authoredFill(0.45);
    for (let ambient = 0.5; ambient <= 1.7; ambient += 0.05) {
      const next = authoredFill(ambient);
      expect(next.ambient).toBeGreaterThanOrEqual(previous.ambient);
      expect(next.hemisphere).toBeGreaterThanOrEqual(previous.hemisphere);
      previous = next;
    }
  });

  it("dims the mapped fill for a weak key and restores the reference exposure with one gain", () => {
    const reference = { ambient: 1.1, hemisphere: 1.2, environment: 0.72 };
    const fill = (
      light: { ambient: number; hemisphere: number; environment: number },
      luminance: number,
    ) =>
      light.ambient +
      luminance * (light.hemisphere + Math.PI * 0.9 * light.environment);
    const top = (
      light: { ambient: number; hemisphere: number; environment: number },
      key: number,
      sky: number,
    ) => fill(light, sky) + key * KEY_TOP_COSINE;
    // A strong key keeps the whole mapped fill; the gain alone restores the
    // reference's key-lit top.
    const strong = keyDominantLighting(0.8, 1.4, 0.3, 0.3, reference);
    const mapped = authoredFill(0.8);
    expect(strong.keyGain).toBeGreaterThan(1);
    expect(strong.ambient).toBeCloseTo(mapped.ambient * strong.keyGain, 12);
    expect(strong.environment).toBeCloseTo(
      mapped.environment * strong.keyGain,
      12,
    );
    expect(top(strong, 1.4 * strong.keyGain, 0.3)).toBeCloseTo(
      top(reference, 1.4, 0.3),
      9,
    );
    // A weak key under a bright sky dims the fill evenly until a wall facing
    // the key is AUTHORED_MIN_KEY_CONTRAST times one facing away, at the same
    // exposure.
    const weak = keyDominantLighting(0.8, 0.6, 0.6, 0.6, reference);
    const share = weak.ambient / (mapped.ambient * weak.keyGain);
    expect(share).toBeLessThan(1);
    expect(weak.hemisphere / (mapped.hemisphere * weak.keyGain)).toBeCloseTo(
      share,
      12,
    );
    expect(
      (fill(weak, 0.6) + 0.6 * weak.keyGain * KEY_WALL_COSINE) /
        fill(weak, 0.6),
    ).toBeCloseTo(AUTHORED_MIN_KEY_CONTRAST, 9);
    expect(top(weak, 0.6 * weak.keyGain, 0.6)).toBeCloseTo(
      top(reference, 0.6, 0.6),
      9,
    );
    // A key too faint for that contrast within the gain limit keeps the
    // exposure and settles for less contrast.
    const bright = { ambient: 1.7, hemisphere: 1.24, environment: 0.72 };
    const faint = keyDominantLighting(1.7, 0.05, 0.8, 0.8, bright);
    expect(faint.keyGain).toBeCloseTo(AUTHORED_MAX_EXPOSURE_GAIN, 12);
    expect(top(faint, 0.05 * faint.keyGain, 0.8)).toBeCloseTo(
      top(bright, 0.05, 0.8),
      9,
    );
    // Never darker than the mapped fill's own exposure, and safe for
    // malformed input.
    for (const light of [
      keyDominantLighting(Number.NaN, -1, -1, Number.NaN, reference),
      keyDominantLighting(0.45, Number.NaN, Number.NaN, 0.2, reference),
      keyDominantLighting(1.7, 0, 0, 0, reference),
    ]) {
      for (const value of Object.values(light))
        expect(Number.isFinite(value)).toBe(true);
      expect(light.keyGain).toBeGreaterThanOrEqual(1);
      expect(light.keyGain).toBeLessThanOrEqual(AUTHORED_MAX_EXPOSURE_GAIN);
    }
    expect(AUTHORED_MIN_KEY_CONTRAST).toBeGreaterThanOrEqual(1.7);
    // The cosines are the workspace key's horizontal and vertical shares.
    const [x, y, z] = ORB_DAYLIGHT.keyPosition;
    expect(KEY_WALL_COSINE).toBeCloseTo(Math.hypot(x, z) / Math.hypot(x, y, z), 12);
    expect(KEY_TOP_COSINE).toBeCloseTo(y / Math.hypot(x, y, z), 12);
  });

  // Port of the detail investigation's contrast model (ratio.js): three's
  // lights in raw units, image-based diffuse times pi (not divided by pi) at
  // the formations' envMapIntensity 0.9, and environment radiance taken from
  // the sky and ground colours. Lit and shaded walls face toward and away
  // from the key's horizontal direction; the top faces up.
  function contrastModel(
    sky: string,
    ground: string,
    authored?: ArtDirection["lighting"],
    model?: 1 | 2,
  ) {
    const linear = (hex: string) =>
      [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) =>
          c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
        );
    const luminance = (hex: string) => {
      const [r, g, b] = linear(hex);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const lighting = getWorldLighting(sky, ground, authored, model);
    const hemisphereSky = luminance(lighting.hemisphereSky);
    const hemisphereGround = luminance(lighting.hemisphereGround);
    const key = luminance(lighting.keyColor) * lighting.keyIntensity;
    const skyRadiance = luminance(sky);
    const groundRadiance = luminance(ground);
    const length = Math.hypot(-8, 14, 7);
    const toKey = [-8 / length, 14 / length, 7 / length];
    const irradiance = (normal: number[]) => {
      const facing = Math.max(
        0,
        normal[0] * toKey[0] + normal[1] * toKey[1] + normal[2] * toKey[2],
      );
      const up = 0.5 * normal[1] + 0.5;
      const hemisphere =
        (hemisphereGround * (1 - up) + hemisphereSky * up) *
        lighting.hemisphereIntensity;
      const image =
        Math.PI *
        (groundRadiance * (1 - up) + skyRadiance * up) *
        lighting.environmentIntensity *
        0.9;
      return lighting.ambient + hemisphere + image + key * facing;
    };
    const across = Math.hypot(toKey[0], toKey[2]);
    const lit = irradiance([toKey[0] / across, 0, toKey[2] / across]);
    const shaded = irradiance([-toKey[0] / across, 0, -toKey[2] / across]);
    return { ratio: lit / shaded, lit, shaded, top: irradiance([0, 1, 0]) };
  }

  // The 11 art directions with authored light in the 100 recorded worlds
  // (several worlds share a set).
  const clockwork = ["#22283e", "#383447", { keyColor: "#ffe3ba", keyIntensity: 1.3, ambient: 0.65, horizon: "#41415d" }] as const;
  const tidepool = ["#dceee9", "#dccca8", { keyColor: "#fff0d5", keyIntensity: 1.25, ambient: 0.8, horizon: "#dceee9" }] as const;
  const courier = ["#dce7f0", "#8996ad", { keyColor: "#fff2d7", keyIntensity: 1.5, ambient: 0.8, horizon: "#dce7f0" }] as const;
  const storybook = ["#151a38", "#e05029", { keyColor: "#b8c7eb", keyIntensity: 0.7, ambient: 0.6 }] as const;
  const astra = ["#dce4eb", "#384754", { keyColor: "#fff0d8", keyIntensity: 1.3, ambient: 0.9, horizon: "#dce4eb" }] as const;
  const recorded: (readonly [string, string, ArtDirection["lighting"]])[] = [
    clockwork, // follow-up before
    clockwork, // follow-up after
    tidepool,
    courier, // lantern appearance scene
    courier, // courier model scene
    clockwork, // clockwork theatre scene
    courier, // lantern appearance world
    clockwork, // clockwork theatre world
    courier, // courier model world
    storybook,
    astra,
  ];
  // Every catalog starter authors its light (the recipes in
  // catalog-scene-kit-starters.ts: sky, ground, key, intensity, ambient,
  // horizon), as does the night-lamp prefab (interaction-motion-prefabs.ts:
  // it sets the sky and light and keeps the world's ground, here a meadow,
  // stone and sand).
  const starter = (
    sky: string,
    ground: string,
    keyColor: string,
    keyIntensity: number,
    ambient: number,
    horizon: string,
  ) => [sky, ground, { keyColor, keyIntensity, ambient, horizon }] as const;
  const starters = [
    starter("#141f39", "#538b72", "#98ace5", 0.48, 0.45, "#2e3651"), // lantern-planet
    starter("#d6ece5", "#425f57", "#fff1d1", 1.85, 1.06, "#a5c6b2"), // forest-lookout
    starter("#e5e9c9", "#799460", "#ffe1aa", 1.82, 1.1, "#d7b98b"), // village-farm
    starter("#efece0", "#514a52", "#ffdfb4", 1.62, 1.13, "#dfbd99"), // cozy-diner
    starter("#303149", "#62626f", "#bdaed3", 0.69, 0.5, "#605676"), // haunted-ruins
    starter("#544753", "#896657", "#edcda1", 1.17, 0.66, "#997560"), // cave-expedition
    starter("#342e50", "#b0aeb9", "#dbe5fa", 1.6, 0.85, "#a192b9"), // lunar-outpost
    starter("#cfdae6", "#6b7380", "#fff4db", 1.58, 1.12, "#a3adb9"), // city-rail
    starter("#687189", "#353d52", "#bccbe5", 1.09, 0.58, "#8a99ad"), // factory-workshop
    starter("#367589", "#a39980", "#b7f3e8", 1.27, 1.02, "#49929c"), // underwater-garden
    starter("#657984", "#536e74", "#f3c6ab", 0.96, 0.51, "#bb9b86"), // harbor-lantern
    starter("#6c7392", "#404860", "#fbdbac", 1.32, 0.93, "#8a82a0"), // arcade-maze
  ];
  const nightLamp = { keyColor: "#99b2fa", keyIntensity: 0.45, ambient: 0.45, horizon: "#292447" };
  const nightLampWorlds = ["#91b977", "#55505a", "#dccca8"].map(
    (ground) => ["#13182f", ground, nightLamp] as const,
  );

  it("separates lit and shaded faces at least 1.7x for every recorded, starter and prefab lighting set", () => {
    expect(recorded).toHaveLength(11);
    expect(starters).toHaveLength(12);
    for (const [sky, ground, authored] of [
      ...recorded,
      ...starters,
      ...nightLampWorlds,
    ]) {
      expect(authored?.ambient ?? authored?.keyIntensity).toBeDefined();
      const { ratio } = contrastModel(sky, ground, authored);
      expect(ratio, `${sky} ${ground}`).toBeGreaterThanOrEqual(1.7);
    }
    // The default sunlit balance the model is matched against.
    expect(contrastModel("#dceee9", "#91b977").ratio).toBeGreaterThan(1.7);
  });

  it("keeps model 1's exposure on key-lit tops and darkens only shaded faces", () => {
    for (const [sky, ground, authored] of [
      ...recorded,
      ...starters,
      ...nightLampWorlds,
    ]) {
      const now = contrastModel(sky, ground, authored);
      const earlier = contrastModel(sky, ground, authored, 1);
      const label = `${sky} ${ground}`;
      // Lit tops (the ground, roofs, heads) keep model 1's exposure. The
      // renderer estimates image-based fill from the hemisphere colours its
      // environment map is built from; this model takes the raw sky colour,
      // darker at night, so night sets read up to about a tenth brighter.
      expect(now.top / earlier.top, label).toBeGreaterThan(0.97);
      expect(now.top / earlier.top, label).toBeLessThan(1.12);
      // Lit walls never brighten past model 1; shaded walls darken.
      expect(now.lit / earlier.lit, label).toBeLessThan(1.02);
      expect(now.shaded / earlier.shaded, label).toBeLessThan(0.8);
    }
  });

  it("leaves every sunlit profile byte-identical", () => {
    // Recorded from the renderer before the authored rebalance.
    expect(JSON.stringify(getWorldLighting("#dceee9", "#91b977"))).toBe(
      '{"night":false,"skyTop":"#dceee9","horizon":"#cfe3d0","ambient":0.17,"hemisphereSky":"#d3eae9","hemisphereGround":"#95b476","hemisphereIntensity":0.26,"environmentIntensity":0.4,"keyColor":"#ffe1b5","keyIntensity":1.75,"catalogReflectionIntensity":1.04,"shadowRadius":1.6,"softwareExposure":0.94,"terrainStage":0.6}',
    );
    expect(JSON.stringify(getWorldLighting("#111927", "#91b977"))).toBe(
      '{"night":true,"skyTop":"#111927","horizon":"#1c2630","ambient":0.15,"hemisphereSky":"#435271","hemisphereGround":"#88ad77","hemisphereIntensity":0.24,"environmentIntensity":0.36,"keyColor":"#bccbf1","keyIntensity":1.3,"catalogReflectionIntensity":0.15,"shadowRadius":2.2,"softwareExposure":0.78,"terrainStage":0}',
    );
    expect(JSON.stringify(getWorldLighting("#4a5a8a", "#91b977"))).toBe(
      '{"night":false,"skyTop":"#4a5a8a","horizon":"#586b8a","ambient":0.16000503100367547,"hemisphereSky":"#6177a2","hemisphereGround":"#8fb177","hemisphereIntensity":0.2500050310036755,"environmentIntensity":0.38001006200735093,"keyColor":"#ded6d3","keyIntensity":1.5251131975826984,"catalogReflectionIntensity":0.5952238796635587,"shadowRadius":1.899849069889736,"softwareExposure":0.8600402480294038,"terrainStage":0.30015093011026434}',
    );
    // Colour-only art directions stay on the sunlit balance.
    expect(
      getWorldLighting("#dceee9", "#91b977", {
        keyColor: "#6efafb",
        horizon: "#51415f",
      }).ambient,
    ).toBe(0.17);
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
    // The parcel is about 98% opaque by p = 0.9 and still in the planet colour.
    expect(landingGroundBlend(0.9)).toBe(0);
    expect(landingGroundBlend(0.95)).toBeCloseTo(0.5, 5);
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

  it("pushes receivers out by enough shadow texels for the PCF radius", () => {
    const texel = (extent: number, size: number) => (2 * extent) / size;
    // A hard shadow keeps the 1.5-texel floor: a close play camera's 10 m
    // box on a 2048 map has 9.8 mm texels, so contact shadows of parts
    // thinner than the old fixed 5 cm survive.
    expect(keyShadowNormalBias(10, 2048, 0)).toBeCloseTo(1.5 * texel(10, 2048), 12);
    expect(keyShadowNormalBias(10, 2048, 1.2)).toBeCloseTo(1.5 * texel(10, 2048), 12);
    // Softer shadows push out 0.8 texel per texel of radius plus 0.4: the
    // sunlit day (1.6), sunlit night (2.2) and authored day (3.4) radii.
    for (const radius of [1.6, 2.2, 3.4])
      expect(
        keyShadowNormalBias(12, 1024, radius) / texel(12, 1024),
      ).toBeCloseTo(KEY_SHADOW_NORMAL_BIAS_PER_RADIUS * radius + 0.4, 12);
    expect(keyShadowNormalBias(12, 2048, 3.4) / texel(12, 2048)).toBeCloseTo(3.12, 12);
    // Enough for the outermost Vogel tap (0.95 of the radius) plus half a
    // texel of hardware filtering on a wall facing the workspace key, the
    // steepest lit face (sin of its angle to the key is KEY_TOP_COSINE).
    for (let radius = 0; radius <= 5; radius += 0.25)
      expect(
        keyShadowNormalBias(20, 2048, radius) / texel(20, 2048),
      ).toBeGreaterThanOrEqual(
        (Math.sqrt(4.5 / 5) * radius + 0.5) * KEY_TOP_COSINE,
      );
    // The close play camera stays near the old 5 cm on a phone's 1024 map,
    // and the widest phone box scales with its 9.4 cm texels.
    expect(keyShadowNormalBias(keyShadowExtent(11), 2048, 3.4)).toBeLessThan(0.05);
    expect(keyShadowNormalBias(keyShadowExtent(11), 1024, 1.6)).toBeLessThan(0.05);
    expect(keyShadowNormalBias(48, 1024, 3.4)).toBeCloseTo(3.12 * 0.09375, 12);
    for (const bias of [
      keyShadowNormalBias(Number.NaN, 2048, 2),
      keyShadowNormalBias(12, 0, Number.NaN),
      keyShadowNormalBias(-1, Number.POSITIVE_INFINITY, -3),
    ]) {
      expect(Number.isFinite(bias)).toBe(true);
      expect(bias).toBeGreaterThan(0);
    }
  });
});
