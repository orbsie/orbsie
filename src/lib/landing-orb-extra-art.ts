import { sampleLandingOrbSurface } from "./landing-orb-themes";
import {
  mixOrbColor,
  orbLandmark,
  orbRamp,
  orbVariation,
  type OrbArt,
  type OrbLandmark,
} from "./landing-orb-art-types";

function glow(
  x: number,
  y: number,
  cx: number,
  cy: number,
  sx: number,
  sy: number,
) {
  const dx = (x - cx) / sx;
  const dy = (y - cy) / sy;
  return Math.exp(-(dx * dx + dy * dy));
}

function line(value: number, width: number) {
  return 1 - orbRamp(Math.abs(value), width * 0.45, width);
}

const currentLandmarks: OrbLandmark[] = [
  // A pressure dome and a manta above the edge of the shelf.
  orbLandmark(-0.23, 0.55, "mesa", [0.14, 0.044, 0.11], "#245568", {
    lift: 0.025,
  }),
  orbLandmark(-0.23, 0.55, "mesa", [0.125, 0.018, 0.104], "#f3d69a", {
    lift: 0.055,
  }),
  orbLandmark(-0.23, 0.55, "sphere", [0.099, 0.071, 0.081], "#5be2dc", {
    lift: 0.061,
  }),
  orbLandmark(-0.23, 0.55, "arch", [0.103, 0.146, 0.12], "#f3d69a", {
    lift: 0.055,
    turn: 0.24,
  }),
  orbLandmark(-0.23, 0.55, "arch", [0.103, 0.146, 0.12], "#f3d69a", {
    lift: 0.055,
    turn: 1.81,
  }),
  orbLandmark(-0.23, 0.52, "sphere", [0.052, 0.036, 0.024], "#defff4", {
    lift: 0.105,
    light: true,
  }),
  orbLandmark(0.22, 0.61, "sphere", [0.079, 0.018, 0.039], "#3977a7", {
    lift: 0.13,
    turn: 0.26,
  }),
  orbLandmark(0.14, 0.63, "pebble", [0.092, 0.012, 0.04], "#61b4cc", {
    lift: 0.142,
    turn: -0.48,
  }),
  orbLandmark(0.3, 0.64, "pebble", [0.092, 0.012, 0.04], "#61b4cc", {
    lift: 0.142,
    turn: 0.48,
  }),
  orbLandmark(0.22, 0.67, "bar", [0.011, 0.01, 0.09], "#3977a7", {
    lift: 0.133,
    turn: 0.12,
  }),
];
// A low limestone reef shelf anchors the face, with coral fans rising from it.
currentLandmarks.push(
  orbLandmark(0.34, 0.45, "mesa", [0.18, 0.027, 0.13], "#81d8bd", {
    lift: 0.015,
    turn: -0.32,
  }),
  orbLandmark(0.34, 0.45, "mesa", [0.12, 0.035, 0.09], "#f1d8a9", {
    lift: 0.038,
    turn: -0.32,
  }),
  orbLandmark(0.34, 0.44, "cone", [0.037, 0.12, 0.035], "#ff8e81", {
    lift: 0.066,
    turn: -0.2,
  }),
  orbLandmark(0.28, 0.48, "cone", [0.028, 0.087, 0.028], "#ffd19b", {
    lift: 0.048,
    turn: 0.27,
  }),
  orbLandmark(0.4, 0.49, "cone", [0.025, 0.078, 0.025], "#ff9cad", {
    lift: 0.045,
    turn: -0.4,
  }),
  orbLandmark(0.36, 0.39, "bar", [0.067, 0.014, 0.018], "#8af4db", {
    lift: 0.052,
    turn: -0.8,
    light: true,
  }),
);
for (let school = 0; school < 4; school++) {
  const cx = [-0.48, 0.61, -0.18, 0.1][school];
  const cy = [0.38, -0.15, -0.51, 0.72][school];
  for (let fish = 0; fish < 5; fish++) {
    const angle = fish * 2.39996 + school * 0.63;
    const distance = 0.035 + 0.021 * Math.sqrt(fish);
    const x = cx + Math.cos(angle) * distance;
    const y = cy + Math.sin(angle) * distance * 0.7;
    const size = 0.012 + orbVariation(fish, school + 11) * 0.006;
    currentLandmarks.push(
      orbLandmark(
        x,
        y,
        "sphere",
        [size * 1.75, size * 0.62, size],
        fish % 3 ? "#d4fff2" : "#f5d99d",
        { lift: 0.034, turn: angle, ...(fish === 0 ? { drift: true } : {}) },
      ),
    );
  }
}
for (const [x, y, scale] of [
  [-0.57, -0.07, 0.06],
  [0.56, 0.52, 0.055],
  [-0.11, -0.7, 0.05],
] as const) {
  currentLandmarks.push(
    orbLandmark(x, y, "mesa", [scale * 1.7, 0.022, scale], "#48a994", {
      lift: 0.01,
    }),
  );
}

