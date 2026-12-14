/** Limits shared by provider accounting and streamed continuation records. */
export const MAX_CATALOG_LOOKUP_ROUNDS = 3;
export const MAX_ADDITIONAL_GENERATION_ROUNDS = 2;
export const MAX_GENERATION_PROVIDER_ROUNDS =
  1 + MAX_CATALOG_LOOKUP_ROUNDS + MAX_ADDITIONAL_GENERATION_ROUNDS;
