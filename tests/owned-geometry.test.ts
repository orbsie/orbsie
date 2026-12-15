import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  cloneGeometryUserData,
  cloneOwnedGeometry,
} from "../src/lib/owned-geometry";

describe("owned geometry copies", () => {
  it("documents three's shared userData on a plain clone", () => {
    const source = new THREE.BufferGeometry();
    source.userData.flag = true;
    // The reason cloneOwnedGeometry exists.
    expect(source.clone().userData).toBe(source.userData);
  });

  it("deep-copies userData so no copy writes into its source or siblings", () => {
    const source = new THREE.BufferGeometry();
    source.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3),
    );
    const spans = [{ start: 0, count: 3, surface: { id: "bark" } }];
    source.userData = {
      orbsieAssetId: "kenney.tree",
      orbsieMaterialSpans: spans,
      formationArea: 0.5,
    };

    const first = cloneOwnedGeometry(source);
    const second = cloneOwnedGeometry(source);
    expect(first).toBeInstanceOf(THREE.BufferGeometry);
    expect(first.getAttribute("position").count).toBe(3);
    expect(first.userData).toEqual(source.userData);
    expect(first.userData).not.toBe(source.userData);
    expect(first.userData.orbsieMaterialSpans).not.toBe(spans);

    first.userData.particleBridge = true;
    first.userData.formationArea = 2;
    (first.userData.orbsieMaterialSpans as typeof spans)[0].count = 99;
    expect(second.userData.particleBridge).toBeUndefined();
    expect(second.userData.formationArea).toBe(0.5);
    expect(source.userData.particleBridge).toBeUndefined();
    expect(source.userData.formationArea).toBe(0.5);
    expect(spans[0].count).toBe(3);
  });

  it("drops values structuredClone cannot copy instead of sharing them", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const callback = () => undefined;
      expect(cloneGeometryUserData({ keep: [1, 2], callback })).toEqual({
        keep: [1, 2],
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('"callback"');
    } finally {
      warn.mockRestore();
    }
  });

  it("warns in development when a class instance loses its prototype", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const copy = cloneGeometryUserData({
        bounds: new THREE.Box3(),
        spans: [{ start: 0, count: 3 }],
        ids: new Uint16Array([1, 2]),
        area: 2,
      });
      // The copy still has the data, but not the class.
      expect(copy.bounds).not.toBeInstanceOf(THREE.Box3);
      expect(copy.ids).toBeInstanceOf(Uint16Array);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('"bounds"');
    } finally {
      warn.mockRestore();
    }
  });
});
