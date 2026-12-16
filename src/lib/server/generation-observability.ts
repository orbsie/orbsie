import { randomUUID } from "node:crypto";
import type { AuthoringPlanRejection } from "../authoring-plan";
import {
  createGenerationObservation as createPureGenerationObservation,
  validatedGenerationRequestId,
  validatedBuildId,
  type GenerationObservation,
  type GenerationObservationEvent,
  type GenerationObservationOptions,
} from "../generation-observability";

export * from "../generation-observability";
export type { GenerationObservation, GenerationObservationEvent };

export function generationRequestId(): string {
  return randomUUID();
}

export function clientRunIdFromRequest(request: Request): string | undefined {
  const value = request.headers.get("x-orbsie-client-run-id");
  return value ? validatedClientRunId(value) : undefined;
}

export function validatedClientRunId(value: unknown): string | undefined {
  return validatedGenerationRequestId(value);
}

export function currentBuildId(): string | undefined {
  // VERCEL_GIT_COMMIT_SHA identifies the caller deployment and may be stale
  // when a hosted executor outlives it. Only an explicitly assigned runtime
  // build ID is safe to attach to server events.
  return validatedBuildId(process.env.ORBSIE_BUILD_ID);
}

export function createGenerationObservation(
  options: Omit<GenerationObservationOptions, "requestId" | "buildId"> & {
    requestId?: string;
    buildId?: string;
  },
): GenerationObservation {
  return createPureGenerationObservation({
    ...options,
    requestId: validatedGenerationRequestId(options.requestId) ?? randomUUID(),
    buildId: validatedBuildId(options.buildId) ?? currentBuildId(),
  });
}

export type GenerationRoundKind =
  "initial" | "catalog-lookup" | "compaction" | "repair" | "add-on-repair";

/** One bounded server log line per provider round with the time still left. */
export function logGenerationRoundStart(event: {
  requestId?: string;
  round: number;
  kind: GenerationRoundKind;
  remainingMs?: number;
}) {
  console.info(
    JSON.stringify({
      event: "generation-round-start",
      ...(validatedGenerationRequestId(event.requestId)
        ? { requestId: event.requestId }
        : {}),
      round: Math.max(0, Math.min(100, Math.trunc(event.round))),
      kind: event.kind,
      ...(event.remainingMs === undefined || !Number.isFinite(event.remainingMs)
        ? {}
        : {
            remainingMs: Math.max(
              0,
              Math.min(3_600_000, Math.round(event.remainingMs)),
            ),
          }),
    }),
  );
}

/**
 * The optional add-on repair was stopped before the request deadline so the
 * clean commit it held could still be relayed.
 */
export function logAddOnRepairWindowClosed(event: { requestId?: string }) {
  console.info(
    JSON.stringify({
      event: "generation-add-on-repair-window-closed",
      ...(validatedGenerationRequestId(event.requestId)
        ? { requestId: event.requestId }
        : {}),
    }),
  );
}

const droppedPlanReasons = new Set<string>([
  "not-requested",
  "resumed",
  "position",
  "schema",
  "proofs",
  "all-optional",
  "duplicate-id",
  "duplicate-reference",
  "unknown-requirement",
  "uncovered-requirement",
  "requirement-target",
  "step-dependency",
]);
const ISSUE_PATH = /^[\w.-]{0,120}$/;

export type DroppedPlanReason =
  "not-requested" | "resumed" | "position" | AuthoringPlanRejection;

/**
 * Which plan check failed, with at most eight schema issue paths and codes.
 * Carries no plan text, so it is safe to log and to show the model.
 */
export function safeDroppedPlanCheck(
  reason: DroppedPlanReason,
  issues?: readonly { path: string; code: string }[],
): { reason: DroppedPlanReason; issues: { path: string; code: string }[] } {
  return {
    reason: droppedPlanReasons.has(reason) ? reason : "schema",
    issues: (issues ?? [])
      .slice(0, 8)
      .filter(
        ({ path, code }) =>
          ISSUE_PATH.test(path) && /^[a-z_]{1,40}$/.test(code),
      )
      .map(({ path, code }) => ({ path, code })),
  };
}

/**
 * The model's build plan could not be used and was dropped; the scene
 * commands after it still apply. Logs which check failed, never plan text.
 */
export function logAuthoringPlanDropped(event: {
  requestId?: string;
  reason: DroppedPlanReason;
  issues?: readonly { path: string; code: string }[];
}) {
  const { reason, issues } = safeDroppedPlanCheck(event.reason, event.issues);
  console.warn(
    JSON.stringify({
      event: "generation-authoring-plan-dropped",
      ...(validatedGenerationRequestId(event.requestId)
        ? { requestId: event.requestId }
        : {}),
      reason,
      ...(issues.length ? { issues } : {}),
    }),
  );
}

export function withGenerationRequestId(response: Response, requestId: string) {
  const headers = new Headers(response.headers);
  headers.set(
    "X-Orbsie-Request-Id",
    validatedGenerationRequestId(requestId) ?? generationRequestId(),
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
