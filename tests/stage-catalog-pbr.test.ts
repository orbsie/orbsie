import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { assetManifest, type CatalogAsset } from "../src/lib/asset-catalog";
import { catalogJpegDimensions } from "../src/lib/catalog-jpeg.mjs";
import {
  inspectCatalogGlb,
  parseCatalogGlb,
} from "../scripts/lib/catalog-glb-inspection.mjs";

const root = path.resolve(__dirname, "..");
const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

async function bytesFor(asset: CatalogAsset): Promise<Buffer> {
  return fs.readFile(path.join(root, "public", asset.path.slice(1)));
}

async function makePng(color: { r: number; g: number; b: number }) {
  return sharp({
    create: { width: 32, height: 24, channels: 3, background: color },
  })
    .png()
    .toBuffer();
}

async function makeInput(aoTexture = 2, specularColorFactor = [1, 1, 1]) {
  const asset = assetManifest.assets.find(
    (item) => item.gltf.textureCount === 1,
  )!;
  const parsed = parseCatalogGlb(await bytesFor(asset));
  const document = structuredClone(parsed.json) as Record<string, any>;
  const image = document.images[0];
  const imageViewIndex = image.bufferView;
  const imageView = document.bufferViews[imageViewIndex];
  const imageStart = imageView.byteOffset ?? 0;
  const imageEnd = imageStart + imageView.byteLength;
  const sourceBinary = Buffer.from(
    parsed.binary.subarray(0, document.buffers[0].byteLength),
  );
  const externalBinary = Buffer.concat([
    sourceBinary.subarray(0, imageStart),
    sourceBinary.subarray(imageEnd),
  ]);
  document.bufferViews.splice(imageViewIndex, 1);
  for (const bufferView of document.bufferViews) {
    const offset = bufferView.byteOffset ?? 0;
    if (offset >= imageEnd)
      bufferView.byteOffset = offset - imageView.byteLength;
  }
  for (const accessor of document.accessors ?? [])
    if (accessor.bufferView > imageViewIndex) accessor.bufferView--;
  document.buffers = [
    { byteLength: externalBinary.byteLength, uri: "cross_pein_hammer.bin" },
  ];
  document.images = [
    { name: "base-color", uri: "textures/base.png" },
    { name: "normal", uri: "textures/normal.png" },
    { name: "metallic-roughness", uri: "textures/packed.png" },
  ];
  const sampler = document.textures?.[0]?.sampler;
  document.textures = [0, 1, 2].map((source) => ({ source, sampler }));
  for (const material of document.materials) {
    const pbr = material.pbrMetallicRoughness;
    pbr.baseColorTexture = { index: 0 };
    pbr.metallicRoughnessTexture = { index: 2 };
    material.normalTexture = { index: 1 };
    material.occlusionTexture = { index: aoTexture };
    material.extensions = {
      KHR_materials_specular: { specularColorFactor },
    };
  }
  document.extensionsUsed = ["KHR_materials_specular"];

  const license = Buffer.from(
    "Creative Commons Legal Code\n\nCC0 1.0 Universal\n",
    "utf8",
  );
  const archive = zipSync(
    {
      "source/model.gltf": Buffer.from(JSON.stringify(document)),
      "source/cross_pein_hammer.bin": externalBinary,
      "source/textures/base.png": await makePng({ r: 150, g: 80, b: 40 }),
      "source/textures/normal.png": await makePng({ r: 128, g: 128, b: 255 }),
      "source/textures/packed.png": await makePng({ r: 255, g: 210, b: 0 }),
      "source/LICENSE.txt": license,
    },
    { level: 9 },
  );
  const record = {
    sourceId: "pilot-realistic",
    namespace: "pilot.realistic",
    title: "PBR pilot model",
    publisher: "Example Publisher",
    authorAttribution: "Example Artist",
    sourcePageUrl: "https://example.invalid/models/pilot",
    downloadUrl: "https://example.invalid/models/pilot.zip",
    version: "1.0",
    downloadedAt: "2026-12-01",
    archiveSha256: hash(archive),
    modelRoot: "source",
    licenseEntry: "source/LICENSE.txt",
    licenseSha256: hash(license),
    storage: "gcs",
    assets: [
      {
        file: "model.gltf",
        id: "pilot-model",
        label: "Pilot model",
        summary: "A static textured model for staging tests.",
        tags: ["test", "pbr"],
        collision: "visual-only",
      },
    ],
  };
  return { archive, record };
}

