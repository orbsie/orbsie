import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  findSurfaceMaterialByPath,
  type SurfaceMaterial,
} from "../surface-materials";
import { HttpError } from "./auth";
import {
  CatalogObjectStorageError,
  readCatalogObject,
} from "./catalog-object-storage";

const isMaterialFile = (file: string) => /^[a-f0-9]{64}\.pbr$/.test(file);

export function findCloudSurfaceMaterial(file: string) {
  if (!isMaterialFile(file)) return undefined;
  const material = findSurfaceMaterialByPath(`materials/${file}`);
  return material?.storage === "gcs" ? material : undefined;
}

async function readLocalMaterial(
  root: string,
  material: SurfaceMaterial,
): Promise<Uint8Array> {
  const file = join(
    /* turbopackIgnore: true */ process.cwd(),
    root,
    `${material.sha256}.pbr`,
  );
  const info = await stat(/* turbopackIgnore: true */ file);
  if (!info.isFile() || info.size !== material.bytes)
    throw new HttpError(503, "A surface material could not be verified.");
  const bytes = await readFile(/* turbopackIgnore: true */ file);
  if (
    bytes.length !== material.bytes ||
    createHash("sha256").update(bytes).digest("hex") !== material.sha256
  )
    throw new HttpError(503, "A surface material could not be verified.");
  return bytes;
}

export async function readSurfaceMaterialPackage(
  path: string,
): Promise<Uint8Array> {
  const material = findSurfaceMaterialByPath(path);
  if (!material) throw new HttpError(404, "Surface material was not found.");
  if (material.storage !== "gcs")
    return readLocalMaterial("public/materials", material);
  // Local production builds may use the same content-addressed packages as
  // the development server. Vercel deploys the remote catalog without them.
  if (process.env.VERCEL !== "1") {
    try {
      return await readLocalMaterial("assets/surface-materials", material);
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ))
        throw error;
    }
  }
  try {
    return await readCatalogObject("material", material.sha256, material.bytes);
  } catch (error) {
    if (!(error instanceof CatalogObjectStorageError)) throw error;
    throw new HttpError(503, "A surface material is temporarily unavailable.");
  }
}
