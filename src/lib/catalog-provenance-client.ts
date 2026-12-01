import {
  parsePlaybackAsset,
  requirePlaybackAsset,
} from "./asset-playback-catalog";
import type { AssetId } from "./asset-catalog";
import {
  MAX_CATALOG_RESPONSE_BYTES,
  MAX_CATALOG_LICENSE_TRANSPORT_BYTES,
  isCatalogLicensePath,
  type CatalogProvenance,
} from "./catalog-provenance";

type CatalogResponse = {
  provenance: CatalogProvenance;
  licenses: ReadonlyMap<string, Uint8Array>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidProvenance(): never {
  throw Error("The catalog returned invalid source or license information.");
}

async function readBoundedJSON(response: Response): Promise<unknown> {
  if (!response.ok || !response.body)
    throw Error("The catalog information is unavailable. Try exporting again.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  let done = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        return JSON.parse(text + decoder.decode());
      }
      size += next.value.byteLength;
      if (size > MAX_CATALOG_RESPONSE_BYTES) invalidProvenance();
      text += decoder.decode(next.value, { stream: true });
    }
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function readCatalogProvenance(
  ids: readonly AssetId[],
  options: { includeLicenses?: boolean; signal?: AbortSignal } = {},
): Promise<CatalogResponse> {
  const assetIds = [...new Set(ids)];
  const licenses = new Map<string, Uint8Array>();
  if (!assetIds.length)
    return {
      provenance: {
        schemaVersion: "orbsie.asset-catalog/v1",
        catalogVersion: "",
        assets: [],
        sources: [],
      },
      licenses,
    };
  const timeout = AbortSignal.timeout(15_000);
  const result = await readBoundedJSON(
    await fetch("/api/catalog/provenance", {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assetIds,
        includeLicenses: options.includeLicenses === true,
      }),
      signal: options.signal
        ? AbortSignal.any([options.signal, timeout])
        : timeout,
    }),
  );
  if (
    !isRecord(result) ||
    result.schemaVersion !== "orbsie.asset-catalog/v1" ||
    typeof result.catalogVersion !== "string" ||
    !result.catalogVersion ||
    !Array.isArray(result.assets) ||
    result.assets.length !== assetIds.length ||
    !Array.isArray(result.sources) ||
    result.sources.length > assetIds.length ||
    !isRecord(result.licenseBytes)
  )
    invalidProvenance();
  const expected = new Set<string>(assetIds);
  const sourceIds = new Set<string>();
  for (const record of result.assets) {
    if (!isRecord(record) || typeof record.sourceId !== "string")
      invalidProvenance();
    const model = parsePlaybackAsset(record);
    if (!expected.delete(model.id)) invalidProvenance();
    const known = requirePlaybackAsset(model.id);
    if (
      model.sha256 !== known.sha256 ||
      model.path !== known.path ||
      model.sizeBytes !== known.sizeBytes ||
      model.bounds.min.some(
        (value, axis) => value !== known.bounds.min[axis],
      ) ||
      model.bounds.max.some((value, axis) => value !== known.bounds.max[axis])
    )
      invalidProvenance();
    sourceIds.add(record.sourceId);
  }
  const { licenseBytes } = result;
  for (const source of result.sources) {
    const license = source?.license;
    if (
      !isRecord(source) ||
      typeof source.sourceId !== "string" ||
      !sourceIds.delete(source.sourceId) ||
      !isRecord(license) ||
      license.redistribution !== true ||
      !isCatalogLicensePath(license.textFile) ||
      typeof license.textSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(license.textSha256)
    )
      invalidProvenance();
    if (options.includeLicenses) {
      const encoded = licenseBytes[license.textFile];
      if (
        typeof encoded !== "string" ||
        !encoded ||
        encoded.length > MAX_CATALOG_LICENSE_TRANSPORT_BYTES
      )
        invalidProvenance();
      try {
        licenses.set(
          license.textFile,
          Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)),
        );
      } catch {
        invalidProvenance();
      }
    }
  }
  if (sourceIds.size || Object.keys(licenseBytes).length !== licenses.size)
    invalidProvenance();
  return {
    provenance: {
      schemaVersion: result.schemaVersion,
      catalogVersion: result.catalogVersion,
      assets: result.assets as CatalogProvenance["assets"],
      sources: result.sources as CatalogProvenance["sources"],
    },
    licenses,
  };
}
