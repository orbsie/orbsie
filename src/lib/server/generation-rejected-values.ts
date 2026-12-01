import {
  generationDiagnosticPathKeys,
  safeSceneCommandType,
  type SceneFailureDetails,
  type GenerationFinishReason,
} from "../generation-diagnostics";
import { validatedGenerationRequestId } from "../generation-observability";

type Path = readonly (string | number)[];
type Scalar = string | number | boolean | null;
type RejectedField = {
  path: Path;
  value?: Scalar;
  length?: number;
  received?: "missing" | "object" | "array";
  truncated?: true;
};

export type GenerationRejectedValuesEvent = {
  schemaVersion: 2;
  event: "generation-rejected-values";
  requestId: string;
  commandType?: SceneFailureDetails["commandType"];
  operation: number;
  code?: SceneFailureDetails["code"];
  issues?: SceneFailureDetails["issues"];
  protocolSubreason?: SceneFailureDetails["protocolSubreason"];
  application?: SceneFailureDetails["application"];
  finishReason?: GenerationFinishReason;
  malformedRecord?: { length: number; structure: string; truncated?: true };
  fields: RejectedField[];
};

const MAX_FIELDS = 16;
const MAX_STRING_UNITS = 256;
const MAX_FIELD_BYTES = 6 * 1024;
const MAX_ARRAY_SAMPLE = 16;
const MAX_CONTEXT_VISITS = 192;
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
  "repeatMeters",
  "id",
  "entityId",
  "fromId",
  "targetId",
  "backend",
  "version",
  "revision",
  "controller",
  "color",
  "tint",
  "visible",
  "collision",
  "speed",
  "duration",
  "value",
  "amount",
  "initial",
  "points",
  "height",
  "radius",
  "segments",
  "depth",
  "elevation",
  "bevel",
  "subdivision",
  "footprint",
  "merge",
  "seconds",
]);
const coordinateFields = new Set([
  "position",
  "scale",
  "rotation",
  "spawn",
  "size",
  "origin",
  "min",
  "max",
]);
const containerFields = new Set([
  "entity",
  "geometry",
  "surface",
  "behavior",
  "job",
  "recipe",
  "nodes",
  "parts",
  "gridRoute",
  "targets",
  "game",
  "rules",
  "variables",
  "trigger",
  "conditions",
  "actions",
]);
const sensitiveKeys = new Set([
  "prompt",
  "history",
  "message",
  "messages",
  "text",
  "source",
  "title",
  "label",
  "name",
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
  if (grid && first === "rows") {
    if (path.length === 1) return path;
    if (
      isIndex(index) &&
      (path.length === 2 || (path.length === 3 && isIndex(field)))
    )
      return ["rows", index];
    return;
  }
  if (grid && first === "tiles") {
    if (path.length <= 2) return path;
    if (
      path.length === 3 &&
      typeof field === "string" &&
      gridTileFields.has(field)
    )
      return path;
    return;
  }
  const last = path.at(-1);
  if (
    path[0] === "geometry" &&
    path[1] === "job" &&
    path[2] === "recipe" &&
    ((path.length === 4 && last === "output") ||
      (path.length === 6 && path[3] === "nodes" && last === "input"))
  )
    return path;
  if (
    typeof last === "string" &&
    (scalarFields.has(last) ||
      coordinateFields.has(last) ||
      containerFields.has(last))
  )
    return path;
  const parent = path.at(-2);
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
    const leaf = path.at(-1);
    const freeform =
      !(path[0] === "rows" && path.length === 2) &&
      ((leaf !== "key" && /\s/u.test(value)) ||
        (typeof leaf === "string" &&
          (containerFields.has(leaf) || coordinateFields.has(leaf))));
    if (freeform || credentialPatterns.some((pattern) => pattern.test(value))) {
      return { path, value: "[redacted]" };
    }
    if (value.length <= MAX_STRING_UNITS) return { path, value };
    const end =
      value.charCodeAt(MAX_STRING_UNITS - 1) >= 0xd800 &&
      value.charCodeAt(MAX_STRING_UNITS - 1) <= 0xdbff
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
    return Array.isArray(value)
      ? { path, received: "array", length: value.length }
      : { path, received: "object" };
  }
}

/**
 * Render JSON punctuation and known keys only. A malformed record may include
 * echoed prompts, reasoning, or credentials, so never log its raw text.
 */
