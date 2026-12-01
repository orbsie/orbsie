import { describe, expect, it } from "vitest";
import { DataTexture, MeshStandardMaterial } from "three";
import { applyCatalogReflections } from "../src/lib/catalog-reflections";
import { getWorldLighting } from "../src/lib/world-lighting";

describe("shared world lighting", () => {
  it("uses the default authored environment as daylight", () => {
    const lighting = getWorldLighting("#dceee9", "#91b977");

    expect(lighting.night).toBe(false);
    expect(lighting.skyTop).toBe("#dceee9");
    expect(lighting.horizon).not.toBe(lighting.skyTop);
    expect(lighting.keyColor).toBe("#ffe1b5");
    expect(lighting.softwareExposure).toBeLessThanOrEqual(1);
    expect(lighting.softwareExposure).toBeGreaterThan(0.9);
    expect(lighting.catalogReflectionIntensity).toBeGreaterThan(1);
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
    expect(lighting.keyIntensity).toBe(2.14);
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
