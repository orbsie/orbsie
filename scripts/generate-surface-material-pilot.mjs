import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { zlibSync } from "fflate";

const size = 256;
const area = size * size;
const tile = new URL("../public/materials/", import.meta.url);
const manifest = new URL("../src/lib/surface-material-library.json", import.meta.url);

// Palettes describe the low and high albedo of each surface. No directional
// lighting is baked into the colors.
const samples = [
  ["packed-earth", "Packed Earth", "earth", ["soil", "ground", "dirt", "dry"], "#49382a", "#977052", 1.2, 0.92, 0, "earth"],
  ["red-sand-ripples", "Red Sand Ripples", "earth", ["desert", "dune", "sand", "rust"], "#86432c", "#cc8657", 0.8, 0.96, 0, "sand"],
  ["mossy-forest-floor", "Mossy Forest Floor", "earth", ["moss", "soil", "green", "forest"], "#373124", "#687d40", 0.9, 0.9, 0, "moss"],
  ["white-oak-grain", "White Oak Grain", "wood", ["timber", "grain", "oak", "light"], "#87704f", "#d2af7b", 0.65, 0.66, 0, "grain"],
  ["dark-walnut-planks", "Dark Walnut Planks", "wood", ["floor", "timber", "planks", "walnut"], "#342419", "#896042", 1.6, 0.55, 0, "plank"],
  ["silvered-bark", "Silvered Bark", "wood", ["tree", "bark", "weathered", "gray"], "#3e3831", "#a09684", 0.55, 0.91, 0, "bark"],
  ["split-slate", "Split Slate", "stone", ["rock", "slate", "charcoal", "fractured"], "#303b41", "#7b8687", 1.25, 0.82, 0, "slate"],
  ["cream-travertine", "Cream Travertine", "stone", ["limestone", "porous", "beige", "rock"], "#9e8368", "#e1c9a4", 0.9, 0.82, 0, "travertine"],
  ["green-veined-marble", "Green Veined Marble", "stone", ["marble", "veins", "polished", "green"], "#233f36", "#c6ccb0", 1.3, 0.31, 0, "marble"],
  ["river-pebbles", "River Pebbles", "stone", ["cobble", "gravel", "rounded", "river"], "#383733", "#a99e8a", 0.75, 0.76, 0, "pebbles"],
  ["satin-brass", "Satin Brass", "metal", ["brushed", "gold", "hardware", "brass"], "#9a6634", "#d3ad6e", 0.35, 0.37, 1, "brush"],
  ["hammered-copper", "Hammered Copper", "metal", ["copper", "dimpled", "warm", "hammered"], "#83432d", "#ca825c", 0.35, 0.44, 1, "hammer"],
  ["steel-tread-plate", "Steel Tread Plate", "metal", ["steel", "diamond", "industrial", "nonslip"], "#646e75", "#9da8aa", 0.6, 0.49, 1, "tread"],
  ["natural-linen", "Natural Linen", "textile", ["linen", "woven", "fabric", "beige"], "#807467", "#c1b19a", 0.28, 0.94, 0, "weave"],
  ["indigo-denim", "Indigo Denim", "textile", ["twill", "denim", "fabric", "blue"], "#263e57", "#7294aa", 0.2, 0.91, 0, "twill"],
  ["oxblood-velvet", "Oxblood Velvet", "textile", ["velvet", "pile", "fabric", "red"], "#431f2a", "#88404c", 0.55, 0.86, 0, "velvet"],
  ["jade-crackle-glaze", "Jade Crackle Glaze", "glaze", ["ceramic", "celadon", "green", "crackle"], "#355a52", "#7db29a", 0.38, 0.31, 0, "crackle"],
  ["cobalt-ceramic-tile", "Cobalt Ceramic Tile", "glaze", ["ceramic", "tile", "blue", "grout"], "#354f6d", "#2d66aa", 0.48, 0.28, 0, "tile"],
  ["graphite-rubber", "Graphite Rubber", "rubber", ["rubber", "black", "matte", "pebbled"], "#292c2c", "#4b4f4e", 0.2, 0.86, 0, "rubber"],
  ["ribbed-rubber", "Ribbed Rubber", "rubber", ["rubber", "ribbed", "mat", "nonslip"], "#1f2427", "#515d61", 0.4, 0.79, 0, "rib"],
  ["warm-limewash", "Warm Limewash", "paint", ["plaster", "wall", "chalk", "cream"], "#b49a7e", "#e0c9ab", 1.2, 0.94, 0, "wash"],
  ["aged-sage-paint", "Aged Sage Paint", "paint", ["green", "paint", "chipped", "weathered"], "#716956", "#9aa98b", 0.9, 0.72, 0, "paint"],
  ["amber-scallops", "Amber Scallops", "stylized", ["scales", "scallops", "amber", "ornament"], "#925222", "#eab75d", 0.64, 0.55, 0, "scales"],
  ["pastel-terrazzo", "Pastel Terrazzo", "stylized", ["terrazzo", "chips", "pastel", "composite"], "#cab9ac", "#e6d4c4", 0.8, 0.57, 0, "terrazzo"],
];

