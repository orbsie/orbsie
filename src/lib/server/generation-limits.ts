const MAX_GENERATION_OUTPUT_TOKENS = 65_536;
const DEFAULT_REVIEW_OUTPUT_TOKENS = 4_096;
export const MAX_REVIEW_OUTPUT_TOKENS = 8_192;

/** All generation profiles share a server-owned output budget. */
export function generationMaxTokens(
  _profile: "standard" | "free" | "extended" | "campaign" = "standard",
): number {
  const configured = process.env.ORBSIE_GENERATION_MAX_TOKENS;
  if (configured === undefined || configured === "")
    return MAX_GENERATION_OUTPUT_TOKENS;
  if (!/^[1-9]\d*$/.test(configured))
    throw new Error("Invalid generation output budget configuration.");
  const limit = Number(configured);
  if (!Number.isSafeInteger(limit) || limit > MAX_GENERATION_OUTPUT_TOKENS)
    throw new Error("Invalid generation output budget configuration.");
  return limit;
}

/** Reviews keep their own default and ceiling within the configured server cap. */
export function reviewMaxTokens(
  requested = DEFAULT_REVIEW_OUTPUT_TOKENS,
): number {
  return Math.min(generationMaxTokens(), requested, MAX_REVIEW_OUTPUT_TOKENS);
}
