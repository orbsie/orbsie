import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  decodeAssetGeometry,
  transferableAssetGeometryBuffers,
  type AssetGeometryTransfer,
} from "../src/lib/asset-geometry-core";
import { reconstructAssetGeometry } from "../src/lib/asset-geometry-queue";
import { AssetGeometryLoader } from "../src/lib/asset-geometry";
import {
  catalogAssetMaterialSide,
  createAssetDataTexture,
  createCatalogSurface,
  shareAssetDataTexture,
} from "../src/lib/asset-texture";
import {
  assetFilePathFor,
  requireCatalogAsset,
} from "../src/lib/asset-catalog";

const root = path.resolve(__dirname, "..");
const texturedPath = path.join(
  root,
  "docs/evidence/mushroom-basic-textured-filter-corrected/prototype.glb",
);

type JsonRecord = Record<string, unknown>;
interface TestImage extends JsonRecord {
  bufferView?: number;
}
interface TestBufferView extends JsonRecord {
  byteOffset: number;
  byteLength: number;
}
interface TestPbr extends JsonRecord {
  baseColorTexture: JsonRecord;
}
interface TestMaterial extends JsonRecord {
  pbrMetallicRoughness: TestPbr;
}
interface TestPrimitive extends JsonRecord {
  material?: number;
}
interface TestMesh extends JsonRecord {
  primitives: TestPrimitive[];
}
interface TestJson extends JsonRecord {
  images: TestImage[];
  textures: JsonRecord[];
  bufferViews: TestBufferView[];
  materials: TestMaterial[];
  meshes: TestMesh[];
}

function readGlb(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let jsonBytes: Uint8Array | undefined;
  let binary = new Uint8Array(0);
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) jsonBytes = chunk;
    if (type === 0x004e4942) binary = new Uint8Array(chunk);
    offset += 8 + length;
  }
  if (!jsonBytes) throw new Error("fixture JSON chunk missing");
  return {
    json: JSON.parse(new TextDecoder().decode(jsonBytes).trim()) as TestJson,
    binary,
  };
}

function writeGlb(json: TestJson, binary: Uint8Array): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadding = (4 - (jsonBytes.byteLength % 4)) % 4;
  const binaryPadding = (4 - (binary.byteLength % 4)) % 4;
  const total =
    12 +
    8 +
    jsonBytes.byteLength +
    jsonPadding +
    8 +
    binary.byteLength +
    binaryPadding;
  const output = new Uint8Array(total);
  const view = new DataView(output.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  let offset = 12;
  view.setUint32(offset, jsonBytes.byteLength + jsonPadding, true);
  view.setUint32(offset + 4, 0x4e4f534a, true);
  output.set(jsonBytes, offset + 8);
  output.fill(
    0x20,
    offset + 8 + jsonBytes.byteLength,
    offset + 8 + jsonBytes.byteLength + jsonPadding,
  );
  offset += 8 + jsonBytes.byteLength + jsonPadding;
  view.setUint32(offset, binary.byteLength + binaryPadding, true);
  view.setUint32(offset + 4, 0x004e4942, true);
  output.set(binary, offset + 8);
  return output;
}

async function malformedGlb(
  mutate: (json: TestJson, binary: Uint8Array) => void,
): Promise<Uint8Array> {
  const source = new Uint8Array(await fs.readFile(texturedPath));
  const { json, binary } = readGlb(source);
  mutate(json, binary);
  return writeGlb(json, binary);
}

async function decodeMalformed(
  bytes: Uint8Array,
  maxGeometryBytes = 24 * 1024 * 1024,
) {
  return decodeAssetGeometry(
    bytes,
    "kenney.nature.tree-default",
    250_000,
    maxGeometryBytes,
    { verifyManifest: false, maxAssetBytes: 2 * 1024 * 1024 },
  );
}

