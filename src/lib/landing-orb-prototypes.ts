import { sampleLandingOrbSurface } from "./landing-orb-themes";
import {
  mixOrbColor,
  orbLandmark,
  orbRamp,
  orbVariation,
  type OrbArt,
  type OrbLandmark,
} from "./landing-orb-art-types";

const fernIslands = [
  [0.32, 0.47, 0.29, 0.27],
  [-0.45, 0.21, 0.31, 0.16],
  [0.12, -0.41, 0.52, 0.17],
  [0.7, 0.1, 0.13, 0.23],
  [-0.07, 0.76, 0.26, 0.13],
  [-0.57, -0.53, 0.19, 0.12],
] as const;

const fernLandmarks: OrbLandmark[] = [];
for (let island = 0; island < fernIslands.length; island++) {
  const [cx, cy, width, height] = fernIslands[island];
  for (let n = 0; n < 19; n++) {
    const angle = n * 2.39996;
    const radius = Math.sqrt(n / 19) * 0.72;
    const x = cx + Math.cos(angle) * width * radius;
    const y = cy + Math.sin(angle) * height * radius;
    const size = 0.013 + 0.021 * orbVariation(n, island);
    fernLandmarks.push(
      orbLandmark(
        x,
        y,
        "cone",
        [size, size * 2.8, size],
        ["#2f755e", "#5ba66b", "#7ec176", "#acd083"][(n + island) % 4],
        { lift: size * 1.1 },
      ),
    );
  }
}
fernLandmarks.push(
  orbLandmark(0.38, 0.48, "mesa", [0.13, 0.064, 0.105], "#e1c59e", {
    lift: 0.016,
    turn: 0.35,
  }),
  orbLandmark(0.37, 0.49, "mesa", [0.125, 0.027, 0.1], "#82b865", {
    lift: 0.05,
    turn: 0.35,
  }),
  orbLandmark(0.35, 0.43, "bar", [0.037, 0.01, 0.1], "#c2faf1", {
    lift: 0.058,
    turn: 0.31,
    light: true,
  }),
  orbLandmark(0.33, 0.37, "bar", [0.024, 0.054, 0.022], "#d4fff5", {
    lift: 0.025,
    turn: 0.31,
    light: true,
  }),
);
for (const [x, y] of [
  [-0.55, 0.43],
  [0.1, 0.72],
  [0.65, -0.24],
  [-0.13, -0.36],
]) {
  for (let n = 0; n < 3; n++)
    fernLandmarks.push(
      orbLandmark(
        x + (n - 1) * 0.072,
        y,
        "sphere",
        [0.083, 0.026 + (n % 2) * 0.018, 0.041],
        "#fff7dc",
        { lift: 0.078, drift: true },
      ),
    );
}

const fern: OrbArt = {
  sky: ["#91b9ce", "#c4e5df", "#fbefcf"],
  fill: "#d3fee4",
  roughness: 0.76,
  surface(x, y, z, theme) {
    const old = sampleLandingOrbSurface(theme, x, y, z);
    let distance = 3;
    if (z > 0)
      for (const [cx, cy, w, h] of fernIslands)
        distance = Math.min(distance, Math.hypot((x - cx) / w, (y - cy) / h));
    const seam = Math.sin(x * 43 + y * 27) * Math.cos(y * 34 - z * 12) * 0.065;
    const land = Math.max(1 - distance + seam, old.elevation - 0.5);
    const sea = mixOrbColor(
      [38, 125, 157],
      [97, 204, 183],
      orbRamp(land, -0.65, -0.12),
    );
    const coast = mixOrbColor(sea, [239, 226, 176], orbRamp(land, -0.08, 0.03));
    const turf = mixOrbColor(
      [97, 159, 104],
      [182, 215, 117],
      orbRamp(land + old.elevation * 0.34, 0, 0.82),
    );
    const radius =
      1 +
      0.037 * orbRamp(land, -0.08, 0.14) +
      0.027 * orbRamp(land, 0.35, 0.88);
    return {
      radius,
      color: mixOrbColor(coast, turf, orbRamp(land, 0.015, 0.085)),
    };
  },
  landmarks: fernLandmarks,
};

