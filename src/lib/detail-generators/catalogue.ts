import { detailGenerators } from "./registry";

export const DETAIL_CATALOGUE_MAX_BYTES = 3 * 1024;

function size([x, y, z]: readonly number[]) {
  return `${x}x${y}x${z}`;
}

/**
 * One line per generator for the authoring prompt: id, what it makes, its
 * styles and its size range in meters. Nothing interpolates it until the
 * model-facing flag is turned on.
 */
export function detailGeneratorCatalogue(): string {
  const text = detailGenerators
    .map(
      (generator) =>
        `${generator.id}: ${generator.summary}; styles ${generator.styles.join("|")}; size ${size(generator.sizeRange.min)}..${size(generator.sizeRange.max)} m`,
    )
    .join("\n");
  if (new TextEncoder().encode(text).byteLength > DETAIL_CATALOGUE_MAX_BYTES)
    throw Error("The detail generator catalogue exceeds its 3 KB budget.");
  return text;
}
