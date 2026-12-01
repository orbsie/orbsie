import { apiError, HttpError } from "@/lib/server/auth";
import {
  findCloudSurfaceMaterial,
  readSurfaceMaterialPackage,
} from "@/lib/server/surface-material-files";
import { surfaceMaterialPath } from "@/lib/surface-materials";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  try {
    const { file } = await params;
    const material = findCloudSurfaceMaterial(file);
    if (!material) throw new HttpError(404, "Surface material was not found.");
    const bytes = await readSurfaceMaterialPackage(
      surfaceMaterialPath(material),
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "public, max-age=31536000, immutable",
        "Vercel-CDN-Cache-Control": "public, s-maxage=31536000, immutable",
        ETag: `"sha256-${material.sha256}"`,
      },
    });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
