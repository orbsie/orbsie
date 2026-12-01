import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { z } from "zod";
import { findCatalogAsset } from "../../../../lib/asset-catalog";
import {
  MAX_WORLD_PLAYBACK_ASSETS,
  parsePlaybackAsset,
} from "../../../../lib/asset-playback-catalog";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "../../../../lib/server/auth";

export const runtime = "nodejs";

const MAX_CATALOG_PLAYBACK_REQUEST_BYTES = 32 * 1024;
const MAX_CATALOG_PLAYBACK_RESPONSE_BYTES = 256 * 1024;

const requestSchema = z
  .object({
    assetIds: z
      .array(z.string().min(1).max(120))
      .max(MAX_WORLD_PLAYBACK_ASSETS),
  })
  .strict();

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const parsed = requestSchema.safeParse(
      await boundedJSON(request, MAX_CATALOG_PLAYBACK_REQUEST_BYTES),
    );
    if (!parsed.success)
      throw new HttpError(400, "The catalog playback request is invalid.");

    await ensureCatalogRelease();
    const seen = new Set<string>();
    const assets = parsed.data.assetIds.map((assetId) => {
      if (seen.has(assetId))
        throw new HttpError(
          400,
          "The catalog playback selection contains duplicates.",
        );
      seen.add(assetId);

      const record = findCatalogAsset(assetId);
      if (!record)
        throw new HttpError(
          400,
          "The catalog playback selection contains an unknown asset.",
        );
      return parsePlaybackAsset(record);
    });

    const body = JSON.stringify({
      schemaVersion: "orbsie.asset-catalog/v1",
      assets,
    });
    if (Buffer.byteLength(body) > MAX_CATALOG_PLAYBACK_RESPONSE_BYTES)
      throw new HttpError(413, "The catalog playback response is too large.");
    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