const deepSea: OrbArt = {
  sky: ["#94d7ed", "#b8f1e6", "#fff0c9"],
  fill: "#79d9cf",
  roughness: 0.58,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const phase = theme.seed * 0.017;
    const a = Math.sin(
      (x * 0.84 + y * 0.43 + Math.sin(z * 2.7 + phase) * 0.13) * 24 + phase,
    );
    const b = Math.sin(
      (y * 0.91 - x * 0.35 + Math.cos(z * 2.1 - phase) * 0.1) * 20 -
        phase * 0.7,
    );
    const braid = Math.max(line(a, 0.58), line(b, 0.54) * 0.68);
    const reef = Math.max(
      glow(x, y, 0.34, 0.44, 0.28, 0.2),
      glow(x, y, -0.48, 0.27, 0.19, 0.13) * 0.72,
      glow(x, y, 0.62, -0.15, 0.16, 0.15) * 0.62,
    );
    const deep = mixOrbColor(
      [5, 30, 76],
      [9, 102, 143],
      orbRamp(sample.elevation, -0.62, 0.08),
    );
    const current = mixOrbColor(deep, [56, 204, 197], braid * 0.84);
    const reefColor = mixOrbColor(
      [16, 113, 145],
      [207, 214, 166],
      orbRamp(reef + sample.elevation * 0.42, 0.13, 0.72),
    );
    const shelfColor = mixOrbColor(
      current,
      reefColor,
      orbRamp(reef, 0.12, 0.56) * 0.92,
    );
    const caustics =
      line(
        Math.sin(x * 38 + y * 27 + z * 33 + Math.sin((y - z) * 29) * 0.74),
        0.27,
      ) * line(Math.sin(y * 31 - x * 11 + z * 26 + phase), 0.66);
    const grain = orbRamp(
      Math.sin(x * 161 - z * 156) * Math.cos(y * 137 + z * 112),
      -0.45,
      0.85,
    );
    const color = mixOrbColor(
      shelfColor,
      [181, 250, 224],
      caustics * 0.19 + grain * 0.035,
    );
    return {
      bump: 0.18 + braid * 0.44 + caustics * 0.21 + grain * 0.13,
      radius: 0.968 + braid * 0.018 + reef * 0.074 + sample.elevation * 0.012,
      color,
    };
  },
  hero: { anchor: [-0.23, 0.55, 0.803], count: 6, scale: 1.43 },
  landmarks: currentLandmarks,
};

