import type { CatalogReference } from "./catalog-reference";
import { catalogPartEditFieldsSchema } from "./catalog-part-edits";

export type CatalogDraftMode = "model" | "reference" | "parts";

export type CatalogPartPatch = { partId: string } & (
  | { tint: string; scale?: never }
  | { tint?: never; scale: [number, number, number] }
);

export function catalogPartDraftInstruction(
  { variant, descriptive, capabilities }: CatalogReference,
  patch: CatalogPartPatch,
  target?: { id: string; assetId?: string; linkedCopy?: boolean },
): string | undefined {
  const { partId, ...edit } = patch;
  const part = capabilities.runtimeProfile?.parts?.find(
    ({ id }) => id === partId,
  );
  if (!part) return;
  if (!catalogPartEditFieldsSchema.safeParse(edit).success) return;
  const model = `“${descriptive.label}” (catalog asset ${variant.assetId}, SHA-256 ${variant.sha256})`;
  const sameModel = target?.assetId === variant.assetId;
  const change = edit.tint
    ? `Tint “${part.name}” (part ${part.id}) ${edit.tint}.`
    : edit.scale
      ? `Set the local scale of “${part.name}” (part ${part.id}) to [${edit.scale.join(", ")}] along X, Y and Z.`
      : undefined;
  if (!change) return;
  const location = target
    ? sameModel
      ? `Edit ${model} on the selected object (entity ${target.id}).`
      : `Replace the geometry of the selected object (entity ${target.id}) with ${model}.`
    : `Place ${model}.`;
  const preservation = target
    ? " Preserve the selected object's stable ID, transform and compatible working behavior."
    : "";
  const unique = target?.linkedCopy
    ? " Make the selected object unique before editing its parts."
    : "";
  return `${location}${unique} ${change} Keep this part’s other settings and the other parts as they are.${preservation}`;
}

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
  mode: Exclude<CatalogDraftMode, "parts">,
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