const clamp = (x) => Math.min(1, Math.max(0, x));
const frac = (x) => x - Math.floor(x);
const mix = (a, b, t) => a + (b - a) * t;
const wave = (x) => 0.5 + 0.5 * Math.sin(2 * Math.PI * x);
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function hash(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 144664877);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrap = (x, limit) => x - limit * Math.floor(x / limit);
function noise(u, v, cols, rows, seed) {
  const x = u * cols;
  const y = v * rows;
  const left = Math.floor(x);
  const top = Math.floor(y);
  const sample = (i, j) => hash(wrap(i, cols), wrap(j, rows), seed);
  const dx = smooth(0, 1, frac(x));
  const dy = smooth(0, 1, frac(y));
  return mix(
    mix(sample(left, top), sample(left + 1, top), dx),
    mix(sample(left, top + 1), sample(left + 1, top + 1), dx),
    dy,
  );
}

function cells(u, v, count, seed, jitter = 0.72) {
  const x = u * count;
  const y = v * count;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let nearest = Infinity;
  let next = Infinity;
  let color = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const i = ix + dx;
      const j = iy + dy;
      const a = wrap(i, count);
      const b = wrap(j, count);
      const sx = i + 0.5 + jitter * (hash(a, b, seed) - 0.5);
      const sy = j + 0.5 + jitter * (hash(a, b, seed + 1) - 0.5);
      const distance = (sx - x) ** 2 + (sy - y) ** 2;
      if (distance < nearest) {
        next = nearest;
        nearest = distance;
        color = hash(a, b, seed + 2);
      } else if (distance < next) {
        next = distance;
      }
    }
  }
  return { radius: Math.sqrt(nearest), edge: Math.sqrt(next) - Math.sqrt(nearest), color };
}

