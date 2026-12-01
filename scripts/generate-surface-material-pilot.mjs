import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import sharp from "sharp";
import { collectionPatterns } from "./surface-material-collection.mjs";
import { zlibSync } from "fflate";

const size = 256;
const area = size * size;
const bundledTiles = new URL("../public/materials/", import.meta.url);
const stagedTiles = new URL("../assets/surface-materials/", import.meta.url);
// Preserve the first release as an offline development fallback.
const BUNDLED_PILOT_COUNT = 24;
const ornamentMask = new URL(
  "../assets/surface-materials/sources/ginkgo-fern-relief.png",
  import.meta.url,
);
const manifest = new URL(
  "../src/lib/surface-material-library.json",
  import.meta.url,
);

// Palettes describe the low and high albedo of each surface. No directional
// lighting is baked into the colors.
const pilotSamples = [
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
  ["kiln-fired-herringbone", "Kiln-Fired Herringbone", "masonry", ["brick", "clay", "herringbone", "courtyard", "pavers"], "#6f3829", "#c17b52", 1.45, 0.81, 0, "herringbone"],
  ["saltwashed-coursed-brick", "Saltwashed Coursed Brick", "masonry", ["brick", "clay", "wall", "lime", "courses"], "#855d4b", "#c4957b", 1.4, 0.91, 0, "coursed"],
  ["honed-basalt-blocks", "Honed Basalt Blocks", "masonry", ["pavers", "stone", "volcanic", "basalt", "block"], "#303638", "#696e68", 1.45, 0.63, 0, "coursed"],
  ["burnt-clay-hexagons", "Burnt Clay Hexagons", "glaze", ["ceramic", "terracotta", "hexagon", "floor", "tile"], "#824c33", "#d69f75", 0.95, 0.79, 0, "hex"],
  ["ivory-porcelain-hexagons", "Ivory Porcelain Hexagons", "glaze", ["ceramic", "porcelain", "hexagon", "tile", "white"], "#b3ae98", "#f0ebd7", 0.72, 0.41, 0, "hex"],
  ["brushed-nickel-sheet", "Brushed Nickel Sheet", "metal", ["nickel", "steel", "silver", "machined", "sheet"], "#696e69", "#acb9b1", 0.58, 0.35, 1, "cross-brush"],
  ["spun-aluminum", "Spun Aluminum", "metal", ["metal", "aluminum", "spun", "turned", "circular"], "#58666e", "#b8c5cb", 0.58, 0.41, 1, "turned"],
  ["cast-iron-skin", "Cast Iron Skin", "metal", ["iron", "cast", "pitted", "matte", "forge"], "#252b2b", "#626a66", 0.42, 0.75, 1, "casting"],
  ["oxidized-bronze", "Oxidized Bronze", "metal", ["bronze", "patina", "verdigris", "antique", "weathered"], "#4d392d", "#a97c51", 0.76, 0.6, 1, "patina"],
  ["split-bamboo-reeds", "Split Bamboo Reeds", "wood", ["bamboo", "reeds", "rattan", "screen", "timber"], "#6d623a", "#d5ba79", 0.95, 0.71, 0, "reeds"],
  ["quartersawn-ash", "Quartersawn Ash", "wood", ["ash", "timber", "straight", "furniture", "grain"], "#8a7752", "#e1cda1", 0.58, 0.58, 0, "quartersawn"],
  ["cork-aggregate", "Cork Aggregate", "wood", ["cork", "composite", "crumb", "noticeboard", "bark"], "#624026", "#bd8f5d", 0.4, 0.87, 0, "cork"],
  ["natural-vegetable-leather", "Natural Vegetable Leather", "leather", ["leather", "tan", "grain", "upholstery", "natural"], "#85522e", "#c48a54", 0.49, 0.61, 0, "leather"],
  ["dark-creased-leather", "Dark Creased Leather", "leather", ["leather", "upholstery", "creasing", "dark", "creases"], "#38251f", "#75513d", 0.7, 0.49, 0, "creases"],
  ["unbleached-burlap", "Unbleached Burlap", "textile", ["burlap", "hessian", "jute", "sack", "coarse"], "#675232", "#b29365", 0.28, 0.92, 0, "burlap"],
  ["woven-indigo-stripes", "Woven Indigo Stripes", "textile", ["cotton", "textile", "woven", "indigo", "stripe"], "#253d63", "#7f9aaf", 0.45, 0.82, 0, "stripe"],
  ["sea-green-glazed-fishscale", "Sea Green Glazed Fishscale", "glaze", ["ceramic", "glaze", "fishscale", "tile", "green"], "#2d655e", "#79aa8d", 0.55, 0.32, 0, "glazed-scale"],
  ["asphalt-with-aggregate", "Asphalt With Aggregate", "aggregate", ["asphalt", "road", "tar", "pavement", "gravel"], "#292b2b", "#6f716c", 1.4, 0.99, 0, "aggregate"],
  ["exposed-gravel-concrete", "Exposed Gravel Concrete", "aggregate", ["concrete", "aggregate", "gravel", "paver", "porous"], "#6a675d", "#b7ad91", 1.15, 0.88, 0, "aggregate"],
  ["brushed-plaster", "Brushed Plaster", "paint", ["plaster", "trowel", "stucco", "wall", "cream"], "#8a7962", "#d8c9ae", 1.4, 0.94, 0, "plaster"],
  ["raked-garden-gravel", "Raked Garden Gravel", "earth", ["gravel", "raked", "garden", "paths", "sand"], "#777363", "#c3bba3", 1.35, 0.96, 0, "raked"],
  ["crusted-snow", "Crusted Snow", "earth", ["snow", "winter", "ice", "frost", "arctic"], "#9faeb7", "#f2f5f1", 1.2, 0.84, 0, "snow"],
  ["blue-glacial-ice", "Blue Glacial Ice", "stone", ["ice", "glacial", "cracks", "frozen", "blue"], "#416b82", "#aad2d9", 1.6, 0.27, 0, "ice"],
  ["contour-engraved-polymer", "Contour-Engraved Polymer", "stylized", ["plastic", "polymer", "contour", "sci fi", "engraved"], "#282c44", "#7a88ba", 0.85, 0.61, 0, "contour"],

];

