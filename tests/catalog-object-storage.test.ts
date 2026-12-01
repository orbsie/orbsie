import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@vercel/oidc", () => ({
  getVercelOidcToken: vi.fn(async () => "test-oidc-token"),
}));

const transport = vi.fn();

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function responseBytes(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function loadStorage(configured = true) {
  vi.resetModules();
  vi.stubEnv("GCS_BUCKET", configured ? "catalog-bucket" : "");
  vi.stubEnv(
    "GCP_WORKLOAD_IDENTITY_PROVIDER",
    configured ? "test-audience" : "",
  );
  return import("../src/lib/server/catalog-object-storage");
}

beforeEach(() => {
  vi.stubGlobal("fetch", transport);
  transport.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("validates arguments and configuration before storage IO", async () => {
  const storage = await loadStorage();
  await expect(
    storage.readCatalogObject("model", "bad-digest"),
  ).rejects.toMatchObject({
    status: 400,
  });
  await expect(
    storage.readCatalogObject("model", "a".repeat(64), 2 * 1024 * 1024 + 1),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    storage.readCatalogObject("license", "a".repeat(64), -1),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    storage.readCatalogObject("license", "a".repeat(64), 0),
  ).rejects.toMatchObject({ status: 400 });
  expect(transport).not.toHaveBeenCalled();

  const unconfigured = await loadStorage(false);
  await expect(
    unconfigured.readCatalogObject("model", "a".repeat(64)),
  ).rejects.toMatchObject({ status: 503 });
  expect(transport).not.toHaveBeenCalled();
});

it("reads model and license bytes from their fixed paths and verifies digest and size", async () => {
  const storage = await loadStorage();
  const modelBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 2, 3]);
  const licenseBytes = new TextEncoder().encode("CC0-1.0\n");
  transport.mockImplementation(async (url: string) =>
    url === "https://sts.googleapis.com/v1/token"
      ? Response.json({ access_token: "test-access-token", expires_in: 3600 })
      : new Response(
          responseBytes(url.includes("models") ? modelBytes : licenseBytes),
          { status: 200 },
        ),
  );

  await expect(
    storage.readCatalogObject(
      "model",
      digest(modelBytes),
      modelBytes.byteLength,
    ),
  ).resolves.toEqual(modelBytes);
  await expect(
    storage.readCatalogObject(
      "license",
      digest(licenseBytes),
      licenseBytes.byteLength,
    ),
  ).resolves.toEqual(licenseBytes);
  vi.stubEnv("GCP_WORKLOAD_IDENTITY_PROVIDER", "another-audience");
  await storage.readCatalogObject("model", digest(modelBytes));

  const calls = transport.mock.calls;
  expect(calls).toHaveLength(5);
  const stsRequest = calls[0][1];
  expect(JSON.parse(stsRequest.body).scope).toBe(
    "https://www.googleapis.com/auth/devstorage.read_only",
  );
  expect(stsRequest.redirect).toBe("error");
  expect(calls[1][0]).toBe(
    `https://storage.googleapis.com/storage/v1/b/catalog-bucket/o/${encodeURIComponent(
      `catalog/v1/models/sha256/${digest(modelBytes)}.glb`,
    )}?alt=media`,
  );
  expect(calls[2][0]).toBe(
    `https://storage.googleapis.com/storage/v1/b/catalog-bucket/o/${encodeURIComponent(
      `catalog/v1/licenses/sha256/${digest(licenseBytes)}.txt`,
    )}?alt=media`,
  );
  expect(JSON.parse(calls[3][1].body).audience).toBe("another-audience");
  expect(calls[1][1].headers.Authorization).toBe("Bearer test-access-token");
  expect(calls[1][1].redirect).toBe("error");
});

it("reads texture bytes from the fixed content-addressed material namespace", async () => {
  const storage = await loadStorage();
  const bytes = new Uint8Array([0x78, 0xda, 0x11]);
  transport.mockImplementation(async (url: string) =>
    url.includes("sts.googleapis.com")
      ? Response.json({ access_token: "test-access-token", expires_in: 3600 })
      : new Response(responseBytes(bytes)),
  );
  const sha256 = digest(bytes);
  await expect(
    storage.readCatalogObject("material", sha256, bytes.length),
  ).resolves.toEqual(bytes);
  expect(transport.mock.calls[1]?.[0]).toBe(
    `https://storage.googleapis.com/storage/v1/b/catalog-bucket/o/${encodeURIComponent(`catalog/v1/materials/sha256/${sha256}.pbr`)}?alt=media`,
  );
  await expect(
    storage.readCatalogObject("material", sha256, bytes.length + 1),
  ).rejects.toMatchObject({ status: 502 });
});

it("coalesces concurrent token exchanges for the configured audience", async () => {
  const storage = await loadStorage();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  let releaseExchange!: () => void;
  const exchangeGate = new Promise<void>((resolve) => {
    releaseExchange = resolve;
  });
  transport.mockImplementation(async (url: string) => {
    if (url.includes("sts.googleapis.com")) {
      await exchangeGate;
      return Response.json({
        access_token: "test-access-token",
        expires_in: 3600,
      });
    }
    return new Response(responseBytes(bytes), { status: 200 });
  });

  const firstRead = storage.readCatalogObject("model", digest(bytes));
  const secondRead = storage.readCatalogObject("license", digest(bytes));
  releaseExchange();
  await expect(Promise.all([firstRead, secondRead])).resolves.toEqual([
    bytes,
    bytes,
  ]);
  expect(
    transport.mock.calls.filter(([url]) =>
      String(url).includes("sts.googleapis.com"),
    ),
  ).toHaveLength(1);
});

it("rejects mismatched size or digest and does not expose provider details", async () => {
  const storage = await loadStorage();
  const bytes = new TextEncoder().encode("license text");
  transport.mockImplementation(async (url: string) =>
    url.includes("sts.googleapis.com")
      ? Response.json({ access_token: "test-access-token" })
      : new Response(responseBytes(bytes), { status: 200 }),
  );
  await expect(
    storage.readCatalogObject("license", digest(bytes), bytes.byteLength + 1),
  ).rejects.toMatchObject({ status: 502 });
  await expect(
    storage.readCatalogObject("license", "a".repeat(64), bytes.byteLength),
  ).rejects.toMatchObject({ status: 502 });

  transport.mockReset();
  const authFailureStorage = await loadStorage();
  transport.mockResolvedValueOnce(
    Response.json({ error: "private STS response" }, { status: 403 }),
  );
  const failure = await authFailureStorage
    .readCatalogObject("license", digest(bytes))
    .catch((error) => error);
  expect(failure).toMatchObject({ status: 502 });
  expect(failure.message).not.toContain("private STS response");
  expect(transport).toHaveBeenCalledTimes(1);
});

it("rejects declared and streamed responses over each kind's byte limit", async () => {
  const storage = await loadStorage();
  let canceled = false;
  transport.mockImplementation(async (url: string) =>
    url.includes("sts.googleapis.com")
      ? Response.json({ access_token: "test-access-token" })
      : new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              canceled = true;
            },
          }),
          {
            status: 200,
            headers: { "content-length": String(256 * 1024 + 1) },
          },
        ),
  );
  await expect(
    storage.readCatalogObject("license", "a".repeat(64)),
  ).rejects.toMatchObject({ status: 502 });
  expect(canceled).toBe(true);

  transport.mockImplementation(async (url: string) => {
    if (url.includes("sts.googleapis.com"))
      return Response.json({ access_token: "test-access-token" });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(256 * 1024));
        controller.enqueue(new Uint8Array([1]));
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  });
  await expect(
    storage.readCatalogObject("license", "a".repeat(64)),
  ).rejects.toMatchObject({ status: 502 });

  transport.mockImplementation(async (url: string) =>
    url.includes("sts.googleapis.com")
      ? Response.json({ access_token: "test-access-token" })
      : new Response(null, {
          status: 200,
          headers: { "content-length": String(2 * 1024 * 1024 + 1) },
        }),
  );
  await expect(
    storage.readCatalogObject("model", "b".repeat(64)),
  ).rejects.toMatchObject({ status: 502 });
});

