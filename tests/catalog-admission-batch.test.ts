import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  retainCatalogAnimationClips,
  scaleCatalogAnimationRig,
} from "../scripts/lib/catalog-animation-derivative.mjs";
import { catalogShapeFingerprint } from "../scripts/lib/catalog-shape-fingerprint.mjs";
import { packCatalogGlb } from "../scripts/lib/catalog-glb-atlas.mjs";
import { parseCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";

const repo = resolve(__dirname, "..");
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const writeJson = (path: string, data: unknown) =>
  writeFile(path, JSON.stringify(data));

function modelFixture({ scale = 1, translate = 0, reversed = false } = {}) {
  const corners = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ];
  const indices = reversed ? [0, 1, 3, 1, 2, 3] : [0, 1, 2, 0, 2, 3];
  const positions = indices.flatMap((i) =>
    corners[i].map((coordinate) => coordinate * scale + translate),
  );
  const binary = Buffer.alloc(72);
  positions.forEach((coordinate, index) =>
    binary.writeFloatLE(coordinate, index * 4),
  );
  return packCatalogGlb(
    {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      buffers: [{ byteLength: binary.length }],
      bufferViews: [{ buffer: 0, byteLength: binary.length }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          type: "VEC3",
          count: 6,
          min: [translate, translate, translate],
          max: [scale + translate, scale + translate, translate],
        },
      ],
    },
    binary,
  );
}

function run(script: string, ...args: string[]) {
  return spawnSync(process.execPath, [`scripts/${script}.mjs`, ...args], {
    cwd: repo,
    encoding: "utf8",
  });
}

