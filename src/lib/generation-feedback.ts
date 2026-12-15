import { z } from "zod";
import {
  unrequestedBehaviorCopy,
  type AuthoringEditIntent,
} from "./authoring-edit-scope";
import {
  chatGPTGenerationDiagnosticCode,
  chatGPTGenerationReasons,
  chatGPTGenerationStages,
  generationDiagnosticCodes,
  generationDiagnosticIssueCodes,
  generationDiagnosticPathKeys,
  generationDiagnosticReasons,
  sceneProtocolSubreasons,
  type SceneFailureDetails,
} from "./generation-diagnostics";
import {
  validatedGenerationStreamFailure,
  type GenerationStreamFailureReason,
} from "./generation-observability";
import {
  safeSceneApplicationDetail,
  sceneApplicationReasons,
  type SceneApplicationReason,
} from "./scene-application-error";

const finishReasons = [
  "stop",
  "length",
  "tool_calls",
  "content_filter",
  "error",
  "other",
] as const;
const generationFeedbackCodes = [
  ...generationDiagnosticCodes,
  chatGPTGenerationDiagnosticCode,
] as const;

const pathSegmentSchema = z.union([
  z.enum(["?", ...generationDiagnosticPathKeys]),
  z.number().int().min(0).max(255),
]);
const protocolSubreasonSchema = z.enum(sceneProtocolSubreasons);

export const generationFeedbackIssueSchema = z
  .object({
    code: z.enum(generationDiagnosticIssueCodes),
    path: z.array(pathSegmentSchema).max(12),
    reason: z.enum(generationDiagnosticReasons).optional(),
  })
  .strict();

export const generationFeedbackSchema = z
  .object({
    version: z.literal(1),
    projectId: z.string().regex(/^[\w-]{1,80}$/),
    code: z.enum(generationFeedbackCodes),
    finishReason: z.enum(finishReasons).nullable(),
    issues: z.array(generationFeedbackIssueSchema).max(8),
    protocolSubreason: protocolSubreasonSchema.optional(),
    applicationReason: z.enum(sceneApplicationReasons).optional(),
    stage: z.enum(chatGPTGenerationStages).optional(),
    reason: z.enum(chatGPTGenerationReasons).optional(),
    rpcCode: z.number().int().min(-32768).max(32767).optional(),
  })
  .strict();

export type GenerationFeedback = z.infer<typeof generationFeedbackSchema>;

export function generationStreamFailureForRecord(
  value: unknown,
): GenerationStreamFailureReason | undefined {
  return record(value)
    ? validatedGenerationStreamFailure(record(value)?.failure)
    : undefined;
}