// Samples return tonal variation, relief, occlusion, roughness variation, and
// optionally a chip color. Relief is differentiated with wraparound below.
function surface(kind, u, v, seed) {
  const n = (x, y, offset = 0) => noise(u, v, x, y, seed + offset);
  const broad = n(4, 4);
  const mid = n(13, 13, 3);
  const fine = n(53, 53, 7);
  switch (kind) {
    case "earth": {
      const grit = smooth(0.64, 0.88, n(35, 38, 4));
      return [0.40 * broad + 0.34 * mid + 0.24 * fine + 0.17 * grit, 0.38 * mid + 0.18 * fine + 0.16 * grit, 0.86 + 0.13 * mid, grit - 0.5];
    }
    case "sand": {
      const crest = wave(v * 13 + 0.65 * n(4, 6, 4) + 0.27 * wave(u * 2)) ** 2;
      return [0.24 + 0.38 * crest + 0.24 * broad + 0.08 * fine, 0.42 * crest + 0.05 * fine, 0.91 + 0.08 * crest, 0];
    }
    case "moss": {
      const moss = smooth(0.3, 0.72, 0.45 * broad + 0.38 * mid + 0.17 * fine);
      return [0.10 + 0.80 * moss + 0.10 * fine, 0.40 * moss + 0.17 * fine, 0.85 + 0.15 * moss, moss - 0.5];
    }
    case "grain":
    case "plank":
    case "bark": {
      const knots = n(7, 3, 5);
      const fiber = wave(38 * u + 3.0 * knots + 1.5 * n(13, 5, 4));
      const split = 1 - smooth(0.05, 0.24, fiber);
      const plank = Math.floor(u * 7);
      const seam = Math.min(frac(u * 7), 1 - frac(u * 7));
      const joint = frac(v * 2 + hash(plank % 7, 0, seed));
      const board = smooth(0.005, 0.035, Math.min(seam, joint, 1 - joint));
      if (kind === "plank") return [board * (0.38 + 0.29 * fiber + 0.26 * hash(plank % 7, 1, seed)), 0.36 * board + 0.09 * fiber, 0.59 + 0.39 * board, fiber - 0.5];
      if (kind === "bark") return [0.08 + 0.39 * broad + 0.47 * fiber - 0.18 * split, 0.29 * fiber - 0.16 * split + 0.15 * mid, 0.97 - 0.25 * split, split - 0.5];
      return [0.17 + 0.36 * knots + 0.35 * fiber + 0.10 * n(61, 7, 6), 0.12 * fiber + 0.08 * knots, 0.92 + 0.07 * fiber, fiber - 0.5];
    }
    case "slate": {
      const cell = cells(u + (mid - 0.5) * 0.02, v, 7, seed);
      const face = smooth(0.015, 0.13, cell.edge);
      const cleavage = wave(14 * v + 5 * u + 0.7 * mid);
      return [0.13 + 0.46 * cell.color + 0.15 * cleavage + 0.18 * face, 0.37 * face + 0.12 * cleavage + 0.08 * fine, 0.61 + 0.37 * face, cleavage - 0.5];
    }
    case "travertine": {
      const layers = wave(11 * v + 0.83 * n(5, 8, 6));
      const pores = smooth(0.65, 0.86, n(30, 61, 5)) * smooth(0.14, 0.56, layers);
      return [0.46 + 0.37 * layers + 0.11 * broad - 0.54 * pores, 0.10 * layers - 0.37 * pores, 0.98 - 0.37 * pores, pores - 0.2];
    }
    case "marble": {
      const warp = 1.6 * broad + 0.65 * mid + 0.18 * n(27, 23, 10);
      const primary = wave(3 * u + 2 * v + warp);
      const streak = smooth(0.94, 0.998, primary);
      const haze = smooth(0.62, 0.99, primary);
      return [0.11 + 0.27 * broad + 0.26 * haze + 0.49 * streak, 0.045 * mid, 1, 0.1 - 0.4 * streak];
    }
    case "pebbles": {
      const cell = cells(u, v, 10, seed);
      const stone = smooth(0.04, 0.14, cell.edge) * (1 - smooth(0.27, 0.50, cell.radius));
      return [0.12 + stone * (0.26 + 0.47 * cell.color) + 0.07 * fine, 0.54 * stone + 0.04 * fine, 0.62 + 0.37 * stone, fine - 0.5];
    }
    case "brush": {
      const striation = n(99, 5, 8);
      return [0.30 + 0.43 * striation + 0.17 * broad, 0.036 * striation, 1, striation - 0.5];
    }
    case "hammer": {
      const cell = cells(u, v, 12, seed);
      const dent = 1 - smooth(0.03, 0.53, cell.radius);
      return [0.53 + 0.15 * broad - 0.19 * dent + 0.12 * fine, 0.32 * (1 - dent) + 0.026 * fine, 0.99 - 0.17 * dent, dent - 0.5];
    }
    case "tread": {
      const tileX = u * 6;
      const tileY = v * 6;
      const x = frac(tileX) - 0.5;
      const y = frac(tileY) - 0.5;
      const flip = (Math.floor(tileX) + Math.floor(tileY)) % 2 === 0 ? 1 : -1;
      const lengthwise = Math.abs(x + y * flip);
      const crosswise = Math.abs(x - y * flip);
      const lozenge = 1 - smooth(0.65, 1, lengthwise / 0.63 + crosswise / 0.18);
      return [0.31 + 0.32 * lozenge + 0.15 * fine, 0.46 * lozenge + 0.026 * fine, 0.89 + 0.10 * lozenge, 0.2 - 0.4 * lozenge];
    }
    case "weave":
    case "twill": {
      const x = u * 32;
      const y = v * 32;
      const horizontal = kind === "twill"
        ? wrap(Math.floor(x) + Math.floor(y), 4) < 3
        : wrap(Math.floor(x) + Math.floor(y), 2) === 0;
      const warp = Math.sin(Math.PI * frac(x)) ** 0.9;
      const weft = Math.sin(Math.PI * frac(y)) ** 0.9;
      const thread = Math.max(horizontal ? weft : warp, 0.56 * (horizontal ? warp : weft));
      return [0.13 + 0.55 * thread + 0.13 * fine + 0.14 * (horizontal ? 1 : 0), 0.18 * thread, 0.66 + 0.32 * thread, fine - 0.5];
    }
    case "velvet": {
      const nap = n(22, 8, 4) * 0.5 + n(65, 17, 8) * 0.5;
      return [0.14 + 0.60 * broad + 0.27 * nap, 0.036 * nap, 0.93 + 0.06 * nap, nap - 0.5];
    }
    case "crackle": {
      const cell = cells(u + 0.021 * mid, v + 0.016 * broad, 12, seed);
      const enamel = smooth(0.01, 0.075, cell.edge);
      return [0.07 + enamel * (0.43 + 0.28 * broad + 0.13 * cell.color), 0.086 * enamel + 0.046 * broad, 0.68 + 0.31 * enamel, 0.7 - 0.8 * enamel];
    }
    case "tile": {
      const x = frac(u * 3);
      const y = frac(v * 3);
      const edge = Math.min(x, 1 - x, y, 1 - y);
      const enamel = smooth(0.026, 0.078, edge);
      const variation = hash(wrap(Math.floor(u * 3), 3), wrap(Math.floor(v * 3), 3), seed);
      return [enamel * (0.55 + 0.30 * variation + 0.12 * mid), 0.40 * enamel + 0.05 * broad, 0.60 + 0.39 * enamel, 0.88 - 1.06 * enamel, enamel < 0.28 ? [114, 119, 119] : undefined];
    }
    case "rubber": {
      const cell = cells(u, v, 32, seed);
      const grain = smooth(0.016, 0.24, cell.edge);
      return [0.33 + 0.37 * grain + 0.18 * broad, 0.10 * grain, 0.84 + 0.15 * grain, 0.5 - grain];
    }
    case "rib": {
      const ridge = smooth(0.18, 0.70, wave(u * 19));
      return [0.19 + 0.48 * ridge + 0.15 * fine, 0.48 * ridge + 0.025 * fine, 0.70 + 0.29 * ridge, fine - 0.5];
    }
    case "wash": {
      const cloud = n(8, 5, 7);
      const brush = n(42, 9, 4);
      return [0.13 + 0.38 * broad + 0.36 * cloud + 0.14 * brush, 0.09 * brush + 0.09 * mid, 0.91 + 0.08 * mid, cloud - 0.5];
    }
    case "paint": {
      const worn = smooth(0.25, 0.41, 0.54 * mid + 0.32 * broad + 0.14 * fine);
      return [0.12 + 0.66 * worn + 0.15 * broad, 0.19 * worn + 0.08 * fine, 0.81 + 0.18 * worn, 0.6 - worn];
    }
    case "scales": {
      const row = Math.floor(v * 8);
      const x = frac(u * 8 + (row % 2) * 0.5) - 0.5;
      const y = frac(v * 8);
      const arc = Math.sqrt(Math.max(0, 0.32 - x * x)) - 0.24;
      const shell = smooth(0, 0.10, y - arc);
      const rim = 1 - smooth(0.015, 0.075, Math.abs(y - arc));
      const radial = wave(4 * Math.atan2(x, y + 0.16));
      const height = shell * (1 - smooth(0.65, 1, y));
      return [0.16 + 0.39 * height + 0.30 * rim + 0.11 * radial, 0.43 * height + 0.12 * rim, 0.70 + 0.29 * height, 0.3 - rim];
    }
    case "terrazzo": {
      const cell = cells(u + 0.028 * mid, v + 0.024 * broad, 15, seed);
      const chip = cell.edge > 0.13 && cell.radius < 0.20 + 0.24 * cell.color && cell.color > 0.32;
      const palette = [[69, 111, 106], [182, 104, 97], [205, 155, 104], [94, 97, 128], [155, 131, 114]];
      const color = chip ? palette[Math.floor(cell.color * 11) % palette.length].map((value) => value + Math.round(10 * (fine - 0.5))) : undefined;
      return [0.2 + 0.57 * broad + 0.14 * fine, 0.033 * mid, 0.98, chip ? -0.2 : 0.15, color];
    }
    default:
      throw new Error(`Unknown surface pattern: ${kind}`);
  }
}

