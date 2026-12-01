import sharp from "sharp";
import {
  inspectCatalogGlb,
  parseCatalogGlb,
} from "./catalog-glb-inspection.mjs";

const MAX_INPUT_PIXELS = 1024 * 1024;
const MAX_ATLAS_EDGE = 256;
const JSON_CHUNK_TYPE = 0x4e4f534a;
const BIN_CHUNK_TYPE = 0x004e4942;

function reject(message) {
  throw new Error(`Catalog atlas optimization rejected: ${message}`);
}

function align4(value) {
  return Math.ceil(value / 4) * 4;
}

function atlasRange(document) {
  const viewIndex = document.images[0].bufferView;
  const bufferViews = document.bufferViews;
  const imageView = bufferViews[viewIndex];
  if (imageView.byteStride !== undefined || imageView.target !== undefined)
    reject(
      "the embedded PNG bufferView cannot have geometry stride or target data.",
    );

  const start = imageView.byteOffset ?? 0;
  const length = imageView.byteLength;
  const end = start + length;

  for (let index = 0; index < bufferViews.length; index++) {
    if (index === viewIndex) continue;
    const other = bufferViews[index];
    const otherStart = other.byteOffset ?? 0;
    const otherLength = other.byteLength;
    const otherEnd = otherStart + otherLength;
    if (otherStart < end && start < otherEnd)
      reject(`the embedded PNG bufferView overlaps bufferViews[${index}].`);
  }

  for (let index = 0; index < (document.accessors ?? []).length; index++)
    if (document.accessors[index].bufferView === viewIndex)
      reject(`accessors[${index}] aliases the embedded PNG bufferView.`);

  return { imageView, start, end, length };
}

export function packCatalogGlb(document, binary) {
  const json = Buffer.from(JSON.stringify(document), "utf8");
  const jsonLength = align4(json.byteLength);
  const binaryLength = align4(binary.byteLength);
  const totalLength = 12 + 8 + jsonLength + 8 + binaryLength;
  const output = Buffer.alloc(totalLength);
  output.write("glTF", 0, "ascii");
  output.writeUInt32LE(2, 4);
  output.writeUInt32LE(totalLength, 8);
  output.writeUInt32LE(jsonLength, 12);
  output.writeUInt32LE(JSON_CHUNK_TYPE, 16);
  output.fill(0x20, 20, 20 + jsonLength);
  json.copy(output, 20);

  const binHeader = 20 + jsonLength;
  output.writeUInt32LE(binaryLength, binHeader);
  output.writeUInt32LE(BIN_CHUNK_TYPE, binHeader + 4);
  binary.copy(output, binHeader + 8);
  return output;
}

/** Downsample the single embedded PNG atlas in a reviewed static GLB. */
export async function optimizeCatalogEmbeddedAtlas(bytes) {
  const inspection = await inspectCatalogGlb(bytes);
  if (inspection.gltf.textureCount !== 1 || !inspection.gltf.embeddedTextures)
    reject("a single embedded PNG base-color atlas is required.");

  const { json: document, binary } = parseCatalogGlb(bytes);
  const { imageView, start, end, length } = atlasRange(document);
  const sourcePng = binary.subarray(start, end);
  let metadata;
  try {
    metadata = await sharp(sourcePng, {
      limitInputPixels: MAX_INPUT_PIXELS,
    }).metadata();
  } catch (error) {
    reject(`the embedded PNG could not be decoded (${error.message}).`);
  }
  if (
    metadata.format !== "png" ||
    !Number.isSafeInteger(metadata.width) ||
    !Number.isSafeInteger(metadata.height) ||
    metadata.width < 1 ||
    metadata.height < 1 ||
    metadata.width * metadata.height > MAX_INPUT_PIXELS
  )
    reject("the embedded PNG dimensions exceed the 1024×1024 input limit.");

  const optimizedPng = await sharp(sourcePng, {
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .resize(MAX_ATLAS_EDGE, MAX_ATLAS_EDGE, {
      fit: "inside",
      withoutEnlargement: true,
      kernel: sharp.kernel.nearest,
    })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();

  // Keep the splice delta four-byte aligned so every later bufferView retains
  // its component alignment. The extra zero bytes are unused storage outside
  // the PNG's own bufferView.
  const alignmentPadding = (((length - optimizedPng.byteLength) % 4) + 4) % 4;
  const replacementLength = optimizedPng.byteLength + alignmentPadding;
  const delta = replacementLength - length;
  const binaryOutput = Buffer.concat([
    binary.subarray(0, start),
    optimizedPng,
    Buffer.alloc(alignmentPadding),
    binary.subarray(end),
  ]);

  imageView.byteLength = optimizedPng.byteLength;
  for (const bufferView of document.bufferViews) {
    if (bufferView === imageView) continue;
    const offset = bufferView.byteOffset ?? 0;
    if (offset >= end && bufferView.byteOffset !== undefined)
      bufferView.byteOffset = offset + delta;
  }
  document.buffers[0].byteLength += delta;

  const output = packCatalogGlb(document, binaryOutput);
  await inspectCatalogGlb(output);
  return output;
}
