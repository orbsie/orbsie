import { createHash } from "node:crypto";
import { HttpError } from "./auth";
import {
  PUBLICATION_MANIFEST_FILE,
  type PublicationFile,
} from "./publication-artifact";

export const PUBLICATION_UPLOAD_CONCURRENCY = 4;

export type VercelDeploymentFileReference = {
  file: string;
  sha: string;
  size: number;
};

function bytesForFile(data: string | Uint8Array): Uint8Array {
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

function sha1(bytes: Uint8Array): string {
  return createHash("sha1").update(bytes).digest("hex");
}

function uploadError(status: number): HttpError {
  return new HttpError(
    status === 429 ? 429 : status === 403 ? 403 : 502,
    status === 429
      ? "Vercel is rate limiting publication file uploads. Retry later."
      : status === 403
        ? "The publishing token cannot upload deployment files. Your previous release is safe."
        : `Vercel could not upload a publication file (${status}). Your previous release is safe.`,
  );
}

function transportError(): HttpError {
  return new HttpError(
    504,
    "Publication file transfer timed out or was interrupted. Retry publication.",
  );
}

/**
 * Upload the immutable artifact and its manifest as raw bytes, then return the
 * per-path references Vercel requires when creating the deployment.
 */
export async function uploadVercelPublicationFiles(options: {
  files: readonly PublicationFile[];
  manifestData: string;
  token: string;
  teamId: string;
  signal: AbortSignal;
  fetcher?: (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;
}): Promise<VercelDeploymentFileReference[]> {
  const fetcher = options.fetcher ?? fetch;
  const publicationFiles = [
    ...options.files,
    { file: PUBLICATION_MANIFEST_FILE, data: options.manifestData },
  ];
  const paths = new Set<string>();
  const uniqueByDigest = new Map<string, Uint8Array>();
  const references: VercelDeploymentFileReference[] = [];

  for (const file of publicationFiles) {
    if (paths.has(file.file))
      throw new Error(`Publication file ${file.file} is duplicated.`);
    paths.add(file.file);
    const bytes = bytesForFile(file.data);
    const digest = sha1(bytes);
    const existing = uniqueByDigest.get(digest);
    if (existing && !Buffer.from(existing).equals(Buffer.from(bytes)))
      throw new Error("Vercel SHA-1 digest collision in publication files.");
    if (!existing) uniqueByDigest.set(digest, bytes);
    references.push({ file: file.file, sha: digest, size: bytes.byteLength });
  }

  const uploads = [...uniqueByDigest.entries()];
  const controller = new AbortController();
  const signal = AbortSignal.any([options.signal, controller.signal]);
  let next = 0;
  let failure: unknown;

  async function worker() {
    while (!signal.aborted) {
      const index = next++;
      if (index >= uploads.length) return;
      const [digest, bytes] = uploads[index];
      try {
        const response = await fetcher(
          `https://api.vercel.com/v2/files?teamId=${encodeURIComponent(options.teamId)}`,
          {
            method: "POST",
            redirect: "error",
            headers: {
              Authorization: `Bearer ${options.token}`,
              "Content-Type": "application/octet-stream",
              "Content-Length": String(bytes.byteLength),
              "x-vercel-digest": digest,
            },
            body: Buffer.from(bytes),
            signal,
          },
        );
        if (!response.ok) {
          try {
            await response.body?.cancel();
          } catch {
            // Preserve the upstream status when the response body is unreadable.
          }
          throw uploadError(response.status);
        }
      } catch (error) {
        failure ??= error instanceof HttpError ? error : transportError();
        controller.abort(failure);
        return;
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(PUBLICATION_UPLOAD_CONCURRENCY, uploads.length) },
      () => worker(),
    ),
  );

  if (failure) throw failure;
  if (options.signal.aborted) throw transportError();
  return references;
}