function rgb(hex) {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
}

const byte = (value) => Math.round(255 * clamp(value));
const normalByte = (value) => Math.round(127.5 * (value + 1));

function bake(sample, seed) {
  const [, , , , low, high, , roughness, metallic, kind] = sample;
  const dark = rgb(low);
  const light = rgb(high);
  const heights = new Float32Array(area);
  const pixels = new Uint8Array(area * 12);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const [tone, height, ao, rough, override] = surface(kind, (x + 0.5) / size, (y + 0.5) / size, seed);
      heights[i] = height;
      pixels.set(override ?? dark.map((channel, k) => Math.round(mix(channel, light[k], clamp(tone)))), i * 4);
      pixels[i * 4 + 3] = 255;
      pixels.set([byte(ao), byte(roughness + 0.12 * rough), byte(metallic), 255], (area * 2 + i) * 4);
    }
  }

  const heightAt = (x, y) => heights[wrap(y, size) * size + wrap(x, size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = 1.7 * (heightAt(x - 1, y) - heightAt(x + 1, y));
      const ny = 1.7 * (heightAt(x, y + 1) - heightAt(x, y - 1));
      const nz = 1 / Math.hypot(nx, ny, 1);
      pixels.set([normalByte(nx * nz), normalByte(ny * nz), normalByte(nz), 255], (area + y * size + x) * 4);
    }
  }
  return pixels;
}

await mkdir(tile, { recursive: true });
const materials = [];
for (const [index, sample] of samples.entries()) {
  const [id, label, family, tags, low, high, repeatMeters] = sample;
  const compressed = zlibSync(bake(sample, 711 + index * 613), { level: 9 });
  const sha256 = createHash("sha256").update(compressed).digest("hex");
  const color = "#" + rgb(low).map((channel, k) => Math.round(mix(channel, rgb(high)[k], 0.55)).toString(16).padStart(2, "0")).join("");
  await writeFile(new URL(`${sha256}.pbr`, tile), compressed);
  materials.push({ id, label, family, tags, size, sha256, bytes: compressed.length, repeatMeters, color });
}
await writeFile(manifest, JSON.stringify({ version: 1, materials }, null, 2) + "\n");
console.log(`Generated ${materials.length} materials (${materials.reduce((sum, material) => sum + material.bytes, 0)} compressed bytes)`);