it("rejects an empty successful response", async () => {
  const storage = await loadStorage();
  const emptyDigest = digest(new Uint8Array());
  transport.mockImplementation(async (url: string) =>
    url.includes("sts.googleapis.com")
      ? Response.json({ access_token: "test-access-token" })
      : new Response(new Uint8Array(), { status: 200 }),
  );
  await expect(
    storage.readCatalogObject("license", emptyDigest),
  ).rejects.toMatchObject({
    status: 502,
    message: "The catalog object is empty.",
  });
});

it("maps missing and denied objects to sanitized storage errors", async () => {
  const storage = await loadStorage();
  transport.mockImplementation(async (url: string) =>
    url.includes("sts.googleapis.com")
      ? Response.json({ access_token: "test-access-token" })
      : new Response("private bucket detail", {
          status:
            transport.mock.calls.filter(([calledUrl]) =>
              String(calledUrl).includes("storage.googleapis.com"),
            ).length === 1
              ? 404
              : 403,
        }),
  );

  await expect(
    storage.readCatalogObject("model", "b".repeat(64)),
  ).rejects.toMatchObject({
    status: 404,
    message: "The catalog object was not found.",
  });
  const denied = await storage
    .readCatalogObject("model", "c".repeat(64))
    .catch((error) => error);
  expect(denied).toMatchObject({ status: 502 });
  expect(denied.message).not.toContain("private bucket detail");
});