const iceLandmarks: OrbLandmark[] = [
  // An orange glacier station with a blue-windowed bridge.
  orbLandmark(-0.32, 0.51, "mesa", [0.15, 0.026, 0.085], "#649fb7", {
    lift: 0.019,
    turn: 0.19,
  }),
  orbLandmark(-0.32, 0.51, "bar", [0.19, 0.061, 0.105], "#f6a265", {
    lift: 0.064,
    turn: 0.19,
  }),
  orbLandmark(-0.32, 0.51, "bar", [0.2, 0.022, 0.115], "#f5fbff", {
    lift: 0.106,
    turn: 0.19,
  }),
  orbLandmark(-0.35, 0.473, "bar", [0.127, 0.024, 0.028], "#27617d", {
    lift: 0.076,
    turn: 0.19,
  }),
  orbLandmark(-0.32, 0.49, "bar", [0.011, 0.087, 0.011], "#db6d50", {
    lift: 0.149,
  }),
  orbLandmark(-0.32, 0.49, "sphere", [0.011, 0.011, 0.011], "#fff2b2", {
    lift: 0.197,
    light: true,
  }),
  orbLandmark(-0.194, 0.535, "bar", [0.026, 0.135, 0.025], "#557f9e", {
    lift: 0.074,
  }),
  orbLandmark(0.087, 0.535, "bar", [0.026, 0.135, 0.025], "#557f9e", {
    lift: 0.074,
  }),
  orbLandmark(-0.05, 0.535, "bar", [0.316, 0.028, 0.053], "#e5fbff", {
    lift: 0.119,
  }),
  orbLandmark(-0.05, 0.517, "bar", [0.292, 0.012, 0.017], "#48cced", {
    lift: 0.136,
    light: true,
  }),
  orbLandmark(0.34, 0.45, "crystal", [0.12, 0.18, 0.11], "#e4fbff", {
    lift: 0.046,
    turn: -0.24,
  }),
  orbLandmark(0.27, 0.48, "crystal", [0.064, 0.12, 0.058], "#a8d9eb", {
    lift: 0.031,
    turn: 0.38,
  }),
  orbLandmark(0.41, 0.49, "crystal", [0.056, 0.14, 0.054], "#d4f5fb", {
    lift: 0.035,
    turn: -0.46,
  }),
  orbLandmark(0.34, 0.44, "bar", [0.12, 0.012, 0.016], "#75c9e3", {
    lift: 0.024,
    turn: 0.3,
  }),
];
for (let n = 0; n < 34; n++) {
  const angle = n * 2.39996;
  const radius = 0.15 + Math.sqrt(n / 34) * 0.67;
  const x = Math.cos(angle) * radius * 0.83 + 0.02;
  const y = Math.sin(angle) * radius * 0.78 - 0.04;
  const size = 0.012 + orbVariation(n, 23) * 0.017;
  iceLandmarks.push(
    orbLandmark(
      x,
      y,
      n % 4 === 0 ? "crystal" : "pebble",
      [size, size * (n % 4 === 0 ? 2.7 : 0.8), size * 0.85],
      n % 3 ? "#e8faff" : "#a7d8ed",
      {
        lift: 0.018 + size * 0.55,
        turn: angle,
        ...(n % 11 === 0 ? { drift: true } : {}),
      },
    ),
  );
}
const iceFractures: OrbArt = {
  sky: ["#9ce0f3", "#d1f5fa", "#fff8e8"],
  fill: "#bdeaf1",
  roughness: 0.36,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const phase = theme.seed * 0.017;
    const plate =
      0.5 +
      0.25 * Math.sin((x * 0.8 + y * 0.55) * 11 + phase) +
      0.25 * Math.cos((y * 0.94 - x * 0.31 + z * 0.15) * 9 - phase * 0.8);
    const ridge =
      1 -
      Math.abs(Math.sin((x + y * 0.38 + Math.sin(z * 3) * 0.04) * 17 + phase));
    const scar = orbRamp(sample.pattern, 0.22, 0.94);
    const ice = mixOrbColor(
      [72, 128, 166],
      [232, 250, 250],
      orbRamp(plate + sample.elevation * 0.24 + ridge * 0.28, 0.05, 0.93),
    );
    const frost = mixOrbColor(
      ice,
      [255, 255, 255],
      ridge * 0.32 + orbRamp(sample.elevation, 0.32, 0.85) * 0.18,
    );
    const crystalThreads = line(
      Math.sin(x * 46 + y * 50 + z * 29 + Math.sin(y * 34) * 0.64),
      0.21,
    );
    const frostGrain = orbRamp(
      Math.sin(x * 154 + z * 97) * Math.cos(y * 142 - z * 123),
      0.17,
      0.95,
    );
    const crevasses = mixOrbColor(frost, [35, 85, 127], scar * 0.9);
    const color = mixOrbColor(
      crevasses,
      [247, 255, 255],
      crystalThreads * 0.19 + frostGrain * 0.11,
    );
    const height =
      (plate - 0.45) * 0.055 +
      ridge * 0.023 +
      sample.elevation * 0.014 -
      scar * 0.044;
    return {
      radius: 1 + Math.max(-0.085, Math.min(0.096, height)),
      color,
      bump:
        0.14 +
        ridge * 0.27 +
        (1 - scar) * 0.23 +
        crystalThreads * 0.19 +
        frostGrain * 0.14,
    };
  },
  hero: { anchor: [-0.12, 0.53, 0.84], count: 10, scale: 1.3 },
  landmarks: iceLandmarks,
};