function malformedRecord(text: string) {
  const sample = text.slice(0, 1024);
  const tokens = sample.matchAll(
    /"(?:\\[\s\S]|[^"\\])*(?:"|$)|[{}\[\],:]|[^\s"{}\[\],:]+/g,
  );
  let structure = "";
  for (const token of tokens) {
    const part = token[0];
    const key = part.slice(1, -1);
    const followedByColon = /^\s*:/.test(
      sample.slice(token.index + part.length),
    );
    structure +=
      part.length === 1 && "{}[],:".includes(part)
        ? part
        : part.startsWith('"') &&
            part.endsWith('"') &&
            followedByColon &&
            knownKeys.has(key)
          ? part
          : "?";
    if (structure.length >= MAX_STRING_UNITS) break;
  }
  return {
    length: text.length,
    structure: structure.slice(0, MAX_STRING_UNITS),
    ...(sample.length < text.length || structure.length >= MAX_STRING_UNITS
      ? { truncated: true as const }
      : {}),
  };
}

type Failure = Pick<
  SceneFailureDetails,
  "commandType" | "operation" | "issues"
> &
  Partial<
    Pick<SceneFailureDetails, "code" | "protocolSubreason" | "application">
  >;

/** Private server logging only. The scene failure response stays schema-only. */
export function generationRejectedValuesEvent(
  requestId: string | undefined,
  input: unknown,
  failure: Failure,
  options: {
    malformedText?: string;
    finishReason?: GenerationFinishReason;
  } = {},
): GenerationRejectedValuesEvent | undefined {
  const id = validatedGenerationRequestId(requestId);
  if (!id) return;

  const commandType = safeSceneCommandType(failure.commandType);
  const grid = commandType === "build_grid_layout";
  const fields: RejectedField[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  let visits = 0;

  function record(path: Path, value: unknown): void {
    if (fields.length >= MAX_FIELDS || bytes >= MAX_FIELD_BYTES) return;
    const key = JSON.stringify(path);
    if (seen.has(key)) return;
    const field = boundedField(path, value);
    if (!field) return;
    const size = Buffer.byteLength(JSON.stringify(field)) + 1;
    if (bytes + size > MAX_FIELD_BYTES) return;
    seen.add(key);
    fields.push(field);
    bytes += size;
  }

  function sample(path: Path, value: unknown, context: boolean): void {
    if (
      ++visits > MAX_CONTEXT_VISITS ||
      fields.length >= MAX_FIELDS ||
      path.length > 12
    )
      return;
    const selected = capturePath(path, grid);
    if (selected && selected.length === path.length) {
      record(path, value);
    }
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      if (context || selected) {
        const last = path.at(-1);
        for (let i = 0; i < Math.min(value.length, MAX_ARRAY_SAMPLE); i++) {
          const childPath = [...path, i];
          const child = ownValue(value, [i]);
          if (
            typeof last === "string" &&
            coordinateFields.has(last) &&
            child !== undefined
          )
            record(childPath, child);
          else sample(childPath, child, context);
        }
      }
    } else {
      // Iterate trusted keys, including for a rejected object whose own keys
      // may contain arbitrary model text. Read own data properties only.
      for (const key of knownKeys) {
        if (sensitiveKeys.has(key) || !Object.hasOwn(value, key)) continue;
        sample([...path, key], ownValue(value, [key]), context);
      }
    }
  }

  if (input && typeof input === "object" && !Array.isArray(input)) {
    for (const issue of failure.issues) {
      const path = capturePath(issue.path, grid);
      if (path) sample(path, ownValue(input, path), false);
      if (fields.length >= MAX_FIELDS) break;
    }
    // Policy and application errors frequently have no schema issue paths.
    // Fall back to command context, prioritizing top-level operands.
    if (fields.length === 0) {
      const keys = [
        "type",
        "id",
        "entityId",
        "groupId",
        "row",
        "column",
        ...knownKeys,
      ];
      for (const key of new Set(keys)) {
        if (!sensitiveKeys.has(key) && Object.hasOwn(input, key))
          sample([key], ownValue(input, [key]), true);
        if (fields.length >= MAX_FIELDS) break;
      }
    }
  }

  const malformed =
    options.malformedText === undefined
      ? undefined
      : malformedRecord(options.malformedText);
  if (fields.length === 0 && !malformed) return;
  return {
    schemaVersion: 2,
    event: "generation-rejected-values",
    requestId: id,
    ...(commandType ? { commandType } : {}),
    operation: failure.operation,
    ...(failure.code ? { code: failure.code } : {}),
    ...(failure.issues.length ? { issues: failure.issues } : {}),
    ...(failure.protocolSubreason
      ? { protocolSubreason: failure.protocolSubreason }
      : {}),
    ...(failure.application ? { application: failure.application } : {}),
    ...(options.finishReason ? { finishReason: options.finishReason } : {}),
    ...(malformed ? { malformedRecord: malformed } : {}),
    fields,
  };
}
