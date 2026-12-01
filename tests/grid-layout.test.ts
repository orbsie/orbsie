import { describe, expect, it } from "vitest";
import {
  buildGridLayout,
  buildGridLayoutCommandSchema,
  gridLayoutEntityId,
} from "../src/lib/grid-layout";
import { entitySchema, groupSchema } from "../src/lib/protocol";

const tile = {
  key: "A",
  label: "Stone tile",
  color: "#8a96a8",
  shape: "box" as const,
  behavior: "solid" as const,
  height: 2,
  merge: true,
};

function command(rows: string[] = ["A"] as string[]) {
  return {
    type: "build_grid_layout" as const,
    id: "floor",
    label: "Stone floor",
    origin: [10, 3, -4] as [number, number, number],
    cellSize: 2,
    rows,
    tiles: [tile],
  };
}

describe("grid layout authoring", () => {
  it("keeps extent, cell centers, holes, and merge order deterministic", () => {
    const input = command(["A.A", "AAA", "A.A"]);
    const first = buildGridLayout(input);
    const second = buildGridLayout(input);

    expect(first).toEqual(second);
    expect(first.group).toEqual({
      id: "floor",
      label: "Stone floor",
      position: [10, 3, -4],
      scale: [1, 1, 1],
    });
    expect(first.entities).toHaveLength(3);
    expect(first.entities.map((entity) => entity.id)).toEqual([
      "floor-r0-c0",
      "floor-r0-c2",
      "floor-r1-c1",
    ]);
    expect(first.entities.map((entity) => entity.position)).toEqual([
      [0, 1, 2],
      [4, 1, 2],
      [2, 1, 2],
    ]);
    expect(first.entities.map((entity) => entity.geometry?.kind)).toEqual([
      "custom",
      "custom",
      "custom",
    ]);
    expect(
      first.entities.map((entity) => {
        const part =
          entity.geometry?.kind === "custom"
            ? entity.geometry.parts?.[0]
            : undefined;
        return part && "scale" in part ? part.scale : undefined;
      }),
    ).toEqual([
      [1, 2, 3],
      [1, 2, 3],
      [1, 2, 1],
    ]);
  });

  it("emits targetable entities with tile IDs, colors, shapes, and behaviors", () => {
    const input = {
      ...command(["ABCD"]),
      origin: [1, 2, 3] as [number, number, number],
      cellSize: 2,
      tiles: [
        { ...tile, key: "A", color: "#112233", height: 1, merge: false },
        {
          ...tile,
          key: "B",
          label: "Orb",
          color: "#223344",
          shape: "sphere" as const,
          behavior: "collect" as const,
          height: 4,
          elevation: -1,
          merge: false,
        },
        {
          ...tile,
          key: "C",
          color: "#334455",
          shape: "cylinder" as const,
          behavior: "portal" as const,
          height: 3,
          merge: false,
        },
        {
          ...tile,
          key: "D",
          color: "#445566",
          shape: "cone" as const,
          behavior: "bounce" as const,
          height: 2,
          merge: false,
        },
      ],
      assetPolicy: "new-only" as const,
    };
    const { entities } = buildGridLayout(input);

    expect(entities.map((entity) => entity.id)).toEqual([
      "floor-r0-c0",
      "floor-r0-c1",
      "floor-r0-c2",
      "floor-r0-c3",
    ]);
    expect(entities.map((entity) => entity.position)).toEqual([
      [0, 0.5, 0],
      [2, 1, 0],
      [4, 1.5, 0],
      [6, 1, 0],
    ]);
    expect(entities.map((entity) => entity.color)).toEqual([
      "#112233",
      "#223344",
      "#334455",
      "#445566",
    ]);
    expect(entities.map((entity) => entity.behavior?.type)).toEqual([
      "solid",
      "collect",
      "portal",
      "bounce",
    ]);
    expect(entities.map((entity) => entity.assetPolicy)).toEqual([
      "new-only",
      "new-only",
      "new-only",
      "new-only",
    ]);
    expect(
      entities.map((entity) => {
        const part =
          entity.geometry?.kind === "custom"
            ? entity.geometry.parts?.[0]
            : undefined;
        return part && "scale" in part ? [part.shape, part.scale] : null;
      }),
    ).toEqual([
      ["box", [1, 1, 1]],
      ["sphere", [0.5, 2, 0.5]],
      ["cylinder", [0.5, 3, 0.5]],
      ["cone", [0.5, 2, 0.5]],
    ]);
  });

  it("uses predictable zero-based IDs", () => {
    expect(gridLayoutEntityId("map", 0, 0)).toBe("map-r0-c0");
    expect(gridLayoutEntityId("map", 23, 19)).toBe("map-r23-c19");
  });

  it("uses printable symbols for tiles while keeping dots empty", () => {
    const entries = [
      { ...tile, key: "~" },
      { ...tile, key: "=" },
      { ...tile, key: "*" },
    ];
    const input = {
      ...command(["~.=*"]),
      tiles: entries,
      assetPolicy: "catalog-allowed" as const,
    };
    const { entities } = buildGridLayout(input);
    const ids = entities.map(({ id }) => id);
    expect(ids).toEqual(["floor-r0-c0", "floor-r0-c2", "floor-r0-c3"]);
    expect(
      entities.every(({ assetPolicy }) => assetPolicy === "catalog-allowed"),
    ).toBe(true);
    const schema = buildGridLayoutCommandSchema();
    for (const key of [".", " ", "\n", "AB"]) {
      const parsed = schema.safeParse({
        ...input,
        tiles: [...entries, { ...tile, key }],
      });
      expect(parsed.error?.issues).toContainEqual(
        expect.objectContaining({ path: ["tiles", 3, "key"] }),
      );
    }
  });

  it("supports the full 24-by-24 extent within protocol vector bounds", () => {
    const { entities } = buildGridLayout(
      command(Array.from({ length: 24 }, () => "A".repeat(24))),
    );

    expect(entities).toHaveLength(1);
    expect(entities[0].id).toBe("floor-r0-c0");
    expect(entities[0].position).toEqual([23, 1, 23]);
    const part =
      entities[0].geometry?.kind === "custom"
        ? entities[0].geometry.parts?.[0]
        : undefined;
    expect(part && "scale" in part ? part.scale : undefined).toEqual([
      24, 2, 24,
    ]);
  });

  it("rejects malformed bounds, glyphs, and incompatible merges", () => {
    const schema = buildGridLayoutCommandSchema();
    const valid = command(["AA"]);

    expect(schema.safeParse({ ...valid, id: "x".repeat(57) }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...valid, cellSize: 8.01 }).success).toBe(false);
    expect(schema.safeParse({ ...valid, rows: ["A", "AA"] }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...valid, rows: ["AZ"] }).success).toBe(false);
    expect(schema.safeParse({ ...valid, rows: [".."] }).success).toBe(false);
    expect(
      schema.safeParse({
        ...valid,
        tiles: [tile, { ...tile, label: "Duplicate" }],
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...valid,
        tiles: [{ ...tile, shape: "sphere" }],
      }).success,
    ).toBe(false);
    expect(schema.safeParse({ ...valid, extra: true }).success).toBe(false);
  });

  it("produces groups and ready entities accepted by the scene protocol", () => {
    const output = buildGridLayout({
      ...command(["A.", ".A"]),
      tiles: [{ ...tile, footprint: 0.5, elevation: -0.25, merge: false }],
    });

    expect(groupSchema.safeParse(output.group).success).toBe(true);
    expect(output.entities).toHaveLength(2);
    for (const entity of output.entities) {
      expect(entity.parentId).toBe(output.group.id);
      expect(entity.stage).toBe("ready");
      expect(entity.geometry).toMatchObject({
        kind: "custom",
        detail: "refined",
      });
      expect(entitySchema.safeParse(entity).success).toBe(true);
    }
  });
});
