import { describe, expect, it } from "vitest";
import {
  createObjectFinderRows,
  filterObjectFinderRows,
} from "@/lib/object-finder";
import type { Entity, Group } from "@/lib/protocol";
import { MAX_SCENE_GROUP_DEPTH } from "@/lib/scene-transform";

const group = (id: string, label: string, parentId?: string): Group => ({
  id,
  label,
  parentId,
  position: [0, 0, 0],
  scale: [1, 1, 1],
});
const entity = (id: string, label: string, parentId?: string): Entity => ({
  ...group(id, label, parentId),
  color: "#83a66d",
  stage: "ready",
});

describe("object finder", () => {
  const groups = [
    group("garden-west", "Garden"),
    group("terrace-n01", "North Terrace", "garden-west"),
    group("courtyard-east", "Courtyard"),
    group("terrace-s02", "South Terrace", "courtyard-east"),
  ];
  const entities = [
    entity("Ridge-Gate-01", "Stone Gate", "terrace-n01"),
    entity("Ridge-Gate-02", "Stone Gate", "terrace-s02"),
    entity("Beacon-003", "Hill Beacon"),
  ];
  const rows = createObjectFinderRows(entities, groups);
  const search = (query: string) =>
    filterObjectFinderRows(rows, query).map(({ entity }) => entity.id);

  it("filters incrementally across nested group names, IDs, and the leaf", () => {
    expect(search("terrace sto")).toEqual(["Ridge-Gate-01", "Ridge-Gate-02"]);
    expect(search("gArDeN\tNOR  StO GaTe")).toEqual(["Ridge-Gate-01"]);
    expect(search("Garden › North Terrace Stone Gate")).toEqual([
      "Ridge-Gate-01",
    ]);
    expect(search("›")).toEqual([]);
    expect(search("TERRACE-S02 gate-02 courtyard-east Sto")).toEqual([
      "Ridge-Gate-02",
    ]);
    expect(search("garden south gate")).toEqual([]);
    expect(search("COURTYARD")).toEqual(["Ridge-Gate-02"]);
    expect(rows[0].groupPath?.names).toEqual(["Garden", "North Terrace"]);
    expect(rows[1].groupPath?.names).toEqual(["Courtyard", "South Terrace"]);
  });

  it("preserves label and ID search, source order, and exact entity identity", () => {
    expect(search("  sToNe gAtE  ")).toEqual([
      "Ridge-Gate-01",
      "Ridge-Gate-02",
    ]);
    expect(search("gATE-02")).toEqual(["Ridge-Gate-02"]);
    expect(search("hiLL bEac")).toEqual(["Beacon-003"]);
    expect(search("003")).toEqual(["Beacon-003"]);
    expect(rows[2].groupPath).toBeUndefined();
    expect(filterObjectFinderRows(rows, " \t ")).toBe(rows);
    expect(filterObjectFinderRows(rows, "courtyard")[0].entity).toBe(
      entities[1],
    );
  });

  it("keeps known groups when parents are missing or cyclical", () => {
    const malformed = createObjectFinderRows(
      [
        entity("ungrouped", "Missing parent", "missing"),
        entity("orphan", "Orphan object", "orphan-group"),
        entity("cycle", "Cycle object", "cycle-a"),
        entity("self", "Self-linked object", "self-link"),
      ],
      [
        group("orphan-group", "Orphan", "missing"),
        group("cycle-a", "First", "cycle-b"),
        group("cycle-b", "Second", "cycle-a"),
        group("self-link", " ", "self-link"),
      ],
    );
    expect(malformed.map(({ groupPath }) => groupPath?.names)).toEqual([
      undefined,
      ["Orphan"],
      ["Second", "First"],
      ["self-link"],
    ]);
    expect(filterObjectFinderRows(malformed, "missing")).toEqual([
      malformed[0],
    ]);
    expect(filterObjectFinderRows(malformed, "second cycle")).toEqual([
      malformed[2],
    ]);
  });

  it("bounds the walk by the supported group depth and reuses shared paths", () => {
    const deepGroups = Array.from(
      { length: MAX_SCENE_GROUP_DEPTH + 1 },
      (_, i) =>
        group(`group-${i}`, `Level ${i}`, i > 0 ? `group-${i - 1}` : undefined),
    );
    const parentId = `group-${MAX_SCENE_GROUP_DEPTH}`;
    const deep = createObjectFinderRows(
      [
        entity("first", "First", parentId),
        entity("second", "Second", parentId),
      ],
      deepGroups,
    );
    expect(deep[0].groupPath?.names).toEqual(
      deepGroups.slice(1).map(({ label }) => label),
    );
    expect(deep[0].groupPath).toBe(deep[1].groupPath);
  });
});
