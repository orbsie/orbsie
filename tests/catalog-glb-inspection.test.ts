import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { assetManifest, type CatalogAsset } from "../src/lib/asset-catalog";
import { inspectCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";

const root = path.resolve(__dirname, "..");
const MAX_GLB_BYTES = 2 * 1024 * 1024;
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

interface GlbDocument {
  json: Record<string, any>;
  binary: Uint8Array;
}

async function bytesFor(asset: CatalogAsset): Promise<Buffer> {
  return fs.readFile(path.join(root, "public", asset.path.slice(1)));
}

function splitGlb(bytes: Uint8Array): GlbDocument {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLength;
  const json: Record<string, any> = JSON.parse(
    new TextDecoder().decode(bytes.subarray(jsonStart, jsonEnd)).trim(),
  );
  let binary = new Uint8Array(0);
  if (jsonEnd < bytes.byteLength) {
    const binLength = view.getUint32(jsonEnd, true);
    binary = bytes.slice(jsonEnd + 8, jsonEnd + 8 + binLength);
  }
  return { json, binary };
}

function joinGlb({ json, binary }: GlbDocument): Buffer {
  const encoded = Buffer.from(JSON.stringify(json), "utf8");
  const jsonLength = Math.ceil(encoded.byteLength / 4) * 4;
  const binLength = binary.byteLength
    ? Math.ceil(binary.byteLength / 4) * 4
    : 0;
  const totalLength = 12 + 8 + jsonLength + (binLength ? 8 + binLength : 0);
  const output = Buffer.alloc(totalLength);
  output.write("glTF", 0, "ascii");
  output.writeUInt32LE(2, 4);
  output.writeUInt32LE(totalLength, 8);
  output.writeUInt32LE(jsonLength, 12);
  output.writeUInt32LE(0x4e4f534a, 16);
  output.fill(0x20, 20, 20 + jsonLength);
  encoded.copy(output, 20);
  if (binLength) {
    const binHeader = 20 + jsonLength;
    output.writeUInt32LE(binLength, binHeader);
    output.writeUInt32LE(0x004e4942, binHeader + 4);
    output.set(binary, binHeader + 8);
  }
  return output;
}

async function addPbrMaps(bytes: Uint8Array): Promise<Buffer> {
  const document = splitGlb(bytes);
  const png = await sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 120, g: 140, b: 160 },
    },
  })
    .png()
    .toBuffer();
  const appendImage = () => {
    const offset = Math.ceil(document.binary.byteLength / 4) * 4;
    const padding = Buffer.alloc(offset - document.binary.byteLength);
    const index = document.json.bufferViews.length;
    document.binary = Buffer.concat([document.binary, padding, png]);
    document.json.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: png.byteLength,
    });
    return { mimeType: "image/png", bufferView: index };
  };
  document.json.images = [appendImage(), appendImage(), appendImage()];
  document.json.buffers[0].byteLength = document.binary.byteLength;
  document.json.textures = [{ source: 0 }, { source: 1 }, { source: 2 }];
  for (const material of document.json.materials) {
    const pbr = material.pbrMetallicRoughness;
    pbr.baseColorTexture = { index: 0 };
    pbr.metallicRoughnessTexture = { index: 2 };
    material.normalTexture = { index: 1 };
    material.occlusionTexture = { index: 2 };
  }
  return joinGlb(document);
}

async function mutate(
  asset: CatalogAsset,
  update: (document: GlbDocument) => void,
): Promise<Buffer> {
  const document = splitGlb(await bytesFor(asset));
  update(document);
  return joinGlb(document);
}

function closeVector(actual: readonly number[], expected: readonly number[]) {
  expect(actual).toHaveLength(3);
  actual.forEach((value, axis) => expect(value).toBeCloseTo(expected[axis], 6));
}

