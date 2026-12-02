import {
  compressSync,
  Deflate,
  deflateSync,
  gzipSync,
  strToU8,
  zlibSync,
} from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  decodeWorld,
  decodeWorldForEditor,
  encodeWorld,
  shareWorld,
} from "../src/lib/export";
import { blankProject, committed, projectSchema } from "../src/lib/protocol";

const LINK_LIMIT = 50_000;
const JSON_LIMIT = 1_000_000;
const SHARE_ERROR =
  "This world is too large for a play link. Download it or publish it to share.";

const project = {
  ...blankProject(),
  id: "quick-share-test",
  title: "Workshop",
};

function snapshotJSON(world: ReturnType<typeof blankProject>) {
  return JSON.stringify({ ...committed(world), messages: [] });
}

function base64url(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64url");
}

function detailedWorkshop() {
  const profile = Array.from({ length: 32 }, (_, index) => [
    0.625 + (index % 4) / 8,
    index - 16,
  ]);
  const part = {
    shape: "lathe",
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#456456",
    profile,
  };
  const world = projectSchema.parse({
    ...project,
    entities: Array.from({ length: 78 }, (_, index) => ({
      id: `pillar-${index}`,
      label: "Lathed pillar",
      position: [index, 0, 0],
      geometry: { kind: "custom", parts: Array(32).fill(part) },
      stage: "ready",
    })),
  });
  let remaining = JSON_LIMIT - Buffer.byteLength(snapshotJSON(world));
  for (const entity of world.entities) {
    const bytes = Math.min(remaining, 200);
    entity.label += "柱".repeat(Math.floor(bytes / 3)) + "x".repeat(bytes % 3);
    remaining -= bytes;
  }
  return projectSchema.parse(world);
}

function variedWorkshop() {
  let state = 42;
  const vector = () =>
    Array.from({ length: 3 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2 ** 32;
    });
  return projectSchema.parse({
    ...project,
    entities: Array.from({ length: 14 }, (_, index) => ({
      id: `box-${index}`,
      label: "Procedural box",
      position: [index, 0, 0],
      stage: "ready",
      geometry: {
        kind: "custom",
        parts: Array.from({ length: 32 }, () => ({
          shape: "box",
          position: vector(),
          scale: vector(),
          rotation: vector(),
          color: "#456456",
        })),
      },
    })),
  });
}

describe("quick play link size limits", () => {
  it("refuses to share a valid world whose compressed link would be too long", () => {
    const world = variedWorkshop();
    const json = strToU8(snapshotJSON(world));
    expect(json.length).toBeLessThan(JSON_LIMIT);
    expect(base64url(compressSync(json)).length).toBeGreaterThan(LINK_LIMIT);
    vi.stubGlobal("location", { origin: "https://orbsie.test" });
    try {
      expect(() => shareWorld(world)).toThrow(SHARE_ERROR);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shares a scene at the UTF-8 limit and refuses one extra byte", () => {
    const world = detailedWorkshop();
    const json = snapshotJSON(world);
    expect(json.length).toBeLessThan(JSON_LIMIT);
    expect(Buffer.byteLength(json)).toBe(JSON_LIMIT);
    expect(decodeWorld(encodeWorld(world))).toEqual(world);

    world.entities[0].label += "x";
    const oversized = strToU8(snapshotJSON(world));
    expect(oversized.length).toBe(JSON_LIMIT + 1);
    expect(base64url(compressSync(oversized)).length).toBeLessThan(LINK_LIMIT);
    expect(() => encodeWorld(world)).toThrow(SHARE_ERROR);
  });

  it("opens a 50,000-character legacy link and rejects longer fragments", () => {
    const json = strToU8(snapshotJSON(project));
    const targetCompressedBytes = (LINK_LIMIT * 3) / 4;
    const baseline = gzipSync(json, { filename: "x" });
    const filename = "x".repeat(targetCompressedBytes - baseline.length + 1);
    const link = base64url(gzipSync(json, { filename }));
    expect(link.length).toBe(LINK_LIMIT);
    expect(decodeWorld(link)).toEqual(project);

    const longer = base64url(gzipSync(json, { filename: filename + "x" }));
    expect(longer.length).toBeGreaterThan(LINK_LIMIT);
    expect(() => decodeWorld(longer)).toThrow("World link is too large.");
  });

  it.each([
    ["gzip", gzipSync],
    ["zlib", zlibSync],
    ["raw DEFLATE", deflateSync],
  ] as const)(
    "accepts legacy %s at the actual decoded size limit and rejects truncation",
    async (format, compress) => {
      const json = snapshotJSON(project).padEnd(JSON_LIMIT);
      const atLimit = base64url(compress(strToU8(json)));
      expect(decodeWorld(atLimit)).toEqual(project);

      const oversized = compress(strToU8(json + " "));
      if (format === "gzip") oversized.fill(0, oversized.length - 4);
      const link = base64url(oversized);
      expect(link.length).toBeLessThan(LINK_LIMIT);
      expect(() => decodeWorld(link)).toThrow("World is too large.");
      await expect(decodeWorldForEditor(link)).rejects.toThrow(
        "World is too large.",
      );
    },
  );

  it("rejects stored DEFLATE blocks that cross the output buffer limit", () => {
    const chunks: Uint8Array[] = [];
    const stream = new Deflate((chunk) => chunks.push(chunk));
    stream.push(strToU8(snapshotJSON(project).padEnd(JSON_LIMIT - 2)));
    stream.flush(true);
    chunks.push(deflateSync(strToU8("    "), { level: 0 }));
    const link = base64url(Buffer.concat(chunks));
    expect(() => decodeWorld(link)).toThrow("World is too large.");
  });
});
