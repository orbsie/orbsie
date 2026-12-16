import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { browserModelRecipeLimits } from "../src/lib/browser-modeling";
import { expandDetailSpec } from "../src/lib/detail-generators/expand";
import { generators as natureGenerators } from "../src/lib/detail-generators/nature";
import { validateGeneratedGLB } from "../src/lib/generated-glb";
import {
  GLB_BUDGET_BYTES,
  TRIANGLE_BUDGETS,
  bakeDetailRecipe,
  facetedPairFraction,
  fuzzSpecs,
} from "./fixtures/detail-generators/bake";
import { loadManifold } from "./fixtures/detail-generators/glb-corpus";
import {
  FRONT_VIEW,
  decodePng,
  encodePng,
  rasterize,
  readGlbPrimitives,
} from "./fixtures/detail-generators/raster";

const writeGoldens = process.env.DETAIL_GOLDEN_WRITE === "1";
const GOLDEN_DIRECTORY = new URL(
  "./fixtures/detail-generators/silhouettes/",
  import.meta.url,
);
const MAX_TRIANGLES = 33_333;

function percentile(values: number[], fraction: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))
  ];
}

describe("nature generators", () => {
  it("registers the seven planned generators with their budgets", () => {
    expect(natureGenerators.map((generator) => generator.id)).toEqual([
      "conifer",
      "broadleaf",
      "bush",
      "rock",
      "crystal-cluster",
      "mushroom",
      "plant",
    ]);
    for (const generator of natureGenerators)
      expect(TRIANGLE_BUDGETS[generator.id], generator.id).toBeGreaterThan(0);
  });

  for (const generator of natureGenerators)
    it(`${generator.id}: 64 fuzzed specs stay within caps, budgets and their box`, async () => {
      const manifold = await loadManifold();
      const budget = TRIANGLE_BUDGETS[generator.id];
      const timings: number[] = [];
      const failures: string[] = [];
      const peak = { nodes: 0, leaves: 0, slots: 0, triangles: 0, bytes: 0 };
      for (const spec of fuzzSpecs(generator)) {
        const label = JSON.stringify(spec);
        let build;
        try {
          build = expandDetailSpec(spec).build;
        } catch (error) {
          failures.push(`${label}: ${(error as Error).message.slice(0, 300)}`);
          continue;
        }
        const { stats } = build;
        if (stats.nodes > browserModelRecipeLimits.maxNodes)
          failures.push(`${label}: ${stats.nodes} nodes`);
        if (stats.leaves > 64)
          failures.push(`${label}: ${stats.leaves} leaves`);
        if (stats.slots > 16) failures.push(`${label}: ${stats.slots} slots`);
        if (stats.maxComposeInputs > 32)
          failures.push(`${label}: ${stats.maxComposeInputs} compose inputs`);
        let baked;
        try {
          baked = bakeDetailRecipe(manifold, build.recipe);
          validateGeneratedGLB(baked.glb);
        } catch (error) {
          failures.push(`${label}: ${(error as Error).message}`);
          continue;
        }
        timings.push(baked.milliseconds);
        peak.nodes = Math.max(peak.nodes, stats.nodes);
        peak.leaves = Math.max(peak.leaves, stats.leaves);
        peak.slots = Math.max(peak.slots, stats.slots);
        peak.triangles = Math.max(peak.triangles, baked.triangles);
        peak.bytes = Math.max(peak.bytes, baked.glb.byteLength);
        if (baked.triangles > Math.min(budget, MAX_TRIANGLES))
          failures.push(`${label}: ${baked.triangles} triangles`);
        if (baked.glb.byteLength > GLB_BUDGET_BYTES)
          failures.push(`${label}: ${baked.glb.byteLength} GLB bytes`);
        for (let axis = 0; axis < 3; axis += 1) {
          const extent = baked.bounds.max[axis] - baked.bounds.min[axis];
          if (Math.abs(extent - spec.size[axis]) > spec.size[axis] * 0.02)
            failures.push(
              `${label}: axis ${axis} spans ${extent}, not ${spec.size[axis]}`,
            );
        }
        if (Math.abs(baked.bounds.min[1]) > 0.001)
          failures.push(`${label}: base at ${baked.bounds.min[1]}`);
        if (
          Math.abs(baked.bounds.max[0] + baked.bounds.min[0]) >
            spec.size[0] * 0.02 ||
          Math.abs(baked.bounds.max[2] + baked.bounds.min[2]) >
            spec.size[2] * 0.02
        )
          failures.push(`${label}: not centred on its footprint`);
      }
      expect(failures).toEqual([]);
      const p50 = percentile(timings, 0.5);
      const p95 = percentile(timings, 0.95);
      console.info(
        `${generator.id} bake p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms over ${timings.length} specs; peak ${peak.nodes} nodes, ${peak.leaves} leaves, ${peak.slots} slots, ${peak.triangles} triangles, ${(peak.bytes / 1024).toFixed(0)} KB`,
      );
      expect(p95).toBeLessThanOrEqual(250);
    }, 180_000);

  it("replays every style to the same recipe and GLB bytes", async () => {
    const manifold = await loadManifold();
    for (const generator of natureGenerators)
      for (const style of generator.styles) {
        const spec = {
          kind: "detail" as const,
          generator: generator.id,
          seed: 321,
          size: generator.defaultSize,
          params: { style },
        };
        const first = expandDetailSpec(spec);
        const second = expandDetailSpec(structuredClone(spec));
        expect(second.provenance.specHash).toBe(first.provenance.specHash);
        expect(JSON.stringify(second.build.recipe)).toBe(
          JSON.stringify(first.build.recipe),
        );
        const a = bakeDetailRecipe(manifold, first.build.recipe).glb;
        const b = bakeDetailRecipe(manifold, second.build.recipe).glb;
        expect(Buffer.from(a).equals(Buffer.from(b)), spec.generator).toBe(
          true,
        );
      }
  }, 120_000);

  it("keeps rocks and crystals faceted", async () => {
    const manifold = await loadManifold();
    const lowest: Record<string, number> = {};
    for (const id of ["rock", "crystal-cluster"]) {
      const generator = natureGenerators.find((entry) => entry.id === id)!;
      for (const style of generator.styles)
        for (const seed of [3, 99, 512]) {
          const { build } = expandDetailSpec({
            kind: "detail",
            generator: id,
            seed,
            size: generator.defaultSize,
            params: { style },
          });
          const [primitive, ...rest] = readGlbPrimitives(
            bakeDetailRecipe(manifold, build.recipe).glb,
          );
          let pairs = facetedPairFraction(
            primitive.positions,
            primitive.normals,
            primitive.indices,
          );
          for (const other of rest)
            pairs = Math.min(
              pairs,
              facetedPairFraction(
                other.positions,
                other.normals,
                other.indices,
              ),
            );
          expect(pairs, `${id}/${style}/${seed}`).toBeGreaterThanOrEqual(0.9);
          lowest[id] = Math.min(lowest[id] ?? 1, pairs);
        }
    }
    console.info(
      `faceted adjacent pairs, lowest: ${JSON.stringify(lowest, (_, value) => (typeof value === "number" ? Number(value.toFixed(3)) : value))}`,
    );
  }, 60_000);

  it("matches the golden silhouettes", async () => {
    const manifold = await loadManifold();
    if (writeGoldens) mkdirSync(GOLDEN_DIRECTORY, { recursive: true });
    const mismatched: string[] = [];
    for (const generator of natureGenerators)
      for (const style of generator.styles) {
        const { build } = expandDetailSpec({
          kind: "detail",
          generator: generator.id,
          seed: 7,
          size: generator.defaultSize,
          params: { style },
        });
        const glb = bakeDetailRecipe(manifold, build.recipe).glb;
        const image = rasterize(readGlbPrimitives(glb), {
          width: 128,
          height: 128,
          view: FRONT_VIEW,
          mode: "silhouette",
        });
        const file = new URL(`${generator.id}-${style}.png`, GOLDEN_DIRECTORY);
        if (writeGoldens)
          writeFileSync(
            file,
            encodePng(
              128,
              128,
              image.mask.map((v) => (v ? 0 : 255)),
              1,
            ),
          );
        const golden = decodePng(new Uint8Array(readFileSync(file)));
        let different = 0;
        for (let index = 0; index < image.mask.length; index += 1)
          if ((golden.data[index] === 0) !== (image.mask[index] === 1))
            different += 1;
        // Rasterization is pure float math; allow edge pixels to flip on
        // hosts with a different libm.
        if (different > image.mask.length * 0.005)
          mismatched.push(`${generator.id}-${style}: ${different} pixels`);
      }
    expect(mismatched).toEqual([]);
  }, 60_000);
});