const circuits: OrbLandmark[] = [];
for (const [x, y, size, turn] of [
  [0.33, 0.5, 0.18, 0.3],
  [-0.43, 0.26, 0.105, -0.34],
  [0.46, -0.23, 0.11, -0.18],
  [-0.17, -0.61, 0.075, 0.4],
  [-0.25, 0.72, 0.068, 0.16],
]) {
  circuits.push(
    orbLandmark(x, y, "tile", [size * 1.33, 0.028, size], "#bb8a65", {
      lift: 0.02,
      turn,
    }),
    orbLandmark(x, y, "tile", [size * 1.24, 0.015, size * 0.9], "#f9edd4", {
      lift: 0.046,
      turn,
    }),
    orbLandmark(x, y, "tile", [size * 0.75, 0.025, size * 0.59], "#36748a", {
      lift: 0.063,
      turn,
    }),
    orbLandmark(x, y, "tile", [size * 0.58, 0.008, size * 0.42], "#92e9da", {
      lift: 0.082,
      turn,
      light: true,
    }),
  );
  for (let n = 0; n < 6; n++) {
    const phi = (n * Math.PI) / 3 + turn;
    for (let hop = 1; hop <= 3; hop++) {
      const reach = size * (0.38 + hop * 0.46);
      const tx = x + Math.cos(phi) * reach;
      const ty = y + Math.sin(phi) * reach;
      if (tx * tx + ty * ty > 0.9) continue;
      circuits.push(
        orbLandmark(
          tx,
          ty,
          "bar",
          [0.016, 0.009, size * 0.57],
          hop === 2 ? "#52dfd5" : "#b88559",
          {
            lift: 0.018,
            turn: phi - Math.PI / 2,
            ...(hop === 2 ? { light: true, drift: true } : {}),
          },
        ),
      );
    }
  }
}
const circuitry: OrbArt = {
  sky: ["#9db5d5", "#d2e4ed", "#fff2d8"],
  fill: "#b5fbf8",
  roughness: 0.52,
  metalness: 0.12,
  surface(x, y, z, theme) {
    const j = sampleLandingOrbSurface(theme, x, y, z);
    const pitch = (v: number) => Math.abs(Math.sin(v * 15.5));
    const h = x * 0.87 + y * 0.49;
    const v = y * 0.87 - x * 0.49 + z * 0.25;
    const panel = Math.sin(h * 16) * Math.sin(v * 16);
    const trace =
      (1 - orbRamp(Math.min(pitch(h), pitch(v)), 0.12, 0.44)) *
      orbRamp(Math.sin(h * 21 + v * 29 + z * 7), -0.6, 0.0);
    const shell = mixOrbColor(
      [118, 164, 172],
      [242, 235, 211],
      orbRamp(panel + j.elevation + 0.32, -0.62, 0.91),
    );
    return {
      radius: 1 + 0.013 * orbRamp(panel, 0.1, 0.8),
      color: mixOrbColor(shell, [75, 157, 155], trace * 0.87),
    };
  },
  landmarks: circuits,
};

const geodeCenter = [0.29, 0.4] as const;
const geodeLandmarks: OrbLandmark[] = [];
for (let n = 0; n < 40; n++) {
  const angle = (n * Math.PI * 2) / 40;
  const width = 0.018 + orbVariation(n, 4) * 0.027;
  const irregular = 1 + 0.11 * Math.sin(angle * 5);
  geodeLandmarks.push(
    orbLandmark(
      geodeCenter[0] + Math.cos(angle) * 0.44 * irregular,
      geodeCenter[1] + Math.sin(angle) * 0.35 * irregular,
      "pebble",
      [width * 1.8, width * 0.75, width],
      n % 3 ? "#d8ade0" : "#a48aa9",
      { lift: 0.022, turn: angle },
    ),
  );
}
for (let n = 0; n < 38; n++) {
  const angle = n * 2.39996;
  const radius = Math.sqrt(n / 39) * 0.88;
  const x = geodeCenter[0] + Math.cos(angle) * radius * 0.38;
  const y = geodeCenter[1] + Math.sin(angle) * radius * 0.29;
  const size = 0.019 + orbVariation(n, 8) * 0.032;
  const height = size * (2.2 + orbVariation(n, 3) * 2.1);
  geodeLandmarks.push(
    orbLandmark(
      x,
      y,
      "crystal",
      [size, height, size],
      ["#ae8bd7", "#8c6fc2", "#dac5f9", "#a7e5e9", "#e7f4fc"][n % 5],
      {
        lift: height * 0.55,
        turn: angle,
        ...(n % 7 === 0 ? { light: true, drift: true } : {}),
      },
    ),
  );
}
const geode: OrbArt = {
  sky: ["#a4b0dc", "#dedff2", "#f9e9db"],
  fill: "#d8bcfa",
  roughness: 0.73,
  surface(x, y, z, theme) {
    const j = sampleLandingOrbSurface(theme, x, y, z);
    const theta = Math.atan2(y - geodeCenter[1], x - geodeCenter[0]);
    const dist =
      Math.hypot((x - geodeCenter[0]) / 0.46, (y - geodeCenter[1]) / 0.37) /
      (1 + 0.11 * Math.sin(theta * 5) + 0.035 * Math.cos(theta * 11));
    const opening = z > 0 ? 1 - orbRamp(dist, 0.78, 1.04) : 0;
    const rim = z > 0 ? 1 - orbRamp(Math.abs(dist - 1.02), 0.015, 0.17) : 0;
    const stone = mixOrbColor(
      [143, 128, 162],
      [221, 203, 188],
      orbRamp(j.elevation, -0.38, 0.6),
    );
    const crystal = mixOrbColor(
      [118, 79, 169],
      [196, 149, 220],
      orbRamp(j.pattern + Math.sin(dist * 32) * 0.24, 0.1, 0.96),
    );
    return {
      radius: 1 - opening * 0.103 + rim * 0.035 + j.elevation * 0.028,
      color: mixOrbColor(
        mixOrbColor(stone, [235, 199, 230], rim * 0.88),
        crystal,
        opening,
      ),
    };
  },
  landmarks: geodeLandmarks,
};

export const ORB_PROTOTYPES = {
  "fern-archipelago": fern,
  "neon-circuitry": circuitry,
  "crystal-geode": geode,
} as const;
