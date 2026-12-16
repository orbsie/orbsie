import { Color } from "three";
import type { AssetTextureTransfer } from "./asset-geometry-core";
import type { Entity } from "./protocol";
import type { LoadedSurfaceMaps } from "./surface-material-loader";

// A recolour (set_material with a colour) of an object wearing a surface
// material must not multiply the new colour into the material's own coloured
// base map: brass (#b98d54) times blue (#3b7bd8) is nearly black. Instead
// each texel keeps its brightness relative to the map's mean and takes the
// new hue, so the mean becomes the requested colour while the pattern and the
// normal, roughness and metalness maps (the material's sheen) stay as they are.

const LINEAR_FROM_SRGB8 = Float32Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const SRGB8_STEPS = 4096;
const SRGB8_FROM_LINEAR = Uint8Array.from(
  { length: SRGB8_STEPS + 1 },
  (_, step) => {
    const c = step / SRGB8_STEPS;
    const encoded = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, encoded)) * 255);
  },
);

function luminance(pixels: Uint8Array, offset: number) {
  return (
    0.2126 * LINEAR_FROM_SRGB8[pixels[offset]] +
    0.7152 * LINEAR_FROM_SRGB8[pixels[offset + 1]] +
    0.0722 * LINEAR_FROM_SRGB8[pixels[offset + 2]]
  );
}

function encode(linear: number) {
  return SRGB8_FROM_LINEAR[
    Math.round(Math.min(1, Math.max(0, linear)) * SRGB8_STEPS)
  ];
}

/** An sRGB base map recoloured to `tint` (any CSS colour three accepts). */
export function tintSurfaceBaseMap(
  base: AssetTextureTransfer,
  tint: string,
): AssetTextureTransfer {
  const { pixels } = base;
  const target = new Color(tint);
  let total = 0;
  for (let offset = 0; offset < pixels.length; offset += 4)
    total += luminance(pixels, offset);
  const texels = pixels.length / 4;
  const mean = texels > 0 ? total / texels : 0;
  const output = new Uint8Array(pixels.length);
  for (let offset = 0; offset < pixels.length; offset += 4) {
    // A black map has no brightness to keep: it shows the flat colour.
    const gain = mean > 1e-5 ? luminance(pixels, offset) / mean : 1;
    let r = target.r * gain;
    let g = target.g * gain;
    let b = target.b * gain;
    // A highlight brighter than white keeps its hue rather than whitening.
    const peak = Math.max(r, g, b);
    if (peak > 1) {
      r /= peak;
      g /= peak;
      b /= peak;
    }
    output[offset] = encode(r);
    output[offset + 1] = encode(g);
    output[offset + 2] = encode(b);
    output[offset + 3] = pixels[offset + 3];
  }
  return { ...base, pixels: output };
}

/**
 * The recolour a whole surface finish takes on this recipe. Only a generated
 * model's tint reaches its finish: that is the one recipe whose finish the
 * WebGL renderer always coloured by its tint (as a multiply into the map),
 * so saved worlds keep the colours they had. A procedural recipe's finish
 * shows the material's own colours, as it always has; its tint colours the
 * parts only when it has no finish.
 */
export function wholeSurfaceTint(
  geometry: Entity["geometry"],
): string | undefined {
  return geometry?.kind === "generated" ? geometry.tint : undefined;
}

const MAX_TINTS_PER_MATERIAL = 8;
const tinted = new WeakMap<LoadedSurfaceMaps, Map<string, LoadedSurfaceMaps>>();

/**
 * A loaded surface recoloured to an object's tint, or the surface itself
 * when there is none. Equal tints of one loaded surface return the same maps,
 * so their objects share one texture upload.
 */
export function tintSurfaceMaps(
  maps: LoadedSurfaceMaps,
  tint: string | undefined,
): LoadedSurfaceMaps {
  if (tint === undefined) return maps;
  const key = `#${new Color(tint).getHexString()}`;
  let variants = tinted.get(maps);
  if (!variants) tinted.set(maps, (variants = new Map()));
  const hit = variants.get(key);
  if (hit) {
    variants.delete(key);
    variants.set(key, hit);
    return hit;
  }
  const next: LoadedSurfaceMaps = {
    ...maps,
    base: tintSurfaceBaseMap(maps.base, key),
  };
  variants.set(key, next);
  if (variants.size > MAX_TINTS_PER_MATERIAL)
    variants.delete(variants.keys().next().value!);
  return next;
}
