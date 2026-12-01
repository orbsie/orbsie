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
