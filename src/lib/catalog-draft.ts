import type { CatalogReference } from "./catalog-reference";

export type CatalogDraftMode = "model" | "reference";

export function catalogDraftScopeKey(scope: {
  projectId: string;
  revision: number;
  sceneRevision: number;
  selectedId?: string;
  campaign?: { kind: string; id: string };
}) {
  return JSON.stringify([
    scope.projectId,
    scope.revision,
    scope.sceneRevision,
    scope.selectedId,
    scope.campaign?.kind,
    scope.campaign?.id,
  ]);
}

export function removeCatalogDraft(
  prompt: string,
  catalogText: string,
): string {
  const start = prompt.lastIndexOf(catalogText);
  return start < 0
    ? prompt
    : prompt.slice(0, start) + prompt.slice(start + catalogText.length);
}

export function catalogDraftInstruction(
  { variant, descriptive, measured }: CatalogReference,
  mode: CatalogDraftMode,
  selectedId?: string,
): string {
  const { label, summary, style } = descriptive;
  const model = `“${label}” (catalog asset ${variant.assetId}, SHA-256 ${variant.sha256})`;
  const target = selectedId && `the selected object (entity ${selectedId})`;
  if (mode === "model")
    return target
      ? `Replace the geometry of ${target} with ${model}. Preserve its transform and working behavior where compatible.`
      : `Place ${model}.`;

  const action = target
    ? `Rebuild ${target} as an original model from scratch.`
    : "Create an original model from scratch.";
  const size = measured.boundsMeters.size
    .map((value) => Number(value.toPrecision(3)))
    .join(" × ");
  const styleHint = style === "other" ? "" : ` Aim for a ${style} finish.`;
  const shape = summary ? ` ${summary.replace(/[.!?]+$/, "")}.` : "";
  return `${action} Use ${model} as visual inspiration.${shape}${styleHint} The reference measures ${size} m (X × Y × Z).`;
}
