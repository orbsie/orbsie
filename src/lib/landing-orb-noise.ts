function lattice(x: number, y: number, z: number, seed: number) {
  let hash =
    Math.imul(x, 1597334677) ^
    Math.imul(y, 3812015801) ^
    Math.imul(z, 2798796415) ^
    Math.imul(seed, 2654435761);
  hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967295;
}

function fade(t: number) {
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/** Coherent variation in sphere-local space, including across the UV seam. */
export function orbNoise(
  x: number,
  y: number,
  z: number,
  rate: number,
  seed: number,
) {
  const u = (x * 0.8 + y * 0.48 + z * 0.36) * rate;
  const v = (-x * 0.6 + y * 0.64 + z * 0.48) * rate;
  const w = (-y * 0.6 + z * 0.8) * rate;
  const i = Math.floor(u),
    j = Math.floor(v),
    k = Math.floor(w);
  const a = fade(u - i),
    b = fade(v - j),
    c = fade(w - k);
  const slice = (depth: number) =>
    mix(
      mix(lattice(i, j, depth, seed), lattice(i + 1, j, depth, seed), a),
      mix(
        lattice(i, j + 1, depth, seed),
        lattice(i + 1, j + 1, depth, seed),
        a,
      ),
      b,
    );
  return mix(slice(k), slice(k + 1), c);
}

export function orbSurfaceGrain(x: number, y: number, z: number, seed: number) {
  return (
    orbNoise(x, y, z, 54, seed) * 0.48 +
    orbNoise(x, y, z, 107, seed + 13) * 0.34 +
    orbNoise(x, y, z, 192, seed + 29) * 0.18
  );
}

/** Multi-octave fractal Brownian motion in sphere-local 3D space. */
export function orbFbm(
  x: number,
  y: number,
  z: number,
  baseRate: number,
  seed: number,
  octaves = 3,
) {
  let value = 0;
  let amplitude = 0.5;
  let weight = 0;
  let rate = baseRate;
  for (let octave = 0; octave < octaves; octave++) {
    value += orbNoise(x, y, z, rate, seed + octave * 37) * amplitude;
    weight += amplitude;
    rate *= 2.04;
    amplitude *= 0.5;
  }
  return value / weight;
}

/** Ridged multifractal noise (0..1) for crisp spines, canyons, cracks, and veins. */
export function orbRidged(
  x: number,
  y: number,
  z: number,
  baseRate: number,
  seed: number,
  octaves = 3,
) {
  let value = 0;
  let amplitude = 0.5;
  let weight = 0;
  let rate = baseRate;
  for (let octave = 0; octave < octaves; octave++) {
    const ridge = 1 - Math.abs(orbNoise(x, y, z, rate, seed + octave * 53) * 2 - 1);
    value += ridge * ridge * amplitude;
    weight += amplitude;
    rate *= 2.08;
    amplitude *= 0.5;
  }
  return value / weight;
}

/** Domain-warp a unit sphere direction by coherent 3D noise for organic forms. */
export function orbDomainWarp(
  x: number,
  y: number,
  z: number,
  rate: number,
  strength: number,
  seed: number,
): readonly [number, number, number] {
  const wx = (orbNoise(x, y, z, rate, seed) - 0.5) * strength;
  const wy = (orbNoise(x, y, z, rate, seed + 71) - 0.5) * strength;
  const wz = (orbNoise(x, y, z, rate, seed + 149) - 0.5) * strength;
  const nx = x + wx;
  const ny = y + wy;
  const nz = z + wz;
  const inv = 1 / Math.hypot(nx, ny, nz);
  return [nx * inv, ny * inv, nz * inv];
}
