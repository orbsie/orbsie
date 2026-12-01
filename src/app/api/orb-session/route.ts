import {
  ORB_SESSION_PARAMETER,
  projectIdForOrbSession,
} from "@/lib/orb-session";
import { readPublishedOrb } from "@/lib/server/published-orb";

export async function GET(request: Request) {
  const id = projectIdForOrbSession(
    new URL(request.url).searchParams.get(ORB_SESSION_PARAMETER),
  );
  const published = id ? await readPublishedOrb(id) : null;
  return new Response(null, {
    status: published ? 204 : 404,
    headers: { "Cache-Control": "no-store" },
  });
}
