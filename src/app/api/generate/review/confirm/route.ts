import { z } from "zod";
import { boundedJSON, checkOrigin, HttpError } from "@/lib/server/auth";
import { confirmInitialDetachedReview } from "@/lib/server/authoring-run-ledger";
import { resolveAuthoringRequestIdentity } from "@/lib/server/authoring-run-identity";

export const runtime = "nodejs";
export const maxDuration = 15;

const confirmationSchema = z.strictObject({
  runId: z.uuidv4(),
  projectId: z
    .string()
    .min(1)
    .max(80)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    checkOrigin(request);
    if (new URL(request.url).search)
      throw new HttpError(400, "Invalid review confirmation.");
    const input = confirmationSchema.safeParse(
      await boundedJSON(request, 1024),
    );
    if (!input.success)
      throw new HttpError(400, "Invalid review confirmation.");
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(10_000),
    ]);
    const owner = await resolveAuthoringRequestIdentity({
      request,
      provider: "openrouter",
    });
    signal.throwIfAborted();
    await confirmInitialDetachedReview({
      ...input.data,
      identityHash: owner.identityHash,
      signal,
    });
    return new Response(null, { status: 204, headers });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 503;
    return Response.json(
      { error: "Could not confirm the saved scene for background refinement." },
      { status, headers },
    );
  }
}
