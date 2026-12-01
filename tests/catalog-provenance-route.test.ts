import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assetManifest } from "../src/lib/asset-catalog";
import { POST } from "../src/app/api/catalog/provenance/route";

const origin = "http://localhost:3000";
const assetIds = [
  "kenney.nature.tree-default",
  "assetquest.mushroom.fly-agaric-basic",
];

function request(
  body: unknown,
  options: { origin?: string; urlOrigin?: string } = {},
) {
  const urlOrigin = options.urlOrigin ?? origin;
  return new Request(`${urlOrigin}/api/catalog/provenance`, {
    method: "POST",
    headers: {
      origin: options.origin ?? origin,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/catalog/provenance", () => {
  it("returns only selected assets and their exact linked license files", async () => {
    const response = await POST(request({ assetIds, includeLicenses: true }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.schemaVersion).toBe("orbsie.asset-catalog/v1");
    expect(body.catalogVersion).toBe(assetManifest.catalogVersion);
    expect(body.licenseKey).toBeUndefined();
    expect(body.assets.map((asset: { id: string }) => asset.id)).toEqual(
      assetIds,
    );
    const expectedSources = assetManifest.sources.filter((source) =>
      assetIds.some((assetId) =>
        assetManifest.assets.some(
          (asset) => asset.id === assetId && asset.sourceId === source.sourceId,
        ),
      ),
    );
    expect(
      body.sources.map((source: { sourceId: string }) => source.sourceId),
    ).toEqual(expectedSources.map((source) => source.sourceId));
    expect(Object.keys(body.licenseBytes).sort()).toEqual(
      expectedSources.map((source) => source.license.textFile).sort(),
    );

    for (const source of expectedSources) {
      const decoded = Buffer.from(
        body.licenseBytes[source.license.textFile],
        "base64",
      );
      expect(decoded).toEqual(await readFile(source.license.textFile));
    }
    expect(
      body.assets.some((asset: { id: string }) => !assetIds.includes(asset.id)),
    ).toBe(false);
  });

  it("negotiates hash-keyed license bytes for clients that request the mode", async () => {
    const response = await POST(
      request({ assetIds, includeLicenses: true, licenseKey: "sha256" }),
    );
    const body = await response.json();
    const expectedSources = assetManifest.sources.filter((source) =>
      assetIds.some((assetId) =>
        assetManifest.assets.some(
          (asset) => asset.id === assetId && asset.sourceId === source.sourceId,
        ),
      ),
    );

    expect(response.status).toBe(200);
    expect(body.licenseKey).toBe("sha256");
    expect(Object.keys(body.licenseBytes).sort()).toEqual(
      [
        ...new Set(expectedSources.map((source) => source.license.textSha256)),
      ].sort(),
    );
    for (const source of expectedSources) {
      expect(
        Buffer.from(body.licenseBytes[source.license.textSha256], "base64"),
      ).toEqual(await readFile(source.license.textFile));
    }
  });

  it("omits license text unless requested and leaves unrelated records out", async () => {
    const response = await POST(request({ assetIds: [assetIds[0]] }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.assets.map((asset: { id: string }) => asset.id)).toEqual([
      assetIds[0],
    ]);
    expect(body.sources).toHaveLength(1);
    expect(body.licenseBytes).toEqual({});
  });

  it("rejects a request from the wrong origin", async () => {
    const response = await POST(
      request({ assetIds: [assetIds[0]] }, { origin: "https://other.test" }),
    );

    expect(response.status).toBe(403);
  });

  it("rejects unknown and duplicate catalog IDs", async () => {
    const unknown = await POST(
      request({ assetIds: ["catalog.unknown-asset"] }),
    );
    const duplicate = await POST(
      request({ assetIds: [assetIds[0], assetIds[0]] }),
    );

    expect(unknown.status).toBe(400);
    expect(duplicate.status).toBe(400);
  });

  it("rejects unknown license-key modes and keys without license data", async () => {
    const unknown = await POST(
      request({
        assetIds: [assetIds[0]],
        includeLicenses: true,
        licenseKey: "path",
      }),
    );
    const withoutLicenses = await POST(
      request({ assetIds: [assetIds[0]], licenseKey: "sha256" }),
    );

    expect(unknown.status).toBe(400);
    expect(withoutLicenses.status).toBe(400);
  });
});
