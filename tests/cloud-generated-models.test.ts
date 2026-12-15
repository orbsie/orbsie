import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ORBSIE_ACCOUNT_HEADER } from "../src/lib/account-request";
import type { Project } from "../src/lib/protocol";
const mocks = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock("../src/lib/generated-models", async () => ({
  ...(await vi.importActual("../src/lib/generated-models")),
  readGeneratedModel: mocks.read,
  saveGeneratedModel: mocks.save,
}));
import {
  uploadCloudGeneratedModels,
  downloadCloudGeneratedModels,
} from "../src/lib/cloud-generated-models";
const metadata = JSON.parse(
  readFileSync("docs/evidence/local-modeling/report.json", "utf8"),
).metadata;
const glb = readFileSync("docs/evidence/local-modeling/model.glb");
const project = {
  entities: [
    { geometry: { kind: "generated", model: metadata } },
    { geometry: { kind: "generated", model: metadata } },
  ],
} as Project;
const fetcher = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset();
  mocks.read.mockReset();
  mocks.save.mockReset();
  mocks.read.mockResolvedValue({ metadata, glb });
  mocks.save.mockResolvedValue(metadata);
});
afterEach(() => vi.unstubAllGlobals());
it("uploads a shared asset once and verifies the returned provenance", async () => {
  fetcher.mockResolvedValue(Response.json({ metadata }));
  expect(await uploadCloudGeneratedModels(project)).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe("/api/generated-models");
  expect(options.credentials).toBe("same-origin");
  expect(new Headers(options.headers).has(ORBSIE_ACCOUNT_HEADER)).toBe(false);
  expect(JSON.parse(options.body).glb).toBe(glb.toString("base64"));
});
it("sends the expected account and preserves caller cancellation during uploads", async () => {
  fetcher.mockResolvedValue(Response.json({ metadata }));
  const controller = new AbortController();
  expect(
    await uploadCloudGeneratedModels(project, () => true, {
      accountId: "active-account",
      signal: controller.signal,
    }),
  ).toBe(true);
  const [, options] = fetcher.mock.calls[0];
  expect(new Headers(options.headers).get(ORBSIE_ACCOUNT_HEADER)).toBe(
    "active-account",
  );
  expect(options.signal.aborted).toBe(false);
  controller.abort();
  expect(options.signal.aborted).toBe(true);
});
it("restores verified bytes only after an owner-authenticated response", async () => {
  fetcher.mockResolvedValue(
    Response.json({ metadata, glb: glb.toString("base64") }),
  );
  expect(await downloadCloudGeneratedModels(project)).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(mocks.save).toHaveBeenCalledWith(new Uint8Array(glb), metadata);
});
it("does not persist a response after the active account changes", async () => {
  let current = true;
  fetcher.mockImplementation(async () => {
    current = false;
    return Response.json({ metadata, glb: glb.toString("base64") });
  });
  expect(await downloadCloudGeneratedModels(project, () => current)).toBe(
    false,
  );
  expect(mocks.save).not.toHaveBeenCalled();
});
it("rejects tampered bytes before persistence", async () => {
  const tampered = Buffer.from(glb);
  tampered[tampered.length - 1] ^= 1;
  fetcher.mockResolvedValue(
    Response.json({ metadata, glb: tampered.toString("base64") }),
  );
  await expect(downloadCloudGeneratedModels(project)).rejects.toThrow(
    "integrity",
  );
  expect(mocks.save).not.toHaveBeenCalled();
});
it("never substitutes local cache for a rejected cloud access request", async () => {
  fetcher.mockResolvedValue(
    Response.json({ error: "Model not found." }, { status: 404 }),
  );
  await expect(downloadCloudGeneratedModels(project)).rejects.toThrow(
    "Model not found",
  );
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("rejects unresolved model references without a network request", async () => {
  const unresolved = {
    entities: [{ geometry: { kind: "generated" } }],
  } as Project;
  await expect(uploadCloudGeneratedModels(unresolved)).rejects.toThrow(
    "Finish building",
  );
  expect(fetcher).not.toHaveBeenCalled();
});
it("uploads each generated model once per account across a growing build", async () => {
  // Eight generated models arrive one operation at a time, and each operation
  // synchronizes the whole project, as the cloud journal does.
  const models = Array.from({ length: 8 }, (_, index) => ({
    ...metadata,
    sha256: index.toString(16).padStart(64, "0"),
  }));
  mocks.read.mockImplementation(async (sha256: string) => ({
    metadata: models.find((model) => model.sha256 === sha256),
    glb,
  }));
  fetcher.mockImplementation(async (_url: string, options: RequestInit) =>
    Response.json({ metadata: JSON.parse(String(options.body)).metadata }),
  );
  for (let count = 1; count <= models.length; count++)
    expect(
      await uploadCloudGeneratedModels(
        {
          entities: models
            .slice(0, count)
            .map((model) => ({ geometry: { kind: "generated", model } })),
        } as Project,
        () => true,
        { accountId: "eight-model-builder" },
      ),
    ).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(8);

  // Another account still uploads its own copy.
  await uploadCloudGeneratedModels(
    {
      entities: [{ geometry: { kind: "generated", model: models[0] } }],
    } as Project,
    () => true,
    { accountId: "other-account" },
  );
  expect(fetcher).toHaveBeenCalledTimes(9);
});
it("retries a model whose upload was not acknowledged", async () => {
  fetcher
    .mockResolvedValueOnce(
      Response.json({ error: "Cloud storage is busy." }, { status: 503 }),
    )
    .mockResolvedValueOnce(Response.json({ metadata }));
  const options = { accountId: "retrying-account" };
  await expect(
    uploadCloudGeneratedModels(project, () => true, options),
  ).rejects.toThrow("busy");
  expect(await uploadCloudGeneratedModels(project, () => true, options)).toBe(
    true,
  );
  expect(await uploadCloudGeneratedModels(project, () => true, options)).toBe(
    true,
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
});
