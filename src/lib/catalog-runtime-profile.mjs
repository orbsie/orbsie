export const CATALOG_RUNTIME_PROFILE_HEADER =
  "X-Orbsie-Catalog-Runtime-Profile";
export const CATALOG_ARTICULATION_PROFILE = "orbsie.catalog-articulation/v1";
export const MAX_ARTICULATION_BYTES = 2 * 1024 * 1024;
export const MAX_ARTICULATION_CLIPS = 16;
export const MAX_ARTICULATION_CLIP_SECONDS = 60;
export const MAX_ARTICULATION_TRIANGLE_VERTICES = 24_000;
export const MAX_ARTICULATION_NODES = 256;
export const MAX_ARTICULATION_JOINTS = 96;
export const MAX_CATALOG_ATTACHMENTS = 8;
export const MAX_CATALOG_EDITABLE_PARTS = 8;
export const CATALOG_NODE_ID_PATTERN = /^node-(0|[1-9][0-9]{0,2})$/;
export const CATALOG_CLIP_ID_PATTERN = /^clip-(0|[1-9][0-9]?)$/;
export const CATALOG_NODE_MATRIX_TOLERANCE = 1e-7;
const CLIP_NAME = /^[^\p{C}]{1,80}$/u;

export function catalogArticulationClipName(value, index) {
  const name = typeof value === "string" ? value.trim().slice(0, 79) : "";
  return CLIP_NAME.test(name) ? name : `Clip ${index + 1}`;
}

export function catalogArticulationNodeIndex(id) {
  if (typeof id !== "string" || !CATALOG_NODE_ID_PATTERN.test(id))
    return undefined;
  const index = Number(id.slice(5));
  return index < MAX_ARTICULATION_NODES ? index : undefined;
}

export function catalogArticulationNodeName(value) {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return CLIP_NAME.test(name) ? name : undefined;
}

function hasKeys(value, required, optional = []) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every(
      (key) => required.includes(key) || optional.includes(key),
    )
  );
}

function parseNodes(value) {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > MAX_CATALOG_ATTACHMENTS
  )
    throw new Error("Catalog attachment nodes exceed the supported count.");
  let previous = -1;
  return Object.freeze(
    value.map((node) => {
      const index = catalogArticulationNodeIndex(node?.id);
      if (
        !hasKeys(node, ["id", "name", "restMatrix"]) ||
        index === undefined ||
        index <= previous ||
        typeof node.name !== "string" ||
        catalogArticulationNodeName(node.name) !== node.name ||
        !Array.isArray(node.restMatrix) ||
        node.restMatrix.length !== 16 ||
        !Array.from(node.restMatrix).every(
          (value) => Number.isFinite(value) && Math.abs(value) <= 10_000,
        )
      )
        throw new Error("Invalid catalog attachment node.");
      const matrix = node.restMatrix;
      if (
        matrix[3] !== 0 ||
        matrix[7] !== 0 ||
        matrix[11] !== 0 ||
        matrix[15] !== 1
      )
        throw new Error(
          "Catalog attachment node requires an affine rest matrix.",
        );
      const determinant =
        matrix[0] * (matrix[5] * matrix[10] - matrix[9] * matrix[6]) -
        matrix[4] * (matrix[1] * matrix[10] - matrix[9] * matrix[2]) +
        matrix[8] * (matrix[1] * matrix[6] - matrix[5] * matrix[2]);
      if (Math.abs(determinant) < 1e-12)
        throw new Error(
          "Catalog attachment node rest matrix must be invertible.",
        );
      previous = index;
      return Object.freeze({
        id: node.id,
        name: node.name,
        restMatrix: Object.freeze([...matrix]),
      });
    }),
  );
}

function parseParts(value) {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length < 2 ||
    value.length > MAX_CATALOG_EDITABLE_PARTS
  )
    throw new Error(
      "A catalog assembly needs two to eight editable source mesh parts.",
    );
  const names = new Set();
  let previous = -1;
  return Object.freeze(
    value.map((part) => {
      const index = catalogArticulationNodeIndex(part?.id);
      if (
        !hasKeys(part, ["id", "name"]) ||
        index === undefined ||
        index <= previous ||
        typeof part.name !== "string" ||
        catalogArticulationNodeName(part.name) !== part.name ||
        names.has(part.name.toLowerCase())
      )
        throw new Error("Invalid or ambiguous editable catalog source part.");
      previous = index;
      names.add(part.name.toLowerCase());
      return Object.freeze({ id: part.id, name: part.name });
    }),
  );
}

/** Validate the compact metadata shared by admission, the editor and exports. */
export function parseCatalogRuntimeProfile(value) {
  if (
    !hasKeys(
      value,
      ["schemaVersion", "kind", "clips"],
      ["defaultClip", "nodes", "parts"],
    ) ||
    value.schemaVersion !== CATALOG_ARTICULATION_PROFILE ||
    !["articulated", "skinned"].includes(value.kind) ||
    !Array.isArray(value.clips) ||
    value.clips.length > MAX_ARTICULATION_CLIPS
  ) {
    throw new Error("Invalid catalog runtime profile.");
  }
  const clips = value.clips.map((clip, index) => {
    if (
      !hasKeys(clip, ["id", "name", "durationSeconds"]) ||
      clip.id !== `clip-${index}` ||
      typeof clip.name !== "string" ||
      !CLIP_NAME.test(clip.name) ||
      typeof clip.durationSeconds !== "number" ||
      !Number.isFinite(clip.durationSeconds) ||
      clip.durationSeconds <= 0 ||
      clip.durationSeconds > MAX_ARTICULATION_CLIP_SECONDS
    ) {
      throw new Error("Invalid catalog animation clip.");
    }
    return Object.freeze({
      id: clip.id,
      name: clip.name,
      durationSeconds: clip.durationSeconds,
    });
  });
  if (
    value.defaultClip !== undefined &&
    !clips.some(({ id }) => id === value.defaultClip)
  ) {
    throw new Error("Catalog default animation clip is missing.");
  }
  const nodes = parseNodes(value.nodes);
  const parts = parseParts(value.parts);
  return Object.freeze({
    schemaVersion: CATALOG_ARTICULATION_PROFILE,
    kind: value.kind,
    clips: Object.freeze(clips),
    ...(value.defaultClip !== undefined
      ? { defaultClip: value.defaultClip }
      : {}),
    ...(nodes ? { nodes } : {}),
    ...(parts ? { parts } : {}),
  });
}
