import { describe, expect, it } from "vitest";
import { landingOrbArt } from "../src/lib/landing-orb-art";
import {
  candyBoard,
  desertBoard,
  fernBoard,
  gasBoard,
  geodeBoard,
  iceBoard,
  lunarBoard,
  moltenBoard,
  neonBoard,
  reefBoard,
  type OrbArtPoint,
} from "../src/lib/landing-orb-composition";
import { compactOrbLandmark } from "../src/lib/landing-orb-geometry";
import { layoutOrbMiniatures } from "../src/lib/landing-orb-layout";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";

const profiles = Object.fromEntries(
  LANDING_ORB_THEMES.map((theme) => [
    theme.id,
    { theme, art: landingOrbArt(theme)! },
  ]),
);

function sample(themeId: string, [x, y]: OrbArtPoint) {
  const { art, theme } = profiles[themeId];
  return art.surface(x, y, Math.sqrt(1 - x * x - y * y), theme);
}

const relief = [
  ["fern-archipelago", fernBoard.bridge, fernBoard.path[0], 0.054],
  ["deep-sea-currents", reefBoard.trench[3], reefBoard.station, 0.095],
  ["ice-fractures", iceBoard.fracture[5][0], iceBoard.observatory, 0.12],
  ["desert-canyons", desertBoard.canyon[7][0], [0.37, 0.43], 0.11],
  ["molten-cracks", moltenBoard.river[2][0], moltenBoard.lip, 0.05],
  [
    "lunar-impact",
    [lunarBoard.crater[0], lunarBoard.crater[1]],
    lunarBoard.lander,
    0.095,
  ],
  ["candy-strata", candyBoard.jam[3], candyBoard.bakery, 0.095],
  [
    "crystal-geode",
    [geodeBoard.cavity[0], geodeBoard.cavity[1]],
    [0.64, 0.34],
    0.095,
  ],
] as const;

describe("opening orb composition", () => {
  it.each(relief)(
    "gives %s a measurable terrain cross section",
    (theme, recess, rim, depth) => {
      expect(
        sample(theme, rim).radius - sample(theme, recess).radius,
      ).toBeGreaterThan(depth);
    },
  );

  it("connects the reactor to three individually grounded sockets", () => {
    const { art } = profiles["neon-circuitry"];
    const socketLandmarks = art.landmarks.filter(
      ({ shape }) => shape === "node-beacon",
    );
    expect(
      socketLandmarks.map(({ direction }) => direction.slice(0, 2)),
    ).toEqual(neonBoard.sockets);
    for (const path of neonBoard.traces) {
      expect(path[0]).toEqual(neonBoard.reactor);
      for (let i = 1; i < path.length; i++) {
        const [ax, ay] = path[i - 1];
        const [bx, by] = path[i];
        const center = sample("neon-circuitry", [(ax + bx) / 2, (ay + by) / 2]);
        expect(center.emissive![1]).toBeGreaterThan(105);
        expect(center.metalness).toBeGreaterThan(0.52);
      }
    }
    expect(sample("neon-circuitry", [-0.12, 0.23]).emissive).toEqual([0, 0, 0]);
  });

  it("gives the gas giant a darker storm eye within its cloud streamlines", () => {
    const [x, y] = gasBoard.storm;
    const eye = sample("ringed-gas-giant", [x, y]);
    const streamline = sample("ringed-gas-giant", [0.54, 0.11]);
    expect(streamline.color[1] - eye.color[1]).toBeGreaterThan(55);
    expect(Math.abs(streamline.radius - eye.radius)).toBeLessThan(0.021);
  });

  it("keeps molten river glow and candy channel glaze inside their courses", () => {
    const lava = sample("molten-cracks", moltenBoard.river[2][0]);
    const basalt = sample("molten-cracks", moltenBoard.lip);
    expect(lava.emissive![0] - basalt.emissive![0]).toBeGreaterThan(110);
    const jam = sample("candy-strata", candyBoard.jam[3]);
    const bakery = sample("candy-strata", candyBoard.bakery);
    expect(bakery.roughness! - jam.roughness!).toBeGreaterThan(0.3);
  });

  it("selects one unique primary model, one secondary, and compact groups", () => {
    const primary = new Set<string>();
    let count = 0;
    for (const theme of LANDING_ORB_THEMES) {
      const art = landingOrbArt(theme)!;
      const landmarks = art.landmarks;
      count += landmarks.length;
      expect(layoutOrbMiniatures(theme.id, theme.seed)).toEqual(landmarks);
      expect(landmarks.filter(({ showcase }) => showcase)).toEqual(
        landmarks.slice(0, 2),
      );
      expect(landmarks[0].direction[1]).toBeGreaterThanOrEqual(0.3);
      expect(
        landmarks.every(
          (landmark) => landmark.castsShadow || compactOrbLandmark(landmark),
        ),
      ).toBe(true);
      expect(landmarks.filter(({ castsShadow }) => castsShadow)).toHaveLength(
        theme.id === "ringed-gas-giant"
          ? 2
          : theme.id === "neon-circuitry"
            ? 5
            : 4,
      );
      primary.add(landmarks[0].shape);
    }
    expect(primary.size).toBe(LANDING_ORB_THEMES.length);
    expect(count).toBeLessThan(300);
  });

  it.each(LANDING_ORB_THEMES)(
    "keeps $name deterministic and bounded around both hemispheres",
    (theme) => {
      const art = landingOrbArt(theme)!;
      for (let index = 0; index < 192; index++) {
        const y = 1 - (2 * (index + 0.5)) / 192;
        const r = Math.sqrt(1 - y * y);
        const x = Math.cos(index * 2.399963) * r;
        const z = Math.sin(index * 2.399963) * r;
        const surface = art.surface(x, y, z, theme);
        expect(art.surface(x, y, z, theme)).toEqual(surface);
        expect(surface.radius).toBeGreaterThan(0.84);
        expect(surface.radius).toBeLessThan(1.16);
        expect(
          [...surface.color, ...(surface.emissive ?? [])].every(
            (channel) =>
              Number.isFinite(channel) && channel >= 0 && channel <= 255,
          ),
        ).toBe(true);
        expect(
          [
            surface.bump,
            surface.roughness,
            surface.metalness,
            surface.ao,
          ].every(
            (channel) =>
              channel !== undefined &&
              Number.isFinite(channel) &&
              channel >= 0 &&
              channel <= 1,
          ),
        ).toBe(true);
      }
      const frontEdge = art.surface(0.8, 0.6, 0.000001, theme);
      const backEdge = art.surface(0.8, 0.6, -0.000001, theme);
      expect(frontEdge.radius).toBeCloseTo(backEdge.radius, 4);
      frontEdge.color.forEach((channel, index) =>
        expect(channel).toBeCloseTo(backEdge.color[index], 2),
      );
    },
  );
});