// Physical finishes of each distinct base pattern. Keep the unmodified
// recipe first so a generic prompt finds the canonical material.
const finishes = [
  { name: "", suffix: "", repeat: 1, relief: 1, contrast: 1, roughness: 0 },
  {
    name: "Fine",
    suffix: "fine",
    repeat: 0.64,
    relief: 0.64,
    contrast: 0.82,
    roughness: -0.035,
  },
  {
    name: "Broad",
    suffix: "broad",
    repeat: 1.65,
    relief: 1.3,
    contrast: 1.08,
    roughness: 0.02,
  },
  {
    name: "Soft",
    suffix: "soft",
    repeat: 1.1,
    relief: 0.62,
    contrast: 0.61,
    roughness: 0.075,
  },
  {
    name: "Weathered",
    suffix: "weathered",
    repeat: 1,
    relief: 0.95,
    contrast: 0.9,
    roughness: 0.09,
    patina: 0.28,
  },
  {
    name: "Speckled",
    suffix: "speckled",
    repeat: 0.89,
    relief: 0.9,
    contrast: 0.97,
    roughness: 0.05,
    grain: 0.28,
  },
  {
    name: "Deep Relief",
    suffix: "deep-relief",
    repeat: 1.35,
    relief: 1.75,
    contrast: 1.28,
    roughness: 0.025,
  },
];

const collection = collectionPatterns.flatMap(
  ([id, label, family, tags, low, high, repeat, roughness, metal, kind]) =>
    finishes.map((finish) => [
      finish.suffix ? `${id}-${finish.suffix}` : id,
      finish.name ? `${finish.name} ${label}` : label,
      family,
      finish.suffix ? [...new Set([...tags, finish.name.toLowerCase()])] : tags,
      low,
      high,
      Math.round(repeat * finish.repeat * 100) / 100,
      roughness,
      metal,
      kind,
      finish,
      id,
    ]),
);
const samples = [...pilotSamples, ...collection];
if (
  samples.length !== 1_000 ||
  new Set(samples.map(([id]) => id)).size !== samples.length
)
  throw new Error("The surface library must have 1,000 unique materials.");

