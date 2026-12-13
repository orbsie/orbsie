const STANDARD_GENERATION_TOKENS = 10_000;
const BOUNDED_GENERATION_TOKENS = 4_096;
export const MAX_REVIEW_OUTPUT_TOKENS = 8_192;

/** Server-owned output budget; client requests cannot raise this limit. */
export function generationMaxTokens(
  profile: "standard" | "free" | "extended" | "campaign" = "standard",
): number {
  const ceiling =
    profile === "standard"
      ? STANDARD_GENERATION_TOKENS
      : BOUNDED_GENERATION_TOKENS;
  const configured = process.env.ORBSIE_GENERATION_MAX_TOKENS;
  if (configured === undefined || configured === "") return ceiling;
  if (!/^[1-9]\d*$/.test(configured))
    throw new Error("Invalid generation output budget configuration.");
  const limit = Number(configured);
  if (!Number.isSafeInteger(limit) || limit > STANDARD_GENERATION_TOKENS)
    throw new Error("Invalid generation output budget configuration.");
  return Math.min(limit, ceiling);
}

/** Reviews use the same server cap and a narrower default allowance. */
export function reviewMaxTokens(requested = BOUNDED_GENERATION_TOKENS): number {
  return Math.min(generationMaxTokens(), requested, MAX_REVIEW_OUTPUT_TOKENS);
}
