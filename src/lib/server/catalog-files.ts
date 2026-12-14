import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  findCatalogAssetByPath,
  type CatalogAsset,
  type CatalogSource,
} from "../asset-catalog";
import {
  catalogProvenanceModelFiles,
  isCatalogLicensePath,
  MAX_CATALOG_LICENSE_TRANSPORT_BYTES,
  type CatalogProvenance,
} from "../catalog-provenance";
import { assertLocalAssetPath } from "../asset-playback-catalog";
import { HttpError } from "./auth";
import {
  CatalogObjectStorageError,
  readCatalogObject,
} from "./catalog-object-storage";

const modelRoot = join(process.cwd(), "public/models");
const licenseRoot = join(process.cwd(), "assets/catalog/licenses");
export function findCloudCatalogModel(file: string): CatalogAsset | undefined {
  if (!/^[a-f0-9]{64}\.glb$/.test(file)) return;
  const asset = findCatalogAssetByPath(`/models/catalog/${file}`);
  return asset?.storage === "gcs" ? asset : undefined;
}

async function readCloudFile(
  kind: "model" | "license",
  digest: string,
  sizeBytes?: number,
): Promise<Uint8Array> {
  try {
    return await readCatalogObject(kind, digest, sizeBytes);
  } catch (error) {
    if (error instanceof CatalogObjectStorageError)
      throw new HttpError(error.status, error.message);
    throw error;
  }
}

async function readCheckedInFile(
  base: string,
  name: string,
  digest: string,
  maxBytes: number,
  sizeBytes?: number,
): Promise<Uint8Array> {
  // The publication and provenance routes explicitly trace these two roots.
  const candidate = join(/* turbopackIgnore: true */ base, name);
  const [root, path] = await Promise.all([
    realpath(/* turbopackIgnore: true */ base),
    realpath(/* turbopackIgnore: true */ candidate),
  ]);
  const fromRoot = relative(root, path);
  if (
    !fromRoot ||
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromRoot)
  )
    throw new HttpError(500, "A catalog file is outside its asset directory.");
  const metadata = await stat(/* turbopackIgnore: true */ path);
  if (
    !metadata.isFile() ||
    metadata.size < 1 ||
    metadata.size > maxBytes ||
    (sizeBytes !== undefined && metadata.size !== sizeBytes)
  )
    throw new HttpError(500, "A catalog file has an invalid size.");
  const bytes = await readFile(/* turbopackIgnore: true */ path);
  if (
    bytes.length !== metadata.size ||
    createHash("sha256").update(bytes).digest("hex") !== digest
  )
    throw new HttpError(500, "A catalog file failed its integrity check.");
  return bytes;
}

export function readCatalogModel(asset: CatalogAsset): Promise<Uint8Array> {
  if (asset.storage === "gcs")
    return readCloudFile("model", asset.sha256, asset.sizeBytes);
  assertLocalAssetPath(asset.path);
  return readCheckedInFile(
    modelRoot,
    asset.path.slice("/models/".length),
    asset.sha256,
    10 * 1024 * 1024,
    asset.sizeBytes,
  );
}

export function readCatalogLicense(source: CatalogSource): Promise<Uint8Array> {
  const { textFile, textSha256, storage } = source.license;
  if (!isCatalogLicensePath(textFile))
    throw new HttpError(500, "A catalog license path is invalid.");
  if (storage === "gcs") return readCloudFile("license", textSha256);
  return readCheckedInFile(
    licenseRoot,
    textFile.slice("assets/catalog/licenses/".length),
    textSha256,
    MAX_CATALOG_LICENSE_TRANSPORT_BYTES,
  );
}

export function catalogFileReader({ assets, sources }: CatalogProvenance) {
  const models = new Map(
    catalogProvenanceModelFiles({ assets }).map((asset) => [
      asset.path.slice(1),
      asset,
    ]),
  );
  const licenses = new Map(
    sources.map((source) => [source.license.textFile, source]),
  );
  return async (path: string): Promise<Uint8Array> => {
    const asset = models.get(path);
    if (asset) return readCatalogModel(asset);
    const source = licenses.get(path);
    if (source) return readCatalogLicense(source);
    throw new HttpError(500, "The export requested an unknown catalog file.");
  };
}
