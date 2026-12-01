import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  PUBLICATION_UPLOAD_CONCURRENCY,
  uploadVercelPublicationFiles,
} from "../src/lib/server/publication-vercel-upload";

const sha1 = (bytes: Uint8Array) =>
  createHash("sha1").update(bytes).digest("hex");

it("transports the 34-model 16.7 MB, 75-file artifact fixture", async () => {
  const modelFiles = Array.from({ length: 34 }, (_, index) => ({
    file: `models/generated/model-${index}.glb`,
    data: new Uint8Array(index === 33 ? 491_192 : 491_176).fill(index),
  }));
  const otherFiles = Array.from({ length: 41 }, (_, index) => ({
    file: `assets/catalog/file-${index}.bin`,
    data: new Uint8Array([index + 1]),
  }));
  const files = [...modelFiles, ...otherFiles];
  const fetcher = vi.fn(async () => Response.json({ urls: [] }));

  const references = await uploadVercelPublicationFiles({
    files,
    manifestData: '{"version":5}',
    token: "token",
    teamId: "team",
    signal: AbortSignal.timeout(10_000),
    fetcher,
  });

  expect(files).toHaveLength(75);
  expect(
    modelFiles.reduce((total, file) => total + file.data.byteLength, 0),
  ).toBe(16_700_000);
  expect(references).toHaveLength(76);
  expect(fetcher).toHaveBeenCalledTimes(76);
  expect(
    references
      .filter(({ file }) => file.startsWith("models/generated/"))
      .reduce((total, file) => total + file.size, 0),
  ).toBe(16_700_000);
});

it("uploads exact binary bytes once for duplicate license content and preserves every path reference", async () => {
  const sharedLicense = new Uint8Array([0, 255, 1, 128, 10]);
  const separateAsset = new Uint8Array([9, 0, 254, 42]);
  const files = [
    { file: "assets/catalog/licenses/source-a.txt", data: sharedLicense },
    { file: "assets/catalog/licenses/source-b.txt", data: sharedLicense },
    { file: "models/catalog/model.glb", data: separateAsset },
  ];
  const manifestData = '{"version":5}';
  const uploadBodies: Uint8Array[] = [];
  const fetcher = vi.fn(
    async (_input: URL | RequestInfo, init?: RequestInit) => {
      const body = new Uint8Array(init?.body as Uint8Array);
      uploadBodies.push(body);
      expect(init?.method).toBe("POST");
      expect(init?.headers).toMatchObject({
        "Content-Type": "application/octet-stream",
        "Content-Length": String(body.byteLength),
        Authorization: "Bearer token",
        "x-vercel-digest": sha1(body),
      });
      return Response.json({ urls: [] });
    },
  );

  const references = await uploadVercelPublicationFiles({
    files,
    manifestData,
    token: "token",
    teamId: "team id",
    signal: AbortSignal.timeout(5_000),
    fetcher,
  });

  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(uploadBodies).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ byteLength: sharedLicense.byteLength }),
      expect.objectContaining({ byteLength: separateAsset.byteLength }),
      expect.objectContaining({ byteLength: Buffer.byteLength(manifestData) }),
    ]),
  );
  expect(
    uploadBodies.some((body) =>
      Buffer.from(body).equals(Buffer.from(sharedLicense)),
    ),
  ).toBe(true);
  expect(
    uploadBodies.some((body) =>
      Buffer.from(body).equals(Buffer.from(separateAsset)),
    ),
  ).toBe(true);
  expect(references).toEqual(
    expect.arrayContaining([
      {
        file: "assets/catalog/licenses/source-a.txt",
        sha: sha1(sharedLicense),
        size: sharedLicense.byteLength,
      },
      {
        file: "assets/catalog/licenses/source-b.txt",
        sha: sha1(sharedLicense),
        size: sharedLicense.byteLength,
      },
      {
        file: "models/catalog/model.glb",
        sha: sha1(separateAsset),
        size: separateAsset.byteLength,
      },
      {
        file: "publication-manifest.json",
        sha: sha1(new TextEncoder().encode(manifestData)),
        size: Buffer.byteLength(manifestData),
      },
    ]),
  );
  expect(String(fetcher.mock.calls[0][0])).toBe(
    "https://api.vercel.com/v2/files?teamId=team%20id",
  );
});

it("bounds concurrent Vercel uploads", async () => {
  let active = 0;
  let maximumActive = 0;
  const fetcher = vi.fn(async () => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return new Response(null, { status: 200 });
  });

  await uploadVercelPublicationFiles({
    files: Array.from({ length: 12 }, (_, index) => ({
      file: `file-${index}`,
      data: new Uint8Array([index]),
    })),
    manifestData: "manifest",
    token: "token",
    teamId: "team",
    signal: AbortSignal.timeout(5_000),
    fetcher,
  });

  expect(maximumActive).toBeGreaterThan(1);
  expect(maximumActive).toBeLessThanOrEqual(PUBLICATION_UPLOAD_CONCURRENCY);
});
