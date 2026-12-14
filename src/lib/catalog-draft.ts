import type { CatalogReference } from "./catalog-reference";

export type CatalogDraftMode = "model" | "reference";

export function catalogDraftInstruction(
  { variant, descriptive, measured }: CatalogReference,
  mode: CatalogDraftMode,
  selected: boolean,
): string {
  const { label, summary, style } = descriptive;
  if (mode === "model")
    return selected
      ? `Replace the selected object's geometry with “${label}” (catalog asset ${variant.assetId}). Preserve its transform and working behavior where compatible.`
      : `Place “${label}” using catalog asset ${variant.assetId}.`;

  const action = selected
    ? "Rebuild the selected object as an original model from scratch."
    : "Create an original model from scratch.";
  const size = measured.boundsMeters.size
    .map((value) => Number(value.toPrecision(3)))
    .join(" × ");
  const styleHint = style === "other" ? "" : ` Style: ${style}.`;
  const shape = summary
    ? ` Description: ${summary.replace(/[.!?]+$/, "")}.`
    : "";
  return `${action} Use “${label}” as visual inspiration.${shape}${styleHint} Reference size: ${size} m (X × Y × Z).`;
}
