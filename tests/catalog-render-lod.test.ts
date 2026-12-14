import { BufferAttribute, type BufferGeometry } from "three";
import { expect, test } from "vitest";
import {
  deriveCatalogDisplayLOD,
  reconstructCatalogDisplayLOD,
} from "../src/lib/catalog-render-lod";

import {
  decodeAssetGeometry,
  transferableAssetGeometryBuffers,
} from "../src/lib/asset-geometry-core";
import { reconstructAssetGeometry } from "../src/lib/asset-geometry-queue";
import { parsePlaybackAsset } from "../src/lib/asset-playback-catalog";
import {
  catalogPlanarGrid as grid,
  catalogPlanarPanelGlb,
} from "./fixtures/catalog-planar-panel";

function whole(geometry: BufferGeometry) {
  return { start: 0, count: geometry.getAttribute("position").count };
}

test("reduces triangles with equal bounds and affine atlas coordinates without rewriting source corners", () => {
  const source = grid();
  const original = Array.from(source.getAttribute("position").array);
  const transfer = deriveCatalogDisplayLOD(source, [whole(source)])!;
  const detail = reconstructCatalogDisplayLOD(source, transfer)!;
  expect(detail.geometry.index!.count / 3).toBeLessThan(116);
  expect(detail.geometry.boundingBox!.equals(source.boundingBox!)).toBe(true);
  expect(detail.geometry.boundingSphere!.equals(source.boundingSphere!)).toBe(
    true,
  );
  const position = detail.geometry.getAttribute("position");
  const uv = detail.geometry.getAttribute("uv");
  for (let vertex = 0; vertex < position.count; vertex++) {
    expect(uv.getX(vertex)).toBeCloseTo((position.getX(vertex) + 1) / 2, 7);
    expect(uv.getY(vertex)).toBeCloseTo((position.getY(vertex) + 1) / 2, 7);
  }
  expect(transfer.maxDisplacement).toBe(0);
  expect(Array.from(source.getAttribute("position").array)).toEqual(original);
  expect(source.index).toBeNull();
  expect(
    reconstructCatalogDisplayLOD(source, {
      ...transfer,
      index: Uint16Array.from([0, 1, 65_535]),
    }),
  ).toBeUndefined();
  source.dispose();
  detail.geometry.dispose();
});

test("rejects nonaffine UVs and folds, and does not join corners across source primitive spans", () => {
  const source = grid();
  const primitive = whole(source);
  const spans = Array.from({ length: primitive.count / 3 }, (_, triangle) => ({
    start: 3 * triangle,
    count: 3,
  }));
  expect(deriveCatalogDisplayLOD(source, spans)).toBeUndefined();
  const uv = source.getAttribute("uv").clone();
  for (let corner = 0; corner < uv.count; corner++)
    uv.setX(corner, uv.getX(corner) ** 2);
  source.setAttribute("uv", uv);
  expect(deriveCatalogDisplayLOD(source, [primitive])).toBeUndefined();
  source.dispose();

  const folded = grid();
  const p = folded.getAttribute("position");
  for (let corner = 0; corner < p.count; corner++)
    p.setZ(corner, p.getX(corner) ** 2 + p.getY(corner) ** 2);
  folded.computeBoundingBox();
  expect(deriveCatalogDisplayLOD(folded, [whole(folded)])).toBeUndefined();

  const seam = grid();
  const seamUv = new Float32Array(seam.getAttribute("uv").array);
  for (let corner = 0; corner < seamUv.length; corner += 2)
    seamUv[corner] += Math.floor(corner / 6);
  seam.setAttribute("uv", new BufferAttribute(seamUv, 2));
  expect(deriveCatalogDisplayLOD(seam, [whole(seam)])).toBeUndefined();
  folded.dispose();
  seam.dispose();
});

test("preserves a separate atlas island for each primitive in a reduced mesh", () => {
  const geometry = grid();
  const count = whole(geometry).count;
  const uv = geometry.getAttribute("uv");
  for (let corner = count / 2; corner < count; corner++)
    uv.setX(corner, uv.getX(corner) + 2);
  const lod = deriveCatalogDisplayLOD(geometry, [
    { start: 0, count: count / 2 },
    { start: count / 2, count: count / 2 },
  ])!;
  expect(lod.index.length).toBeLessThan(count);
  const u = lod.attributes.uv!;
  for (let i = 0; i < lod.index.length; i += 3) {
    const island = u[lod.index[i] * 2] >= 2;
    expect(u[lod.index[i + 1] * 2] >= 2).toBe(island);
    expect(u[lod.index[i + 2] * 2] >= 2).toBe(island);
  }
  geometry.dispose();
});

test("transfers the optional display geometry independently and falls back at the exact budget", async () => {
  const bytes = catalogPlanarPanelGlb();
  const id = "fixture.catalog-planar-panel";
  const asset = parsePlaybackAsset({
    id,
    path: "/models/catalog/planar-panel.glb",
    sizeBytes: bytes.length,
    sha256: "a".repeat(64),
    bounds: { min: [-1, -1, 0], max: [1, 1, 0] },
    tags: [],
  });
  const decoded = await decodeAssetGeometry(bytes, id, 2000, 1_000_000, {
    asset,
    verifyManifest: false,
  });
  expect(decoded.attributes.position.array.length / 9).toBe(144);
  const clone = structuredClone(decoded, {
    transfer: transferableAssetGeometryBuffers(decoded),
  });
  const loaded = reconstructAssetGeometry(clone);
  expect(loaded.renderLOD!.geometry.index!.count / 3).toBe(112);
  const exactBytes = Object.values(clone.attributes).reduce(
    (bytes, attr) => bytes + attr.array.byteLength,
    0,
  );
  const exactOnly = await decodeAssetGeometry(bytes, id, 2000, exactBytes, {
    asset,
    verifyManifest: false,
  });
  expect(exactOnly.displayLOD).toBeUndefined();
  expect(exactOnly.attributes.position.array).toEqual(
    clone.attributes.position.array,
  );
  loaded.renderLOD!.geometry.dispose();
  loaded.geometry.dispose();
});
