import { apiError, HttpError } from "@/lib/server/auth";
import {
  trialEnabled,
  trialProviderAvailable,
  trialIdentity,
  trialAllowance,
  trialDisplayLimit,
  nextTrialReset,
} from "@/lib/server/trial";
export async function GET(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (
      (origin &&
        origin !==
          (process.env.BETTER_AUTH_URL ?? new URL(request.url).origin)) ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      throw new HttpError(403, "Open Orbsie to use free prompts.");
    if (!trialEnabled())
      return Response.json(
        { enabled: false, remaining: 0, limit: trialDisplayLimit() },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (!(await trialProviderAvailable()))
      return Response.json(
        { enabled: false, remaining: 0, limit: trialDisplayLimit() },
        { headers: { "Cache-Control": "no-store" } },
      );
    const identity = trialIdentity(request);
    const allowance = await trialAllowance(identity);
    return Response.json(
      {
        enabled: true,
        remaining: allowance.remaining,
        // The tightest personal cap, so "X% left" reflects today's prompts.
        limit: trialDisplayLimit(identity),
        // Only the shared daily pool is empty: say so instead of "used up".
        ...(allowance.capacity
          ? { capacity: true, resetAt: nextTrialReset() }
          : {}),
      },
      {
        headers: { "Cache-Control": "no-store", "Set-Cookie": identity.cookie },
      },
    );
  } catch (error) {
    return apiError(error);
  }
}
