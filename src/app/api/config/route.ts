import { catalogLookupRoundLimit } from "@/lib/server/catalog-provider-turn";
import { boundedDeepSeekReasoningEffort } from "@/lib/server/deepseek-generation";
import {
  DEEPSEEK_FLASH_1017_MODEL,
  freeProviderConfig,
} from "@/lib/server/free-provider-config";
import { generationMaxTokens } from "@/lib/server/generation-limits";
import { getAuth, isAdminEmail } from "@/lib/server/auth";
import {
  authoringReviewConfigured,
  extendedAuthoringConfigured,
} from "@/lib/server/authoring-run-admission";

export async function GET(request: Request) {
  let admin = false;
  const auth = getAuth();
  if (auth) {
    try {
      const session = await auth.api.getSession({ headers: request.headers });
      admin = isAdminEmail(session?.user.email);
    } catch {
      admin = false;
    }
  }
  const free = freeProviderConfig();
  const outputAllowance = generationMaxTokens();
  return Response.json({
    generationMaxTokens: outputAllowance,
    catalogLookupRounds: catalogLookupRoundLimit(),
    generationContinuations:
      process.env.ORBSIE_GENERATION_CONTINUATIONS !== "0",
    freeGenerationProvider: free?.provider ?? null,
    freeGenerationModel: free?.model ?? null,
    freeGenerationReasoningEffort: free
      ? free.model === DEEPSEEK_FLASH_1017_MODEL
        ? boundedDeepSeekReasoningEffort(outputAllowance)
        : "low"
      : null,
    accounts: !!(process.env.DATABASE_URL && process.env.BETTER_AUTH_SECRET),
    publishing: !!(
      process.env.DATABASE_URL &&
      process.env.VERCEL_DEPLOY_TOKEN &&
      process.env.VERCEL_TEAM_ID
    ),
    google: !!(
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ),
    authoringReview: !!(
      authoringReviewConfigured() &&
      process.env.DATABASE_URL &&
      process.env.BETTER_AUTH_SECRET
    ),
    isAdmin: admin,
    ...(process.env.ORBSIE_EXTENDED_AUTHORING === "1" &&
    extendedAuthoringConfigured() &&
    process.env.DATABASE_URL &&
    process.env.BETTER_AUTH_SECRET
      ? { extendedAuthoring: true }
      : {}),
    ...(process.env.ORBSIE_DURABLE_REVIEW_QUEUE === "1" &&
    extendedAuthoringConfigured() &&
    process.env.DATABASE_URL &&
    process.env.BETTER_AUTH_SECRET
      ? { durableBackgroundReview: true }
      : {}),
    ...(process.env.ORBSIE_AUTHORING_PLAN === "1"
      ? { authoringPlan: true }
      : {}),
    ...(process.env.ORBSIE_AUTHORING_PLAN === "1" &&
    process.env.ORBSIE_AUTHORING_CHECKPOINTS === "1"
      ? { authoringCheckpoints: true }
      : {}),
    ...(process.env.ORBSIE_GROUNDED_AUTHORING_PROGRESS === "1"
      ? { groundedAuthoringProgress: true }
      : {}),
    chatgptHosted: false,
    chatgptGeneration: false,
  });
}
