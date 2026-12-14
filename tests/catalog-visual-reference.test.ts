import { describe, expect, it } from "vitest";
import { validateCatalogVisualReference } from "../src/lib/catalog-visual-reference";
const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const expected = {
  assetId: "fixture.reference.model",
  sha256: "a".repeat(64),
  projectId: "project",
  revision: 3,
  selectedId: "tree",
};
const valid = {
  ...expected,
  version: 1,
  images: [
    { angle: "front", image },
    { angle: "three-quarter", image },
  ],
};
describe("catalog visual reference identity and size", () => {
  it("accepts two independently valid bounded views", () =>
    expect(validateCatalogVisualReference(valid, expected).images).toHaveLength(
      2,
    ));
  it("rejects another target, revision, asset hash, duplicate view or malformed image", () => {
    for (const change of [
      { selectedId: "lamp" },
      { revision: 4 },
      { sha256: "b".repeat(64) },
      { images: [valid.images[0], valid.images[0]] },
      { images: [{ angle: "front", image: "https://example.com/image.png" }] },
    ])
      expect(() =>
        validateCatalogVisualReference({ ...valid, ...change }, expected),
      ).toThrow();
  });
});
