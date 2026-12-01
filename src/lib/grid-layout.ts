import { z } from "zod";
import { assetRequestPolicySchema } from "./asset-policy";
import type { Entity, Group } from "./protocol";

const coordinateSchema = z.number().finite().min(-1_000_000).max(1_000_000);
// Printable ASCII keeps row offsets and tool-schema character counts aligned.
// A dot is reserved for empty space.
const glyphSchema = z
  .string()
  .length(1)
  .regex(/^[\x21-\x2d\x2f-\x7e]$/);
const layoutIdSchema = z
  .string()
  .min(1)
  .max(56)
  .regex(/^[\w-]+$/);

const tileSchema = z
  .object({
    key: glyphSchema,
    label: z.string().max(100).regex(/\S/),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    shape: z.enum(["box", "sphere", "cylinder", "cone"]),
    behavior: z.enum([
      "static",
      "solid",
      "collect",
      "portal",
      "bloom",
      "bounce",
    ]),
    height: z.number().finite().min(0.05).max(16),
    footprint: z.number().finite().min(0.1).max(1).optional(),
    elevation: z.number().finite().min(-16).max(16).optional(),
    merge: z.boolean().optional(),
  })
  .strict();

const gridLayoutCommandSchema = z
  .object({
    type: z.literal("build_grid_layout"),
    id: layoutIdSchema,
    label: z.string().max(100).regex(/\S/),
    origin: z.tuple([coordinateSchema, coordinateSchema, coordinateSchema]),
    cellSize: z.number().finite().min(0.5).max(8),
    rows: z
      .array(
        z
          .string()
          .min(1)
          .max(24)
          .regex(/^[\x21-\x7e]+$/),
      )
      .min(1)
      .max(24),
    tiles: z.array(tileSchema).min(1).max(16),
    assetPolicy: assetRequestPolicySchema.optional(),
  })
  .strict()
  .superRefine((command, context) => {
    const width = command.rows[0]?.length ?? 0;
    command.rows.forEach((row, rowIndex) => {
      if (row.length !== width) {
        context.addIssue({
          code: "custom",
          path: ["rows", rowIndex],
          message: "Grid rows must have the same width.",
        });
      }
    });

    const tilesByKey = new Map<string, (typeof command.tiles)[number]>();
    command.tiles.forEach((tile, index) => {
      if (tilesByKey.has(tile.key)) {
        context.addIssue({
          code: "custom",
          path: ["tiles", index, "key"],
          message: "Tile keys must be unique.",
        });
      } else {
        tilesByKey.set(tile.key, tile);
      }

      if (
        tile.merge === true &&
        ((tile.footprint ?? 1) !== 1 ||
          tile.shape !== "box" ||
          (tile.behavior !== "static" && tile.behavior !== "solid"))
      ) {
        context.addIssue({
          code: "custom",
          path: ["tiles", index, "merge"],
          message:
            "Merged tiles must use full-footprint boxes with static or solid behavior.",
        });
      }
    });

    command.rows.forEach((row, rowIndex) => {
      for (let column = 0; column < row.length; column += 1) {
        const key = row[column];
        if (key !== "." && !tilesByKey.has(key)) {
          context.addIssue({
            code: "custom",
            path: ["rows", rowIndex],
            message: `Grid glyph ${JSON.stringify(key)} has no tile definition.`,
          });
        }
      }
    });

    if (!command.rows.some((row) => /[^.]/.test(row))) {
      context.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Grid content must include at least one tile.",
      });
    }
  });

export function buildGridLayoutCommandSchema() {
  return gridLayoutCommandSchema;
}

type GridLayoutCommand = z.infer<typeof gridLayoutCommandSchema>;
type GridTile = GridLayoutCommand["tiles"][number];
type PrimitiveShape = GridTile["shape"];

export function gridLayoutEntityId(
  layoutId: string,
  row: number,
  column: number,
): string {
  return `${layoutId}-r${row}-c${column}`;
}

