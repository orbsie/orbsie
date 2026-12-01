import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { z } from "zod";
import {
  apiError,
  boundedJSON,
  checkOrigin,
  HttpError,
} from "../../../../lib/server/auth";
import {
  catalogProvenanceResponseForIds,
  MAX_CATALOG_PROVENANCE_ASSETS,
  MAX_CATALOG_PROVENANCE_REQUEST_BYTES,
} from "../../../../lib/server/catalog-provenance";
import { MAX_CATALOG_RESPONSE_BYTES } from "../../../../lib/catalog-provenance";

export const runtime = "nodejs";

const requestSchema = z
  .object({
    assetIds: z
      .array(z.string().min(1).max(120))
      .min(1)
      .max(MAX_CATALOG_PROVENANCE_ASSETS),
    includeLicenses: z.boolean().optional(),
    licenseKey: z.literal("sha256").optional(),
  })
  .strict()
  .refine(
    (value) => value.licenseKey === undefined || value.includeLicenses === true,
    { message: "A license key requires license data to be requested." },
  );

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const parsed = requestSchema.safeParse(
      await boundedJSON(request, MAX_CATALOG_PROVENANCE_REQUEST_BYTES),
    );
    if (!parsed.success)
      throw new HttpError(400, "The catalog provenance request is invalid.");

    await ensureCatalogRelease();
    const response = await catalogProvenanceResponseForIds(
      parsed.data.assetIds,
      parsed.data.includeLicenses === true,
      parsed.data.licenseKey,
    );
    const body = JSON.stringify(response);
    if (Buffer.byteLength(body) > MAX_CATALOG_RESPONSE_BYTES)
      throw new HttpError(413, "The catalog provenance response is too large.");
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
