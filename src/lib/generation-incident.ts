import { z } from "zod";
import {
  safeSceneCommandType,
  safeSceneFailureDetails,
  type SceneFailureDetails,
} from "./generation-diagnostics";
import {
  generationObservationAbortSources,
  generationObservationCredentialOutcomes,
  generationObservationFailureCodes,
  generationObservationProviders,
  generationObservationTerminalReasons,
  validatedClientRunId,
} from "./generation-observability";
import { orbSessionId, projectIdForOrbSession } from "./orb-session";
import { sceneReviewCaptureErrorCodes } from "./scene-review-capture";

export const GENERATION_INCIDENT_MAX_BYTES = 8 * 1024;
export const GENERATION_INCIDENT_RETENTION_DAYS = 14;
export const GENERATION_INCIDENT_PATH = "/api/generation-diagnostics";

export function validatedGenerationSessionId(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[a-z]{1,12}-[a-z]{1,12}-u[a-z0-9]{1,25}$/.test(value)
  )
    return undefined;
  return validatedClientRunId(projectIdForOrbSession(value))
    ? value
    : undefined;
}

export function generationSessionIdForProject(projectId: unknown) {
  const uuid = validatedClientRunId(projectId);
  return uuid ? orbSessionId(uuid) : undefined;
}

export function generationIncidentBuildId(value: unknown) {
  return typeof value === "string" && /^(?:[a-f0-9]{7,64}|local)$/i.test(value)
    ? value
    : undefined;
}

export function currentGenerationIncident(startedAt: string, now = Date.now()) {
  const started = Date.parse(startedAt);
  return (
    started >= now - GENERATION_INCIDENT_RETENTION_DAYS * 86_400_000 &&
    started <= now + 5 * 60_000
  );
}

function equalsProjection(value: unknown, projected: unknown): boolean {
  if (value === projected) return true;
  if (
    value === null ||
    projected === null ||
    typeof value !== "object" ||
    typeof projected !== "object" ||
    Array.isArray(value) !== Array.isArray(projected)
  )
    return false;

  const keys = Object.keys(projected);
  const input = value as Record<string, unknown>;
  const expected = projected as Record<string, unknown>;
  return (
    Object.keys(input).length === keys.length &&
    keys.every(
      (key) =>
        Object.hasOwn(input, key) &&
        equalsProjection(input[key], expected[key]),
    )
  );
}

const counter = z.number().int().min(0).max(1_000_000);
const duration = z
  .number()
  .int()
  .min(0)
  .max(30 * 60_000);
const id = z.string().refine((value) => validatedClientRunId(value) === value);
const failureReasons = generationObservationTerminalReasons.filter(
  (reason) =>
    reason !== "completed" &&
    reason !== "client-abort" &&
    reason !== "stale-run",
);

export const generationIncidentSchema = z.strictObject({
  version: z.literal(1),
  runId: id,
  requestId: id.optional(),
  sessionId: z.string().refine(validatedGenerationSessionId).optional(),
  buildId: z.string().refine(generationIncidentBuildId).optional(),
  provider: z.enum(generationObservationProviders),
  quality: z.enum(["Quality", "Balanced", "Budget"]).optional(),
  reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
  serviceTier: z.literal("default").optional(),
  renderer: z.enum(["webgl", "software", "unknown"]),
  coarseCapabilities: z.strictObject({
    touch: z.boolean(),
    coarsePointer: z.boolean(),
    online: z.boolean(),
  }),
  startedAt: z.iso.datetime({ precision: 3 }),
  durationMs: duration,
  phases: z
    .array(
      z.strictObject({
        phase: z.enum([
          "admission",
          "provider-start",
          "response-headers",
          "first-byte",
          "first-valid-command",
          "apply",
          "commit",
          "finalization",
        ]),
        elapsedMs: duration,
      }),
    )
    .max(8),
  initialRevision: counter,
  inputBytes: counter,
  outputBytes: counter,
  commandCount: counter,
  commandCounts: z.record(z.string().refine(safeSceneCommandType), counter),
  lastCommittedRevision: counter.optional(),
  reviewCaptureFailure: z
    .enum([...sceneReviewCaptureErrorCodes, "unknown"])
    .optional(),
  terminal: z.strictObject({
    reason: z.enum(failureReasons),
    failureCode: z.enum(generationObservationFailureCodes).optional(),
    sceneFailure: z
      .custom<SceneFailureDetails>((value) => {
        const safe = safeSceneFailureDetails(value);
        return safe !== undefined && equalsProjection(value, safe);
      })
      .optional(),
    abortSource: z.enum(generationObservationAbortSources).optional(),
    credentialFinalization: z
      .enum(generationObservationCredentialOutcomes)
      .optional(),
    httpStatus: z.number().int().min(400).max(599).optional(),
    finishReason: z
      .enum([
        "stop",
        "length",
        "tool_calls",
        "content_filter",
        "error",
        "other",
        "unknown",
      ])
      .optional(),
  }),
});

export type GenerationIncident = z.infer<typeof generationIncidentSchema>;
