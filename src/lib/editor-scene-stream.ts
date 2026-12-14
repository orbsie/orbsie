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