describe("offline catalog GLB inspection", () => {
  it("matches recorded metrics and transformed bounds for each checked-in GLB", async () => {
    for (const asset of assetManifest.assets.filter((item) => !item.storage)) {
      const result = await inspectCatalogGlb(await bytesFor(asset));
      expect(result.gltf).toEqual(asset.gltf);
      closeVector(result.bounds.min, asset.bounds.min);
      closeVector(result.bounds.max, asset.bounds.max);
      closeVector(result.bounds.size, asset.bounds.size);
      expect(result.bounds).not.toHaveProperty("origin");
    }
  });

  it("independently enforces the published two MiB file limit", async () => {
    await expect(
      inspectCatalogGlb(Buffer.alloc(MAX_GLB_BYTES + 1)),
    ).rejects.toThrow(/2 MiB|2097152/);
  });

  it("requires exact GLB 2 chunk framing", async () => {
    const source = await bytesFor(assetManifest.assets[0]);
    const wrongLength = Buffer.from(source);
    wrongLength.writeUInt32LE(wrongLength.byteLength + 4, 8);
    await expect(inspectCatalogGlb(wrongLength)).rejects.toThrow(
      /declared GLB length/,
    );

    const truncatedChunk = Buffer.from(source);
    truncatedChunk.writeUInt32LE(0xfffffff8, 12);
    await expect(inspectCatalogGlb(truncatedChunk)).rejects.toThrow(
      /chunk exceeds/,
    );

    const wrongChunkOrder = Buffer.from(source);
    wrongChunkOrder.writeUInt32LE(0x004e4942, 16);
    await expect(inspectCatalogGlb(wrongChunkOrder)).rejects.toThrow(
      /first chunk must be JSON/,
    );
  });

  it("rejects external resources, animation, skins, extensions, and non-triangle topology", async () => {
    const asset = assetManifest.assets[0];
    const cases: Array<[string, (document: GlbDocument) => void]> = [
      [
        "external buffer",
        ({ json }) => {
          json.buffers[0].uri = "https://example.invalid/mesh.bin";
        },
      ],
      [
        "data buffer",
        ({ json }) => {
          json.buffers[0].uri = "data:application/octet-stream,mesh";
        },
      ],
      [
        "animation",
        ({ json }) => {
          json.animations = [{}];
        },
      ],
      [
        "skin",
        ({ json }) => {
          json.skins = [{}];
        },
      ],
      [
        "extension",
        ({ json }) => {
          json.extensionsUsed = ["KHR_draco_mesh_compression"];
        },
      ],
      [
        "line topology",
        ({ json }) => {
          json.meshes[0].primitives[0].mode = 1;
        },
      ],
    ];
    for (const [label, update] of cases)
      await expect(
        inspectCatalogGlb(await mutate(asset, update)),
        label,
      ).rejects.toThrow();
  });

  it("bounds triangles and transformed placement before accepting a scene", async () => {
    const asset = assetManifest.assets[0];
    const tooManyTriangles = await mutate(asset, ({ json }) => {
      const primitive = json.meshes[0].primitives[0];
      json.meshes[0].primitives = Array.from({ length: 1000 }, () => ({
        ...primitive,
      }));
    });
    await expect(inspectCatalogGlb(tooManyTriangles)).rejects.toThrow(
      /65,000 triangle vertices/,
    );

    const distant = await mutate(asset, ({ json }) => {
      json.nodes[0].translation = [20_000, 0, 0];
    });
    await expect(inspectCatalogGlb(distant)).rejects.toThrow(
      /unbounded|±10,000/,
    );

    const empty = await mutate(asset, ({ json }) => {
      json.scenes[json.scene ?? 0].nodes = [];
    });
    await expect(inspectCatalogGlb(empty)).rejects.toThrow(
      /no active mesh vertices/,
    );
  });

  it("admits the single embedded PNG fixture and rejects incompatible texture forms", async () => {
    const textured = assetManifest.assets.find(
      (asset) => asset.gltf.textureCount === 1,
    )!;
    const accepted = await inspectCatalogGlb(await bytesFor(textured));
    expect(accepted.gltf.textureCount).toBe(1);
    expect(accepted.gltf.embeddedTextures).toBe(true);

    const externalImage = await mutate(textured, ({ json }) => {
      json.images[0].uri = "data:image/png;base64,AA==";
    });
    await expect(inspectCatalogGlb(externalImage)).rejects.toThrow(
      /URI images/,
    );

    const textureTransform = await mutate(textured, ({ json }) => {
      json.materials[0].pbrMetallicRoughness.baseColorTexture.extensions = {
        KHR_texture_transform: {},
      };
    });
    await expect(inspectCatalogGlb(textureTransform)).rejects.toThrow(
      /unsupported extensions/,
    );

    const normalMap = await mutate(assetManifest.assets[0], ({ json }) => {
      json.materials[0].normalTexture = { index: 0 };
    });
    await expect(inspectCatalogGlb(normalMap)).rejects.toThrow(
      /image and material texture references must be complete/,
    );
  });

  it("admits opaque PBR maps with AO shared through packed metallic-roughness", async () => {
    const textured = assetManifest.assets.find(
      (asset) => asset.gltf.textureCount === 1,
    )!;
    const result = await inspectCatalogGlb(
      await addPbrMaps(await bytesFor(textured)),
    );
    expect(result.gltf.textureCount).toBe(3);
    expect(result.gltf.embeddedTextures).toBe(true);

    const separateAo = splitGlb(await addPbrMaps(await bytesFor(textured)));
    separateAo.json.materials[0].occlusionTexture = { index: 1 };
    separateAo.json.materials[0].normalTexture = { index: 1 };
    separateAo.json.materials[0].pbrMetallicRoughness.metallicRoughnessTexture =
      {
        index: 0,
      };
    await expect(inspectCatalogGlb(joinGlb(separateAo))).rejects.toThrow(
      /occlusionTexture must share the metallic-roughness texture/,
    );

    const alphaChannel = splitGlb(await addPbrMaps(await bytesFor(textured)));
    const image = alphaChannel.json.images[0];
    const imageView = alphaChannel.json.bufferViews[image.bufferView];
    alphaChannel.binary[(imageView.byteOffset ?? 0) + 25] = 6;
    await expect(inspectCatalogGlb(joinGlb(alphaChannel))).rejects.toThrow(
      /opaque RGB pixels/,
    );
  });
});