const clamp = (x) => Math.min(1, Math.max(0, x));
const frac = (x) => x - Math.floor(x);
const mix = (a, b, t) => a + (b - a) * t;
const wave = (x) => 0.5 + 0.5 * Math.sin(2 * Math.PI * x);
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function hash(x, y, seed) {
  let h =
    Math.imul(x, 374761393) ^
    Math.imul(y, 668265263) ^
    Math.imul(seed, 144664877);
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
  return {
    radius: Math.sqrt(nearest),
    edge: Math.sqrt(next) - Math.sqrt(nearest),
    color,
  };
}

// Samples return tonal variation, relief, occlusion, roughness variation, and
// optionally a chip color. Relief is differentiated with wraparound below.
function surface(kind, u, v, seed, ornament) {
  const n = (x, y, offset = 0) => noise(u, v, x, y, seed + offset);
  const broad = n(4, 4);
  const mid = n(13, 13, 3);
  const fine = n(53, 53, 7);
  switch (kind) {
    case "lichen": {
      const crust = smooth(
        0.44,
        0.64,
        0.5 * n(6, 6, 22) + 0.32 * mid + 0.18 * fine,
      );
      const pits = smooth(0.65, 0.9, n(89, 74, 12));
      return [
        0.15 + 0.7 * crust + 0.16 * fine,
        0.16 * crust + 0.04 * fine - 0.08 * pits,
        0.96 - 0.17 * pits,
        0.47 - crust,
      ];
    }
    case "strata": {
      const shear = 0.8 * n(5, 3, 14) + 0.22 * wave(u * 2) + 0.22 * mid;
      const bed = wave(v * 21 + shear);
      const seam = smooth(0.82, 0.99, wave(v * 9 + shear * 0.6));
      return [
        0.2 + 0.36 * bed + 0.22 * broad + 0.12 * fine - 0.18 * seam,
        0.12 * bed + 0.05 * fine - 0.17 * seam,
        0.97 - 0.24 * seam,
        fine - 0.45,
      ];
    }
    case "clay": {
      const pore = smooth(0.68, 0.91, n(91, 89, 5));
      const impressions = wave(v * 17 + 0.4 * mid + 0.2 * wave(u * 3));
      const stain = smooth(0.2, 0.8, 0.55 * broad + 0.45 * mid);
      return [
        0.18 + 0.58 * stain + 0.15 * impressions,
        0.1 * impressions + 0.07 * mid - 0.08 * pore,
        0.96 - 0.21 * pore,
        impressions - 0.3,
      ];
    }
    case "basket":
    case "braid": {
      const turns = kind === "braid" ? 15 : 12;
      const x = u * turns;
      const y = v * turns;
      const cross =
        wrap(Math.floor(x) + Math.floor(y), kind === "braid" ? 3 : 2) === 0;
      const strand =
        kind === "braid"
          ? Math.sin(Math.PI * frac(x + 0.31 * Math.sin(2 * Math.PI * y))) **
            0.73
          : Math.sin(Math.PI * frac(cross ? x : y)) ** 0.65;
      const fiber = n(cross ? 88 : 12, cross ? 12 : 88, 5);
      return [
        0.18 + 0.45 * strand + 0.18 * fiber + 0.1 * broad,
        0.29 * strand + 0.035 * fiber,
        0.66 + 0.32 * strand,
        strand - 0.5,
      ];
    }
    case "chevron":
    case "checker":
    case "quilt": {
      const tiles = 8;
      const x = u * tiles;
      const stripe =
        kind === "chevron" ? 0.78 * Math.abs(frac(x / 2) - 0.5) : 0;
      const y = (v + stripe / tiles) * tiles;
      const col = Math.floor(x);
      const row = Math.floor(y);
      const dx = Math.min(frac(x), 1 - frac(x));
      const dy = Math.min(frac(y), 1 - frac(y));
      const cushion = kind === "quilt";
      const face = cushion
        ? Math.sqrt(Math.sin(Math.PI * frac(x)) * Math.sin(Math.PI * frac(y)))
        : smooth(
            0.016,
            0.075,
            kind === "chevron" ? Math.min(dx * 2, dy) : Math.min(dx, dy),
          );
      const checker = kind === "checker" && wrap(col + row, 2) === 0;
      const grain = hash(wrap(col, tiles), wrap(row, tiles), seed + 25);
      return [
        0.12 + face * ((checker ? 0.14 : 0.56) + 0.2 * grain + 0.08 * fine),
        0.33 * face + 0.035 * fine,
        0.7 + 0.27 * face,
        grain - 0.45,
      ];
    }
    case "mosaic": {
      const mosaic = cells(u + 0.016 * mid, v + 0.016 * broad, 13, seed);
      const face = smooth(0.026, 0.092, mosaic.edge);
      return [
        0.08 + face * (0.23 + 0.65 * mosaic.color + 0.1 * fine),
        0.32 * face + 0.05 * fine * face,
        0.58 + 0.41 * face,
        mosaic.color - 0.5,
      ];
    }
    case "knit": {
      const loops = u * 19;
      const course = v * 24;
      const a = wave(2 * loops + 0.45 * Math.sin(2 * Math.PI * course));
      const b = wave(course + 0.2 * wave(loops));
      const yarn = smooth(0.25, 0.86, 0.66 * a + 0.34 * b);
      return [
        0.14 + 0.55 * yarn + 0.14 * fine + 0.08 * broad,
        0.23 * yarn + 0.04 * fine,
        0.66 + 0.32 * yarn,
        fine - 0.45,
      ];
    }
    case "perforated": {
      const row = Math.floor(v * 14);
      const x = frac(u * 12 + 0.5 * wrap(row, 2)) - 0.5;
      const y = frac(v * 14) - 0.5;
      const plate = smooth(0.18, 0.26, Math.hypot(x, y));
      const mill = n(83, 5, 12);
      return [
        0.07 + plate * (0.48 + 0.24 * mill + 0.1 * mid),
        0.34 * plate + 0.024 * mill,
        0.38 + 0.61 * plate,
        0.55 - 0.7 * plate,
      ];
    }
    case "circuit": {
      const routes = u * 10 + 0.14 * Math.sin(2 * Math.PI * v * 5);
      const traces = smooth(0.82, 0.99, wave(routes));
      const junctions =
        smooth(0.92, 0.999, wave(v * 12)) * smooth(0.7, 0.95, wave(routes));
      const concentric = Math.max(traces * 0.65, junctions);
      return [
        0.14 + 0.7 * concentric + 0.08 * fine,
        0.13 * traces + 0.12 * junctions,
        0.92 + 0.06 * concentric,
        0.18 - 0.5 * concentric,
      ];
    }
    case "leaf": {
      const core = wave(3 * u + 0.36 * wave(2 * v));
      const veins = smooth(0.86, 0.99, wave(12 * v + 3.2 * core + 0.3 * mid));
      const midrib = smooth(0.9, 0.99, core);
      return [
        0.19 + 0.29 * broad + 0.3 * veins + 0.21 * midrib,
        0.08 * veins + 0.19 * midrib + 0.04 * fine,
        0.91 + 0.08 * core,
        0.35 - 0.7 * core,
      ];
    }
    case "water": {
      const left = wave(8 * v + 4 * u + 0.54 * broad);
      const right = wave(7 * u - 5 * v + 0.65 * mid);
      const crest = (left * right) ** 2;
      return [
        0.26 + 0.48 * crest + 0.15 * broad,
        0.3 * (left + right) + 0.14 * crest,
        1,
        0.18 - 0.42 * crest,
      ];
    }
    case "paper": {
      const fibers = n(74, 86, 11) * 0.6 + n(41, 12, 21) * 0.4;
      const flecks = smooth(0.74, 0.94, n(83, 91, 6));
      return [
        0.32 + 0.28 * broad + 0.31 * fibers - 0.39 * flecks,
        0.08 * fibers - 0.05 * flecks,
        0.98 - 0.12 * flecks,
        fibers - 0.52,
      ];
    }
    case "ginkgo-mask": {
      const x = Math.min(size - 1, Math.floor(wrap(u, 1) * size));
      const y = Math.min(size - 1, Math.floor(wrap(v, 1) * size));
      const relief = smooth(0.035, 0.9, ornament[y * size + x] / 255);
      return [
        0.12 + 0.72 * relief + 0.11 * mid,
        0.4 * relief + 0.029 * fine,
        0.86 + 0.13 * relief,
        0.37 - 0.6 * relief,
      ];
    }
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
    case "herringbone": {
      const x = frac(u * 3 + v * 3) * 6;
      const y = frac(v * 3 - u * 3) * 6;
      const bend = wrap(Math.floor(x) - Math.floor(y), 6) < 3;
      const across = bend ? frac(x) : frac(y);
      const along = bend ? frac(y / 3) : frac(x / 3);
      const edge = Math.min(across, 1 - across, 3 * along, 3 * (1 - along));
      const face = smooth(0.035, 0.095, edge);
      const clay = n(11, 11, 25);
      return [face * (0.38 + 0.38 * clay + 0.17 * fine), 0.35 * face + 0.06 * fine,
        0.64 + 0.35 * face, 0.5 - face, face < 0.18 ? [127, 113, 93] : undefined];
    }
    case "coursed": {
      const row = Math.floor(v * 8);
      const x = u * 4 + (row % 2) * 0.5;
      const dx = Math.min(frac(x), 1 - frac(x));
      const dy = Math.min(frac(v * 8), 1 - frac(v * 8));
      const face = smooth(0.035, 0.09, Math.min(2 * dx, dy) + 0.025 * mid);
      const block = hash(wrap(Math.floor(x), 4), wrap(row, 8), seed + 7);
      return [face * (0.22 + 0.42 * block + 0.25 * fine), 0.41 * face + 0.07 * mid,
        0.6 + 0.39 * face, 0.5 - face, face < 0.19 ? [145, 139, 124] : undefined];
    }
    case "hex": {
      // Point-up hexagons are the Voronoi cells of a staggered center grid.
      const spacing = Math.sqrt(3);
      const x = u * spacing * 6;
      const y = v * 12;
      const nearbyRow = Math.round(y / 1.5);
      let best;
      for (let row = nearbyRow - 1; row <= nearbyRow + 1; row++) {
        const shift = wrap(row, 2) * 0.5;
        const column = Math.round(x / spacing - shift);
        const dx = Math.abs(x - spacing * (column + shift));
        const dy = Math.abs(y - 1.5 * row);
        const distance = dx ** 2 + dy ** 2;
        if (!best || distance < best.distance)
          best = { row, column, dx, dy, distance };
      }
      const border = spacing / 2 - Math.max(best.dx, 0.5 * (best.dx + spacing * best.dy));
      const face = smooth(0.01, 0.07, border);
      const enamel = hash(wrap(best.column, 6), wrap(best.row, 8), seed);
      return [0.12 + face * (0.46 + 0.24 * enamel + 0.11 * mid), 0.29 * face + 0.03 * fine,
        0.72 + 0.27 * face, 0.36 - face, face < 0.2 ? [134, 127, 113] : undefined];
    }
    case "cross-brush": {
      const lay = 0.64 * n(7, 91, 10) + 0.26 * n(90, 14, 28) + 0.10 * broad;
      return [0.23 + 0.6 * lay, 0.033 * lay, 1, lay - 0.46];
    }
    case "turned": {
      const distance = Math.hypot(frac(u) - 0.5, frac(v) - 0.5);
      const arcs = wave(distance * 33 + mid * 0.12);
      return [0.29 + 0.28 * arcs + 0.31 * broad, 0.048 * arcs, 0.98, 0.24 - arcs];
    }
    case "casting": {
      const pinholes = smooth(0.67, 0.92, n(76, 58, 9));
      return [0.17 + 0.49 * fine + 0.22 * mid - 0.28 * pinholes,
        0.16 * mid - 0.15 * pinholes, 0.99 - 0.28 * pinholes, pinholes - 0.4];
    }
    case "patina": {
      const weathered = smooth(0.46, 0.67, 0.51 * broad + 0.31 * mid + 0.18 * fine);
      const patina = [48 + 26 * mid, 98 + 24 * mid, 86 + 24 * fine].map(Math.round);
      return [0.34 + 0.42 * fine, 0.07 * fine + 0.11 * weathered,
        0.97 - 0.14 * weathered, weathered - 0.3,
        weathered > 0.6 ? patina : undefined, 1 - smooth(0.5, 0.7, weathered)];
    }
    case "reeds": {
      const x = frac(u * 13) - 0.5;
      const body = Math.sqrt(Math.max(0, 1 - (2 * x) ** 2));
      const joint = 1 - smooth(0.01, 0.062, Math.abs(frac(v * 3 + 0.28 * mid) - 0.5));
      return [0.12 + 0.48 * body + 0.26 * n(66, 5, 18) - 0.18 * joint,
        0.42 * body + 0.09 * joint, 0.65 + 0.34 * body, 0.45 - body];
    }
    case "quartersawn": {
      const pores = smooth(0.63, 0.91, n(150, 13, 8));
      const grain = wave(u * 67 + 0.8 * n(11, 3, 20) + 0.4 * n(27, 4, 3));
      const rays = smooth(0.71, 0.85, n(23, 59, 4));
      return [0.37 + 0.37 * grain + 0.22 * rays - 0.37 * pores,
        0.07 * grain - 0.09 * pores, 0.99 - 0.13 * pores, pores - 0.4];
    }
    case "cork": {
      const pieces = cells(u + 0.017 * mid, v, 23, seed);
      const compressed = smooth(0.014, 0.124, pieces.edge);
      return [0.10 + compressed * (0.21 + 0.58 * pieces.color), 0.25 * compressed + 0.09 * fine,
        0.68 + 0.31 * compressed, 0.45 - pieces.color];
    }
    case "leather":
    case "creases": {
      const pebble = cells(u + 0.016 * mid, v + 0.011 * broad, 21, seed);
      const cushion = smooth(0.018, 0.18, pebble.edge);
      const wrinkle = kind === "creases" ? wave(v * 19 + 3.4 * n(4, 5, 19)) ** 12 : 0;
      return [0.11 + 0.42 * cushion + 0.26 * broad - 0.24 * wrinkle,
        0.29 * cushion - 0.23 * wrinkle, 0.71 + 0.28 * cushion, 0.39 - cushion + 0.4 * wrinkle];
    }
    case "burlap":
    case "stripe": {
      const x = u * 24;
      const y = v * 32;
      const crossing = wrap(Math.floor(x) + Math.floor(y), 2) === 0;
      const fiber = (crossing ? Math.sin(Math.PI * frac(x)) : Math.sin(Math.PI * frac(y))) ** 0.7;
      const stripe = kind === "stripe" ? smooth(0.71, 0.76, wave(u * 4)) : 0;
      return [0.13 + 0.48 * fiber + 0.28 * stripe + 0.1 * fine,
        0.28 * fiber + 0.028 * fine, 0.61 + 0.38 * fiber, fine - 0.5];
    }
    case "glazed-scale": {
      const row = Math.floor(v * 8);
      const x = frac(u * 8 + row * 0.5) - 0.5;
      const y = frac(v * 8);
      const flare = Math.sqrt(Math.max(0, 0.29 - x * x)) - 0.31;
      const lip = Math.abs(y - flare);
      const glaze = smooth(0.05, 0.14, lip);
      return [0.16 + 0.54 * glaze + 0.20 * mid - 0.18 * y,
        0.17 * glaze + 0.10 * y, 0.7 + 0.29 * glaze, 0.68 - glaze];
    }
    case "aggregate": {
      const chip = cells(u + 0.012 * mid, v + 0.014 * broad, 24, seed);
      const grit = smooth(0.06, 0.24, chip.edge) * (1 - smooth(0.26, 0.48, chip.radius));
      const fractures = smooth(0.59, 0.81, fine);
      return [0.08 + (0.25 + 0.44 * chip.color) * grit + 0.21 * fractures,
        0.35 * grit + 0.11 * fractures, 0.72 + 0.27 * grit, 0.25 - chip.color];
    }
    case "plaster": {
      const pass = wave(v * 5 + 2 * u + 1.3 * n(5, 4, 28));
      return [0.25 + 0.48 * broad + 0.17 * pass + 0.09 * fine,
        0.14 * pass ** 3 + 0.04 * fine, 0.91 + 0.08 * pass, mid - 0.5];
    }
    case "raked": {
      const streak = wave(11 * v + 1.3 * wave(u * 2) + 0.22 * broad);
      return [0.29 + 0.32 * streak + 0.31 * fine, 0.24 * streak + 0.18 * fine,
        0.75 + 0.24 * streak, 0.24 - fine];
    }
    case "snow": {
      const crust = smooth(0.46, 0.8, 0.5 * fine + 0.27 * mid + 0.23 * broad);
      return [0.56 + 0.35 * broad + 0.16 * crust, 0.12 * mid + 0.14 * crust,
        0.98 - 0.11 * crust, crust - 0.42];
    }
    case "ice": {
      const network = cells(u + 0.09 * mid, v + 0.08 * broad, 7, seed);
      const fracture = 1 - smooth(0.009, 0.07, network.edge);
      return [0.15 + 0.39 * broad + 0.44 * fracture + 0.12 * network.color,
        0.044 * mid - 0.12 * fracture, 0.99 - 0.18 * fracture, fracture - 0.58];
    }
    case "contour": {
      const field = broad * 0.74 + mid * 0.26;
      const lines = smooth(0.88, 0.97, wave(8 * field));
      return [0.21 + 0.46 * lines + 0.18 * fine, 0.08 * fine - 0.19 * lines,
        0.99 - 0.15 * lines, 0.43 - lines];
    }
    default:
      throw new Error(`Unknown surface pattern: ${kind}`);
  }
}

