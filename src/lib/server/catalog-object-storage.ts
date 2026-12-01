import { createHash } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";

const STS_URL = "https://sts.googleapis.com/v1/token";
const STORAGE_API = "https://storage.googleapis.com";
const STS_TIMEOUT_MS = 6_000;
const STORAGE_TIMEOUT_MS = 8_000;
const MAX_MODEL_BYTES = 2 * 1024 * 1024;
const MAX_LICENSE_BYTES = 256 * 1024;
const MAX_MATERIAL_BYTES = 2 * 1024 * 1024;
const TOKEN_SAFETY_MARGIN_MS = 60_000;
const MAX_TOKEN_CACHE_MS = 60 * 60 * 1000;

const cachedTokens = new Map<string, { token: string; expiresAt: number }>();
const tokenRequests = new Map<string, Promise<string>>();

export class CatalogObjectStorageError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "CatalogObjectStorageError";
    this.status = status;
  }
}

const catalogObjectLayout = {
  model: { directory: "models", extension: "glb", maxBytes: MAX_MODEL_BYTES },
  license: {
    directory: "licenses",
    extension: "txt",
    maxBytes: MAX_LICENSE_BYTES,
  },
  material: {
    directory: "materials",
    extension: "pbr",
    maxBytes: MAX_MATERIAL_BYTES,
  },
} as const;

type CatalogObjectKind = keyof typeof catalogObjectLayout;

function validateInput(
  kind: CatalogObjectKind,
  sha256: string,
  sizeBytes?: number,
): number {
  if (!Object.hasOwn(catalogObjectLayout, kind))
    throw new CatalogObjectStorageError(400, "The catalog object is invalid.");
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256))
    throw new CatalogObjectStorageError(400, "The catalog object is invalid.");

  const { maxBytes } = catalogObjectLayout[kind];
  if (
    sizeBytes !== undefined &&
    (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxBytes)
  )
    throw new CatalogObjectStorageError(400, "The catalog object is invalid.");
  return maxBytes;
}

function objectName(kind: CatalogObjectKind, sha256: string): string {
  const { directory, extension } = catalogObjectLayout[kind];
  return `catalog/v1/${directory}/sha256/${sha256}.${extension}`;
}

function storageUrl(bucket: string, object: string): string {
  return `${STORAGE_API}/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(object)}?alt=media`;
}

function cloudConfig(): { bucket: string; audience: string } {
  const bucket = process.env.GCS_BUCKET?.trim();
  const audience = process.env.GCP_WORKLOAD_IDENTITY_PROVIDER?.trim();
  if (!bucket || !audience)
    throw new CatalogObjectStorageError(
      503,
      "Catalog object storage is not configured.",
    );
  return { bucket, audience };
}

async function exchangeAccessToken(
  audience: string,
): Promise<{ token: string; expiresInSeconds?: number }> {
  let response: Response;
  try {
    response = await fetch(STS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
        audience,
        scope: "https://www.googleapis.com/auth/devstorage.read_only",
        requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
        subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
        subjectToken: await getVercelOidcToken(),
      }),
      signal: AbortSignal.timeout(STS_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage authentication failed.",
    );
  }
  if (!response.ok)
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage authentication failed.",
    );

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage authentication failed.",
    );
  }
  const token =
    payload && typeof payload === "object" && "access_token" in payload
      ? payload.access_token
      : undefined;
  if (typeof token !== "string" || !token)
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage authentication failed.",
    );
  const expiresIn =
    payload && typeof payload === "object" && "expires_in" in payload
      ? payload.expires_in
      : undefined;
  return {
    token,
    expiresInSeconds:
      typeof expiresIn === "number" && Number.isSafeInteger(expiresIn)
        ? expiresIn
        : undefined,
  };
}

function accessToken(audience: string): Promise<string> {
  const cached = cachedTokens.get(audience);
  if (cached && cached.expiresAt - Date.now() > TOKEN_SAFETY_MARGIN_MS)
    return Promise.resolve(cached.token);

  const pending = tokenRequests.get(audience);
  if (pending) return pending;

  let request: Promise<string>;
  request = exchangeAccessToken(audience)
    .then(({ token, expiresInSeconds }) => {
      if (
        expiresInSeconds !== undefined &&
        expiresInSeconds * 1000 > TOKEN_SAFETY_MARGIN_MS
      )
        cachedTokens.set(audience, {
          token,
          expiresAt:
            Date.now() + Math.min(expiresInSeconds * 1000, MAX_TOKEN_CACHE_MS),
        });
      return token;
    })
    .finally(() => {
      if (tokenRequests.get(audience) === request)
        tokenRequests.delete(audience);
    });
  tokenRequests.set(audience, request);
  return request;
}

async function boundedResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0)
      throw new CatalogObjectStorageError(
        502,
        "Catalog object storage returned an invalid size.",
      );
    if (size > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new CatalogObjectStorageError(
        502,
        "The catalog object exceeds its size limit.",
      );
    }
  }
  if (!response.body)
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage returned no data.",
    );

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new CatalogObjectStorageError(
          502,
          "The catalog object exceeds its size limit.",
        );
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (total === 0)
    throw new CatalogObjectStorageError(502, "The catalog object is empty.");
  return bytes;
}

async function readStorageBytes(
  object: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const config = cloudConfig();
  const token = await accessToken(config.audience);
  let response: Response;
  try {
    response = await fetch(storageUrl(config.bucket, object), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
  } catch {
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage could not be read.",
    );
  }
  if (response.status === 404)
    throw new CatalogObjectStorageError(
      404,
      "The catalog object was not found.",
    );
  if (response.status === 401 || response.status === 403)
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage denied the read.",
    );
  if (!response.ok)
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage could not be read.",
    );

  try {
    return await boundedResponseBytes(response, maxBytes);
  } catch (error) {
    if (error instanceof CatalogObjectStorageError) throw error;
    throw new CatalogObjectStorageError(
      502,
      "Catalog object storage could not be read.",
    );
  }
}

function verifyBytes(bytes: Uint8Array, sha256: string, sizeBytes?: number) {
  if (sizeBytes !== undefined && bytes.byteLength !== sizeBytes)
    throw new CatalogObjectStorageError(
      502,
      "The catalog object failed integrity verification.",
    );
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== sha256)
    throw new CatalogObjectStorageError(
      502,
      "The catalog object failed integrity verification.",
    );
  return bytes;
}

/** Read a public catalog object from the private, content-addressed GCS bucket. */
export async function readCatalogObject(
  kind: CatalogObjectKind,
  sha256: string,
  sizeBytes?: number,
): Promise<Uint8Array> {
  const limit = validateInput(kind, sha256, sizeBytes);
  return verifyBytes(
    await readStorageBytes(objectName(kind, sha256), sizeBytes ?? limit),
    sha256,
    sizeBytes,
  );
}

export async function readCatalogReleasePointer(): Promise<Uint8Array | null> {
  try {
    return await readStorageBytes("catalog/v1/releases/current.json", 4096);
  } catch (error) {
    if (error instanceof CatalogObjectStorageError && error.status === 404)
      return null;
    throw error;
  }
}

export async function readCatalogReleaseSnapshot(sha256: string) {
  if (!/^[a-f0-9]{64}$/.test(sha256))
    throw new CatalogObjectStorageError(400, "The catalog release is invalid.");
  return verifyBytes(
    await readStorageBytes(
      `catalog/v1/releases/sha256/${sha256}.json`,
      48 * 1024 * 1024,
    ),
    sha256,
  );
}