describe("generator gallery fixture", () => {
  it("is one valid world per generator whose models match their recorded hashes", async () => {
    const { projectSchema } = await import("../src/lib/protocol");
    const { createHash } = await import("node:crypto");
    const { GALLERY_MAX_WORLD_MODELS } =
      await import("./fixtures/detail-generators/gallery-build");
    const directory = new URL(
      "./fixtures/detail-generators/gallery/",
      import.meta.url,
    );
    const ids = new Set<string>();
    for (const generator of natureGenerators) {
      const project = projectSchema.parse(
        JSON.parse(
          readFileSync(
            new URL(`${generator.id}/project.json`, directory),
            "utf8",
          ),
        ),
      );
      expect(project.entities).toHaveLength(6);
      const models = new Set<string>();
      for (const entity of project.entities) {
        ids.add(entity.id);
        // Every gallery object is a finished, ready model.
        expect(entity.stage).toBe("ready");
        const geometry = entity.geometry;
        if (geometry?.kind !== "generated" || !geometry.model)
          throw Error(`${entity.id} has no generated model.`);
        models.add(geometry.model.sha256);
        const glb = new Uint8Array(
          readFileSync(
            new URL(`models/${geometry.model.sha256}.glb`, directory),
          ),
        );
        expect(createHash("sha256").update(glb).digest("hex")).toBe(
          geometry.model.sha256,
        );
        expect(glb.byteLength).toBe(geometry.model.bytes);
        validateGeneratedGLB(glb, geometry.model.bounds);
      }
      // The editor decodes at most nine distinct generated models at once.
      expect(models.size).toBeLessThanOrEqual(GALLERY_MAX_WORLD_MODELS);
    }
    expect(ids.size).toBe(natureGenerators.length * 6);
  });
});
