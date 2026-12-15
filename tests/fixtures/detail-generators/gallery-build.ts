// Builds the detail generator gallery world: every registered generator at
// three seeds and two sizes, baked exactly as the editor bakes them. Used by
// scripts/build-generator-gallery.mjs; the output is a fixture directory of
// project.json plus models/<sha256>.glb that the detail bench can load.
import { createHash } from "node:crypto";
import Module from "manifold-3d";
import { BROWSER_MANIFOLD_KERNEL_VERSION } from "../../../src/lib/browser-modeling";
import { expandDetailCommand } from "../../../src/lib/detail-generators/expand";
import { detailGenerators } from "../../../src/lib/detail-generators/registry";
import { generatedModelMetadataSchema } from "../../../src/lib/generated-models";
import { projectSchema, type Project } from "../../../src/lib/protocol";
import { bakeDetailRecipe } from "./bake";
import {
  HERO_VIEW,
  contactSheet,
  encodePng,
  rasterize,
  readGlbPrimitives,
} from "./raster";

export const GALLERY_SEEDS = [11, 222, 733] as const;
/** Fixed so the gallery is reproducible byte for byte. */
const CREATED_AT = "2026-12-15T00:00:00.000Z";

export type GalleryEntry = {
  id: string;
  generator: string;
  style: string;
  seed: number;
  size: [number, number, number];
  triangles: number;
  glbBytes: number;
  milliseconds: number;
  sha256: string;
};

export type Gallery = {
  project: Project;
  models: Map<string, Uint8Array>;
  entries: GalleryEntry[];
  sheet?: Uint8Array;
};

/** The second gallery size: narrower and a little shorter than the default. */
function alternateSize(size: readonly number[]): [number, number, number] {
  return [
    Number((size[0] * 0.55).toFixed(3)),
    Number((size[1] * 0.8).toFixed(3)),
    Number((size[2] * 0.55).toFixed(3)),
  ];
}

export async function buildGeneratorGallery(
  options: { renders?: boolean } = {},
): Promise<Gallery> {
  const manifold = await Module();
  manifold.setup();
  const models = new Map<string, Uint8Array>();
  const entries: GalleryEntry[] = [];
  const entities: unknown[] = [];
  const images = [];
  let row = 0;
  for (const generator of detailGenerators) {
    let column = 0;
    const spacing = Math.max(...generator.defaultSize) * 1.4;
    for (const [sizeIndex, size] of [
      [...generator.defaultSize] as [number, number, number],
      alternateSize(generator.defaultSize),
    ].entries())
      for (const [seedIndex, seed] of GALLERY_SEEDS.entries()) {
        const style =
          generator.styles[
            (seedIndex + sizeIndex * 3) % generator.styles.length
          ];
        const id = `${generator.id}-${style}-${seed}-${sizeIndex ? "narrow" : "default"}`;
        const [command] = expandDetailCommand(
          {
            type: "set_geometry",
            id,
            geometry: {
              kind: "detail",
              generator: generator.id,
              seed,
              size,
              params: { style },
            },
          },
          { surfaceSlotEditing: false },
        );
        if (
          command.type !== "set_geometry" ||
          command.geometry.kind !== "generated" ||
          !("backend" in command.geometry.job) ||
          command.geometry.job.backend !== "browser-manifold"
        )
          throw Error("A generator did not expand to a recipe.");
        const recipe = command.geometry.job.recipe;
        const color =
          recipe.nodes.find((node) => node.kind === "material")?.color ??
          "#808080";
        const baked = bakeDetailRecipe(manifold, recipe, color);
        const sha256 = createHash("sha256").update(baked.glb).digest("hex");
        models.set(sha256, baked.glb);
        const model = generatedModelMetadataSchema.parse({
          version: 1,
          sha256,
          bytes: baked.glb.byteLength,
          bounds: baked.bounds,
          createdAt: CREATED_AT,
          source: "browser-manifold",
          kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
        });
        entities.push({
          id,
          label: `${style} ${generator.id} (seed ${seed})`,
          position: [column * spacing, 0, row * 8],
          scale: [1, 1, 1],
          color,
          stage: "ready",
          geometry: { ...command.geometry, model },
        });
        entries.push({
          id,
          generator: generator.id,
          style,
          seed,
          size,
          triangles: baked.triangles,
          glbBytes: baked.glb.byteLength,
          milliseconds: baked.milliseconds,
          sha256,
        });
        if (options.renders)
          images.push(
            rasterize(readGlbPrimitives(baked.glb), {
              width: 200,
              height: 200,
              view: HERO_VIEW,
              mode: "shaded",
              background: [236, 240, 245],
            }),
          );
        column += 1;
      }
    row += 1;
  }
  const project = projectSchema.parse({
    version: 1,
    id: "detail-generator-gallery",
    title: "Detail generator gallery",
    seed: 42,
    revision: 1,
    entities,
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  });
  const sheet = images.length
    ? (() => {
        const image = contactSheet(images, 6);
        return encodePng(image.width, image.height, image.pixels);
      })()
    : undefined;
  return { project, models, entries, sheet };
}
