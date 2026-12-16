import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { LoadedSurfaceMaps } from "../src/lib/surface-material-loader";
import {
  tintSurfaceBaseMap,
  tintSurfaceMaps,
  wholeSurfaceTint,
} from "../src/lib/surface-material-tint";

const linear = (srgb8: number) =>
  new THREE.Color().setRGB(srgb8 / 255, 0, 0, THREE.SRGBColorSpace).r;
const luminance = (pixels: Uint8Array, texel: number) =>
  0.2126 * linear(pixels[texel * 4]) +
  0.7152 * linear(pixels[texel * 4 + 1]) +
  0.0722 * linear(pixels[texel * 4 + 2]);

// A satin-brass-like map: a darker and a lighter brushed texel around the
// library colour #b98d54, and a third at that colour.
const brass = [
  [150, 112, 62, 255],
  [215, 170, 105, 200],
  [0xb9, 0x8d, 0x54, 255],
];

function maps(texels: number[][] = brass): LoadedSurfaceMaps {
  return {
    base: {
      pixels: new Uint8Array(texels.flat()),
      width: texels.length,
      height: 1,
      colorSpace: "srgb",
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      channel: 0,
    },
    surface: { normalScale: 1, roughness: 1, metalness: 1 },
    byteLength: texels.length * 4,
  };
}

function meanLinear(pixels: Uint8Array) {
  const sum = [0, 0, 0];
  const texels = pixels.length / 4;
  for (let texel = 0; texel < texels; texel++)
    for (let channel = 0; channel < 3; channel++)
      sum[channel] += linear(pixels[texel * 4 + channel]);
  return sum.map((value) => value / texels);
}

describe("recoloured surface materials", () => {
  it("keeps a blue-recoloured brass surface blue instead of near-black", () => {
    const source = maps();
    const blue = new THREE.Color("#3b7bd8");
    // What the renderer used to draw: the tint multiplied into the brass map.
    const multiplied = meanLinear(source.base.pixels).map(
      (value, channel) => value * [blue.r, blue.g, blue.b][channel],
    );
    const multipliedLuminance =
      0.2126 * multiplied[0] + 0.7152 * multiplied[1] + 0.0722 * multiplied[2];
    expect(multipliedLuminance).toBeLessThan(0.06);

    const tinted = tintSurfaceBaseMap(source.base, "#3b7bd8").pixels;
    const [r, g, b] = meanLinear(tinted);
    // The mean is the requested colour, so the gate reads as that blue.
    expect(r).toBeCloseTo(blue.r, 1);
    expect(g).toBeCloseTo(blue.g, 1);
    expect(b).toBeCloseTo(blue.b, 1);
    expect(b).toBeGreaterThan(r * 4);
    const tintedLuminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    expect(tintedLuminance).toBeGreaterThan(multipliedLuminance * 3);
  });

  it("keeps each texel's brightness relative to the map and its alpha", () => {
    const source = maps();
    const tinted = tintSurfaceBaseMap(source.base, "#3b7bd8").pixels;
    for (const [lighter, darker] of [
      [1, 0],
      [2, 0],
      [1, 2],
    ])
      expect(
        luminance(tinted, lighter) / luminance(tinted, darker),
      ).toBeCloseTo(
        luminance(source.base.pixels, lighter) /
          luminance(source.base.pixels, darker),
        1,
      );
    expect([...tinted].filter((_, index) => index % 4 === 3)).toEqual([
      255, 200, 255,
    ]);
    // The source map is left untouched for untinted objects.
    expect([...source.base.pixels]).toEqual(brass.flat());
  });

  it("keeps a highlight's hue when it would pass white", () => {
    const tinted = tintSurfaceBaseMap(
      maps([
        [20, 20, 20, 255],
        [250, 250, 250, 255],
      ]).base,
      "#ffd060",
    ).pixels;
    const [r, g, b] = [tinted[4], tinted[5], tinted[6]];
    expect(r).toBe(255);
    expect(g).toBeLessThan(r);
    expect(b).toBeLessThan(g);
  });

  it("shares one recoloured copy per tint and leaves the sheen maps alone", () => {
    const source = maps();
    expect(tintSurfaceMaps(source, undefined)).toBe(source);
    const blue = tintSurfaceMaps(source, "#3b7bd8");
    expect(blue).not.toBe(source);
    expect(blue.surface).toBe(source.surface);
    expect(tintSurfaceMaps(source, "#3B7BD8")).toBe(blue);
    expect(tintSurfaceMaps(source, "#d8453b")).not.toBe(blue);
    expect(blue.base.width).toBe(source.base.width);
    expect(blue.base.colorSpace).toBe("srgb");
  });

  it("recolours only a generated model's whole finish", () => {
    // A generated model's finish always took its tint (WebGL multiplied it
    // in); a procedural finish showed its own colours, and still does, so
    // saved worlds keep their look.
    expect(
      wholeSurfaceTint({
        kind: "generated",
        detail: "refined",
        collision: "none",
        job: {} as never,
        tint: "#3b7bd8",
      }),
    ).toBe("#3b7bd8");
    expect(
      wholeSurfaceTint({ kind: "rock", detail: "refined", tint: "#4f7a3a" }),
    ).toBeUndefined();
    expect(
      wholeSurfaceTint({
        kind: "platform",
        detail: "refined",
        tint: "#3b7bd8",
      }),
    ).toBeUndefined();
    expect(wholeSurfaceTint(undefined)).toBeUndefined();
  });
});
