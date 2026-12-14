import { z } from "zod";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "@/lib/server/auth";
import { searchCatalogAssets } from "@/lib/server/asset-generation-context";
import {
  browseCatalog,
  catalogBrowseSchema,
} from "@/lib/server/catalog-browser";
import {
  catalogReleaseInfo,
  ensureCatalogRelease,
} from "@/lib/server/catalog-release";

export const runtime = "nodejs";

const requestSchema = z
  .object({
    query: z.string().trim().max(2048),
    limit: z.number().int().min(1).max(12).optional(),
    browse: catalogBrowseSchema.optional(),
  })
  .strict()
  .refine(({ query, browse }) =>
    browse ? !query || !browse.offset : query.length > 0,
  );

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const input = requestSchema.safeParse(
      await boundedJSON(request, 32 * 1024),
    );
    if (!input.success) throw new HttpError(400, "Invalid catalog search.");
    await ensureCatalogRelease();
    const { query, limit, browse } = input.data;
    return Response.json(
      {
        ...catalogReleaseInfo(),
        ...(browse
          ? browseCatalog(query, limit, browse)
          : { assets: searchCatalogAssets(query, limit) }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