function primitivePart(
  shape: PrimitiveShape,
  width: number,
  height: number,
  depth: number,
  color: string,
) {
  const position: [number, number, number] = [0, 0, 0];
  switch (shape) {
    case "box":
      return {
        shape,
        position,
        scale: [width, height, depth] as [number, number, number],
        color,
      };
    case "sphere":
      return {
        shape,
        position,
        scale: [width / 2, height / 2, depth / 2] as [number, number, number],
        color,
      };
    case "cylinder":
    case "cone":
      return {
        shape,
        position,
        scale: [width / 2, height, depth / 2] as [number, number, number],
        color,
      };
  }
}

function canMerge(tile: GridTile): boolean {
  return (
    tile.merge === true &&
    (tile.footprint ?? 1) === 1 &&
    tile.shape === "box" &&
    (tile.behavior === "static" || tile.behavior === "solid")
  );
}

export function buildGridLayout(command: GridLayoutCommand): {
  group: Group;
  entities: Entity[];
} {
  const layout = gridLayoutCommandSchema.parse(command);
  const tileByKey = new Map(layout.tiles.map((tile) => [tile.key, tile]));
  const height = layout.rows.length;
  const width = layout.rows[0].length;
  const visited = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => false),
  );
  const entities: Entity[] = [];

  const addEntity = (
    tile: GridTile,
    row: number,
    column: number,
    rectangleWidth = 1,
    rectangleHeight = 1,
  ) => {
    const partHeight = tile.height;
    const entity: Entity = {
      id: gridLayoutEntityId(layout.id, row, column),
      label: tile.label,
      parentId: layout.id,
      position: [
        (column + (rectangleWidth - 1) / 2) * layout.cellSize,
        (tile.elevation ?? 0) + partHeight / 2,
        (row + (rectangleHeight - 1) / 2) * layout.cellSize,
      ],
      scale: [layout.cellSize, 1, layout.cellSize],
      color: tile.color,
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          primitivePart(
            tile.shape,
            rectangleWidth,
            partHeight,
            rectangleHeight,
            tile.color,
          ),
        ],
      },
      behavior: { type: tile.behavior },
      ...(layout.assetPolicy ? { assetPolicy: layout.assetPolicy } : {}),
      stage: "ready",
    };
    entities.push(entity);
  };

  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      if (visited[row][column]) continue;
      visited[row][column] = true;
      const key = layout.rows[row][column];
      if (key === ".") continue;
      const tile = tileByKey.get(key)!;
      if (!canMerge(tile)) {
        addEntity(tile, row, column);
        continue;
      }

      let rectangleWidth = 1;
      while (
        column + rectangleWidth < width &&
        !visited[row][column + rectangleWidth] &&
        layout.rows[row][column + rectangleWidth] === key
      ) {
        rectangleWidth += 1;
      }

      let rectangleHeight = 1;
      while (row + rectangleHeight < height) {
        let rowMatches = true;
        for (let offset = 0; offset < rectangleWidth; offset += 1) {
          if (
            visited[row + rectangleHeight][column + offset] ||
            layout.rows[row + rectangleHeight][column + offset] !== key
          ) {
            rowMatches = false;
            break;
          }
        }
        if (!rowMatches) break;
        rectangleHeight += 1;
      }

      for (let rowOffset = 0; rowOffset < rectangleHeight; rowOffset += 1) {
        for (
          let columnOffset = 0;
          columnOffset < rectangleWidth;
          columnOffset += 1
        ) {
          visited[row + rowOffset][column + columnOffset] = true;
        }
      }
      addEntity(tile, row, column, rectangleWidth, rectangleHeight);
    }
  }

  return {
    group: {
      id: layout.id,
      label: layout.label,
      position: layout.origin,
      scale: [1, 1, 1],
    },
    entities,
  };
}