const desertLandmarks: OrbLandmark[] = [
  // Cut sandstone above a pale switchback at the base of the canyon.
  orbLandmark(0.17, 0.56, "mesa", [0.22, 0.052, 0.16], "#a4524b", {
    lift: 0.023,
    turn: 0.61,
  }),
  orbLandmark(0.17, 0.56, "mesa", [0.195, 0.042, 0.135], "#d6855c", {
    lift: 0.069,
    turn: 0.61,
  }),
  orbLandmark(0.17, 0.56, "arch", [0.18, 0.31, 0.22], "#e5aa71", {
    lift: 0.215,
    turn: 0.61,
    tilt: -0.55,
  }),
  orbLandmark(0.16, 0.545, "arch", [0.145, 0.255, 0.245], "#f9cf95", {
    lift: 0.188,
    turn: 0.61,
    tilt: -0.55,
  }),
  orbLandmark(0.25, 0.57, "mesa", [0.04, 0.025, 0.039], "#9b523f", {
    lift: 0.096,
  }),
  orbLandmark(0.1, 0.57, "mesa", [0.043, 0.027, 0.041], "#b2634c", {
    lift: 0.091,
  }),
  orbLandmark(0.12, 0.47, "bar", [0.08, 0.008, 0.031], "#ffe1ad", {
    lift: 0.028,
    turn: -0.22,
  }),
  orbLandmark(0.09, 0.437, "bar", [0.12, 0.009, 0.023], "#f7c48a", {
    lift: 0.019,
    turn: 0.53,
  }),
  orbLandmark(-0.36, 0.49, "mesa", [0.12, 0.058, 0.089], "#c77558", {
    lift: 0.035,
    turn: 0.42,
  }),
  orbLandmark(-0.36, 0.49, "mesa", [0.097, 0.038, 0.069], "#e7a370", {
    lift: 0.082,
    turn: 0.42,
  }),
];
for (let n = 0; n < 25; n++) {
  const angle = n * 2.39996;
  const radius = 0.17 + Math.sqrt(n / 25) * 0.76;
  const x = Math.cos(angle) * radius * 0.78 - 0.04;
  const y = Math.sin(angle) * radius * 0.7 + 0.02;
  const size = 0.018 + orbVariation(n, 31) * 0.028;
  desertLandmarks.push(
    orbLandmark(
      x,
      y,
      n % 5 === 0 ? "mesa" : "pebble",
      [size * 1.7, size * (n % 5 === 0 ? 0.9 : 0.72), size],
      n % 4 ? "#c37850" : "#f3cc8b",
      { lift: size * 0.35, turn: angle },
    ),
  );
}
const desertCanyons: OrbArt = {
  sky: ["#ffd19a", "#ffdfa9", "#fff0ca"],
  fill: "#e2ae78",
  roughness: 0.87,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const phase = theme.seed * 0.017;
    const contour = Math.sin(
      (sample.elevation + 0.24) * 25 + Math.sin(x * 6 + z * 3) * 0.46 + phase,
    );
    const terraces = 0.5 + 0.5 * Math.cos(contour * 2.7);
    const canyon = orbRamp(sample.pattern, 0.24, 0.9);
    const riverPath =
      0.23 + 0.12 * Math.sin(x * 5 + 0.4) + 0.045 * Math.sin(x * 13 - z * 2);
    const river = line(y - riverPath, 0.035) * (z > -0.15 ? 1 : 0.35);
    const salt = line(y - riverPath - 0.055, 0.026) * (1 - river * 0.7);
    const rock = mixOrbColor(
      [113, 54, 49],
      [227, 158, 94],
      orbRamp(sample.elevation + terraces * 0.22, -0.55, 0.78),
    );
    const layers = mixOrbColor(rock, [255, 221, 158], terraces * 0.29);
    const cut = mixOrbColor(layers, [119, 62, 52], canyon * 0.73);
    const withSalt = mixOrbColor(cut, [249, 224, 177], salt * 0.7);
    const laminations = line(
      Math.sin(
        sample.elevation * 47 + y * 18 + Math.sin(z * 23 + x * 18) * 0.28,
      ),
      0.3,
    );
    const sand = orbRamp(
      Math.sin(x * 173 + y * 151) * Math.cos(z * 142 - x * 128),
      -0.16,
      0.92,
    );
    const strata = mixOrbColor(
      withSalt,
      [255, 218, 160],
      laminations * 0.19 + sand * 0.078,
    );
    const color = mixOrbColor(strata, [79, 204, 199], river * 0.94);
    const height =
      sample.elevation * 0.022 +
      terraces * 0.013 -
      canyon * 0.03 +
      river * 0.006;
    return {
      radius: 1 + Math.max(-0.075, Math.min(0.072, height)),
      color,
      bump:
        0.14 +
        terraces * 0.23 +
        laminations * 0.27 +
        sand * 0.17 +
        (1 - canyon) * 0.12,
    };
  },
  hero: { anchor: [0.17, 0.56, 0.81], count: 8, scale: 1.2 },
  landmarks: desertLandmarks,
};

