import { apiError, HttpError } from "../../../../lib/server/auth";
import {
  findCloudCatalogModel,
  readCatalogModel,
} from "../../../../lib/server/catalog-files";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  try {
    const asset = findCloudCatalogModel((await params).file);
    if (!asset) throw new HttpError(404, "Catalog model was not found.");
    const bytes = await readCatalogModel(asset);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
        "Vercel-CDN-Cache-Control": "public, s-maxage=31536000, immutable",
        "Content-Type": "model/gltf-binary",
        "Content-Length": String(bytes.byteLength),
        ETag: `"sha256-${asset.sha256}"`,
      },
    });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
