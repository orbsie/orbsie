export const CATALOG_RUNTIME_PROFILE_HEADER: "X-Orbsie-Catalog-Runtime-Profile";
export const CATALOG_ARTICULATION_PROFILE: "orbsie.catalog-articulation/v1";
export const MAX_ARTICULATION_BYTES: number;
export const MAX_ARTICULATION_CLIPS: number;
export const MAX_ARTICULATION_CLIP_SECONDS: number;
export const MAX_ARTICULATION_TRIANGLE_VERTICES: number;
export const MAX_ARTICULATION_NODES: number;
export const MAX_ARTICULATION_JOINTS: number;
export const MAX_CATALOG_ATTACHMENTS: number;
export const MAX_CATALOG_EDITABLE_PARTS: number;
export const CATALOG_CLIP_ID_PATTERN: RegExp;
export const CATALOG_NODE_ID_PATTERN: RegExp;
export const CATALOG_NODE_MATRIX_TOLERANCE: number;

export interface CatalogEditablePart {
  readonly id: string;
  readonly name: string;
}

export interface CatalogAttachmentNode {
  readonly id: string;
  readonly name: string;
  readonly restMatrix: readonly number[];
}

export interface CatalogAnimationClip {
  readonly id: string;
  readonly name: string;
  readonly durationSeconds: number;
}

export interface CatalogRuntimeProfile {
  readonly schemaVersion: typeof CATALOG_ARTICULATION_PROFILE;
  readonly kind: "articulated" | "skinned";
  readonly clips: readonly CatalogAnimationClip[];
  readonly defaultClip?: string;
  readonly nodes?: readonly CatalogAttachmentNode[];
  readonly parts?: readonly CatalogEditablePart[];
}

export function catalogArticulationNodeIndex(id: unknown): number | undefined;
export function catalogArticulationNodeName(value: unknown): string | undefined;
export function catalogArticulationClipName(
  value: unknown,
  index: number,
): string;
export function parseCatalogRuntimeProfile(
  value: unknown,
): CatalogRuntimeProfile;
