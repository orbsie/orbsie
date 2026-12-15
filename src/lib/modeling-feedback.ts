import { z } from "zod";
import {
  browserModelRecipeSchema,
  type BrowserModelRecipe,
} from "./browser-modeling";

const MAX_MODELING_ERROR_LENGTH = 320;
const MAX_RECIPE_BYTES = 32 * 1024;

const sceneObjectId = z.string().regex(/^[\w-]{1,80}$/);
const nodeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const reasonCode = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);

/** A bounded, provider-safe report for a browser modeling build rejection. */
export const modelingFeedbackSchema = z
  .object({
    version: z.literal(1),
    projectId: sceneObjectId,
    entityId: sceneObjectId,
    backend: z.enum(["browser-manifold", "browser-procedural"]),
    nodeId: nodeId.optional(),
    /** Machine-readable failure reason, such as open-edge or execution. */
    code: reasonCode.optional(),
    error: z.string().min(1).max(MAX_MODELING_ERROR_LENGTH),
    recipe: browserModelRecipeSchema.optional(),
  })
  .strict()
  .superRefine((feedback, context) => {
    if (
      feedback.backend === "browser-manifold" ||
      feedback.recipe === undefined
    )
      return;
    context.addIssue({
      code: "custom",
      path: ["recipe"],
      message: "Only browser-manifold failures may include a rejected recipe.",
    });
    return;
  })
  .superRefine((feedback, context) => {
    if (feedback.recipe === undefined) return;
    const bytes = new TextEncoder().encode(
      JSON.stringify(feedback.recipe),
    ).byteLength;
    if (bytes > MAX_RECIPE_BYTES)
      context.addIssue({
        code: "custom",
        path: ["recipe"],
        message: "The rejected browser recipe exceeds the feedback size limit.",
      });
  });

export type ModelingFeedback = z.infer<typeof modelingFeedbackSchema>;

function boundedError(error: unknown): string {
  const message =
    error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "Browser modeling failed.";
  return message.slice(0, MAX_MODELING_ERROR_LENGTH);
}

function boundedRecipe(recipe: BrowserModelRecipe | undefined) {
  if (!recipe) return undefined;
  try {
    const serialized = JSON.stringify(recipe);
    if (new TextEncoder().encode(serialized).byteLength > MAX_RECIPE_BYTES)
      return undefined;
    return recipe;
  } catch {
    return undefined;
  }
}

function structuredField(error: unknown, key: string): unknown {
  return error && typeof error === "object"
    ? (error as Record<string, unknown>)[key]
    : undefined;
}

/** Prefer the kernel's reason over a generic transport code. */
function failureCode(error: unknown): string | undefined {
  for (const key of ["reason", "code"]) {
    const parsed = reasonCode.safeParse(structuredField(error, key));
    if (parsed.success) return parsed.data;
  }
  return undefined;
}

function failureNodeId(error: unknown, message: string): string | undefined {
  const structured = nodeId.safeParse(structuredField(error, "nodeId"));
  if (structured.success) return structured.data;
  // Only kernel messages name nodes; procedural guest text is untrusted.
  if (!message.startsWith("[browser-modeling-kernel]")) return undefined;
  return /\bnode ([A-Za-z0-9_-]{1,64})\b/.exec(message)?.[1];
}

/** Convert a local builder error into the bounded transport shape. */
export function modelingFeedbackForFailure(input: {
  projectId: string;
  entityId: string;
  backend: ModelingFeedback["backend"];
  recipe?: BrowserModelRecipe;
  error: unknown;
}): ModelingFeedback {
  const message = boundedError(input.error);
  const node = failureNodeId(input.error, message);
  const code = failureCode(input.error);
  return modelingFeedbackSchema.parse({
    version: 1,
    projectId: input.projectId,
    entityId: input.entityId,
    backend: input.backend,
    ...(node ? { nodeId: node } : {}),
    ...(code ? { code } : {}),
    error: message,
    ...(input.backend === "browser-manifold"
      ? { recipe: boundedRecipe(input.recipe) }
      : {}),
  });
}

export const modelingFeedbackLimits = Object.freeze({
  maxErrorLength: MAX_MODELING_ERROR_LENGTH,
  maxRecipeBytes: MAX_RECIPE_BYTES,
});
