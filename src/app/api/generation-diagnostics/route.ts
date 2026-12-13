import {
  currentGenerationIncident,
  GENERATION_INCIDENT_MAX_BYTES,
  generationIncidentSchema,
} from "@/lib/generation-incident";
import { boundedJSON, checkOrigin, HttpError } from "@/lib/server/auth";
import { storeGenerationIncident } from "@/lib/server/generation-incident-store";
import { trialIdentity } from "@/lib/server/trial";

export const runtime = "nodejs";
export const maxDuration = 10;

export async function POST(request: Request) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  try {
    checkOrigin(request);
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin")
      return new Response(null, { status: 403, headers });
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    )
      return new Response(null, { status: 415, headers });
    const input: unknown = await boundedJSON(
      request,
      GENERATION_INCIDENT_MAX_BYTES,
    );
    const incident = generationIncidentSchema.safeParse(input);
    if (
      !incident.success ||
      !currentGenerationIncident(incident.data.startedAt)
    )
      return new Response(null, { status: 400, headers });
    if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET)
      return new Response(null, { status: 503, headers });

    const identity = trialIdentity(request);
    const result = await storeGenerationIncident(identity, incident.data);
    headers.set("Set-Cookie", identity.cookie);
    return new Response(null, {
      status: result === "accepted" ? 202 : 429,
      headers,
    });
  } catch (error) {
    return new Response(null, {
      status: error instanceof HttpError ? error.status : 503,
      headers,
    });
  }
}
