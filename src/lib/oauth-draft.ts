import { z } from "zod";
import type { OpenRouterOAuthDraftBinding } from "./openrouter-oauth";

const draftSchema = z
  .object({
    version: z.literal(1),
    state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    createdAt: z.number().int().nonnegative(),
    prompt: z.string().max(4000),
    projectId: z.string().min(1).max(100),
    selectedId: z.string().min(1).max(80).optional(),
  })
  .strict();
export type OAuthDraft = z.infer<typeof draftSchema>;

/** Session-only authoring context, separate from the provider credential. */
export function encodeOAuthDraft(draft: OAuthDraft): string {
  return JSON.stringify(draftSchema.parse(draft));
}

/** Read authoring context scoped to the consumed same-tab transaction. */
export function decodeOAuthDraft(
  raw: string | null,
  binding: OpenRouterOAuthDraftBinding,
  now = Date.now(),
): OAuthDraft | null {
  if (!raw || raw.length > 30000) return null;
  try {
    const result = draftSchema.safeParse(JSON.parse(raw));
    if (
      !result.success ||
      result.data.state !== binding.state ||
      result.data.createdAt !== binding.createdAt ||
      result.data.createdAt > now
    )
      return null;
    return result.data;
  } catch {
    return null;
  }
}