const moltenLandmarks: OrbLandmark[] = [
  // Dark slag under a copper gantry and a white-hot crucible.
  orbLandmark(-0.22, 0.53, "mesa", [0.22, 0.045, 0.104], "#682f36", {
    lift: 0.025,
  }),
  orbLandmark(-0.38, 0.53, "bar", [0.031, 0.22, 0.046], "#b9654e", {
    lift: 0.117,
  }),
  orbLandmark(-0.07, 0.53, "bar", [0.031, 0.22, 0.046], "#b9654e", {
    lift: 0.117,
  }),
  orbLandmark(-0.22, 0.53, "bar", [0.37, 0.044, 0.077], "#ecad70", {
    lift: 0.219,
  }),
  orbLandmark(-0.22, 0.507, "bar", [0.28, 0.012, 0.015], "#ffe0a1", {
    lift: 0.235,
  }),
  orbLandmark(-0.22, 0.53, "bar", [0.023, 0.096, 0.023], "#efd7a8", {
    lift: 0.159,
  }),
  orbLandmark(-0.22, 0.53, "mesa", [0.053, 0.055, 0.052], "#a8593f", {
    lift: 0.105,
  }),
  orbLandmark(-0.22, 0.53, "sphere", [0.038, 0.015, 0.039], "#fff08e", {
    lift: 0.132,
    light: true,
  }),
  orbLandmark(-0.23, 0.48, "bar", [0.23, 0.014, 0.027], "#ffac5d", {
    lift: 0.05,
    light: true,
  }),
  orbLandmark(0.34, 0.45, "cone", [0.15, 0.18, 0.14], "#a84c3c", {
    lift: 0.035,
    turn: -0.22,
  }),
  orbLandmark(0.34, 0.45, "mesa", [0.056, 0.018, 0.051], "#431e27", {
    lift: 0.19,
    turn: -0.22,
  }),
  orbLandmark(0.34, 0.45, "sphere", [0.025, 0.009, 0.023], "#ffb45f", {
    lift: 0.205,
    light: true,
  }),
  orbLandmark(0.24, 0.53, "mesa", [0.18, 0.036, 0.062], "#834139", {
    lift: 0.03,
    turn: -0.37,
  }),
];
for (let n = 0; n < 26; n++) {
  const angle = n * 2.39996;
  const radius = 0.08 + Math.sqrt(n / 26) * 0.86;
  const x = Math.cos(angle) * radius * 0.8 + 0.03;
  const y = Math.sin(angle) * radius * 0.72 - 0.01;
  const size = 0.014 + orbVariation(n, 47) * 0.022;
  moltenLandmarks.push(
    orbLandmark(
      x,
      y,
      n % 4 === 0 ? "cone" : "pebble",
      [size * 1.35, size * (n % 4 === 0 ? 1.8 : 0.7), size],
      n % 3 ? "#9f5140" : "#d17b4b",
      { lift: size * 0.36, turn: angle },
    ),
  );
}
const moltenCracks: OrbArt = {
  sky: ["#ffc2a0", "#ffd4ac", "#fff0d4"],
  fill: "#e5733d",
  roughness: 0.94,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const ridge =
      glow(x, y, 0.34, 0.45, 0.28, 0.19) * 0.56 +
      glow(x, y, 0.02, 0.1, 0.58, 0.23) * 0.35;
    const seam =
      Math.pow(orbRamp(sample.pattern, 0.34, 0.99), 3.2) *
      (0.18 + ridge * 0.82);
    const rock = mixOrbColor(
      [65, 29, 34],
      [173, 75, 53],
      orbRamp(sample.elevation + ridge * 0.55, -0.62, 0.54),
    );
    const terracotta = mixOrbColor(
      rock,
      [213, 111, 76],
      orbRamp(ridge + sample.elevation * 0.16, 0.06, 0.62),
    );
    const slag =
      0.5 +
      0.5 *
        Math.cos(x * 46 + y * 28 + z * 20 + Math.sin(y * 27 - z * 24) * 1.1);
    const pits = orbRamp(
      Math.sin(x * 147 + z * 176) * Math.cos(y * 182 - x * 122),
      -0.18,
      0.85,
    );
    const crust = mixOrbColor(
      terracotta,
      [60, 31, 39],
      slag * 0.18 + pits * 0.16,
    );
    const color = mixOrbColor(crust, [255, 186, 68], seam * 0.92);
    const height =
      sample.elevation * 0.02 +
      ridge * 0.057 +
      (1 - seam) * ridge * 0.016 -
      seam * 0.008;
    return {
      radius: 1 + Math.max(-0.065, Math.min(0.094, height)),
      color,
      bump: 0.13 + (1 - seam) * (slag * 0.29 + pits * 0.24 + ridge * 0.29),
    };
  },
  hero: { anchor: [-0.22, 0.53, 0.819], count: 9, scale: 1.31 },
  landmarks: moltenLandmarks,
};

