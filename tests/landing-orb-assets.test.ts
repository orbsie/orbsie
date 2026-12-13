import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { landingOrbArt } from "../src/lib/landing-orb-art";
import { landingOrbPortraitExtent } from "../src/lib/landing-orb-presentation";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";
import {
  LANDING_ORB_VISUAL_DIRECTORY,
  ORB_INITIAL_ASSET_BYTES,
  ORB_MAP_TIERS,
  ORB_PORTRAIT_FULL_SIZE,
  ORB_PORTRAIT_PREVIEW_SIZE,
  landingOrbPortraitBase,
  landingOrbVisualBase,
  type LandingOrbMapTier,
} from "../src/lib/landing-orb-visuals";

type ImageEntry = {
  file: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  colorSpace: "linear" | "srgb";
};
type PortraitEntry = ImageEntry & {
  alphaBounds: { left: number; top: number; right: number; bottom: number };
};
type ThemeEntry = {
  seed: number;
  hasEmissive: boolean;
  tiers: Record<
    LandingOrbMapTier,
    { mapBytes: number; maps: Record<string, ImageEntry> }
  >;
  portraitHalfExtent: number;
  portraits: Record<number, PortraitEntry>;
};

const candidate = process.env.LANDING_ORB_ASSET_DIRECTORY;
const folder = candidate ?? `public${LANDING_ORB_VISUAL_DIRECTORY}`;

async function expectImage(
  entry: ImageEntry,
  file: string,
  width: number,
  height: number,
  colorSpace: ImageEntry["colorSpace"],
  portrait: boolean,
) {
  expect(entry).toMatchObject({ file, width, height, colorSpace });
  const bytes = await readFile(join(folder, file));
  expect(bytes.length).toBe(entry.bytes);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
  const image = sharp(bytes);
  expect(await image.metadata()).toMatchObject({
    format: "webp",
    width,
    height,
    channels: portrait ? 4 : 3,
    hasAlpha: portrait,
    hasProfile: false,
  });
  return image;
}

describe("landing orb asset paths", () => {
  it.each(LANDING_ORB_THEMES)(
    "uses one pair of map bases for $name",
    ({ id }) => {
      expect(landingOrbVisualBase(id)).toBe(
        `${LANDING_ORB_VISUAL_DIRECTORY}/${id}`,
      );
      expect(landingOrbVisualBase(id, "high")).toBe(landingOrbVisualBase(id));
      expect(landingOrbVisualBase(id, "compact")).toBe(
        `${landingOrbVisualBase(id)}-compact`,
      );
      expect(landingOrbPortraitBase(id)).toContain(`/${id}`);
    },
  );

  it("rejects unknown theme IDs for every asset path", () => {
    expect(landingOrbVisualBase("unknown", "compact")).toBeUndefined();
    expect(landingOrbVisualBase("unknown", "high")).toBeUndefined();
    expect(landingOrbPortraitBase("unknown")).toBeUndefined();
  });
});

it.skipIf(!candidate && LANDING_ORB_VISUAL_DIRECTORY.endsWith("/v10"))(
  "matches the manifest and budgets for every baked theme",
  async () => {
    const manifest = JSON.parse(
      await readFile(join(folder, "manifest.json"), "utf8"),
    ) as { schemaVersion: number; themes: Record<string, ThemeEntry> };
    expect(manifest.schemaVersion).toBe(1);
    const ids = Object.keys(manifest.themes).sort();
    const selected = LANDING_ORB_THEMES.filter(({ id }) => ids.includes(id));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(selected.map(({ id }) => id).sort());
    if (!candidate) expect(selected).toHaveLength(LANDING_ORB_THEMES.length);
    const expectedFiles = ["manifest.json"];

    for (const theme of selected) {
      const { id, seed } = theme;
      const { hasEmissive, tiers, portraits, portraitHalfExtent } =
        manifest.themes[id];
      expect(manifest.themes[id].seed).toBe(seed);
      expect(hasEmissive).toBe(Boolean(landingOrbArt(theme)?.hasEmissive));
      expect(portraitHalfExtent).toBe(
        landingOrbPortraitExtent("hasRings" in theme && theme.hasRings),
      );
      const kinds = ["surface", "normal", "orm"];
      if (hasEmissive) kinds.push("emissive");

      for (const tier of ["compact", "high"] as const) {
        const { width, height, maxBytes } = ORB_MAP_TIERS[tier];
        const { maps, mapBytes } = tiers[tier];
        const base = landingOrbVisualBase(id, tier)!;
        expect(Object.keys(maps).sort()).toEqual([...kinds].sort());
        expect(mapBytes).toBe(
          Object.values(maps).reduce((sum, { bytes }) => sum + bytes, 0),
        );
        expect(mapBytes).toBeLessThanOrEqual(maxBytes);
        if (tier === "compact") {
          expect(maps.surface.bytes).toBeLessThanOrEqual(
            ORB_INITIAL_ASSET_BYTES,
          );
        }
        await Promise.all(
          kinds.map(async (kind) => {
            const file = `${basename(base)}-${kind}.webp`;
            expectedFiles.push(file);
            await expectImage(
              maps[kind],
              file,
              width,
              height,
              kind === "surface" || kind === "emissive" ? "srgb" : "linear",
              false,
            );
          }),
        );
      }

      expect(Object.keys(portraits)).toEqual([
        String(ORB_PORTRAIT_PREVIEW_SIZE),
        String(ORB_PORTRAIT_FULL_SIZE),
      ]);
      for (const size of [ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_FULL_SIZE]) {
        const entry = portraits[size];
        if (size === ORB_PORTRAIT_PREVIEW_SIZE) {
          expect(entry.bytes).toBeLessThanOrEqual(ORB_INITIAL_ASSET_BYTES);
        }
        const file = `${basename(landingOrbPortraitBase(id)!)}-portrait-${size}.webp`;
        expectedFiles.push(file);
        const image = await expectImage(entry, file, size, size, "srgb", true);
        const alpha = await image.extractChannel("alpha").raw().toBuffer();
        const { left, top, right, bottom } = entry.alphaBounds;
        expect(left).toBeGreaterThan(0);
        expect(top).toBeGreaterThan(0);
        expect(right).toBeLessThan(size - 1);
        expect(bottom).toBeLessThan(size - 1);
        expect(right - left).toBeGreaterThanOrEqual(size / 2);
        expect(bottom - top).toBeGreaterThanOrEqual(size / 2);
        expect(alpha[0]).toBe(0);
        expect(alpha[(size / 2) * (size + 1)]).toBe(255);
      }
    }
    expect((await readdir(folder)).sort()).toEqual(expectedFiles.sort());
  },
  30_000,
);
