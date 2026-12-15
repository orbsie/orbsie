import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  createTerrainNoiseTexture,
  TERRAIN_NOISE_SIZE,
  terrainNoiseData,
} from "../src/lib/terrain-noise";

const size = TERRAIN_NOISE_SIZE;

describe("terrain noise tile", () => {
  it("is deterministic and spans the full byte range", () => {
    const data = terrainNoiseData();
    expect(data).toHaveLength(size * size);
    expect(terrainNoiseData()).toEqual(data);
    expect(Math.min(...data)).toBe(0);
    expect(Math.max(...data)).toBe(255);
    const mean = data.reduce((sum, value) => sum + value, 0) / data.length;
    expect(mean).toBeGreaterThan(96);
    expect(mean).toBeLessThan(160);
  });

  it("tiles without a seam in either direction", () => {
    const data = terrainNoiseData();
    const at = (x: number, y: number) => data[y * size + x];
    let interior = 0;
    let seamX = 0;
    let seamY = 0;
    for (let i = 0; i < size; i += 1) {
      interior = Math.max(
        interior,
        Math.abs(at(i, size / 2) - at(i, size / 2 - 1)),
        Math.abs(at(size / 2, i) - at(size / 2 - 1, i)),
      );
      seamX = Math.max(seamX, Math.abs(at(0, i) - at(size - 1, i)));
      seamY = Math.max(seamY, Math.abs(at(i, 0) - at(i, size - 1)));
    }
    // Neighbours across the wrap differ no more than neighbours inside.
    expect(seamX).toBeLessThanOrEqual(interior + 2);
    expect(seamY).toBeLessThanOrEqual(interior + 2);
  });

  it("repeats and mipmaps so distant ground fades to neutral", () => {
    const texture = createTerrainNoiseTexture();
    expect(texture.image.width).toBe(size);
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    expect(texture.wrapT).toBe(THREE.RepeatWrapping);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(texture.format).toBe(THREE.RedFormat);
    texture.dispose();
  });
});