describe("embedded catalog texture decoder contract", () => {
  it("rejects external images before GLTFLoader can request them", async () => {
    const bytes = await malformedGlb((json) => {
      json.images[0].uri = "data:image/png;base64,AAAA";
      delete json.images[0].bufferView;
    });
    await expect(decodeMalformed(bytes)).rejects.toMatchObject({
      code: "unsafe-url",
    });
  });

  it("rejects malformed and oversized embedded PNG ranges before decode", async () => {
    const badPng = await malformedGlb((json, binary) => {
      const bufferViewIndex = json.images[0].bufferView;
      if (bufferViewIndex === undefined)
        throw new Error("fixture bufferView missing");
      const imageView = json.bufferViews[bufferViewIndex];
      binary[imageView.byteOffset] = 0;
    });
    await expect(decodeMalformed(badPng)).rejects.toMatchObject({
      code: "parse-failed",
    });

    const badRange = await malformedGlb((json) => {
      json.images[0].bufferView = 999;
    });
    await expect(decodeMalformed(badRange)).rejects.toMatchObject({
      code: "parse-failed",
    });

    const oversized = await malformedGlb((json, binary) => {
      const bufferViewIndex = json.images[0].bufferView;
      if (bufferViewIndex === undefined)
        throw new Error("fixture bufferView missing");
      const imageView = json.bufferViews[bufferViewIndex];
      new DataView(
        binary.buffer,
        binary.byteOffset + imageView.byteOffset,
      ).setUint32(16, 2048, false);
    });
    await expect(decodeMalformed(oversized)).rejects.toMatchObject({
      code: "too-large",
    });

    const pixelBudget = await malformedGlb(() => {});
    await expect(
      decodeMalformed(pixelBudget, 512 * 512 * 4 - 1),
    ).rejects.toMatchObject({ code: "too-large" });
  });

  it("rejects multiple images, unsupported maps, and nested extensions explicitly", async () => {
    const multipleImages = await malformedGlb((json) => {
      json.images.push({ ...json.images[0] });
    });
    await expect(decodeMalformed(multipleImages)).rejects.toMatchObject({
      code: "parse-failed",
    });

    const unsupportedMap = await malformedGlb((json) => {
      json.materials[0].normalTexture = { index: 0 };
    });
    await expect(decodeMalformed(unsupportedMap)).rejects.toMatchObject({
      code: "parse-failed",
    });

    const nestedExtension = await malformedGlb((json) => {
      json.materials[0].pbrMetallicRoughness.baseColorTexture.extensions = {
        KHR_texture_transform: {},
      };
    });
    await expect(decodeMalformed(nestedExtension)).rejects.toMatchObject({
      code: "parse-failed",
    });

    const transparentMaterial = await malformedGlb((json) => {
      json.materials[0].alphaMode = "BLEND";
    });
    await expect(decodeMalformed(transparentMaterial)).rejects.toMatchObject({
      code: "parse-failed",
    });

    const mixedMaterialSidedness = await malformedGlb((json) => {
      json.materials.push(structuredClone(json.materials[0]));
      json.materials[0].doubleSided = true;
      json.meshes[0].primitives.push({
        ...json.meshes[0].primitives[0],
        material: 1,
      });
    });
    await expect(decodeMalformed(mixedMaterialSidedness)).rejects.toMatchObject(
      {
        code: "parse-failed",
        message: expect.stringMatching(/single-sided and double-sided/),
      },
    );
  });

  it("rejects omitted and malformed textured primitive material indices", async () => {
    const malformedMutations: Array<(json: TestJson) => void> = [
      (json) => {
        delete json.meshes[0].primitives[0].material;
      },
      (json) => {
        json.meshes[0].primitives[0].material = -1;
      },
      (json) => {
        json.meshes[0].primitives[0].material = 0.5;
      },
      (json) => {
        json.meshes[0].primitives[0].material = 999;
      },
    ];
    for (const mutate of malformedMutations) {
      const bytes = await malformedGlb(mutate);
      await expect(decodeMalformed(bytes)).rejects.toMatchObject({
        code: "parse-failed",
      });
    }
  });

  it("reconstructs and transfers typed RGBA pixels with geometry", () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const pixels = new Uint8Array(2 * 2 * 4).fill(7);
    const decoded: AssetGeometryTransfer = {
      attributes: {
        position: { array: positions, itemSize: 3, normalized: false },
      },
      box: { min: [0, 0, 0], max: [1, 1, 0] },
      sphere: { center: [0.5, 0.5, 0], radius: 1 },
      byteLength: positions.byteLength + pixels.byteLength,
      baseColorTexture: {
        pixels,
        width: 2,
        height: 2,
        colorSpace: "srgb",
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        magFilter: THREE.LinearFilter,
        minFilter: THREE.LinearMipmapLinearFilter,
        generateMipmaps: true,
        channel: 0,
      },
      userData: { sourceTransformsPreserved: true },
    };
    const prepared = reconstructAssetGeometry(decoded);
    expect(prepared.baseColorTexture?.pixels).toBe(pixels);
    expect(prepared.baseColorTexture?.width).toBe(2);
    expect(prepared.geometry.getAttribute("position").array).toBe(positions);
    expect(prepared.geometry.userData).not.toHaveProperty("baseColorTexture");
    expect(transferableAssetGeometryBuffers(decoded)).toEqual(
      expect.arrayContaining([positions.buffer, pixels.buffer]),
    );
    prepared.geometry.dispose();
  });

  it("rejects malformed transferred texture descriptors without dropping them", () => {
    const base: AssetGeometryTransfer = {
      attributes: {},
      box: { min: [0, 0, 0], max: [0, 0, 0] },
      sphere: { center: [0, 0, 0], radius: 0 },
      byteLength: 0,
      userData: {},
    };
    const validTexture = {
      pixels: new Uint8Array(16),
      width: 2,
      height: 2,
      colorSpace: "srgb",
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
      channel: 0,
    };
    for (const texture of [
      null,
      { ...validTexture, wrapT: 999 },
      { ...validTexture, magFilter: THREE.LinearMipmapLinearFilter },
      { ...validTexture, channel: 1 },
    ]) {
      expect(() =>
        reconstructAssetGeometry({
          ...base,
          baseColorTexture:
            texture as unknown as AssetGeometryTransfer["baseColorTexture"],
        }),
      ).toThrow(/base-color texture/);
    }
  });

  it("preserves PBR factors and counts every decoded map in the cache", async () => {
    const previousBitmap = Object.getOwnPropertyDescriptor(
      globalThis,
      "createImageBitmap",
    );
    const previousCanvas = Object.getOwnPropertyDescriptor(
      globalThis,
      "OffscreenCanvas",
    );
    class FakeCanvasContext {
      clearRect() {}
      drawImage() {}
      getImageData(_x: number, _y: number, width: number, height: number) {
        return { data: new Uint8ClampedArray(width * height * 4) } as ImageData;
      }
    }
    class FakeOffscreenCanvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return new FakeCanvasContext();
      }
    }
    Object.defineProperty(globalThis, "createImageBitmap", {
      configurable: true,
      value: async () => ({ width: 512, height: 512, close() {} }),
    });
    Object.defineProperty(globalThis, "OffscreenCanvas", {
      configurable: true,
      value: FakeOffscreenCanvas,
    });
    try {
      const texturedBytes = await malformedGlb((json) => {
        const image = json.images[0];
        json.images.push({ ...image }, { ...image });
        json.textures.push({ source: 1 }, { source: 2 });
        for (const material of json.materials) {
          material.doubleSided = true;
          material.normalTexture = { index: 1, scale: 0.5 };
          material.occlusionTexture = { index: 2, strength: 0.7 };
          Object.assign(material.pbrMetallicRoughness, {
            metallicRoughnessTexture: { index: 2 },
            roughnessFactor: 0.8,
            metallicFactor: 0.25,
          });
        }
      });
      const bridgePath = path.join(
        root,
        assetFilePathFor("kenney.nature.bridge-wood"),
      );
      const bridgeBytes = await fs.readFile(bridgePath);
      const loader = new AssetGeometryLoader({
        verifyManifest: false,
        maxCacheEntries: 1,
        fetchBytes: async (url) =>
          url.includes("tree_default") ? texturedBytes : bridgeBytes,
      });
      const textured = await loader.load("kenney.nature.tree-default");
      const geometryBytes = Object.values(textured.geometry.attributes).reduce(
        (total, attribute) => total + attribute.array.byteLength,
        0,
      );
      expect(textured.baseColorTexture?.pixels.byteLength).toBe(512 * 512 * 4);
      expect(textured.baseColorTexture?.colorSpace).toBe("srgb");
      expect(textured.surface).toMatchObject({
        normalTexture: { width: 512, height: 512, colorSpace: "" },
        packedTexture: { width: 512, height: 512, colorSpace: "" },
        normalScale: 0.5,
        occlusionStrength: 0.7,
        roughness: 0.8,
        metalness: 0.25,
      });
      expect(catalogAssetMaterialSide(textured.geometry.clone())).toBe(
        THREE.DoubleSide,
      );
      expect(textured.geometry.userData).not.toHaveProperty("baseColorTexture");
      expect(textured.byteLength).toBe(geometryBytes + 3 * 512 * 512 * 4);
      expect(loader.stats.bytes).toBe(textured.byteLength);
      let disposed = 0;
      textured.geometry.addEventListener("dispose", () => disposed++);
      textured.release();
      const bridge = await loader.load("kenney.nature.bridge-wood");
      expect(disposed).toBe(1);
      expect(loader.stats).toMatchObject({
        entries: 1,
        bytes: bridge.byteLength,
      });
      expect(bridge.baseColorTexture).toBeUndefined();
      expect(bridge.surface).toBeUndefined();
      expect(catalogAssetMaterialSide(bridge.geometry)).toBe(THREE.FrontSide);
      bridge.release();
      loader.dispose();
    } finally {
      if (previousBitmap)
        Object.defineProperty(globalThis, "createImageBitmap", previousBitmap);
      else Reflect.deleteProperty(globalThis, "createImageBitmap");
      if (previousCanvas)
        Object.defineProperty(globalThis, "OffscreenCanvas", previousCanvas);
      else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
    }
  });
});

