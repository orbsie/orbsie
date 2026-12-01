import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { generatedGLBBounds } from "../src/lib/generated-glb";
import { MAX_ORB_ARCHIVE_BYTES, readOrbArchive } from "../src/lib/orb-archive";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";

const fixture = new Uint8Array(
  readFileSync("public/models/kenney/nature-kit/tree_default.glb"),
);
const metadata = {
  version: 1 as const,
  source: "local-blender" as const,
  sha256: createHash("sha256").update(fixture).digest("hex"),
  bytes: fixture.byteLength,
  blenderVersion: "4.0.2",
  bounds: generatedGLBBounds(fixture),
  createdAt: "2026-09-08T00:00:00.000Z",
};

function world(): Project {
  return projectSchema.parse({
    ...blankProject(),
    title: "Archive fixture",
    messages: [{ role: "user", text: "discard from imports" }],
    entities: [
      {
        id: "model",
        label: "Baked tree",
        position: [0, 0, 0],
        stage: "ready",
        geometry: {
          kind: "generated",
          job: {
            version: 1,
            parts: [{ id: "body", shape: "box", color: "#ffffff" }],
          },
          model: metadata,
        },
      },
      {
        id: "recipe",
        label: "Recipe tree",
        position: [2, 0, 0],
        stage: "ready",
        geometry: { kind: "tree", detail: "refined" },
      },
      {
        id: "catalog",
        label: "Pinned catalog asset",
        position: [3, 0, 0],
        stage: "ready",
        geometry: {
          kind: "asset",
          assetId: "kenney.nature.tree-default",
          detail: "refined",
        },
      },
    ],
    game: {
      rules: [
        {
          id: "finish",
          trigger: { type: "click", entityId: "model" },
          actions: [{ type: "win" }],
        },
      ],
    },
  });
}

function archive(project = world(), modelBytes = fixture) {
  return zipSync({
    // These names and payloads mirror the historical standalone export. The
    // reader must ignore the runnable player and unrelated bundled content.
    "index.html": strToU8("<script type=module src=runtime.js></script>"),
    "project.json": strToU8(JSON.stringify(project)),
    "runtime.js": strToU8("throw new Error('must not execute')"),
    "src/runtime.ts": strToU8("export {}"),
    "models/generated/manifest.json": strToU8(
      JSON.stringify({ version: 1, models: [metadata] }),
    ),
    [`models/generated/${metadata.sha256}.glb`]: modelBytes,
  });
}

function setDeclaredProjectSize(archiveBytes: Uint8Array, size: number) {
  const view = new DataView(
    archiveBytes.buffer,
    archiveBytes.byteOffset,
    archiveBytes.byteLength,
  );
  view.setUint32(22, size, true);
  for (let offset = 0; offset + 28 < archiveBytes.byteLength; offset++) {
    if (view.getUint32(offset, true) === 0x02014b50) {
      view.setUint32(offset + 24, size, true);
      return;
    }
  }
  throw Error("Missing ZIP central directory entry.");
}

it("reads a historical export and keeps pinned recipes and game data while dropping messages", async () => {
  const result = await readOrbArchive(archive());
  expect(result.project.entities.map(({ id }) => id)).toEqual([
    "model",
    "recipe",
    "catalog",
  ]);
  expect(result.project.messages).toEqual([]);
  expect(result.project.game).toEqual(world().game);
  expect(result.project.entities[0].geometry).toMatchObject({
    kind: "generated",
    job: { version: 1, parts: [{ id: "body", shape: "box" }] },
  });
  expect(result.project.entities[1].geometry).toEqual({
    kind: "tree",
    detail: "refined",
  });
  expect(result.project.entities[2].geometry).toEqual({
    kind: "asset",
    assetId: "kenney.nature.tree-default",
    detail: "refined",
  });
  expect(result.models).toHaveLength(1);
  expect(result.models[0].metadata).toEqual(metadata);
  expect(result.models[0].glb).toEqual(fixture);
});

it("imports older projects without generated models or a generated manifest", async () => {
  const project = blankProject();
  const files = zipSync({
    "project.json": strToU8(JSON.stringify(project)),
    "runtime.js": strToU8("ignored player runtime"),
  });
  await expect(readOrbArchive(files)).resolves.toEqual({
    project,
    models: [],
  });
});

