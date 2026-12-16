import { z } from "zod";
import { CATALOG_PLAYBACK_STREAM_HEADER } from "./asset-playback-catalog";

export const EDITOR_SCENE_STREAM_HEADER = "X-Orbsie-Editor-Scene-Stream";
export const EDITOR_SCENE_STREAM_VERSION = "1";
export const EDITOR_UPDATE_REQUIRED = "EDITOR_UPDATE_REQUIRED";

type EditorOperation = "build" | "review";

const editorUpdateMessage = {
  build: "Reload Orbsie to continue. No free build was used.",
  review: "Reload Orbsie to continue. No additional review call was used.",
} satisfies Record<EditorOperation, string>;

/** Legacy editors identify their build and review requests with different headers. */
export function editorSceneStreamUnsupported(
  headers: Headers,
  operation: EditorOperation = "build",
): boolean {
  const editor =
    operation === "review"
      ? headers.has("X-Orbsie-Client-Run-Id")
      : headers.get(CATALOG_PLAYBACK_STREAM_HEADER) === "1";
  return (
    editor &&
    headers.get(EDITOR_SCENE_STREAM_HEADER) !== EDITOR_SCENE_STREAM_VERSION
  );
}

export function editorSceneStreamUpdateResponse(
  operation: EditorOperation = "build",
): Response {
  return Response.json(
    { code: EDITOR_UPDATE_REQUIRED, error: editorUpdateMessage[operation] },
    { status: 409, headers: { "Cache-Control": "no-store" } },
  );
}

export class EditorUpdateRequiredError extends Error {
  constructor(operation: EditorOperation = "build") {
    super(editorUpdateMessage[operation]);
  }
}

/**
 * Opt-in stream records that an editor understands. The scene stream version
 * stays at 1 so open tabs that do not send this header keep the legacy
 * all-or-nothing records instead of receiving a 409.
 */
export const EDITOR_STREAM_FEATURES_HEADER = "X-Orbsie-Stream-Features";
export const editorStreamFeatures = [
  // A rejected add-on command is skipped with scene_command_rejected.
  "rejected-records",
  // generation_continuation_paused may carry reason:"deadline".
  "pause-reasons",
  // A standard review-bound run may spend one review slot on authoring_repair
  // after a round whose only output was an unusable plan.
  "plan-repair",
] as const;
export type EditorStreamFeature = (typeof editorStreamFeatures)[number];
export const EDITOR_STREAM_FEATURES_VALUE = editorStreamFeatures.join(",");

export function requestedEditorStreamFeatures(headers: Headers) {
  const requested = new Set(
    (headers.get(EDITOR_STREAM_FEATURES_HEADER) ?? "")
      .split(",")
      .map((value) => value.trim())
      .slice(0, 8),
  );
  return {
    rejectedRecords: requested.has("rejected-records"),
    pauseReasons: requested.has("pause-reasons"),
    planRepair: requested.has("plan-repair"),
  };
}

export const SCENE_COMMAND_REJECTED_RECORD = "scene_command_rejected";

/**
 * Add-on commands that a run can skip without discarding the validated core
 * scene. Selected-object edits never isolate them.
 */
export const isolatedSceneCommandTypes = [
  "set_game",
  "build_game_system",
  "patch_game_module",
  "set_grid_spawn",
  "build_level_layout",
  "revise_level_zone",
  "set_surface",
  "set_surface_decal",
  "bind_interaction_prefab",
  "set_material",
  "set_light",
  "set_catalog_part",
  "set_label",
  "set_environment",
] as const;
export type IsolatedSceneCommandType =
  (typeof isolatedSceneCommandTypes)[number];
/** Skipped add-ons that leave the requested game program unapplied. */
export const gameProgramSceneCommandTypes = [
  "set_game",
  "build_game_system",
  "patch_game_module",
  "set_grid_spawn",
] as const satisfies readonly IsolatedSceneCommandType[];
/** Commands a skipped add-on's outputs can make fail; never core geometry. */
export const dependentSceneCommandTypes = [
  ...isolatedSceneCommandTypes,
  "reserve_entity",
  "set_geometry",
  "set_transform",
  "set_behavior",
  "set_parent",
  "set_anchor",
  "remove_anchor",
  "align_anchors",
  "duplicate_entity",
  "make_instance_unique",
  "create_group",
  "set_group_transform",
  "remove_entity",
  "remove_group",
] as const;

const rejectedCommandCopy: Record<IsolatedSceneCommandType, string> = {
  set_game: "the game rules",
  build_game_system: "the game rules",
  patch_game_module: "a game module change",
  set_grid_spawn: "the grid starting cell",
  build_level_layout: "a connected level layout",
  revise_level_zone: "a level zone change",
  set_surface: "a surface finish",
  set_surface_decal: "a painted decal",
  bind_interaction_prefab: "an interaction",
  set_material: "a material change",
  set_light: "a light change",
  set_catalog_part: "a catalog part change",
  set_label: "a name change",
  set_environment: "the sky and lighting change",
};

export const sceneCommandRejectedRecordSchema = z.strictObject({
  type: z.literal(SCENE_COMMAND_REJECTED_RECORD),
  version: z.literal(1),
  operation: z.number().int().min(0).max(100_000),
  commandType: z.enum(dependentSceneCommandTypes),
  failure: z.enum(["rejected", "dependency-rejected"]),
  dependsOn: z.enum(isolatedSceneCommandTypes).optional(),
  diagnostic: z.unknown().optional(),
});
export type SceneCommandRejectedRecord = z.infer<
  typeof sceneCommandRejectedRecordSchema
>;

export function isSceneCommandRejectedRecord(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { type?: unknown }).type === SCENE_COMMAND_REJECTED_RECORD
  );
}

/**
 * Sent once, just before commit_revision, by a run that skipped any command:
 * the skips that later accepted commands did not resolve. The editor reports
 * these, not the per-command records, as not applied.
 */
export const SCENE_COMMAND_SKIPS_RECORD = "scene_command_skips";
export const sceneCommandSkipsRecordSchema = z.strictObject({
  type: z.literal(SCENE_COMMAND_SKIPS_RECORD),
  version: z.literal(1),
  unresolved: z
    .array(
      z.strictObject({
        commandType: z.enum(dependentSceneCommandTypes),
        dependsOn: z.enum(isolatedSceneCommandTypes).optional(),
      }),
    )
    .max(32),
});
export type UnresolvedSceneCommand = z.infer<
  typeof sceneCommandSkipsRecordSchema
>["unresolved"][number];

export function isSceneCommandSkipsRecord(value: unknown): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { type?: unknown }).type === SCENE_COMMAND_SKIPS_RECORD
  );
}

/** Plain-language name for what a skipped command would have added. */
export function rejectedSceneCommandCopy(
  record: Pick<SceneCommandRejectedRecord, "commandType" | "dependsOn">,
): string {
  return (
    rejectedCommandCopy[record.commandType as IsolatedSceneCommandType] ??
    (record.dependsOn && rejectedCommandCopy[record.dependsOn]) ??
    "a related scene change"
  );
}