function rgb(hex) {
  return [1, 3, 5].map((offset) =>
    Number.parseInt(hex.slice(offset, offset + 2), 16),
  );
}

const byte = (value) => Math.round(255 * clamp(value));
const normalByte = (value) => Math.round(127.5 * (value + 1));

function bake(sample, seed, ornament) {
  const [, , , , low, high, , roughness, metallic, kind, finish] = sample;
  const dark = rgb(low);
  const light = rgb(high);
  const heights = new Float32Array(area);
  const pixels = new Uint8Array(area * 12);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      let [tone, height, ao, rough, override, metal = metallic] = surface(
        kind,
        u,
        v,
        seed,
        ornament,
      );
      let roughnessOffset = 0;
      if (finish) {
        const patina = finish.patina
          ? finish.patina * smooth(0.35, 0.73, noise(u, v, 12, 10, seed + 38))
          : 0;
        const fleck = finish.grain
          ? finish.grain * smooth(0.65, 0.92, noise(u, v, 91, 97, seed + 41))
          : 0;
        tone = 0.5 + (tone - 0.5) * finish.contrast - patina + 0.62 * fleck;
        height = height * finish.relief - 0.17 * patina + 0.17 * fleck;
        ao -= 0.24 * patina;
        roughnessOffset = finish.roughness + 0.2 * patina + 0.11 * fleck;
        metal *= 1 - patina;
        if (override)
          override = override.map((channel) =>
            byte(channel / 255 - 0.49 * patina + 0.18 * fleck),
          );
      }
      heights[i] = height;
      pixels.set(
        override ??
          dark.map((channel, k) =>
            Math.round(mix(channel, light[k], clamp(tone))),
          ),
        i * 4,
      );
      pixels[i * 4 + 3] = 255;
      pixels.set(
        [
          byte(ao),
          byte(roughness + 0.12 * rough + roughnessOffset),
          byte(metal),
          255,
        ],
        (area * 2 + i) * 4,
      );
    }
  }

  const heightAt = (x, y) => heights[wrap(y, size) * size + wrap(x, size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = 1.7 * (heightAt(x - 1, y) - heightAt(x + 1, y));
      const ny = 1.7 * (heightAt(x, y + 1) - heightAt(x, y - 1));
      const nz = 1 / Math.hypot(nx, ny, 1);
      pixels.set(
        [normalByte(nx * nz), normalByte(ny * nz), normalByte(nz), 255],
        (area + y * size + x) * 4,
      );
    }
  }
  return pixels;
}