async function writeInput(
  directory: string,
  input: Awaited<ReturnType<typeof makeInput>>,
  textureProfile?: "compact",
) {
  const archivePath = path.join(directory, "source.zip");
  const recordPath = path.join(directory, "record.json");
  await fs.writeFile(archivePath, input.archive);
  await fs.writeFile(
    recordPath,
    JSON.stringify({ ...input.record, textureProfile }),
  );
  return { archivePath, recordPath };
}

describe("offline PBR catalog staging", () => {
  it.each([undefined, "compact"] as const)(
    "pins source bytes and encodes the selected texture profile (%s)",
    async (textureProfile) => {
      const temporary = await fs.mkdtemp(
        path.join(os.tmpdir(), "orbsie-pbr-stage-"),
      );
      try {
        const input = await makeInput();
        const { archivePath, recordPath } = await writeInput(
          temporary,
          input,
          textureProfile,
        );
        const staged = path.join(temporary, "staged");
        execFileSync(
          process.execPath,
          [
            path.join(root, "scripts/stage-catalog-pbr.mjs"),
            recordPath,
            archivePath,
            staged,
          ],
          { cwd: root, stdio: "pipe" },
        );
        const manifest = JSON.parse(
          await fs.readFile(
            path.join(staged, "manifest-additions.json"),
            "utf8",
          ),
        );
        const asset = manifest.assets[0];
        const objectPath = path.join(
          staged,
          "objects/catalog/v1/models/sha256",
          `${asset.sha256}.glb`,
        );
        const glb = await fs.readFile(objectPath);
        const inspection = await inspectCatalogGlb(glb);
        const parsed = parseCatalogGlb(glb);

        expect(asset.gltf.textureCount).toBe(3);
        expect(inspection.gltf).toEqual(asset.gltf);
        expect(parsed.json.images).toHaveLength(3);
        const material = parsed.json.materials[0];
        const color =
          parsed.json.textures[
            material.pbrMetallicRoughness.baseColorTexture.index
          ].source;
        expect(
          parsed.json.images.map(
            (image: { mimeType: string }, index: number) => image.mimeType,
          ),
        ).toEqual(
          Array.from({ length: 3 }, (_, index) =>
            textureProfile && index === color ? "image/jpeg" : "image/png",
          ),
        );
        expect(parsed.json.extensionsUsed ?? []).toEqual([]);
        expect(parsed.json.materials[0].extensions).toBeUndefined();
        expect(asset.sourceFiles.map((source: any) => source.path)).toContain(
          "source/cross_pein_hammer.bin",
        );
        expect(asset.sourceFiles).toHaveLength(5);
        expect(asset.path).toBe(`/models/catalog/${asset.sha256}.glb`);
        expect(glb.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024);
        expect(
          await fs.readFile(
            path.join(
              staged,
              "assets/catalog/licenses/pilot-realistic-LICENSE.txt",
            ),
          ),
        ).toEqual(
          Buffer.from("Creative Commons Legal Code\n\nCC0 1.0 Universal\n"),
        );
      } finally {
        await fs.rm(temporary, { recursive: true, force: true });
      }
    },
  );

  it("rejects AO that does not share the packed metallic-roughness texture", async () => {
    const temporary = await fs.mkdtemp(
      path.join(os.tmpdir(), "orbsie-pbr-invalid-"),
    );
    try {
      const input = await makeInput(0);
      const { archivePath, recordPath } = await writeInput(temporary, input);
      const staged = path.join(temporary, "staged");
      const result = spawnSync(
        process.execPath,
        [
          path.join(root, "scripts/stage-catalog-pbr.mjs"),
          recordPath,
          archivePath,
          staged,
        ],
        { cwd: root, encoding: "utf8" },
      );
      expect(result.status).not.toBe(0);
      expect(`${result.stderr}${result.stdout}`).toMatch(
        /AO must share the packed metallic-roughness texture/,
      );
      await expect(fs.stat(staged)).rejects.toThrow();
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
  });

  it("preserves source hashes for a shared 2K trim sheet outside model directories", async () => {
    const temporary = await fs.mkdtemp(
      path.join(os.tmpdir(), "orbsie-pbr-trim-"),
    );
    try {
      const base = await makeInput();
      const original = unzipSync(base.archive);
      const textureRoot = "Pack[Standard]/maps";
      const sharedBase = await sharp({
        create: {
          width: 2048,
          height: 2048,
          channels: 3,
          background: "orange",
        },
      })
        .png()
        .toBuffer();
      const license = Buffer.from(
        "License:\r\nCC0 1.0 Universal (CC0 1.0) \r\nPublic Domain Dedication\r\nhttps://creativecommons.org/publicdomain/zero/1.0/\r\n",
      );
      const files = {
        "source/model.gltf": original["source/model.gltf"],
        "source/cross_pein_hammer.bin":
          original["source/cross_pein_hammer.bin"],
        "License.txt": license,
        [`${textureRoot}/textures/base.png`]: sharedBase,
        [`${textureRoot}/textures/normal.png`]:
          original["source/textures/normal.png"],
        [`${textureRoot}/textures/packed.png`]:
          original["source/textures/packed.png"],
      };
      const archive = zipSync(files);
      const { recordPath, archivePath } = await writeInput(
        temporary,
        {
          archive,
          record: {
            ...base.record,
            archiveSha256: hash(archive),
            licenseSha256: hash(license),
            licenseEntry: "License.txt",
            ...{ textureRoot },
          },
        },
        "compact",
      );
      const staged = path.join(temporary, "staged");
      execFileSync(
        process.execPath,
        [
          path.join(root, "scripts/stage-catalog-pbr.mjs"),
          recordPath,
          archivePath,
          staged,
        ],
        { cwd: root, stdio: "pipe" },
      );
      const manifest = JSON.parse(
        await fs.readFile(path.join(staged, "manifest-additions.json"), "utf8"),
      );
      const asset = manifest.assets[0];
      expect(asset.sourceFiles).toContainEqual({
        path: `${textureRoot}/textures/base.png`,
        sizeBytes: sharedBase.length,
        sha256: hash(sharedBase),
      });
      const bytes = await fs.readFile(
        path.join(
          staged,
          "objects/catalog/v1/models/sha256",
          `${asset.sha256}.glb`,
        ),
      );
      const { json, binary } = parseCatalogGlb(bytes);
      const view = json.bufferViews[json.images[0].bufferView];
      expect(
        catalogJpegDimensions(
          binary.subarray(view.byteOffset, view.byteOffset + view.byteLength),
        ),
      ).toEqual([512, 512]);
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
  });

  it("rejects specular extensions that would change source appearance", async () => {
    const temporary = await fs.mkdtemp(
      path.join(os.tmpdir(), "orbsie-pbr-specular-"),
    );
    try {
      const input = await makeInput(2, [2, 2, 2]);
      const { archivePath, recordPath } = await writeInput(temporary, input);
      const staged = path.join(temporary, "staged");
      const result = spawnSync(
        process.execPath,
        [
          path.join(root, "scripts/stage-catalog-pbr.mjs"),
          recordPath,
          archivePath,
          staged,
        ],
        { cwd: root, encoding: "utf8" },
      );
      expect(result.status).not.toBe(0);
      expect(`${result.stderr}${result.stdout}`).toMatch(
        /Non-default KHR_materials_specular changes appearance/,
      );
      await expect(fs.stat(staged)).rejects.toThrow();
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
  });
});

it("checks baseline JPEG frame dimensions before worker image allocation", async () => {
  const image = sharp({
    create: { width: 34, height: 19, channels: 3, background: "red" },
  });
  const baseline = await image.clone().jpeg({ progressive: false }).toBuffer();
  expect(catalogJpegDimensions(baseline)).toEqual([34, 19]);
  expect(catalogJpegDimensions(baseline.subarray(0, 10))).toBeUndefined();
  expect(
    catalogJpegDimensions(await image.jpeg({ progressive: true }).toBuffer()),
  ).toBeUndefined();
});
