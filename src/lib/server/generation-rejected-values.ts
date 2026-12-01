import {
  generationDiagnosticPathKeys,
  safeSceneCommandType,
  type SceneFailureDetails,
} from "../generation-diagnostics";
import { validatedGenerationRequestId } from "../generation-observability";

type Path = readonly (string | number)[];
type RejectedField = {
  path: Path;
  value?: string | number | boolean | null;
  received?: "missing" | "object" | "array";
  truncated?: true;
};

export type GenerationRejectedValuesEvent = {
  schemaVersion: 1;
  event: "generation-rejected-values";
  requestId: string;
  commandType?: SceneFailureDetails["commandType"];
  operation: number;
  fields: RejectedField[];
};

const MAX_FIELDS = 6;
const MAX_STRING_UNITS = 128;
const knownKeys = new Set<string>(generationDiagnosticPathKeys);
const gridTileFields = new Set([
  "key",
  "shape",
  "behavior",
  "color",
  "merge",
  "height",
  "elevation",
  "footprint",
]);
const scalarFields = new Set([
  "type",
  "kind",
  "shape",
  "stage",
  "assetId",
  "assetPolicy",
  "axis",
  "operation",
  "detail",
  "groupId",
  "row",
  "column",
  "cellSize",
  "stepSeconds",
  "repeat",
]);
const coordinateFields = new Set(["position", "scale", "rotation", "spawn"]);
const sensitiveKeys = new Set([
  "prompt",
  "history",
  "message",
  "messages",
  "text",
  "source",
  "job",
]);
const credentialPatterns = [
  /\b(?:bearer|basic)\s+\S|\b(?:authorization|api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|password|credential)\s*[:=]/i,
  /\b(?:sk[-_][\w-]+|vercel_[\w-]+|gh[pousr]_[\w-]+|github_pat_[\w-]+|xox[baprs]-[\w-]+|AIza[\w-]{20,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bhttps?:\/\/[^\s]*?(?:@|[?&](?:auth|token|access_token|refresh_token|code|key|api_key|password|signature|sig|x-amz-signature|x-goog-signature)=)/i,
];

function isIndex(segment: string | number): segment is number {
  return (
    typeof segment === "number" &&
    Number.isInteger(segment) &&
    segment >= 0 &&
    segment <= 255
  );
}

function capturePath(path: Path, grid: boolean): Path | undefined {
  if (
    path.length === 0 ||
    path.length > 12 ||
    path.some((key) =>
      typeof key === "string"
        ? !knownKeys.has(key) || sensitiveKeys.has(key)
        : !isIndex(key),
    )
  )
    return;

  const [first, index, field] = path;
  if (
    grid &&
    first === "rows" &&
    isIndex(index) &&
    (path.length === 2 || (path.length === 3 && isIndex(field)))
  ) {
    return ["rows", index];
  }
  if (
    grid &&
    first === "tiles" &&
    path.length === 3 &&
    isIndex(index) &&
    typeof field === "string" &&
    gridTileFields.has(field)
  ) {
    return path;
  }
  if (first === "rows" || first === "tiles") return;
  const last = path[path.length - 1];
  if (typeof last === "string" && scalarFields.has(last)) return path;
  const parent = path[path.length - 2];
  if (
    typeof last === "number" &&
    last <= 2 &&
    typeof parent === "string" &&
    coordinateFields.has(parent)
  )
    return path;
}

function ownValue(input: unknown, path: Path): unknown {
  let value = input;
  for (const key of path) {
    if (!value || typeof value !== "object") return;
    value = Object.getOwnPropertyDescriptor(value, key)?.value;
  }
  return value;
}

function boundedField(path: Path, value: unknown): RejectedField | undefined {
  if (typeof value === "string") {
    if (credentialPatterns.some((pattern) => pattern.test(value))) {
      return { path, value: "[redacted]" };
    }
    if (value.length <= MAX_STRING_UNITS) return { path, value };
    const end =
      value.codePointAt(MAX_STRING_UNITS - 1)! > 0xffff
        ? MAX_STRING_UNITS - 1
        : MAX_STRING_UNITS;
    return { path, value: value.slice(0, end), truncated: true };
  }
  if (value === undefined) return { path, received: "missing" };
  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return { path, value };
  if (typeof value === "object") {
    return { path, received: Array.isArray(value) ? "array" : "object" };
  }
}

/** Private server logging only. The scene failure response stays schema-only. */
export function generationRejectedValuesEvent(
  requestId: string | undefined,
  input: unknown,
  failure: Pick<SceneFailureDetails, "commandType" | "operation" | "issues">,
): GenerationRejectedValuesEvent | undefined {
  const id = validatedGenerationRequestId(requestId);
  if (!id || !input || typeof input !== "object" || Array.isArray(input)) return;
  const commandType = safeSceneCommandType(failure.commandType);
  const fields: RejectedField[] = [];
  const seen = new Set<string>();
  for (const issue of failure.issues) {
    const path = capturePath(issue.path, commandType === "build_grid_layout");
    if (!path) continue;
    const key = JSON.stringify(path);
    if (seen.has(key)) continue;
    seen.add(key);
    const field = boundedField(path, ownValue(input, path));
    if (field) fields.push(field);
    if (fields.length >= MAX_FIELDS) break;
  }
  if (fields.length === 0) return;
  return {
    schemaVersion: 1,
    event: "generation-rejected-values",
    requestId: id,
    ...(commandType ? { commandType } : {}),
    operation: failure.operation,
    fields,
  };
}