const moonCraterSites = [
  [0.34, 0.45, 0.23, 0.19],
  [-0.36, 0.3, 0.15, 0.12],
  [0.67, -0.18, 0.12, 0.1],
  [-0.13, -0.59, 0.19, 0.15],
  [0.04, 0.78, 0.1, 0.09],
] as const;
const lunarLandmarks: OrbLandmark[] = [
  // A domed observatory inside the crater and a rover on the rim.
  orbLandmark(0.28, 0.51, "mesa", [0.13, 0.045, 0.1], "#8495a8", {
    lift: 0.031,
  }),
  orbLandmark(0.28, 0.51, "mesa", [0.106, 0.056, 0.085], "#fbefd9", {
    lift: 0.078,
  }),
  orbLandmark(0.28, 0.51, "sphere", [0.096, 0.081, 0.08], "#cbdfed", {
    lift: 0.106,
  }),
  orbLandmark(0.28, 0.51, "arch", [0.1, 0.172, 0.079], "#526775", {
    lift: 0.106,
    turn: 0.9,
  }),
  orbLandmark(0.28, 0.49, "bar", [0.041, 0.11, 0.044], "#fbefd9", {
    lift: 0.206,
    turn: 0.84,
    tilt: 0.71,
  }),
  orbLandmark(0.3, 0.485, "sphere", [0.029, 0.023, 0.023], "#526775", {
    lift: 0.24,
  }),
  orbLandmark(0.16, 0.48, "bar", [0.17, 0.025, 0.031], "#eeb878", {
    lift: 0.073,
    turn: 0.3,
  }),
  orbLandmark(-0.18, 0.49, "bar", [0.135, 0.035, 0.075], "#eab977", {
    lift: 0.048,
    turn: 0.16,
  }),
  orbLandmark(-0.18, 0.485, "bar", [0.057, 0.026, 0.056], "#ecece1", {
    lift: 0.071,
    turn: 0.16,
  }),
  orbLandmark(-0.224, 0.467, "sphere", [0.025, 0.026, 0.019], "#434958", {
    lift: 0.033,
  }),
  orbLandmark(-0.224, 0.517, "sphere", [0.025, 0.026, 0.019], "#434958", {
    lift: 0.033,
  }),
  orbLandmark(-0.138, 0.467, "sphere", [0.025, 0.026, 0.019], "#434958", {
    lift: 0.033,
  }),
  orbLandmark(-0.138, 0.517, "sphere", [0.025, 0.026, 0.019], "#434958", {
    lift: 0.033,
  }),
];
for (let n = 0; n < 24; n++) {
  const angle = (n * Math.PI * 2) / 24;
  const wobble = 1 + 0.09 * Math.sin(angle * 5);
  lunarLandmarks.push(
    orbLandmark(
      0.34 + Math.cos(angle) * 0.205 * wobble,
      0.45 + Math.sin(angle) * 0.165 * wobble,
      "pebble",
      [0.024 + orbVariation(n, 59) * 0.02, 0.013, 0.018],
      n % 4 ? "#d0d0c6" : "#f5e9ce",
      { lift: 0.019, turn: angle },
    ),
  );
}
for (let n = 0; n < 27; n++) {
  const angle = n * 2.39996 + 0.23;
  const distance = 0.22 + Math.sqrt(n / 27) * 0.1;
  const x = 0.34 + Math.cos(angle) * distance;
  const y = 0.45 + Math.sin(angle) * distance * 0.78;
  const size = 0.015 + orbVariation(n, 61) * 0.025;
  lunarLandmarks.push(
    orbLandmark(
      x,
      y,
      n % 6 === 0 ? "cone" : "pebble",
      [size, size * (n % 6 === 0 ? 1.6 : 0.74), size * 0.85],
      n % 3 ? "#aaaeb3" : "#e6dfd0",
      { lift: 0.012 + size * 0.45, turn: angle },
    ),
  );
}
const lunarImpact: OrbArt = {
  sky: ["#b7c9e8", "#e5e4ee", "#fff1d9"],
  fill: "#b8bac0",
  roughness: 0.82,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    let bowl = 0;
    let rim = 0;
    for (const [cx, cy, rx, ry] of moonCraterSites) {
      const distance = Math.hypot((x - cx) / rx, (y - cy) / ry);
      bowl = Math.max(bowl, 1 - orbRamp(distance, 0.53, 0.98));
      rim = Math.max(rim, 1 - orbRamp(Math.abs(distance - 1), 0.055, 0.24));
    }
    const dx = x - 0.34;
    const dy = (y - 0.45) / 0.8;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const ejecta =
      line(Math.sin(angle * 8 + distance * 14), 0.22) *
      orbRamp(distance, 0.24, 0.42) *
      (1 - orbRamp(distance, 0.67, 0.84));
    const highlands = mixOrbColor(
      [73, 79, 94],
      [220, 217, 205],
      orbRamp(sample.elevation + rim * 0.26 + ejecta * 0.16, -0.55, 0.68),
    );
    const raisedRim = mixOrbColor(highlands, [249, 240, 218], rim * 0.48);
    const regolith = orbRamp(
      Math.sin(x * 157 + y * 173) * Math.cos(z * 163 - x * 128),
      -0.3,
      0.91,
    );
    const impactScars = orbRamp(
      Math.cos(x * 37 + z * 35) * Math.sin(y * 31 - z * 27),
      0.51,
      0.98,
    );
    const base = mixOrbColor(
      raisedRim,
      [69, 76, 92],
      bowl * 0.64 + impactScars * 0.15,
    );
    const color = mixOrbColor(base, [239, 229, 211], regolith * 0.13);
    const height =
      sample.elevation * 0.018 - bowl * 0.073 + rim * 0.042 + ejecta * 0.016;
    return {
      radius: 1 + Math.max(-0.09, Math.min(0.087, height)),
      color,
      bump: 0.2 + rim * 0.31 + impactScars * 0.24 + regolith * 0.21,
    };
  },
  hero: { anchor: [0.28, 0.51, 0.814], count: 7, scale: 1.3 },
  landmarks: lunarLandmarks,
};

