import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { assetManifest, type CatalogAsset } from "../src/lib/asset-catalog";
import { inspectCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";
import {
  embedCatalogGlbAtlas,
  optimizeCatalogEmbeddedAtlas,
} from "../scripts/lib/catalog-glb-atlas.mjs";

interface GlbDocument {
  json: Record<string, any>;
  binary: Buffer;
}

const root = path.resolve(__dirname, "..");

async function bytesFor(asset: CatalogAsset): Promise<Buffer> {
  return fs.readFile(path.join(root, "public", asset.path.slice(1)));
}

function splitGlb(bytes: Uint8Array): GlbDocument {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLength;
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(jsonStart, jsonEnd)).trim(),
  );
  const binaryLength = view.getUint32(jsonEnd, true);
  return {
    json,
    binary: Buffer.from(
      bytes.subarray(jsonEnd + 8, jsonEnd + 8 + binaryLength),
    ),
  };
}

function joinGlb({ json, binary }: GlbDocument): Buffer {
  const encoded = Buffer.from(JSON.stringify(json), "utf8");
  const jsonLength = Math.ceil(encoded.byteLength / 4) * 4;
  const binLength = Math.ceil(binary.byteLength / 4) * 4;
  const totalLength = 12 + 8 + jsonLength + 8 + binLength;
  const output = Buffer.alloc(totalLength);
  output.write("glTF", 0, "ascii");
  output.writeUInt32LE(2, 4);
  output.writeUInt32LE(totalLength, 8);
  output.writeUInt32LE(jsonLength, 12);
  output.writeUInt32LE(0x4e4f534a, 16);
  output.fill(0x20, 20, 20 + jsonLength);
  encoded.copy(output, 20);
  const binHeader = 20 + jsonLength;
  output.writeUInt32LE(binLength, binHeader);
  output.writeUInt32LE(0x004e4942, binHeader + 4);
  binary.copy(output, binHeader + 8);
  return output;
}

function moveAtlasIntoMiddle(bytes: Uint8Array): Buffer {
  const source = splitGlb(bytes);
  const { json, binary } = source;
  const imageViewIndex = json.images[0].bufferView;
  const imageView = json.bufferViews[imageViewIndex];
  const imageStart = imageView.byteOffset ?? 0;
  const imageEnd = imageStart + imageView.byteLength;
  const atlas = binary.subarray(imageStart, imageEnd);
  const geometryViewIndex = json.bufferViews.findIndex(
    (bufferView: Record<string, any>, index: number) =>
      index !== imageViewIndex &&
      [34962, 34963].includes(bufferView.target) &&
      (bufferView.byteOffset ?? 0) + bufferView.byteLength < imageStart,
  );
  if (geometryViewIndex < 0)
    throw new Error("The textured fixture has no geometry before its atlas.");

  const insertOffset =
    (json.bufferViews[geometryViewIndex].byteOffset ?? 0) +
    json.bufferViews[geometryViewIndex].byteLength;
  const base = Buffer.concat([
    binary.subarray(0, imageStart),
    binary.subarray(imageEnd),
  ]);
  const padding = (4 - (atlas.byteLength % 4)) % 4;
  const atlasStorage = Buffer.concat([atlas, Buffer.alloc(padding)]);
  const baseInsertOffset =
    insertOffset - (insertOffset >= imageEnd ? imageView.byteLength : 0);
  const moved = Buffer.concat([
    base.subarray(0, baseInsertOffset),
    atlasStorage,
    base.subarray(baseInsertOffset),
  ]);

  for (let index = 0; index < json.bufferViews.length; index++) {
    const bufferView = json.bufferViews[index];
    if (index === imageViewIndex) continue;
    let offset = bufferView.byteOffset ?? 0;
    if (offset >= imageEnd) offset -= imageView.byteLength;
    if (offset >= baseInsertOffset) offset += atlasStorage.byteLength;
    if (bufferView.byteOffset !== undefined || offset !== 0)
      bufferView.byteOffset = offset;
  }
  imageView.byteOffset = baseInsertOffset;
  imageView.byteLength = atlas.byteLength;
  json.buffers[0].byteLength += atlasStorage.byteLength - imageView.byteLength;
  return joinGlb({ json, binary: moved });
}

