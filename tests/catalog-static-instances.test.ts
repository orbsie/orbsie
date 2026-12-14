import { Euler, Matrix4, Vector3 } from "three";
import { expect, test } from "vitest";
import "../src/lib/asset-catalog";
import {
  catalogStaticInstanceGroups,
  supportsCatalogInstanceMatrix,
} from "../src/lib/catalog-static-instances";
import type { Entity } from "../src/lib/protocol";

const base: Entity = {
  id: "tree",
  label: "Tree",
  geometry: {
    kind: "asset",
    detail: "refined",
    assetId: "kenney.nature.tree-default",
  },
  position: [0, 0, 0],
  scale: [1, 1, 1],
  color: "#ffffff",
  stage: "ready",
};

test("batches only repeated settled static placements without selection or a presentation override", () => {
  const candidates = ["first", "second", "third"].map((id) => ({
    entity: { ...base, id },
    complete: true,
  }));
  const group = catalogStaticInstanceGroups([
    ...candidates,
    { entity: { ...base, id: "forming" }, complete: false },
    { entity: { ...base, id: "selected" }, complete: true, selected: true },
    { entity: { ...base, id: "bound" }, complete: true, bound: true },
    {
      entity: { ...base, id: "palette" },
      complete: true,
      paletteColor: "#ff00ff",
    },
    {
      complete: true,
      entity: {
        ...base,
        id: "tinted",
        geometry: {
          kind: "asset",
          detail: "refined",
          assetId: "kenney.nature.tree-default",
          tint: "#fafafa",
        },
      },
    },
    {
      complete: true,
      entity: {
        ...base,
        id: "attached",
        attachment: { parentEntityId: "parent", nodeId: "node-0" },
      },
    },
  ]);
  expect(group).toEqual([
    {
      assetId: "kenney.nature.tree-default",
      ids: ["first", "second", "third"],
    },
  ]);
  expect(catalogStaticInstanceGroups(candidates.slice(1))).toEqual([]);
});

test("accepts an orthogonal affine pose and keeps shear and mirror on ordinary meshes", () => {
  const pose = new Matrix4()
    .makeRotationFromEuler(new Euler(0.4, 1, 0.1))
    .scale(new Vector3(1, 2, 3))
    .setPosition(2, 3, -1);
  expect(supportsCatalogInstanceMatrix(pose)).toBe(true);
  expect(supportsCatalogInstanceMatrix(new Matrix4().makeScale(-1, 1, 1))).toBe(
    false,
  );
  expect(supportsCatalogInstanceMatrix(new Matrix4().makeScale(0, 1, 1))).toBe(
    false,
  );
  expect(
    supportsCatalogInstanceMatrix(new Matrix4().makeShear(0.2, 0, 0, 0, 0, 0)),
  ).toBe(false);
});