describe("shared catalog texture uploads", () => {
  function transfer(seed: number) {
    return {
      pixels: new Uint8Array(4 * 4 * 4).fill(seed),
      width: 4,
      height: 4,
      colorSpace: THREE.SRGBColorSpace,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.MirroredRepeatWrapping,
      magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
      channel: 0,
    } as const;
  }

  it("gives every instance of one decoded payload the same GPU source", () => {
    const base = transfer(7);
    // Thirty placed copies of one textured asset: hook texture plus the
    // Formation's own texture object for each entity.
    const textures = Array.from({ length: 30 }, () => {
      const hook = createAssetDataTexture(base);
      return [hook, shareAssetDataTexture(hook)];
    }).flat();
    expect(new Set(textures).size).toBe(60);
    expect(new Set(textures.map(({ source }) => source)).size).toBe(1);
    const source = textures[0].source;
    // Only the first texture marks the pixels for upload.
    expect(source.version).toBe(1);
    for (const texture of textures) {
      expect(texture.version).toBeGreaterThan(0);
      expect(texture.image.data).toBe(base.pixels);
      expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(texture.wrapT).toBe(THREE.MirroredRepeatWrapping);
      expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      expect(texture.flipY).toBe(false);
      expect(texture.unpackAlignment).toBe(1);
    }
    // Disposing one owner releases only that texture object.
    let disposed = 0;
    textures[1].addEventListener("dispose", () => disposed++);
    textures[0].dispose();
    expect(disposed).toBe(0);
    expect(createAssetDataTexture(transfer(7)).source).not.toBe(source);
    for (const texture of textures) texture.dispose();
  });

  it("shares surface map sources across catalog instances", () => {
    const surface = {
      normalTexture: transfer(1),
      packedTexture: transfer(2),
      emissiveTexture: transfer(3),
      roughness: 0.6,
      metalness: 0.1,
      normalScale: 1,
    };
    const first = createCatalogSurface(surface);
    const second = createCatalogSurface(surface);
    for (const key of ["normal", "packed", "emissive"] as const) {
      expect(second[key]).not.toBe(first[key]);
      expect(second[key]!.source).toBe(first[key]!.source);
    }
  });
});