describe("catalog embedded atlas optimization", () => {
  it("embeds a reviewed external atlas and removes only a redundant texture transform", async () => {
    const textured = assetManifest.assets.find(
      (asset) => asset.gltf.textureCount === 1,
    )!;
    const input = splitGlb(await bytesFor(textured));
    const imageIndex = input.json.images[0].bufferView;
    const imageView = input.json.bufferViews.pop();
    expect(imageIndex).toBe(input.json.bufferViews.length);
    const imageOffset = imageView.byteOffset;
    const atlas = input.binary.subarray(
      imageOffset,
      imageOffset + imageView.byteLength,
    );
    input.binary = input.binary.subarray(0, imageOffset);
    input.json.buffers[0].byteLength = input.binary.length;
    const atlasUri = "Textures/colormap.png";
    input.json.images = [{ uri: atlasUri }];
    const texture = input.json.materials.find(
      ({ pbrMetallicRoughness }: Record<string, any>) =>
        pbrMetallicRoughness?.baseColorTexture,
    ).pbrMetallicRoughness.baseColorTexture;
    input.json.extensionsUsed = ["KHR_texture_transform"];
    texture.extensions = { KHR_texture_transform: { texCoord: 0 } };

    const output = embedCatalogGlbAtlas(joinGlb(input), atlas, atlasUri);
    const result = splitGlb(output);
    expect(result.binary.subarray(0, imageOffset)).toEqual(input.binary);
    expect(result.json.accessors).toEqual(input.json.accessors);
    expect(result.json.nodes).toEqual(input.json.nodes);
    expect(await inspectCatalogGlb(output)).toMatchObject({
      gltf: textured.gltf,
      bounds: { min: textured.bounds.min, max: textured.bounds.max },
    });

    texture.extensions.KHR_texture_transform.rotation = 1;
    expect(() => embedCatalogGlbAtlas(joinGlb(input), atlas, atlasUri)).toThrow(
      /non-default texture transform/,
    );
    delete texture.extensions.KHR_texture_transform.rotation;
    expect(() =>
      embedCatalogGlbAtlas(joinGlb(input), atlas, "other.png"),
    ).toThrow(/approved PNG image/);
  });

  it("resizes a mid-BIN PNG and preserves the surrounding scene and mesh data", async () => {
    const textured = assetManifest.assets.find(
      (asset) => asset.gltf.textureCount === 1,
    )!;
    const input = moveAtlasIntoMiddle(await bytesFor(textured));
    const inputParts = splitGlb(input);
    const inputImageViewIndex = inputParts.json.images[0].bufferView;
    const inputImageView = inputParts.json.bufferViews[inputImageViewIndex];
    const inputImageStart = inputImageView.byteOffset ?? 0;
    const inputImageEnd = inputImageStart + inputImageView.byteLength;
    expect(inputImageEnd).toBeLessThan(inputParts.binary.byteLength);

    const optimized = await optimizeCatalogEmbeddedAtlas(input);
    const outputParts = splitGlb(optimized);
    const outputImageView = outputParts.json.bufferViews[inputImageViewIndex];
    const outputImageStart = outputImageView.byteOffset ?? 0;
    const outputImageEnd = outputImageStart + outputImageView.byteLength;
    const inputBufferLength = inputParts.json.buffers[0].byteLength;
    const outputBufferLength = outputParts.json.buffers[0].byteLength;
    const delta = outputBufferLength - inputBufferLength;
    const insertedPadding =
      inputImageView.byteLength + delta - outputImageView.byteLength;

    expect(outputImageStart).toBe(inputImageStart);
    expect(outputParts.binary.subarray(0, outputImageStart)).toEqual(
      inputParts.binary.subarray(0, inputImageStart),
    );
    expect(
      outputParts.binary.subarray(outputImageEnd + insertedPadding),
    ).toEqual(inputParts.binary.subarray(inputImageEnd));
    expect(
      outputParts.binary.subarray(
        outputImageEnd,
        outputImageEnd + insertedPadding,
      ),
    ).toEqual(Buffer.alloc(insertedPadding));

    const expectedJson = structuredClone(inputParts.json);
    expectedJson.buffers[0].byteLength = outputBufferLength;
    for (let index = 0; index < expectedJson.bufferViews.length; index++) {
      const bufferView = expectedJson.bufferViews[index];
      if (index === inputImageViewIndex) {
        bufferView.byteLength = outputImageView.byteLength;
      } else if ((bufferView.byteOffset ?? 0) >= inputImageEnd) {
        if (bufferView.byteOffset !== undefined) bufferView.byteOffset += delta;
      }
    }
    expect(outputParts.json).toEqual(expectedJson);

    const outputMetadata = await sharp(
      outputParts.binary.subarray(outputImageStart, outputImageEnd),
    ).metadata();
    expect(outputMetadata.format).toBe("png");
    expect(outputMetadata.width).toBeLessThanOrEqual(256);
    expect(outputMetadata.height).toBeLessThanOrEqual(256);
    expect(await inspectCatalogGlb(optimized)).toMatchObject({
      gltf: textured.gltf,
      bounds: {
        min: textured.bounds.min,
        max: textured.bounds.max,
        size: textured.bounds.size,
      },
    });
  });

  it("rejects untextured and overlapping image-view inputs", async () => {
    const untextured = assetManifest.assets.find(
      (asset) => asset.gltf.textureCount === 0,
    )!;
    await expect(
      optimizeCatalogEmbeddedAtlas(await bytesFor(untextured)),
    ).rejects.toThrow(/embedded PNG base-color atlas/);

    const textured = assetManifest.assets.find(
      (asset) => asset.gltf.textureCount === 1,
    )!;
    const overlapping = splitGlb(moveAtlasIntoMiddle(await bytesFor(textured)));
    const imageView =
      overlapping.json.bufferViews[overlapping.json.images[0].bufferView];
    overlapping.json.bufferViews.push({
      buffer: 0,
      byteOffset: imageView.byteOffset,
      byteLength: 4,
    });
    await expect(
      optimizeCatalogEmbeddedAtlas(joinGlb(overlapping)),
    ).rejects.toThrow(/overlaps bufferViews/);
  });
});
