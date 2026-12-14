export const CATALOG_RUNTIME_PROFILE_HEADER =
  "X-Orbsie-Catalog-Runtime-Profile";
export const CATALOG_ARTICULATION_PROFILE = "orbsie.catalog-articulation/v1";
export const MAX_ARTICULATION_BYTES = 2 * 1024 * 1024;
export const MAX_ARTICULATION_CLIPS = 16;
export const MAX_ARTICULATION_CLIP_SECONDS = 60;
export const MAX_ARTICULATION_TRIANGLE_VERTICES = 24_000;
export const MAX_ARTICULATION_NODES = 256;
export const MAX_ARTICULATION_JOINTS = 96;
const CLIP_NAME = /^[^\p{C}]{1,80}$/u;

export function catalogArticulationClipName(value, index) {
  const name = typeof value === "string" ? value.trim().slice(0, 79) : "";
  return CLIP_NAME.test(name) ? name : `Clip ${index + 1}`;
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

/** Validate the compact metadata shared by admission, the editor and exports. */
export function parseCatalogRuntimeProfile(value) {
  if (
    !hasKeys(value, ["schemaVersion", "kind", "clips"], ["defaultClip"]) ||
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
  return Object.freeze({
    schemaVersion: CATALOG_ARTICULATION_PROFILE,
    kind: value.kind,
    clips: Object.freeze(clips),
    ...(value.defaultClip !== undefined
      ? { defaultClip: value.defaultClip }
      : {}),
  });
}
