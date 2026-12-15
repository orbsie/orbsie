import * as THREE from "three";

/** Texels along each side of the ground-detail noise tile. */
export const TERRAIN_NOISE_SIZE = 64;

/**
 * A tileable, smooth value-noise tile (0 to 255): two octaves on lattices of
 * `cells` and `2 * cells` per side, smoothstep-interpolated and wrapped, so
 * texel 0 continues texel `size - 1` in both directions. Deterministic.
 */
export function terrainNoiseData(
  size = TERRAIN_NOISE_SIZE,
  cells = 8,
): Uint8Array {
  const octave = (period: number, seed: number) => {
    const lattice = new Float32Array(period * period);
    let state = seed >>> 0;
    for (let index = 0; index < lattice.length; index += 1) {
      // mulberry32
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      lattice[index] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return (x: number, y: number) => {
      const gx = (x / size) * period;
      const gy = (y / size) * period;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const fx = gx - x0;
      const fy = gy - y0;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const at = (cx: number, cy: number) =>
        lattice[(cy % period) * period + (cx % period)];
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * ux;
      const bottom =
        at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * ux;
      return top + (bottom - top) * uy;
    };
  };
  const broad = octave(cells, 0x0eb5e);
  const fine = octave(cells * 2, 0x91b977);
  const values = new Float32Array(size * size);
  let low = Infinity;
  let high = -Infinity;
  for (let y = 0; y < size; y += 1)
    for (let x = 0; x < size; x += 1) {
      // Sample texel centres so the tile wraps without a seam.
      const value =
        broad(x + 0.5, y + 0.5) * 0.65 + fine(x + 0.5, y + 0.5) * 0.35;
      values[y * size + x] = value;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  const data = new Uint8Array(size * size);
  const range = Math.max(high - low, 1e-6);
  for (let index = 0; index < data.length; index += 1)
    data[index] = Math.round(((values[index] - low) / range) * 255);
  return data;
}

/** The ground-detail noise as a repeating, mipmapped single-channel texture. */
export function createTerrainNoiseTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    terrainNoiseData(),
    TERRAIN_NOISE_SIZE,
    TERRAIN_NOISE_SIZE,
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  // Mipmaps fade the detail to its neutral mean before it can shimmer.
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
