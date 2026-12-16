import type { DetailRng } from "./types";

/** 32-bit FNV-1a over UTF-16 code units, used only to seed the stream. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Seeded xorshift32 stream keyed by (generator id, version, seed). Integer
 * arithmetic keeps it identical on every JavaScript engine, so a spec always
 * expands to the same recipe and bakes once.
 */
export function createDetailRng(
  id: string,
  version: number,
  seed: number,
): DetailRng {
  let state = fnv1a(`${id}@${version}#${seed}`) || 0x9e3779b9;
  // Discard the first outputs so nearby seeds diverge immediately.
  const step = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
  for (let index = 0; index < 4; index += 1) step();
  const next = () => step() / 4294967296;
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    jitter: (amount) => (next() * 2 - 1) * amount,
    pick: (items) => items[Math.floor(next() * items.length)],
    chance: (probability) => next() < probability,
  };
}