it("rejects non-ready entities and ready entities with missing or unfinished geometry", async () => {
  const draft = world();
  const draftEntity = structuredClone(draft.entities[1]);
  draftEntity.id = "draft";
  draftEntity.label = "In progress";
  draftEntity.position = [4, 0, 0];
  draftEntity.stage = "coarse";
  draft.entities.push(draftEntity);
  await expect(readOrbArchive(archive(draft))).rejects.toThrow(
    /unfinished entities/,
  );

  const missing = world();
  missing.entities[1].geometry = undefined;
  await expect(readOrbArchive(archive(missing))).rejects.toThrow(
    /missing geometry/,
  );

  const unbaked = world();
  const unfinished = structuredClone(unbaked.entities[0]);
  unfinished.id = "unbaked";
  unfinished.label = "Not finished";
  unfinished.position = [6, 0, 0];
  if (unfinished.geometry?.kind !== "generated")
    throw Error("Expected a generated fixture.");
  delete unfinished.geometry.model;
  unbaked.entities.push(unfinished);
  await expect(readOrbArchive(archive(unbaked))).rejects.toThrow(
    /unfinished generated model/,
  );
});

it("rejects unsafe archive paths and duplicate consumed project entries", async () => {
  await expect(
    readOrbArchive(
      zipSync({ "../project.json": strToU8(JSON.stringify(world())) }),
    ),
  ).rejects.toThrow(/unsafe ZIP entry name/);

  const duplicate = zipSync({
    "project.json": strToU8(JSON.stringify(blankProject())),
    "xroject.json": strToU8(JSON.stringify(blankProject())),
  });
  const view = new DataView(
    duplicate.buffer,
    duplicate.byteOffset,
    duplicate.byteLength,
  );
  const firstNameLength = view.getUint16(26, true);
  const firstExtraLength = view.getUint16(28, true);
  const firstCompressedLength = view.getUint32(18, true);
  const secondOffset =
    30 + firstNameLength + firstExtraLength + firstCompressedLength;
  expect(view.getUint32(secondOffset, true)).toBe(0x04034b50);
  duplicate[secondOffset + 30] = "p".charCodeAt(0);
  for (let offset = 0; offset + 46 < duplicate.byteLength; offset++) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(
      duplicate.subarray(offset + 46, offset + 46 + nameLength),
    );
    if (name === "xroject.json") {
      duplicate[offset + 46] = "p".charCodeAt(0);
      break;
    }
  }
  await expect(readOrbArchive(duplicate)).rejects.toThrow(
    /duplicate project.json/,
  );
});

it("rejects ZIP metadata oversize claims and output that exceeds a false size header", async () => {
  const oversized = zipSync({
    "project.json": strToU8(JSON.stringify(blankProject())),
  });
  setDeclaredProjectSize(oversized, 4 * 1024 * 1024 + 1);
  await expect(readOrbArchive(oversized)).rejects.toThrow(/size limit/);

  const inflatedJson = `${JSON.stringify(blankProject())}${" ".repeat(4 * 1024 * 1024 + 1)}`;
  const falseHeader = zipSync({ "project.json": strToU8(inflatedJson) });
  setDeclaredProjectSize(falseHeader, 1);
  await expect(readOrbArchive(falseHeader)).rejects.toThrow(/size limit/);
});

it("rejects missing or modified referenced model bytes", async () => {
  const files: Record<string, Uint8Array> = {
    "project.json": strToU8(JSON.stringify(world())),
    "models/generated/manifest.json": strToU8(
      JSON.stringify({ version: 1, models: [metadata] }),
    ),
  };
  await expect(readOrbArchive(zipSync(files))).rejects.toThrow(/missing/);

  const tampered = fixture.slice();
  tampered[tampered.length - 1] ^= 1;
  files[`models/generated/${metadata.sha256}.glb`] = tampered;
  await expect(readOrbArchive(zipSync(files))).rejects.toThrow(/integrity/);
});

it("rejects conflicting metadata for repeated references to one model hash", async () => {
  const project = world();
  const second = structuredClone(project.entities[0]);
  second.id = "second-model";
  if (second.geometry?.kind !== "generated" || !second.geometry.model)
    throw Error("Expected generated fixture metadata.");
  second.geometry.model.blenderVersion = "conflicting-version";
  project.entities.push(second);
  await expect(readOrbArchive(archive(project))).rejects.toThrow(
    /conflicting provenance/,
  );
});

it("exposes a finite browser import size cap", () => {
  expect(MAX_ORB_ARCHIVE_BYTES).toBe(64 * 1024 * 1024);
});

it("rejects archives beyond the raw byte and entry count limits", async () => {
  await expect(
    readOrbArchive(new Uint8Array(MAX_ORB_ARCHIVE_BYTES + 1)),
  ).rejects.toThrow(/too large/);

  const files: Record<string, Uint8Array> = {};
  for (let index = 0; index < 513; index++)
    files[`extra-${index}.txt`] = new Uint8Array();
  files["project.json"] = strToU8(JSON.stringify(blankProject()));
  await expect(readOrbArchive(zipSync(files))).rejects.toThrow(
    /too many ZIP entries/,
  );
});
