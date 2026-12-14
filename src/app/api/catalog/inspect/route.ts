import { z } from "zod";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "@/lib/server/auth";
import {
  catalogBrowserAssetId,
  inspectCatalogReference,
} from "@/lib/server/catalog-browser";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";

export const runtime = "nodejs";

const requestSchema = z
  .object({
    assetId: catalogBrowserAssetId,
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const parsed = requestSchema.safeParse(await boundedJSON(request, 1024));
    if (!parsed.success) throw new HttpError(400, "Invalid catalog model.");
    await ensureCatalogRelease();
    const result = inspectCatalogReference(
      parsed.data.assetId,
      parsed.data.sha256,
    );
    if (!result)
      throw new HttpError(404, "This model is unavailable in the catalog.");
    const body = JSON.stringify(result);
    if (Buffer.byteLength(body) > 64 * 1024)
      throw new HttpError(413, "The catalog model details are too large.");
    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