describe("catalog batch admission", () => {
  it("matches translated and scaled geometry with a different triangle split", () => {
    const first = catalogShapeFingerprint(modelFixture());
    const second = catalogShapeFingerprint(
      modelFixture({
        scale: 0.9,
        translate: 5,
        reversed: true,
      }),
    );
    expect(first.triangles).not.toBe(second.triangles);
    expect(first.vertices).toBe(second.vertices);
  });

  it("keeps exact sampled transforms when compacting a selected source clip", () => {
    const { json, binary } = parseCatalogGlb(modelFixture());
    const encoded = Buffer.concat([binary, Buffer.alloc(64)]);
    encoded.writeFloatLE(1, 76);
    encoded.writeFloatLE(2, 92);
    encoded.writeFloatLE(1, 108);
    encoded.writeFloatLE(7, 124);
    json.buffers[0].byteLength = encoded.length;
    for (const offset of [72, 104]) {
      const first = json.bufferViews.length;
      json.bufferViews.push(
        { buffer: 0, byteOffset: offset, byteLength: 8 },
        { buffer: 0, byteOffset: offset + 8, byteLength: 24 },
      );
      json.accessors.push(
        { bufferView: first, componentType: 5126, type: "SCALAR", count: 2 },
        { bufferView: first + 1, componentType: 5126, type: "VEC3", count: 2 },
      );
    }
    json.animations = ["idle", "walk"].map((name, index) => ({
      name,
      channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
      samplers: [
        {
          input: 1 + 2 * index,
          output: 2 + 2 * index,
          interpolation: "LINEAR",
        },
      ],
    }));
    const source = packCatalogGlb(json, encoded);
    expect(() => retainCatalogAnimationClips(source, ["missing"])).toThrow(
      /No source clip/,
    );
    const derivative = parseCatalogGlb(
      retainCatalogAnimationClips(source, ["walk"]),
    );
    expect(
      derivative.json.animations.map(({ name }: { name: string }) => name),
    ).toEqual(["walk"]);
    expect(derivative.json.bufferViews).toHaveLength(3);
    expect(derivative.json.accessors).toHaveLength(3);
    expect(Buffer.from(derivative.binary)).toEqual(
      Buffer.concat([encoded.subarray(0, 72), encoded.subarray(104)]),
    );
  });

  it("adds a whole-rig scale while retaining exact mesh and clip data", () => {
    const source = modelFixture();
    const { json, binary } = parseCatalogGlb(source);
    json.animations = [{ name: "Source clip", channels: [], samplers: [] }];
    const result = parseCatalogGlb(
      scaleCatalogAnimationRig(packCatalogGlb(json, binary), 0.2),
    );
    expect(result.json.nodes).toEqual([
      { mesh: 0 },
      { name: "Catalog scale", children: [0], scale: [0.2, 0.2, 0.2] },
    ]);
    expect(result.json.scenes).toEqual([{ nodes: [1] }]);
    expect(result.json.animations).toEqual(json.animations);
    expect(result.binary).toEqual(binary);
  });

  it.each([
    {
      modelRoot: "models",
      member: "models/model.glb",
      cc0: "Creative Commons Zero (CC0)\n",
    },
    {
      modelRoot: ".",
      member: "model.glb",
      cc0: "Gobkit example — CC0 1.0 Universal (Public Domain Dedication)\nhttps://creativecommons.org/publicdomain/zero/1.0/\n",
    },
  ])(
    "requires pinned three-view evidence for a pack under $modelRoot",
    async ({ modelRoot, member, cc0 }) => {
      const root = await mkdtemp(join(tmpdir(), "catalog-admission-"));
      try {
        const model = modelFixture();
        const license = Buffer.from(cc0);
        const archive = zipSync({
          [member]: model,
          "License.txt": license,
        });
        const zipPath = join(root, "source.zip");
        await writeFile(zipPath, archive);
        const record = join(root, "record.json");
        await writeJson(record, {
          sourceId: "reviewed-pack",
          namespace: "reviewed.pack",
          title: "Review fixture",
          publisher: "Fixture Publisher",
          authorAttribution: "Fixture Artist",
          sourcePageUrl: "https://example.com/catalog",
          downloadUrl: "https://example.com/assets.zip",
          version: "1.0",
          downloadedAt: "2026-12-14",
          archiveSha256: sha(archive),
          modelRoot,
          licenseEntry: "License.txt",
          licenseSha256: sha(license),
          storage: "gcs",
          format: "original-glb",
          assets: [
            {
              file: "model.glb",
              id: "model",
              label: "Quad",
              summary: "A review fixture quad.",
              tags: ["quad", "geometry"],
              collision: "none",
            },
          ],
        });
        const candidate = join(root, "candidates");
        const staged = run(
          "stage-catalog-pack",
          "--candidate",
          record,
          zipPath,
          candidate,
        );
        expect(staged.status, staged.stderr).toBe(0);
        await expect(
          readFile(join(candidate, "manifest-additions.json")),
        ).rejects.toThrow();
        const base = join(root, "base.json");
        const active = join(root, "active.json");
        await writeJson(base, { assets: [] });
        await writeJson(active, {
          schemaVersion: "orbsie.catalog-release/v1",
          version: "test-empty",
          previous: null,
          sources: [],
          assets: [],
          searchIds: [],
        });
        const evidence = join(root, "evidence");
        await mkdir(evidence);
        // The reviewed screenshot is supplied by the browser verifier in production.
        const screenshot = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        await writeFile(join(evidence, "reviewed-pack.png"), screenshot);
        const id = "reviewed.pack.model";
        const result = { id, sha256: sha(model), vertices: 6, views: 1 };
        const report = join(evidence, "report.json");
        const decisions = join(root, "decisions.json");
        const writeReview = async (views: number) => {
          await writeJson(report, {
            errors: [],
            external: [],
            pages: [{ id: "reviewed-pack", results: [{ ...result, views }] }],
          });
          await writeJson(decisions, {
            reviewer: "Test reviewer",
            browserReportSha256: sha(await readFile(report)),
            decisions: [
              {
                id,
                sha256: sha(model),
                evidenceSourceId: "reviewed-pack",
                evidenceSha256: sha(screenshot),
                decision: "approve",
                notes: "Three faces verified.",
              },
            ],
          });
        };
        const output = join(root, "approved");
        await writeReview(1);
        const denied = run(
          "catalog-admission-batch",
          "review",
          base,
          active,
          output,
          decisions,
          evidence,
          candidate,
        );
        expect(denied.status).toBe(1);
        expect(denied.stderr).toMatch(/matching multi-angle/);
        await writeReview(3);
        const accepted = run(
          "catalog-admission-batch",
          "review",
          base,
          active,
          output,
          decisions,
          evidence,
          candidate,
        );
        expect(accepted.status, accepted.stderr).toBe(0);
        const releasePack = JSON.parse(
          await readFile(
            join(output, "reviewed-pack", "manifest-additions.json"),
            "utf8",
          ),
        );
        expect(releasePack.assets).toHaveLength(1);
        expect(releasePack.assets[0].sha256).toBe(sha(model));
        expect(releasePack.assets[0].archiveEntry).toBe(member);
        expect(releasePack.source.archive.fileName).toBe(basename(zipPath));
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
});