const candyLandmarks: OrbLandmark[] = [
  // A mint-green greenhouse with ivory and raspberry ribs.
  orbLandmark(0.07, 0.55, "mesa", [0.19, 0.041, 0.15], "#f8dfaa", {
    lift: 0.026,
  }),
  orbLandmark(0.07, 0.55, "mesa", [0.143, 0.037, 0.108], "#c84c8d", {
    lift: 0.06,
  }),
  orbLandmark(0.07, 0.55, "sphere", [0.139, 0.102, 0.103], "#69cbbc", {
    lift: 0.091,
  }),
  orbLandmark(0.07, 0.55, "arch", [0.149, 0.212, 0.101], "#fff1cc", {
    lift: 0.091,
  }),
  orbLandmark(0.07, 0.55, "arch", [0.115, 0.212, 0.101], "#f9b0d1", {
    lift: 0.091,
    turn: 1.57,
  }),
  orbLandmark(0.07, 0.461, "arch", [0.042, 0.09, 0.067], "#fff6d7", {
    lift: 0.054,
    turn: 0.2,
  }),
];
// A peppermint spiral crowns the adjacent planter.
for (let n = 0; n < 35; n++) {
  const angle = n * 0.42;
  const radius = 0.112 - n * 0.0028;
  candyLandmarks.push(
    orbLandmark(
      0.39 + Math.cos(angle) * radius,
      0.51 + Math.sin(angle) * radius * 0.76,
      "sphere",
      [0.023, 0.016, 0.016],
      Math.floor(n / 3) % 2 ? "#fff0d8" : "#f38eb7",
      { lift: 0.055 + n * 0.0036 },
    ),
  );
}
for (let cluster = 0; cluster < 5; cluster++) {
  const cx = [-0.56, 0.62, -0.24, 0.08, 0.58][cluster];
  const cy = [0.34, 0.42, -0.57, 0.75, -0.34][cluster];
  for (let n = 0; n < 6; n++) {
    const angle = (n * Math.PI) / 3 + cluster * 0.31;
    const size = 0.022 + orbVariation(n, cluster + 71) * 0.025;
    candyLandmarks.push(
      orbLandmark(
        cx + Math.cos(angle) * 0.055,
        cy + Math.sin(angle) * 0.048,
        n % 4 === 0 ? "cone" : "sphere",
        [size, size * (n % 4 === 0 ? 1.9 : 0.86), size],
        ["#fff0cf", "#eb7db5", "#92d9ca", "#ffd46e"][n % 4],
        {
          lift: size * 0.42,
          turn: angle,
          ...(n === 0 && cluster % 2 === 0 ? { drift: true } : {}),
        },
      ),
    );
  }
}
const candyStrata: OrbArt = {
  sky: ["#ffc4e2", "#ffe0db", "#fff3ce"],
  fill: "#f3bed7",
  roughness: 0.48,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const phase = theme.seed * 0.017;
    const bands = Math.sin(
      (y + Math.sin(x * 4.8 + z * 2.2 + phase) * 0.075) * 25 + phase,
    );
    const fine = Math.sin(
      (y * 1.8 + x * 0.14 + Math.sin(z * 3) * 0.025) * 49 + phase * 0.45,
    );
    const frosting = orbRamp(bands * 0.5 + 0.48 + fine * 0.1, 0.84, 1.02);
    const layers =
      0.5 + 0.5 * Math.sin((bands + sample.elevation * 0.18) * 3.4 + phase);
    const candy = mixOrbColor(
      [205, 76, 137],
      [255, 198, 151],
      orbRamp(sample.elevation + layers * 0.34, -0.52, 0.79),
    );
    const frostingColor = mixOrbColor(candy, [255, 246, 218], frosting * 0.88);
    const ribbonColor = mixOrbColor(
      frostingColor,
      [164, 87, 167],
      (1 - layers) * 0.2,
    );
    const sugar = orbRamp(
      Math.sin(x * 168 + z * 154) * Math.cos(y * 145 - z * 124),
      0.17,
      0.96,
    );
    const color = mixOrbColor(ribbonColor, [255, 249, 228], sugar * 0.18);
    const radius =
      1 +
      bands * 0.026 +
      fine * 0.007 +
      sample.elevation * 0.012 +
      frosting * 0.014;
    return {
      radius: Math.max(0.94, Math.min(1.085, radius)),
      color,
      bump: 0.13 + frosting * 0.39 + layers * 0.21 + sugar * 0.19,
    };
  },
  hero: { anchor: [0.07, 0.55, 0.832], count: 6, scale: 1.42 },
  landmarks: candyLandmarks,
};

