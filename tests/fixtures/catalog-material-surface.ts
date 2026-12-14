import sharp from "sharp";
import { packCatalogSurfaceGlb } from "../../scripts/lib/catalog-surface-glb.mjs";

export async function catalogSurfaceFixture(
  options: {
    dimension?: number;
    mask?: boolean;
    emitter?: boolean;
    allOpaque?: boolean;
    checkerboard?: boolean;
  } = {},
) {
  const {
    dimension = 24,
    mask = true,
    emitter = true,
    allOpaque = false,
    checkerboard = false,
  } = options;
  const channels = mask ? 4 : 3;
  const base = Buffer.alloc(dimension * dimension * channels);
  const emission = Buffer.alloc(dimension * dimension * 3);
  for (let y = 0; y < dimension; y++)
    for (let x = 0; x < dimension; x++) {
      const offset = y * dimension + x;
      const u = (x + 0.5) / dimension;
      const v = (y + 0.5) / dimension;
      const opaque =
        allOpaque ||
        (checkerboard
          ? (x + y) % 2 === 0
          : u < 0.3 || u > 0.7 || v < 0.3 || v > 0.7);
      base.set(
        mask ? [24, 55, 21, opaque ? 255 : 0] : [24, 55, 21],
        offset * channels,
      );
      if (u <= 0.3) emission.set([245, 102, 15], offset * 3);
    }
  const png = (pixels: Buffer, channels: 3 | 4) =>
    sharp(pixels, { raw: { width: dimension, height: dimension, channels } })
      .png()
      .toBuffer();
  return packCatalogSurfaceGlb({
    position: new Float32Array([
      -1, 0, 0, 1, 0, 0, 1, 2, 0, -1, 0, 0, 1, 2, 0, -1, 2, 0,
    ]),
    uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]),
    basePng: await png(base, channels),
    emissivePng: emitter ? await png(emission, 3) : undefined,
    alphaCutoff: mask ? 0.5 : undefined,
    materialName: "Surface calibration card",
    doubleSided: true,
  });
}
