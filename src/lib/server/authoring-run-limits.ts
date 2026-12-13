/**
 * Authoring-run accounting constants shared by the ledger and the trial budget.
 *
 * Kept import-free so both modules can use them without a cycle: the ledger
 * imports the trial transaction, so the trial module may not import the ledger.
 */

export type AuthoringReviewProfile = "standard" | "extended";

export function isExtendedAuthoringProvider(
  provider: unknown,
): provider is "gateway" | "openrouter" | "openai" {
  return (
    provider === "gateway" || provider === "openrouter" || provider === "openai"
  );
}

/** Standard review calls admitted after the initial generation call. */
export const AUTHORING_RUN_REVIEW_SLOTS = 3;

/** Eight correction-capable reviews followed by one verdict-only review. */
export const EXTENDED_AUTHORING_RUN_REVIEW_SLOTS = 9;
export const EXTENDED_REPAIR_HEADER = "X-Orbsie-Extended-Repair";
export const EXTENDED_BACKGROUND_HEADER = "X-Orbsie-Extended-Background";
export const EXTENDED_DURABLE_HEADER = "X-Orbsie-Extended-Background-Consent";
export const BACKGROUND_REVIEW_ACTIVE_CODE = "BACKGROUND_REVIEW_ACTIVE";
export const BACKGROUND_REVIEW_READY_CODE = "BACKGROUND_REVIEW_READY";
export const MAX_EXTENDED_REVIEW_RESULT_BYTES = 256 * 1024;

export const AUTHORING_RUN_REVIEW_SLOTS_BY_PROFILE = {
  standard: AUTHORING_RUN_REVIEW_SLOTS,
  extended: EXTENDED_AUTHORING_RUN_REVIEW_SLOTS,
} as const;

/**
 * Inference calls one free authoring run can make: the initial generation plus
 * every review slot. The shared daily ceiling must reserve the full maximum,
 * otherwise a run that uses all of its slots would be under-charged.
 */
export const FREE_AUTHORING_GLOBAL_UNITS = 1 + AUTHORING_RUN_REVIEW_SLOTS;
