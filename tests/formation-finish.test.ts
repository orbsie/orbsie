import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  attachFinish,
  createFinishAttribute,
  decodeFinishComponent,
  encodeFinishComponent,
  FINISH_ATTRIBUTE,
  FINISH_AT_KEY,
  FINISH_DEFAULT,
  FINISH_ITEM_SIZE,
  finishAttachedAt,
  readFinish,
  writeFinish,
} from "@/lib/formation-finish";

describe("formation finish contract", () => {
  it("names a normalized signed-byte vec4 attribute", () => {
    const attribute = createFinishAttribute(3);
    expect(FINISH_ATTRIBUTE).toBe("orbsieFinish");
    expect(FINISH_ITEM_SIZE).toBe(4);
    expect(attribute.itemSize).toBe(4);
    expect(attribute.normalized).toBe(true);
    expect(attribute.array).toBeInstanceOf(Int8Array);
    expect(attribute.count).toBe(3);
  });

  it("starts every vertex open with no edges, matching the absent default", () => {
    const attribute = createFinishAttribute(2);
    expect(readFinish(attribute, 0)).toEqual([...FINISH_DEFAULT]);
    expect(readFinish(attribute, 1)).toEqual([...FINISH_DEFAULT]);
  });

  it("round-trips values within one byte step and keeps the sign of concave edges", () => {
    const attribute = createFinishAttribute(1);
    writeFinish(attribute, 0, 0.45, [0, -0.5, 1]);
    const [ao, ey, ez, ew] = readFinish(attribute, 0);
    expect(Math.abs(ao - 0.45)).toBeLessThanOrEqual(1 / 127);
    expect(ey).toBe(0);
    expect(Math.abs(ez + 0.5)).toBeLessThanOrEqual(1 / 127);
    expect(ez).toBeLessThan(0);
    expect(ew).toBe(1);
  });

  it("clamps out-of-range and non-finite input", () => {
    expect(encodeFinishComponent(3)).toBe(127);
    expect(encodeFinishComponent(-3)).toBe(-127);
    expect(encodeFinishComponent(Number.NaN)).toBe(127);
    expect(decodeFinishComponent(-128)).toBe(-1);
  });

  it("stamps the attach time and reports nothing without the attribute", () => {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    expect(finishAttachedAt(geometry)).toBeUndefined();
    attachFinish(
      geometry,
      createFinishAttribute(geometry.attributes.position.count),
      1234,
    );
    expect(geometry.hasAttribute(FINISH_ATTRIBUTE)).toBe(true);
    expect(geometry.userData[FINISH_AT_KEY]).toBe(1234);
    expect(finishAttachedAt(geometry)).toBe(1234);
  });
});
