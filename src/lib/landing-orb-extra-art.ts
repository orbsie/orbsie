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

const currentLandmarks: OrbLandmark[] = [];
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
    const color = mixOrbColor(
      current,
      reefColor,
      orbRamp(reef, 0.12, 0.56) * 0.92,
    );
    return {
      radius: 0.968 + braid * 0.018 + reef * 0.074 + sample.elevation * 0.012,
      color,
    };
  },
  landmarks: currentLandmarks,
};

const iceLandmarks: OrbLandmark[] = [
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
    const color = mixOrbColor(frost, [35, 85, 127], scar * 0.9);
    const height =
      (plate - 0.45) * 0.055 +
      ridge * 0.023 +
      sample.elevation * 0.014 -
      scar * 0.044;
    return { radius: 1 + Math.max(-0.085, Math.min(0.096, height)), color };
  },
  landmarks: iceLandmarks,
};

const desertLandmarks: OrbLandmark[] = [
  // Three red-rock spans frame a bright opening to give the foreground mesa an arch profile.
  orbLandmark(0.34, 0.45, "mesa", [0.16, 0.026, 0.1], "#9e563f", {
    lift: 0.012,
    turn: -0.12,
  }),
  orbLandmark(0.275, 0.45, "bar", [0.021, 0.089, 0.022], "#e8ad73", {
    lift: 0.035,
    turn: 0.12,
  }),
  orbLandmark(0.405, 0.45, "bar", [0.021, 0.086, 0.022], "#cf8156", {
    lift: 0.035,
    turn: -0.12,
  }),
  orbLandmark(0.34, 0.375, "bar", [0.08, 0.021, 0.024], "#f2c68e", {
    lift: 0.07,
    turn: -0.02,
  }),
  orbLandmark(0.34, 0.444, "bar", [0.071, 0.008, 0.013], "#f1e8cd", {
    lift: 0.074,
    turn: 0.02,
    light: true,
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
    const color = mixOrbColor(withSalt, [79, 204, 199], river * 0.94);
    const height =
      sample.elevation * 0.022 +
      terraces * 0.013 -
      canyon * 0.03 +
      river * 0.006;
    return { radius: 1 + Math.max(-0.075, Math.min(0.072, height)), color };
  },
  landmarks: desertLandmarks,
};

const moltenLandmarks: OrbLandmark[] = [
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
    const color = mixOrbColor(terracotta, [255, 171, 52], seam * 0.9);
    const height =
      sample.elevation * 0.02 +
      ridge * 0.057 +
      (1 - seam) * ridge * 0.016 -
      seam * 0.008;
    return { radius: 1 + Math.max(-0.065, Math.min(0.094, height)), color };
  },
  landmarks: moltenLandmarks,
};

const moonCraterSites = [
  [0.34, 0.45, 0.23, 0.19],
  [-0.36, 0.3, 0.15, 0.12],
  [0.67, -0.18, 0.12, 0.1],
  [-0.13, -0.59, 0.19, 0.15],
  [0.04, 0.78, 0.1, 0.09],
] as const;
const lunarLandmarks: OrbLandmark[] = [];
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
    const color = mixOrbColor(raisedRim, [69, 76, 92], bowl * 0.64);
    const height =
      sample.elevation * 0.018 - bowl * 0.073 + rim * 0.042 + ejecta * 0.016;
    return { radius: 1 + Math.max(-0.09, Math.min(0.087, height)), color };
  },
  landmarks: lunarLandmarks,
};

const candyLandmarks: OrbLandmark[] = [
  orbLandmark(0.34, 0.45, "mesa", [0.15, 0.027, 0.12], "#f7c5bb", {
    lift: 0.02,
    turn: -0.2,
  }),
  orbLandmark(0.34, 0.45, "sphere", [0.115, 0.09, 0.105], "#ffb5ca", {
    lift: 0.052,
  }),
  orbLandmark(0.34, 0.45, "sphere", [0.073, 0.051, 0.068], "#fff0cf", {
    lift: 0.13,
  }),
  orbLandmark(0.34, 0.45, "sphere", [0.033, 0.024, 0.031], "#92dbc8", {
    lift: 0.18,
    light: true,
  }),
  orbLandmark(0.34, 0.39, "bar", [0.13, 0.012, 0.026], "#fff4db", {
    lift: 0.055,
    turn: -0.16,
  }),
];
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
    const color = mixOrbColor(
      frostingColor,
      [164, 87, 167],
      (1 - layers) * 0.2,
    );
    const radius =
      1 +
      bands * 0.026 +
      fine * 0.007 +
      sample.elevation * 0.012 +
      frosting * 0.014;
    return { radius: Math.max(0.94, Math.min(1.085, radius)), color };
  },
  landmarks: candyLandmarks,
};

const gasLandmarks: OrbLandmark[] = [
  orbLandmark(0.34, 0.45, "sphere", [0.102, 0.075, 0.042], "#ba5369", {
    lift: 0.022,
  }),
  orbLandmark(0.34, 0.45, "sphere", [0.065, 0.047, 0.028], "#783d70", {
    lift: 0.043,
  }),
  orbLandmark(0.34, 0.45, "sphere", [0.025, 0.019, 0.015], "#f8c99a", {
    lift: 0.06,
    light: true,
  }),
  orbLandmark(-0.58, 0.23, "sphere", [0.063, 0.063, 0.063], "#d4d7e4", {
    lift: 0.045,
  }),
];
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
    const color = mixOrbColor(cloudColor, [112, 54, 116], eye * storm * 0.8);
    const height =
      bands * 0.031 +
      sample.elevation * 0.011 +
      storm * (0.013 + vortexSwirl * 0.014);
    return { radius: 1 + Math.max(-0.065, Math.min(0.072, height)), color };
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