describe("texture-free pack staging", () => {
  it.each(["color", "textured", "unlit"])(
    "validates %s source GLBs before copying publisher bytes",
    async (kind) => {
      const model = assetManifest.assets.find(
        (asset) =>
          !asset.storage &&
          asset.gltf.textureCount === (kind === "textured" ? 1 : 0),
      )!;
      const bytes =
        kind === "textured"
          ? await bytesFor(model)
          : await mutate(model, ({ json }) => {
              json.extensionsUsed = ["KHR_materials_unlit"];
              if (kind === "unlit")
                json.materials[0].extensions = { KHR_materials_unlit: {} };
            });
      const license = Buffer.from("Creative Commons Zero (CC0)\n");
      const modelPath = "models/color.glb";
      const archive = zipSync({ [modelPath]: bytes, "License.txt": license });
      const directory = await fs.mkdtemp(
        path.join(os.tmpdir(), "orbsie-color-stage-"),
      );
      try {
        const recordPath = path.join(directory, "record.json");
        const archivePath = path.join(directory, "source.zip");
        const staged = path.join(directory, "staged");
        await fs.writeFile(archivePath, archive);
        await fs.writeFile(
          recordPath,
          JSON.stringify({
            sourceId: "color-test",
            namespace: "test.color",
            title: "Color test",
            publisher: "Test",
            authorAttribution: "Test",
            sourcePageUrl: "https://example.invalid/models",
            downloadUrl: "https://example.invalid/source.zip",
            version: "1.0",
            downloadedAt: "2026-12-01",
            archiveSha256: hash(archive),
            modelRoot: "models",
            licenseEntry: "License.txt",
            licenseSha256: hash(license),
            storage: "gcs",
            format: "color-glb",
            assets: [
              {
                file: "color.glb",
                id: "color",
                label: "Color",
                summary: "A test model.",
                tags: ["test", "color"],
                collision: "none",
              },
            ],
          }),
        );
        const result = spawnSync(
          process.execPath,
          ["scripts/stage-catalog-pack.mjs", recordPath, archivePath, staged],
          { cwd: root, encoding: "utf8" },
        );
        if (kind !== "color") {
          expect(result.status).toBe(1);
          expect(result.stderr).toContain(
            kind === "textured"
              ? "Texture-free GLB expected"
              : "uses unsupported extensions",
          );
          await expect(fs.stat(staged)).rejects.toMatchObject({
            code: "ENOENT",
          });
          return;
        }
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        const manifest = JSON.parse(
          await fs.readFile(
            path.join(staged, "manifest-additions.json"),
            "utf8",
          ),
        );
        expect(manifest.assets[0]).toMatchObject({
          sha256: hash(bytes),
          sourceFiles: [{ path: modelPath, sha256: hash(bytes) }],
          gltf: { textureCount: 0 },
        });
        expect(
          await fs.readFile(
            path.join(
              staged,
              "objects/catalog/v1/models/sha256",
              `${hash(bytes)}.glb`,
            ),
          ),
        ).toEqual(bytes);
      } finally {
        await fs.rm(directory, { recursive: true, force: true });
      }
    },
  );
});