const gasLandmarks: OrbLandmark[] = [
  // A gold station hub and solar wings over a storm belt, with three moons.
  orbLandmark(-0.55, 0.43, "sphere", [0.068, 0.068, 0.068], "#e1deef", {
    lift: 0.102,
  }),
  orbLandmark(0.57, 0.59, "sphere", [0.043, 0.043, 0.043], "#fcddb2", {
    lift: 0.12,
  }),
  orbLandmark(-0.49, 0.65, "sphere", [0.029, 0.029, 0.029], "#c8b5ee", {
    lift: 0.117,
  }),
  orbLandmark(-0.06, 0.53, "mesa", [0.066, 0.068, 0.066], "#e8ae74", {
    lift: 0.19,
  }),
  orbLandmark(-0.06, 0.53, "sphere", [0.052, 0.045, 0.05], "#fff1ca", {
    lift: 0.239,
  }),
  orbLandmark(-0.06, 0.53, "bar", [0.39, 0.025, 0.027], "#efce9d", {
    lift: 0.193,
  }),
  orbLandmark(-0.06, 0.53, "bar", [0.012, 0.137, 0.012], "#fae5b9", {
    lift: 0.278,
    tilt: 0.42,
  }),
  orbLandmark(-0.06, 0.504, "sphere", [0.034, 0.011, 0.028], "#fae5b9", {
    lift: 0.316,
    turn: 0.28,
  }),
];
for (const x of [-0.27, 0.14]) {
  gasLandmarks.push(
    orbLandmark(x, 0.53, "tile", [0.069, 0.017, 0.078], "#e8ba95", {
      lift: 0.193,
      turn: 0.13,
      tilt: 0.56,
    }),
    orbLandmark(x, 0.53, "tile", [0.061, 0.017, 0.069], "#535a9d", {
      lift: 0.208,
      turn: 0.13,
      tilt: 0.56,
    }),
  );
  for (const offset of [-0.039, 0, 0.039]) {
    gasLandmarks.push(
      orbLandmark(x + offset, 0.53, "bar", [0.008, 0.013, 0.135], "#c4abda", {
        lift: 0.222,
        turn: 0.13,
        tilt: 0.56,
      }),
    );
  }
}
const ringedGasGiant: OrbArt = {
  sky: ["#e4b8f4", "#f4d9ee", "#fff1d7"],
  fill: "#d998c8",
  roughness: 0.42,
  surface(x, y, z, theme) {
    const sample = sampleLandingOrbSurface(theme, x, y, z);
    const phase = theme.seed * 0.017;
    const warpedY =
      y +
      Math.sin(x * 3.1 + z * 2.3 + phase) * 0.075 +
      Math.sin(x * 7.4 - z * 2) * 0.018;
    const bands =
      Math.sin(warpedY * 17 + phase) * 0.68 +
      Math.sin(warpedY * 31 - phase * 0.5) * 0.22 +
      Math.cos(warpedY * 8 + x * 1.7) * 0.1;
    const dx = x - 0.34;
    const dy = (y - 0.45) * 1.6;
    const radius = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const vortexSwirl =
      0.5 +
      0.5 * Math.sin(angle * 3.2 + radius * 76 + Math.sin(angle * 2) * 0.7);
    const vortex = Math.exp(-(dx * dx * 37 + dy * dy * 41));
    const storm = orbRamp(vortex, 0.12, 0.84);
    const bandColor = mixOrbColor(
      [105, 56, 129],
      [244, 173, 144],
      orbRamp(bands + sample.elevation * 0.18, -0.76, 0.82),
    );
    const cloudColor = mixOrbColor(
      bandColor,
      [255, 220, 184],
      orbRamp(bands + vortexSwirl * 0.28, 0.1, 0.92) * storm * 0.88,
    );
    const eye = 1 - orbRamp(radius, 0.035, 0.09);
    const wisps = line(
      Math.sin(warpedY * 53 + x * 6 + Math.sin(z * 12 - x * 16) * 0.81),
      0.29,
    );
    const haze =
      0.5 + 0.5 * Math.sin(warpedY * 126 + x * 32 + Math.sin(z * 48) * 0.8);
    const bandsWithEye = mixOrbColor(
      cloudColor,
      [112, 54, 116],
      eye * storm * 0.8,
    );
    const color = mixOrbColor(
      bandsWithEye,
      [255, 211, 186],
      wisps * 0.19 + haze * 0.068,
    );
    const height =
      bands * 0.031 +
      sample.elevation * 0.011 +
      storm * (0.013 + vortexSwirl * 0.014);
    return {
      radius: 1 + Math.max(-0.065, Math.min(0.072, height)),
      color,
      bump: 0.17 + wisps * 0.24 + haze * 0.18 + storm * vortexSwirl * 0.26,
    };
  },
  hero: {
    anchor: [-0.06, 0.53, 0.846],
    start: 3,
    count: 15,
    scale: 1.32,
    lift: 0.17,
  },
  landmarks: gasLandmarks,
};

export const ORB_EXTRA_ART = {
  "deep-sea-currents": deepSea,
  "ice-fractures": iceFractures,
  "desert-canyons": desertCanyons,
  "molten-cracks": moltenCracks,
  "lunar-impact": lunarImpact,
  "candy-strata": candyStrata,
  "ringed-gas-giant": ringedGasGiant,
} satisfies Record<
  | "deep-sea-currents"
  | "ice-fractures"
  | "desert-canyons"
  | "molten-cracks"
  | "lunar-impact"
  | "candy-strata"
  | "ringed-gas-giant",
  OrbArt
>;
