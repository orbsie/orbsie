import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assetManifest } from "../src/lib/asset-catalog";
import { parsePlaybackAsset } from "../src/lib/asset-playback-catalog";
import { POST } from "../src/app/api/catalog/playback/route";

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
  return new Request(`${urlOrigin}/api/catalog/playback`, {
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

describe("POST /api/catalog/playback", () => {
  it("returns only the selected playback fields without caching", async () => {
    const response = await POST(request({ assetIds }));
    const body = await response.json();
    const selectedRecords = assetManifest.assets.filter((asset) =>
      assetIds.includes(asset.id),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      schemaVersion: "orbsie.asset-catalog/v1",
      assets: assetIds.map((id) =>
        parsePlaybackAsset(selectedRecords.find((asset) => asset.id === id)),
      ),
    });
    expect(body.assets.map((asset: { id: string }) => asset.id)).toEqual(
      assetIds,
    );
    for (const asset of body.assets) {
      expect(Object.keys(asset).sort()).toEqual(
        ["bounds", "id", "path", "sha256", "sizeBytes", "tags"].sort(),
      );
      expect(asset).not.toHaveProperty("sourceId");
      expect(asset).not.toHaveProperty("license");
    }
  });

  it("rejects duplicate and unknown catalog IDs", async () => {
    const duplicate = await POST(
      request({ assetIds: [assetIds[0], assetIds[0]] }),
    );
    const unknown = await POST(
      request({ assetIds: ["catalog.unknown-asset"] }),
    );

    expect(duplicate.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it("rejects requests from the wrong origin", async () => {
    const response = await POST(
      request({ assetIds: [assetIds[0]] }, { origin: "https://other.test" }),
    );

    expect(response.status).toBe(403);
  });

  it("enforces the asset count and request byte bounds", async () => {
    const tooMany = await POST(
      request({
        assetIds: Array.from({ length: 161 }, (_, index) => `asset.${index}`),
      }),
    );
    const tooLarge = await POST(
      new Request(`${origin}/api/catalog/playback`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: `{"assetIds":["${assetIds[0]}"]}${" ".repeat(32 * 1024)}`,
      }),
    );

    expect(tooMany.status).toBe(400);
    expect(tooLarge.status).toBe(413);
  });

  it("rejects extra request properties", async () => {
    const response = await POST(
      request({ assetIds: [assetIds[0]], includeLicenses: true }),
    );

    expect(response.status).toBe(400);
  });
});