export function generationFailureCopy(
  reason: GenerationStreamFailureReason,
  applicationReason?: SceneApplicationReason,
  sceneFailure?: Pick<
    SceneFailureDetails,
    "commandType" | "issues" | "protocolSubreason"
  >,
  {
    freeAccess = false,
    behaviorNotRequested,
  }: {
    freeAccess?: boolean;
    /**
     * The intent of a selected edit that did not ask to change movement.
     * Without it a refused movement change is an edit outside the scope,
     * such as movement on an object outside the selection.
     */
    behaviorNotRequested?: AuthoringEditIntent;
  } = {},
) {
  switch (reason) {
    case "clean-eof-without-commit":
      if (sceneFailure?.protocolSubreason === "notes-only")
        return "The model sent progress updates but stopped before changing the scene. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "plan-only")
        return "The model stopped after planning the edit. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "plan-only-budget-unavailable")
        return "The model stopped after planning the edit, and this attempt had no continuation available. Your last working scene is safe.";
      return "The model stopped before finishing this scene update. Your last working scene is safe.";
    case "parser-failure":
      if (sceneFailure?.protocolSubreason === "structured-root-record")
        return "The model sent a progress or scene record in the wrong format. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "invalid-authoring-plan")
        return "The model sent a plan that could not be used for this build. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "edit-scope-rejected")
        return behaviorNotRequested &&
          sceneFailure.commandType === "set_behavior"
          ? unrequestedBehaviorCopy(behaviorNotRequested)
          : "The model tried to change something outside this edit. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "invalid-authoring-step")
        return "The model reported a build checkpoint before changing the scene. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "generated-asset-size-budget")
        return "This model has more geometry than one object can save. Ask for fewer tiny details or separate editable parts. Your last working scene is safe.";
      if (sceneFailure?.protocolSubreason === "model-geometry-rejected")
        return "The generated geometry could not be built. Your last working scene is safe.";
      if (applicationReason === "missing-level-layout")
        return "The level selected for this edit could not be found. Your last working scene is safe.";
      if (applicationReason === "invalid-level-layout")
        return "The layout change could not preserve the level’s physical connections. Your last working scene is safe.";
      if (applicationReason === "missing-parametric-assembly")
        return "The selected group no longer has saved assembly parameters. Your last working scene is safe.";
      if (applicationReason === "stale-parametric-assembly")
        return "The assembly parameters changed before this edit arrived. Your last working scene is safe.";
      if (applicationReason === "customized-parametric-assembly")
        return "An assembly part or socket was independently changed. Your last working scene is safe.";
      if (applicationReason === "invalid-parametric-assembly-edit")
        return "That dimension change could not preserve the assembly. Your last working scene is safe.";
      if (applicationReason === "missing-game-entity")
        return "The model added game rules that refer to missing objects. Your last working scene is safe.";
      if (applicationReason === "unready-game-entity")
        return "The model added game rules before their objects were ready. Your last working scene is safe.";
      if (applicationReason === "missing-game-module")
        return "The model tried to update a missing game module. Your last working scene is safe.";
      if (applicationReason === "stale-game-module")
        return "Your game module changed before this edit arrived. Your last working scene is safe.";
      if (applicationReason === "invalid-game-module")
        return "The model changed the identity or type of a game module. Your last working scene is safe.";
      if (applicationReason === "grid-spawn-controller-required")
        return "The model set a starting cell before adding grid controls. Your last working scene is safe.";
      if (applicationReason === "missing-grid-spawn-group")
        return "The model chose a starting cell in a missing layout. Your last working scene is safe.";
      if (applicationReason === "grid-spawn-out-of-range")
        return "The starting cell was outside the supported world. Your last working scene is safe.";
      if (applicationReason === "duplicate-scene-id")
        return "The model tried to create an object or group that already exists. Your last working scene is safe.";
      if (applicationReason === "stale-model-recipe")
        return "The edit used an older model recipe. Your last working scene is safe.";
      if (
        applicationReason === "ineligible-model-recipe" ||
        applicationReason === "invalid-model-recipe-patch"
      )
        return "The model edit could not be applied to the saved recipe. Your last working scene is safe.";
      if (
        applicationReason === "missing-group-parent" ||
        applicationReason === "self-parent"
      )
        return "The model tried to organize objects into an invalid group. Your last working scene is safe.";
      if (
        applicationReason === "entity-limit" ||
        applicationReason === "group-limit"
      )
        return "This world reached its scene size limit. Your last working scene is safe.";
      if (sceneFailure?.commandType === "build_grid_layout") {
        const tileIssue = sceneFailure.issues.find(({ reason }) =>
          reason?.startsWith("grid-"),
        )?.reason;
        switch (tileIssue) {
          case "grid-undefined-tile":
            return "The layout used a tile with no definition. Your last working scene is safe.";
          case "grid-duplicate-tile":
            return "The layout defined the same tile symbol more than once. Your last working scene is safe.";
          case "grid-invalid-glyph":
            return "A layout tile needs a single printable symbol. Your last working scene is safe.";
          case "grid-invalid-row":
            return "A layout row was empty, too long, or contained an unsupported character. Your last working scene is safe.";
          case "grid-invalid-merge":
            return "The layout tried to merge tiles that need to stay separate. Your last working scene is safe.";
          case "grid-empty-layout":
            return "The generated layout contained no tiles. Your last working scene is safe.";
          default:
            return "The generated grid layout could not be applied. Your last working scene is safe.";
        }
      }
      return "The model returned a scene change that could not be applied. Your last working scene is safe.";
    case "provider-error":
      // Free access has no provider of its own to check.
      return freeAccess
        ? "The free AI service couldn't finish this request. Try again in a moment. Your last working scene is safe."
        : "Your AI provider could not complete this request. Check its connection or try again.";
    case "stream-error":
    case "transport-error":
      return "The provider response was interrupted. Your last working scene is safe.";
    case "completion-record-failure":
      return "The scene completion could not be recorded. Your last working scene is safe.";
    case "deadline":
      return "Generation took too long to finish. Your last working scene is safe.";
    case "output-limit":
      return "The model reached its output limit before finishing. Your last working scene is safe.";
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Extract only the existing bounded diagnostic fields from a stream record. */
export function generationFeedbackForFailure(
  projectId: string,
  value: unknown,
): GenerationFeedback | undefined {
  const source = record(value);
  if (!source || typeof source.error !== "string") return undefined;
  const diagnostic = record(source?.diagnostic);
  const application = safeSceneApplicationDetail(diagnostic?.application);
  const protocolSubreason = protocolSubreasonSchema.safeParse(
    diagnostic?.protocolSubreason,
  ).data;
  const candidate = {
    version: 1 as const,
    projectId,
    code: source?.code,
    finishReason: diagnostic?.finishReason ?? null,
    issues: diagnostic?.issues,
    ...(protocolSubreason ? { protocolSubreason } : {}),
    ...(application ? { applicationReason: application.reason } : {}),
    ...(typeof diagnostic?.stage === "string"
      ? { stage: diagnostic.stage }
      : {}),
    ...(typeof diagnostic?.reason === "string"
      ? { reason: diagnostic.reason }
      : {}),
    ...(typeof diagnostic?.rpcCode === "number"
      ? { rpcCode: diagnostic.rpcCode }
      : {}),
  };
  const parsed = generationFeedbackSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/** Build a short, allowlisted instruction without forwarding raw diagnostics. */
export function generationFeedbackInstruction(
  value: GenerationFeedback | undefined,
  options: {
    smallerCorePassOnLength?: boolean;
    structuredOutput?: boolean;
  } = {},
): string {
  if (!value) return "";
  const parsed = generationFeedbackSchema.safeParse(value);
  if (!parsed.success) return "";
  if (parsed.data.code === chatGPTGenerationDiagnosticCode) return "";
  const { code, finishReason, issues, applicationReason, protocolSubreason } =
    parsed.data;
  const issueText = issues.length
    ? issues
        .map(
          ({ code: issueCode, path, reason }) =>
            `${issueCode} at ${path.join(".")}${reason ? ` (${reason})` : ""}`,
        )
        .join("; ")
    : "no issue details";
  const protocolDetail = protocolSubreason
    ? `, reason ${protocolSubreason}`
    : "";
  const formatInstruction =
    code === "INVALID_SCENE_PROTOCOL" &&
    protocolSubreason === "structured-root-record"
      ? options.structuredOutput
        ? ' Return one JSON object with only the "commands" array at its root. Put every authoring record and scene command inside the "commands" array in authoring order.'
        : " Write one complete authoring record or scene command per line in authoring order, without an enclosing object or array."
      : "";
  const authoringInstruction =
    protocolSubreason === "edit-scope-rejected"
      ? " Change only the authorized targets and fields. Preserve unrelated objects, game rules and environment; do not expand the edit scope."
      : protocolSubreason === "notes-only" ||
          protocolSubreason === "plan-only" ||
          protocolSubreason === "plan-only-budget-unavailable"
        ? " Start with the first scene command, skip optional progress notes, and finish the edit."
        : protocolSubreason === "invalid-authoring-plan"
          ? " Start with a scene command for a small edit. For a larger build, send one valid authoring_plan followed by scene commands."
          : protocolSubreason === "invalid-authoring-step"
            ? " Send scene commands for an accepted plan step before its authoring_step checkpoint."
            : "";
  const retryInstruction =
    options.smallerCorePassOnLength && finishReason === "length"
      ? " For this retry, produce a smaller complete core pass: keep only essential requested objects and commands, omit optional details and decoration, preserve enough output for commit_revision, and emit the commit as soon as the core is complete."
      : "";
  const gridInstruction = issues.some(({ reason }) =>
    reason?.startsWith("grid-"),
  )
    ? " Use one printable character per tile, define each nonempty cell symbol once, and keep rows within 24 cells."
    : "";
  const moduleInstruction =
    applicationReason === "missing-game-module" ||
    applicationReason === "stale-game-module" ||
    applicationReason === "invalid-game-module"
      ? " Read the current game modules. Match the existing module ID, type, version, and expected revision."
      : "";
  const layoutInstruction =
    applicationReason === "invalid-level-layout"
      ? " Keep the other zones and their connections. Use compatible floor heights and clear doorways, and keep the requested goal and return route reachable."
      : applicationReason === "missing-level-layout"
        ? " Use the saved level and zone IDs from the current project."
        : "";
  const orderingInstruction =
    applicationReason === "missing-game-entity" ||
    applicationReason === "unready-game-entity"
      ? " Apply refined geometry to every referenced object before emitting set_game. Reference only IDs of ready objects."
      : applicationReason === "duplicate-scene-id"
        ? " Reuse existing objects or groups via their setters. Give each new object and group a distinct ID."
        : applicationReason === "missing-group-parent" ||
            applicationReason === "self-parent"
          ? " Create each parent group before its children. Never make an object its own parent."
          : applicationReason === "stale-model-recipe" ||
              applicationReason === "ineligible-model-recipe" ||
              applicationReason === "invalid-model-recipe-patch"
            ? " Read the current object recipe and its revision. Replace only existing nodes with valid complete definitions, or send a full refined set_geometry when the job requires a different graph."
            : applicationReason === "grid-spawn-controller-required" ||
                applicationReason === "missing-grid-spawn-group" ||
                applicationReason === "grid-spawn-out-of-range"
              ? " Build the layout and set grid gameplay before set_grid_spawn. Name the existing layout group and select a zero-based open row and column within the world bounds."
              : "";
  return `A previous explicit attempt for this same project failed local scene validation (${code}${protocolDetail}, finish ${finishReason ?? "unknown"}; ${issueText}). Correct the reported structure using the current project and instruction, preserve valid unrelated work, and finish with a commit_revision.${formatInstruction}${orderingInstruction}${gridInstruction}${layoutInstruction}${moduleInstruction}${authoringInstruction}${retryInstruction}`;
}

export function generationFeedbackMatchesProject(
  value: GenerationFeedback | undefined,
  projectId: string,
): value is GenerationFeedback {
  return Boolean(value && value.projectId === projectId);
}
