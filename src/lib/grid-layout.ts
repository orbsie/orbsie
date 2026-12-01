import { z } from "zod";
import { assetRequestPolicySchema } from "./asset-policy";
import type { Entity, Group } from "./protocol";

export const MAX_GRID_LAYOUT_CELLS_PER_AXIS = 24;
const coordinateSchema = z.number().finite().min(-1_000_000).max(1_000_000);
const MAX_GRID_ROW_UTF16_UNITS = MAX_GRID_LAYOUT_CELLS_PER_AXIS * 2;
const printableGridGlyph = /^[\p{L}\p{N}\p{P}\p{S} ]$/u;
const glyphSchema = z.string().superRefine((key, context) => {
  if (
    key.length > 2 ||
    [...key].length !== 1 ||
    !printableGridGlyph.test(key)
  ) {
    context.addIssue({
      code: "custom",
      message: "A tile key must be one printable Unicode code point.",
      params: { diagnosticReason: "grid-invalid-glyph" },
    });
  }
});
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
    rows: z.array(z.string()).min(1).max(MAX_GRID_LAYOUT_CELLS_PER_AXIS),
    tiles: z.array(tileSchema).min(1).max(16),
    assetPolicy: assetRequestPolicySchema.optional(),
  })
  .strict()
  .superRefine((command, context) => {
    const tilesByKey = new Map<string, (typeof command.tiles)[number]>();
    command.tiles.forEach((tile, index) => {
      if (tilesByKey.has(tile.key)) {
        context.addIssue({
          code: "custom",
          path: ["tiles", index, "key"],
          message: "Tile keys must be unique.",
          params: { diagnosticReason: "grid-duplicate-tile" },
        });
      } else {
        tilesByKey.set(tile.key, tile);
      }
    });

    if (command.rows.length > MAX_GRID_LAYOUT_CELLS_PER_AXIS) return;
    let allRowsVoid = true;
    command.rows.forEach((row, rowIndex) => {
      const cells = row.length <= MAX_GRID_ROW_UTF16_UNITS ? [...row] : [];
      if (
        cells.length === 0 ||
        cells.length > MAX_GRID_LAYOUT_CELLS_PER_AXIS ||
        !cells.every((key) => printableGridGlyph.test(key))
      ) {
        context.addIssue({
          code: "custom",
          path: ["rows", rowIndex],
          message: `Grid rows must contain 1 to ${MAX_GRID_LAYOUT_CELLS_PER_AXIS} printable Unicode code points.`,
          params: { diagnosticReason: "grid-invalid-row" },
        });
        allRowsVoid = false;
        return;
      }
      cells.forEach((key, column) => {
        const defined = tilesByKey.has(key);
        if (!defined && (key === "." || key === " ")) return;
        allRowsVoid = false;
        if (!defined) {
          context.addIssue({
            code: "custom",
            path: ["rows", rowIndex, column],
            message: "Grid glyph has no tile definition.",
            params: { diagnosticReason: "grid-undefined-tile" },
          });
        }
      });
    });

    if (allRowsVoid && command.rows.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Grid content must include at least one tile.",
        params: { diagnosticReason: "grid-empty-layout" },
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

/** Merge is a rendering optimization. Keep ineligible cells independent on the wire. */
export function normalizeGridLayoutMerges(
  command: GridLayoutCommand,
): GridLayoutCommand {
  if (!command.tiles.some((tile) => tile.merge === true && !canMerge(tile)))
    return command;
  return {
    ...command,
    tiles: command.tiles.map((tile) =>
      tile.merge === true && !canMerge(tile) ? { ...tile, merge: false } : tile,
    ),
  };
}

export function buildGridLayout(command: GridLayoutCommand): {
  group: Group;
  entities: Entity[];
} {
  const layout = gridLayoutCommandSchema.parse(command);
  const tileByKey = new Map(layout.tiles.map((tile) => [tile.key, tile]));
  const rows = layout.rows.map((row) => [...row]);
  const height = rows.length;
  const visited = rows.map((row) => row.map(() => false));
  const entities: Entity[] = [];

  const addEntity = (
    tile: GridTile,
    row: number,
    column: number,
    rectangleWidth = 1,
    rectangleHeight = 1,
  ) => {
    const partHeight = tile.height;
    const footprint = tile.footprint ?? 1;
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
            rectangleWidth * footprint,
            partHeight,
            rectangleHeight * footprint,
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
    const cells = rows[row];
    const width = cells.length;
    for (let column = 0; column < width; column += 1) {
      if (visited[row][column]) continue;
      visited[row][column] = true;
      const key = cells[column];
      const tile = tileByKey.get(key);
      if (!tile) continue;
      if (!canMerge(tile)) {
        addEntity(tile, row, column);
        continue;
      }

      let rectangleWidth = 1;
      while (
        column + rectangleWidth < width &&
        !visited[row][column + rectangleWidth] &&
        cells[column + rectangleWidth] === key
      ) {
        rectangleWidth += 1;
      }

      let rectangleHeight = 1;
      while (row + rectangleHeight < height) {
        let rowMatches = true;
        for (let offset = 0; offset < rectangleWidth; offset += 1) {
          if (
            visited[row + rectangleHeight][column + offset] ||
            rows[row + rectangleHeight][column + offset] !== key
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