async function bakeBatch(indices) {
  const ornament = indices.some((index) => samples[index][9] === "ginkgo-mask")
    ? await sharp(ornamentMask.pathname)
        .resize(size, size)
        .greyscale()
        .raw()
        .toBuffer()
    : undefined;
  const records = [];
  for (const index of indices) {
    const sample = samples[index];
    const [id, label, family, tags, low, high, repeatMeters, , , , , pattern] =
      sample;
    // A pattern retains its exact spatial arrangement across process variants.
    const seedIndex =
      index < pilotSamples.length
        ? index
        : pilotSamples.length +
          Math.floor((index - pilotSamples.length) / finishes.length);
    const compressed = zlibSync(bake(sample, 711 + seedIndex * 613, ornament), {
      level: 9,
    });
    const sha256 = createHash("sha256").update(compressed).digest("hex");
    const highRgb = rgb(high);
    const color =
      "#" +
      rgb(low)
        .map((channel, k) =>
          Math.round(mix(channel, highRgb[k], 0.55))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
    const bundled = index < BUNDLED_PILOT_COUNT;
    await writeFile(
      new URL(`${sha256}.pbr`, bundled ? bundledTiles : stagedTiles),
      compressed,
    );
    records.push([
      index,
      {
        id,
        label,
        family,
        tags,
        size,
        sha256,
        bytes: compressed.length,
        repeatMeters,
        color,
        ...(!bundled ? { storage: "gcs" } : {}),
        ...(pattern ? { pattern } : {}),
      },
    ]);
  }
  return records;
}

if (!isMainThread) {
  parentPort.postMessage(await bakeBatch(workerData));
} else {
  await Promise.all([
    mkdir(bundledTiles, { recursive: true }),
    mkdir(stagedTiles, { recursive: true }),
  ]);
  const workerCount = Math.min(12, availableParallelism());
  const groups = Array.from({ length: workerCount }, () => []);
  for (const index of samples.keys()) groups[index % workerCount].push(index);
  const records = (
    await Promise.all(
      groups.map(
        (group) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(new URL(import.meta.url), {
              workerData: group,
            });
            worker.once("message", resolve);
            worker.once("error", reject);
            worker.once("exit", (code) => {
              if (code !== 0)
                reject(Error(`Surface baker exited with status ${code}.`));
            });
          }),
      ),
    )
  )
    .flat()
    .sort(([left], [right]) => left - right);
  const materials = records.map(([, material]) => material);
  if (
    materials.length !== samples.length ||
    new Set(materials.map(({ sha256 }) => sha256)).size !== materials.length
  )
    throw Error(
      "The baked collection is incomplete or contains duplicate packages.",
    );
  await writeFile(
    manifest,
    JSON.stringify({ version: 1, materials }, null, 2) + "\n",
  );
  console.log(
    `Generated ${materials.length} materials (${materials.reduce((sum, material) => sum + material.bytes, 0)} compressed bytes)`,
  );
}
