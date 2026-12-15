import { describe, expect, it } from "vitest";
import {
  assignEntityLights,
  entityLightPoolSize,
  MAX_ENTITY_LIGHTS,
} from "@/lib/entity-light";

const lamp = (id: string, distanceSquared: number, primary = true) => ({
  id,
  distanceSquared,
  primary,
});

describe("entity light pool", () => {
  it("sizes the fixed pool by pointer tier within the schema limit", () => {
    expect(entityLightPoolSize(false)).toBe(MAX_ENTITY_LIGHTS);
    expect(entityLightPoolSize(true)).toBe(4);
  });
  it("lights the nearest lamps first and never more than the pool", () => {
    const assigned = assignEntityLights(
      [lamp("far", 400), lamp("near", 1), lamp("mid", 25), lamp("next", 9)],
      2,
    );
    expect(assigned.map(({ id }) => id)).toEqual(["near", "next"]);
  });
  it("uses one light per entity and prefers the full formation to its proxy", () => {
    const proxy = lamp("lantern", 4, false);
    const formation = lamp("lantern", 4.5, true);
    const assigned = assignEntityLights([proxy, formation, lamp("gem", 16)], 8);
    expect(assigned).toEqual([formation, lamp("gem", 16)]);
  });
  it("ignores lamps without a finite position", () => {
    expect(
      assignEntityLights([lamp("lost", Number.NaN), lamp("ok", 2)], 8),
    ).toEqual([lamp("ok", 2)]);
  });
});
