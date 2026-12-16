import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROMPT_GOLDEN_PATH,
  promptIdentityDigests,
} from "./fixtures/detail-generators/identity";
import {
  REPLAY_GOLDEN_PATH,
  applyCommands,
  fixedProject,
  replayCases,
  runReplay,
  type ReplayResult,
} from "./fixtures/detail-generators/replay-harness";
import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  browserModelRecipeSchema,
  parseBrowserModelRecipe,
} from "../src/lib/browser-modeling";
import { validateProceduralRecipe } from "../src/lib/browser-procedural";
import {
  GLB_BUDGET_BYTES,
  bakeDetailRecipe,
} from "./fixtures/detail-generators/bake";
import { loadManifold } from "./fixtures/detail-generators/glb-corpus";
import { measureDetailRecipe } from "../src/lib/detail-generators/bounds";
import {
  DETAIL_CATALOGUE_MAX_BYTES,
  detailGeneratorCatalogue,
} from "../src/lib/detail-generators/catalogue";
import {
  DetailSpecError,
  detailSpecHash,
  expandDetailCommand,
  expandDetailSpec,
} from "../src/lib/detail-generators/expand";
import { DETAIL_GENERATORS_MODEL_FACING } from "../src/lib/detail-generators/flags";
import {
  DetailCapError,
  DetailRecipeBuilder,
} from "../src/lib/detail-generators/helpers";
import { detailGenerators } from "../src/lib/detail-generators/registry";
import {
  applyOperation,
  compactSceneGeometry,
  modelCommandJSONSchemaForCapabilities,
  modelCommandSchemaForCapabilities,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";
import { modelingSceneSnapshot } from "../src/lib/server/modeling-agent-context";
import { findSurfaceMaterial } from "../src/lib/surface-materials";

const writeGoldens = process.env.DETAIL_GOLDEN_WRITE === "1";

vi.mock("idb-keyval", () => ({
  get: async () => undefined,
  set: async () => undefined,
  del: async () => undefined,
  update: async () => undefined,
}));

describe("flag-off identity with the base", () => {
  it("keeps every system prompt and advertised schema byte-identical", () => {
    const digests = promptIdentityDigests();
    if (writeGoldens)
      writeFileSync(
        PROMPT_GOLDEN_PATH,
        JSON.stringify(digests, null, 1) + "\n",
      );
    const golden = JSON.parse(readFileSync(PROMPT_GOLDEN_PATH, "utf8"));
    // Stored shapes widen to carry generator provenance and recipe shading;
    // none of them is sent to a model (commandJSONSchema is exported only).
    const widened = new Set([
      "canonical-command-schema",
      "command-json-schema",
      "project-schema",
    ]);
    const changed = Object.keys(golden).filter(
      (name) =>
        !widened.has(name) &&
        JSON.stringify(golden[name]) !== JSON.stringify(digests[name]),
    );
    expect(changed).toEqual([]);
    expect(Object.keys(digests).sort()).toEqual(Object.keys(golden).sort());
  });

  it("replays recorded streams to byte-identical scene records and requests", async () => {
    const results: Record<string, ReplayResult> = {};
    for (const replay of replayCases)
      results[replay.name] = await runReplay(replay);
    if (writeGoldens)
      writeFileSync(
        REPLAY_GOLDEN_PATH,
        JSON.stringify(results, null, 1) + "\n",
      );
    const golden = JSON.parse(readFileSync(REPLAY_GOLDEN_PATH, "utf8"));
    for (const replay of replayCases) {
      const expected = golden[replay.name] as ReplayResult;
      const actual = results[replay.name];
      expect(actual.records, replay.name).toBe(expected.records);
      expect(actual.requests, replay.name).toEqual(expected.requests);
    }
  }, 120_000);
});

describe("GLB byte identity with the base", () => {
  it("bakes every corpus recipe without shading to identical bytes", async () => {
    const { GLB_GOLDEN_PATH, glbCorpusDigests } =
      await import("./fixtures/detail-generators/glb-corpus");
    const digests = await glbCorpusDigests();
    if (writeGoldens)
      writeFileSync(GLB_GOLDEN_PATH, JSON.stringify(digests, null, 1) + "\n");
    const golden = JSON.parse(readFileSync(GLB_GOLDEN_PATH, "utf8"));
    expect(Object.keys(digests).length).toBeGreaterThan(40);
    expect(digests).toEqual(golden);
  }, 300_000);
});

// ---- framework behaviour ---------------------------------------------------

const allGeneratorSpecs = () =>
  detailGenerators.flatMap((generator) =>
    generator.styles.map((style, index) => ({
      kind: "detail" as const,
      generator: generator.id,
      seed: 17 + index,
      size: [...generator.defaultSize] as [number, number, number],
      params: { style },
    })),
  );

describe("detail generator expansion", () => {
  it("expands a spec to a generated refined recipe with provenance", () => {
    const [command, ...surfaces] = expandDetailCommand(
      {
        type: "set_geometry",
        id: "pine-1",
        geometry: {
          kind: "detail",
          generator: "conifer",
          seed: 7,
          size: [2, 5, 2],
          params: { style: "snowy", finish: "textured" },
          collision: "platform",
        },
      },
      { surfaceSlotEditing: true },
    );
    expect(command.type).toBe("set_geometry");
    if (command.type !== "set_geometry") throw Error("unreachable");
    const geometry = command.geometry;
    expect(geometry).toMatchObject({
      kind: "generated",
      collision: "platform",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        authoring: {
          generator: {
            id: "conifer",
            version: 1,
            seed: 7,
            size: [2, 5, 2],
            params: { style: "snowy", finish: "textured" },
          },
        },
      },
    });
    if (
      geometry.kind !== "generated" ||
      !("backend" in geometry.job) ||
      geometry.job.backend !== "browser-manifold"
    )
      throw Error("unreachable");
    const job = geometry.job;
    expect(browserModelRecipeSchema.parse(job.recipe)).toEqual(job.recipe);
    expect(job.recipe.shading).toEqual({ creaseDegrees: 30 });
    expect(job.authoring && "specHash" in job.authoring).toBe(true);
    // The stored record validates as the canonical command a client applies.
    expect(() =>
      parseModelCommandForProcessing(command, false, true, undefined, true),
    ).not.toThrow();
    // A textured finish names at most two library surfaces on real slots.
    expect(surfaces.length).toBeGreaterThan(0);
    expect(surfaces.length).toBeLessThanOrEqual(2);
    const slots = new Set(
      job.recipe.nodes.flatMap((node) =>
        node.kind === "material" ? [node.id] : [],
      ),
    );
    for (const surface of surfaces) {
      expect(surface.type).toBe("set_surface");
      if (surface.type !== "set_surface" || !("slot" in surface))
        throw Error("Expected a slot surface.");
      expect(slots.has(surface.slot!)).toBe(true);
      expect(findSurfaceMaterial(surface.surface!.id)).toBeDefined();
    }
    // Without slot editing the finish stays painted.
    expect(
      expandDetailCommand(
        {
          type: "set_geometry",
          id: "pine-1",
          geometry: {
            kind: "detail",
            generator: "conifer",
            seed: 7,
            size: [2, 5, 2],
            params: { style: "snowy", finish: "textured" },
          },
        },
        { surfaceSlotEditing: false },
      ),
    ).toHaveLength(1);
  });

  it("names only library surfaces that exist", () => {
    for (const spec of allGeneratorSpecs())
      for (const slot of expandDetailSpec(spec).build.slots)
        if (slot.surface)
          expect(findSurfaceMaterial(slot.surface), slot.surface).toBeDefined();
  });

  it("is deterministic, keyed by a canonical spec hash, and copy-safe", () => {
    const spec = {
      kind: "detail" as const,
      generator: "broadleaf",
      seed: 99,
      size: [4, 5, 4] as [number, number, number],
      params: { style: "maple" as const, age: 0.4, density: 0.7 },
    };
    const first = expandDetailSpec(spec);
    const reordered = expandDetailSpec({
      params: { density: 0.7, age: 0.4, style: "maple" },
      size: [4, 5, 4],
      seed: 99,
      generator: "broadleaf",
      kind: "detail",
    });
    expect(reordered.provenance.specHash).toBe(first.provenance.specHash);
    expect(JSON.stringify(reordered.build.recipe)).toBe(
      JSON.stringify(first.build.recipe),
    );
    expect(first.provenance.specHash).toBe(
      detailSpecHash(first.generator, spec, spec.params),
    );
    // Mutating a returned recipe never leaks into the cache.
    first.build.recipe.nodes.length = 0;
    expect(expandDetailSpec(spec).build.recipe.nodes.length).toBeGreaterThan(0);
    // Seeds and params change the build.
    const reseeded = expandDetailSpec({ ...spec, seed: 100 });
    expect(reseeded.provenance.specHash).not.toBe(first.provenance.specHash);
    expect(JSON.stringify(reseeded.build.recipe)).not.toBe(
      JSON.stringify(reordered.build.recipe),
    );
  });

  it("rejects invalid specs with a message the model can act on", () => {
    const base = {
      kind: "detail",
      generator: "rock",
      seed: 1,
      size: [1, 1, 1],
    };
    const cases: [unknown, RegExp][] = [
      [{ ...base, generator: "spaceship" }, /Unknown detail generator/],
      [{ ...base, seed: 1024 }, /seed/],
      [{ ...base, seed: 1.5 }, /seed/],
      [{ ...base, size: [1, 1] }, /size/],
      [{ ...base, size: [100, 1, 1] }, /size/],
      [{ ...base, size: [0.04, 1, 1] }, /size/],
      [{ ...base, params: { style: "castle" } }, /style/],
      [{ ...base, params: { colour: "red" } }, /colour|Unrecognized/],
      [{ ...base, params: { count: 9 } }, /count/],
      [
        { ...base, generator: "plant", params: { style: "flower", count: 9 } },
        /count/,
      ],
      [{ ...base, extra: true }, /extra|Unrecognized/],
      [{ ...base, generator: "conifer", size: [40, 1, 1] }, /size within/],
    ];
    for (const [input, message] of cases)
      expect(() => expandDetailSpec(input), JSON.stringify(input)).toThrow(
        message,
      );
    expect(() =>
      expandDetailCommand(
        {
          type: "set_geometry",
          id: "a",
          geometry: base,
          assetPolicy: "new-only",
        },
        { surfaceSlotEditing: true },
      ),
    ).toThrow(/does not accept assetPolicy/);
    expect(() =>
      expandDetailCommand(
        { type: "set_material", id: "a", geometry: base },
        { surfaceSlotEditing: true },
      ),
    ).toThrow(DetailSpecError);
  });

  it("asserts recipe caps while building", () => {
    const tooMany = new DetailRecipeBuilder("cap-test");
    const slot = tooMany.slot("body", "#808080", { roughness: 0.5 });
    expect(() => {
      for (let index = 0; index < 64; index += 1)
        tooMany.part(slot, tooMany.box("box", [1, 1, 1]));
      tooMany.finish([1, 1, 1]);
    }).toThrow(DetailCapError);

    const copies = new DetailRecipeBuilder("copy-test");
    const box = copies.box("box", [1, 1, 1]);
    expect(() =>
      copies.instances(
        box,
        Array.from({ length: 33 }, (_, index) => ({
          position: [index * 2, 0, 0] as [number, number, number],
        })),
      ),
    ).toThrow(DetailCapError);

    const leaves = new DetailRecipeBuilder("leaf-test");
    const leafSlot = leaves.slot("body", "#808080", { roughness: 0.5 });
    const unit = leaves.box("box", [1, 1, 1]);
    const row = leaves.instances(
      unit,
      Array.from({ length: 32 }, (_, index) => ({
        position: [index * 2, 0, 0] as [number, number, number],
      })),
    );
    const grid = leaves.instances(row, [
      { position: [0, 0, 0] },
      { position: [0, 0, 3] },
      { position: [0, 0, 6] },
    ]);
    leaves.part(leafSlot, grid);
    expect(() => leaves.finish([10, 1, 10])).toThrow(DetailCapError);

    const slots = new DetailRecipeBuilder("slot-test");
    expect(() => {
      for (let index = 0; index < 17; index += 1) {
        const id = slots.slot(`slot${index}`, "#808080", { roughness: 0.5 });
        slots.part(id, slots.box(`box${index}`, [1, 1, 1]));
      }
      slots.finish([1, 1, 1]);
    }).toThrow(DetailCapError);
  });

  it("fits every generator to the exact requested box", () => {
    for (const spec of allGeneratorSpecs()) {
      const { bounds } = measureDetailRecipe(
        expandDetailSpec(spec).build.recipe,
      );
      for (let axis = 0; axis < 3; axis += 1)
        expect(bounds.max[axis] - bounds.min[axis]).toBeCloseTo(
          spec.size[axis],
          3,
        );
      expect(bounds.min[1]).toBeCloseTo(0, 4);
    }
  });

  it("keeps the generator catalogue within 3 KB", () => {
    const catalogue = detailGeneratorCatalogue();
    expect(new TextEncoder().encode(catalogue).byteLength).toBeLessThanOrEqual(
      DETAIL_CATALOGUE_MAX_BYTES,
    );
    for (const generator of detailGenerators)
      expect(catalogue).toContain(`${generator.id}:`);
    expect(
      ["characters", "creatures", "architecture", "props"].map(
        (family) =>
          detailGenerators.filter((generator) => generator.family === family)
            .length,
      ),
    ).toEqual([0, 0, 0, 0]);
  });
});

describe("detail generators stay off the model surface", () => {
  it("ships with the model-facing flag off", () => {
    expect(DETAIL_GENERATORS_MODEL_FACING).toBe(false);
  });

  it("does not advertise or accept the detail kind from a model", () => {
    const command = {
      type: "set_geometry",
      id: "tree",
      geometry: {
        kind: "detail",
        generator: "conifer",
        seed: 1,
        size: [2, 4, 2],
      },
    };
    expect(
      modelCommandSchemaForCapabilities(false, true).safeParse(command).success,
    ).toBe(false);
    expect(() =>
      parseModelCommandForProcessing(command, false, true, undefined, true),
    ).toThrow();
    for (const recipePatches of [false, true])
      expect(
        JSON.stringify(
          modelCommandJSONSchemaForCapabilities(false, true, recipePatches),
        ),
      ).not.toContain('"const":"detail"');
    expect(
      JSON.stringify(
        modelCommandJSONSchemaForCapabilities(
          false,
          true,
          false,
          "expanded",
          false,
          false,
          true,
        ),
      ),
    ).toContain('"const":"detail"');
    // Only an explicit capability turns the shorthand on.
    expect(
      modelCommandSchemaForCapabilities(false, true, true, true).safeParse(
        command,
      ).success,
    ).toBe(true);
    expect(
      modelCommandSchemaForCapabilities(false, false, true, true).safeParse(
        command,
      ).success,
    ).toBe(false);
  });

  it("never accepts the stored-only shading field from model-authored recipes", () => {
    const { build } = expandDetailSpec({
      kind: "detail",
      generator: "rock",
      seed: 5,
      size: [1, 1, 1],
      params: { style: "boulder" },
    });
    const shaded = build.recipe;
    expect(shaded.shading).toEqual({ creaseDegrees: 0.5 });
    // Stored recipes (kernel, workers, saved worlds) keep their shading.
    expect(browserModelRecipeSchema.parse(shaded)).toEqual(shaded);
    // Recipes a model wrote, directly or through procedural source, an
    // assembly or a kit, are parsed without it.
    expect(() => parseBrowserModelRecipe(shaded)).toThrow();
    expect(() => validateProceduralRecipe(shaded)).toThrow(
      expect.objectContaining({ code: "invalid-recipe" }),
    );
    const { shading: _shading, ...plain } = shaded;
    expect(parseBrowserModelRecipe(plain)).toEqual(plain);
    const direct = {
      type: "set_geometry",
      id: "rock",
      geometry: {
        kind: "generated",
        detail: "refined",
        job: { backend: "browser-manifold", recipe: shaded },
      },
    };
    expect(() => parseModelCommandForProcessing(direct, false, true)).toThrow();
    expect(
      parseModelCommandForProcessing(
        {
          ...direct,
          geometry: {
            ...direct.geometry,
            job: { ...direct.geometry.job, recipe: plain },
          },
        },
        false,
        true,
      ).type,
    ).toBe("set_geometry");
  });

  it("fails closed when a detail spec reaches applyOperation", () => {
    const project = fixedProject("fail-closed");
    const reserved = applyCommands(project, [
      {
        type: "reserve_entity",
        entity: {
          id: "tree",
          label: "Tree",
          position: [0, 0, 0],
          scale: [1, 1, 1],
          color: "#2f6a3c",
          stage: "seed",
        },
      },
    ]);
    expect(() =>
      applyOperation(
        reserved,
        {
          version: 1,
          projectId: reserved.id,
          runId: "fail-closed",
          operationId: "detail",
          sequence: 1,
          baseRevision: reserved.revision,
          command: {
            type: "set_geometry",
            id: "tree",
            geometry: {
              kind: "detail",
              generator: "conifer",
              seed: 1,
              size: [2, 4, 2],
            },
          },
        },
        { runId: "fail-closed", sequence: 0, seen: new Set() },
      ),
    ).toThrow();
  });

  it("drops generator provenance when a recipe is patched", () => {
    const [command] = expandDetailCommand(
      {
        type: "set_geometry",
        id: "boulder",
        geometry: {
          kind: "detail",
          generator: "rock",
          seed: 4,
          size: [1.2, 0.8, 1],
        },
      },
      { surfaceSlotEditing: true },
    );
    const project = projectSchema.parse({
      ...applyCommands(fixedProject("patch"), [
        {
          type: "reserve_entity",
          entity: {
            id: "boulder",
            label: "Boulder",
            position: [0, 0, 0],
            scale: [1, 1, 1],
            color: "#8a8478",
            stage: "seed",
          },
        },
        command,
      ]),
    });
    const entity = project.entities[0];
    if (
      entity.geometry?.kind !== "generated" ||
      !("backend" in entity.geometry.job)
    )
      throw Error("Expected a generated recipe.");
    const recipe = entity.geometry.job.recipe;
    const outputNode = recipe.nodes.find((node) => node.id === recipe.output);
    if (outputNode?.kind !== "transform") throw Error("Expected a fit.");
    const lowered = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: "boulder",
        expectedRevision: recipe.revision,
        replacements: [{ ...outputNode, rotation: [0, 0.3, 0] }],
      },
      false,
      true,
      project,
    );
    const patched = applyCommands(project, [lowered]);
    const geometry = patched.entities[0].geometry;
    if (geometry?.kind !== "generated" || !("backend" in geometry.job))
      throw Error("Expected a generated recipe.");
    // The edited recipe is no longer the generator's; its shading stays.
    expect(geometry.job.authoring).toBeUndefined();
    expect(geometry.job.recipe.revision).toBe(recipe.revision + 1);
    expect(geometry.job.recipe.shading).toEqual(recipe.shading);
  });
});

describe("authoring snapshots", () => {
  const palette = ["#4b7d38", "#8a8478", "#78c8e4", "#c0392b", "#2f6a3c"];
  function world(kind: "generator" | "box") {
    const specs = allGeneratorSpecs();
    const commands: unknown[] = [];
    for (let index = 0; index < 30; index += 1) {
      const spec = specs[index % specs.length];
      const id = `object-${index}`;
      commands.push({
        type: "reserve_entity",
        entity: {
          id,
          label: `${spec.generator} ${spec.params.style}`,
          position: [index * 3, 0, 0],
          scale: [1, 1, 1],
          color: palette[index % palette.length],
          stage: "seed",
        },
      });
      if (kind === "generator")
        commands.push(
          ...expandDetailCommand(
            {
              type: "set_geometry",
              id,
              geometry: { ...spec, seed: index },
            },
            { surfaceSlotEditing: true },
          ),
        );
      else
        commands.push({
          type: "set_geometry",
          id,
          geometry: {
            kind: "custom",
            parts: [
              {
                shape: "box",
                position: [0, spec.size[1] / 2, 0],
                scale: spec.size,
                color: palette[index % palette.length],
              },
            ],
          },
        });
    }
    const project = applyCommands(fixedProject(`snapshot-${kind}`), commands);
    return projectSchema.parse({
      ...project,
      entities: project.entities.map((entity) => ({
        ...entity,
        stage: "ready",
      })),
    });
  }

  it("leaves snapshots unchanged while the flag is off", () => {
    const project = world("generator");
    expect(modelingSceneSnapshot(project)).toEqual({
      ...compactSceneGeometry(project),
      messages: [],
    });
  });

  it("sends generator objects as their compact spec", () => {
    const generatorWorld = world("generator");
    const boxWorld = world("box");
    const full = JSON.stringify(modelingSceneSnapshot(generatorWorld));
    const compact = JSON.stringify(
      modelingSceneSnapshot(generatorWorld, { compactGenerators: true }),
    );
    const boxes = JSON.stringify(
      modelingSceneSnapshot(boxWorld, { compactGenerators: true }),
    );
    console.info(
      `30-object snapshot: generator recipes ${full.length} B, compact specs ${compact.length} B, single-box customs ${boxes.length} B`,
    );
    expect(compact.length).toBeLessThanOrEqual(boxes.length * 1.1);
    expect(compact.length).toBeLessThan(512 * 1024);
    expect(compact.length).toBeLessThan(full.length / 5);
    const snapshot = modelingSceneSnapshot(generatorWorld, {
      compactGenerators: true,
      selectedId: "object-3",
    });
    const kinds = snapshot.entities.map(
      (entity) => (entity.geometry as { kind?: string } | undefined)?.kind,
    );
    expect(kinds.filter((kind) => kind === "detail")).toHaveLength(29);
    // The selected object keeps its full recipe so it can be patched.
    expect(snapshot.entities[3].geometry?.kind).toBe("generated");
  });

  it("keeps the full recipe when it no longer matches its spec", () => {
    const project = world("generator");
    const entity = project.entities[0];
    if (
      entity.geometry?.kind !== "generated" ||
      !("backend" in entity.geometry.job)
    )
      throw Error("Expected a generated recipe.");
    const edited = projectSchema.parse({
      ...project,
      entities: [
        {
          ...entity,
          geometry: {
            ...entity.geometry,
            job: {
              ...entity.geometry.job,
              recipe: {
                ...entity.geometry.job.recipe,
                revision: entity.geometry.job.recipe.revision + 1,
              },
            },
          },
        },
        {
          ...project.entities[1],
          geometry: { ...project.entities[1].geometry!, tint: "#ff0000" },
        },
        ...project.entities.slice(2),
      ],
    });
    const snapshot = modelingSceneSnapshot(edited, { compactGenerators: true });
    expect(snapshot.entities[0].geometry?.kind).toBe("generated");
    expect(snapshot.entities[1].geometry?.kind).toBe("generated");
    expect(
      (snapshot.entities[2].geometry as { kind?: string } | undefined)?.kind,
    ).toBe("detail");
  });

  it("compacts from recorded digests without rebuilding any recipe", () => {
    const project = world("generator");
    const builds = detailGenerators.map((generator) =>
      vi.spyOn(generator, "build"),
    );
    try {
      const snapshot = modelingSceneSnapshot(project, {
        compactGenerators: true,
      });
      expect(
        snapshot.entities.filter(
          (entity) =>
            (entity.geometry as { kind?: string } | undefined)?.kind ===
            "detail",
        ),
      ).toHaveLength(30);
      for (const build of builds) expect(build).not.toHaveBeenCalled();
    } finally {
      for (const build of builds) build.mockRestore();
    }
    // Provenance whose spec or recipe digest does not match keeps the recipe.
    const entity = project.entities[0];
    if (
      entity.geometry?.kind !== "generated" ||
      !("backend" in entity.geometry.job) ||
      !entity.geometry.job.authoring ||
      !("generator" in entity.geometry.job.authoring)
    )
      throw Error("Expected generator provenance.");
    const { authoring } = entity.geometry.job;
    const tampered = [
      { ...authoring, recipeHash: "0".repeat(64) },
      { ...authoring, specHash: "0".repeat(64) },
      {
        ...authoring,
        generator: {
          ...authoring.generator,
          seed: authoring.generator.seed + 1,
        },
      },
    ].map((provenance) =>
      projectSchema.parse({
        ...project,
        entities: [
          {
            ...entity,
            geometry: {
              ...entity.geometry,
              job: { ...entity.geometry.job, authoring: provenance },
            },
          },
        ],
      }),
    );
    for (const world of tampered)
      expect(
        modelingSceneSnapshot(world, { compactGenerators: true }).entities[0]
          .geometry?.kind,
      ).toBe("generated");
  });
});

describe("flag-on transcript", () => {
  const specs = [
    ["conifer", "fir", [2.4, 5, 2.4]],
    ["conifer", "snowy", [2, 4.5, 2]],
    ["broadleaf", "oak", [4, 5, 4]],
    ["bush", "berry", [1.2, 0.9, 1.2]],
    ["bush", "hedge", [3, 1, 0.8]],
    ["rock", "cluster", [1.6, 0.9, 1.3]],
    ["crystal-cluster", "spire", [0.8, 1.2, 0.8]],
    ["mushroom", "toadstool", [0.4, 0.5, 0.4]],
    ["plant", "fern", [0.7, 0.6, 0.7]],
    ["plant", "lily", [1.2, 0.4, 1.2]],
  ] as const;

  async function flagOnModules() {
    vi.resetModules();
    vi.doMock("../src/lib/detail-generators/flags", () => ({
      DETAIL_GENERATORS_MODEL_FACING: true,
    }));
    return {
      harness: await import("./fixtures/detail-generators/replay-harness"),
      protocol: await import("../src/lib/protocol"),
      bundle: await import("../src/lib/generated-bundle"),
      models: await import("../src/lib/generated-models"),
      publication: await import("../src/lib/server/publication-artifact"),
    };
  }

  afterEach(() => {
    vi.doUnmock("../src/lib/detail-generators/flags");
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("streams ten detail commands as generated records that bundle and publish", async () => {
    const { harness, protocol, bundle, models, publication } =
      await flagOnModules();
    const records: unknown[] = [];
    specs.forEach(([generator, style], index) =>
      records.push({
        type: "reserve_entity",
        entity: {
          id: `detail-${index}`,
          label: `${style} ${generator}`,
          position: [index * 5, 0, 0],
          scale: [1, 1, 1],
          color: "#6a8f4e",
          stage: "seed",
        },
      }),
    );
    specs.forEach(([generator, style, size], index) =>
      records.push({
        type: "set_geometry",
        id: `detail-${index}`,
        geometry: {
          kind: "detail",
          generator,
          seed: 100 + index,
          size,
          params: { style },
        },
      }),
    );
    records.push({ type: "commit_revision", message: "A detailed glade." });
    const result = await harness.runReplay({
      name: "flag-on",
      model: "synthetic",
      outputFormat: "ndjson",
      browserModeling: true,
      surfaceSlotEditing: true,
      prompt: "Build a detailed forest glade.",
      project: () => harness.fixedProject("flag-on-glade"),
      records: () => records,
    });
    const streamed = result.records
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const generated = streamed.filter(
      (record) =>
        record.type === "set_geometry" &&
        (record.geometry as { kind?: string }).kind === "generated",
    );
    expect(generated).toHaveLength(10);
    expect(
      streamed.some(
        (record) =>
          record.type === "set_geometry" &&
          (record.geometry as { kind?: string }).kind === "detail",
      ),
    ).toBe(false);
    expect(streamed.at(-1)?.type).toBe("commit_revision");
    for (const record of generated) {
      const job = (
        record.geometry as {
          job: { authoring?: { generator?: { id: string } } };
        }
      ).job;
      expect(job.authoring?.generator?.id).toBeDefined();
    }
    // The editor applies each streamed record with the stored shape.
    let project = harness.fixedProject("flag-on-glade");
    project = harness.applyCommands(
      project,
      streamed.map((record) =>
        protocol.parseModelCommandForProcessing(
          record,
          false,
          true,
          project,
          true,
        ),
      ),
    );
    // Bake each recipe as the editor does and attach the model metadata.
    const manifold = await loadManifold();
    const glbs = new Map<string, Uint8Array>();
    const metadata = new Map<string, unknown>();
    const entities = [];
    for (const entity of project.entities) {
      const geometry = entity.geometry;
      if (
        geometry?.kind !== "generated" ||
        !("backend" in geometry.job) ||
        geometry.job.backend !== "browser-manifold"
      )
        throw Error("Expected a generated recipe.");
      const baked = bakeDetailRecipe(
        manifold,
        geometry.job.recipe,
        entity.color,
      );
      expect(baked.glb.byteLength).toBeLessThanOrEqual(GLB_BUDGET_BYTES);
      const model = await models.describeGeneratedModel(baked.glb, {
        source: "browser-manifold",
        kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
        bounds: baked.bounds as never,
      });
      glbs.set(model.sha256, baked.glb);
      metadata.set(model.sha256, model);
      entities.push({
        ...entity,
        stage: "ready",
        geometry: { ...geometry, model },
      });
    }
    const ready = protocol.projectSchema.parse({ ...project, entities });
    const files = await bundle.bundleGeneratedAssets(ready, async (hash) => ({
      glb: glbs.get(hash)!,
      metadata: metadata.get(hash) as never,
    }));
    expect(Object.keys(files)).toHaveLength(glbs.size + 1);
    const publicationFiles = [
      { file: "index.html", data: "<html></html>" },
      { file: "project.json", data: JSON.stringify(ready) },
      { file: "runtime.js", data: "console.log('runtime');" },
      { file: "runtime.css", data: "body{}" },
      { file: "generated-geometry-worker.js", data: "self.onmessage=()=>{}" },
      { file: "asset-geometry-worker.js", data: "self.onmessage=()=>{}" },
      ...Object.entries(files).map(([file, data]) => ({ file, data })),
    ];
    const artifact = publication.makePublicationManifest(
      ready.id,
      ready.revision,
      publicationFiles,
    );
    const responses = new Map<string, Response>([
      [publication.PUBLICATION_MANIFEST_FILE, new Response(artifact.data)],
      ...publicationFiles.map(
        ({ file, data }) =>
          [
            file,
            new Response(
              typeof data === "string"
                ? data
                : new Blob([data as unknown as BlobPart]),
            ),
          ] as const,
      ),
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | RequestInfo) => {
        const path = new URL(String(input)).pathname.slice(1);
        return responses.get(path) ?? new Response("missing", { status: 404 });
      }),
    );
    await expect(
      publication.verifyPublicationArtifacts({
        deploymentUrl: "https://orb.vercel.app",
        projectId: ready.id,
        revision: ready.revision,
        expectedDigest: artifact.digest,
      }),
    ).resolves.toBeUndefined();
  }, 120_000);

  it("adds named library surfaces for a textured finish", async () => {
    const { harness } = await flagOnModules();
    const result = await harness.runReplay({
      name: "flag-on-textured",
      model: "synthetic",
      outputFormat: "ndjson",
      browserModeling: true,
      surfaceSlotEditing: true,
      prompt: "A snowy fir.",
      project: () => harness.fixedProject("flag-on-textured"),
      records: () => [
        {
          type: "reserve_entity",
          entity: {
            id: "fir",
            label: "Snowy fir",
            position: [0, 0, 0],
            scale: [1, 1, 1],
            color: "#2c5e45",
            stage: "seed",
          },
        },
        {
          type: "set_geometry",
          id: "fir",
          geometry: {
            kind: "detail",
            generator: "conifer",
            seed: 3,
            size: [2, 4, 2],
            params: { style: "snowy", finish: "textured" },
          },
        },
        { type: "commit_revision", message: "A snowy fir." },
      ],
    });
    const types = result.records
      .trim()
      .split("\n")
      .map((line) => (JSON.parse(line) as { type: string }).type);
    expect(types).toEqual([
      "reserve_entity",
      "set_geometry",
      "set_surface",
      "set_surface",
      "commit_revision",
    ]);
  }, 60_000);

  /** One provider round in the json-object envelope. */
  function chatRound(commands: unknown[]) {
    return new Response(
      `data: ${JSON.stringify({
        choices: [
          {
            delta: { content: JSON.stringify({ commands }) },
            finish_reason: "stop",
          },
        ],
      })}\n\ndata: [DONE]\n\n`,
    );
  }
  const rockEntity = (id: string) => ({
    type: "reserve_entity",
    entity: {
      id,
      label: "Rock",
      position: [id === "rock-a" ? 0 : 3, 0, 0],
      scale: [1, 1, 1],
      color: "#888888",
      stage: "seed",
    },
  });
  const rockSpec = (id: string, style: string) => ({
    type: "set_geometry",
    id,
    geometry: {
      kind: "detail",
      generator: "rock",
      seed: 3,
      size: [1, 1, 1],
      params: { style },
    },
  });
  const rockCommit = { type: "commit_revision", message: "Two rocks." };
  const rockStyleError =
    'Detail generator rock rejected its params: style: Invalid option: expected one of "boulder"|"slab"|"spire"|"cluster".';

  async function flagOnGenerate(
    rounds: Response[],
    streamFeatures?: { rejectedRecords: boolean },
  ) {
    const { harness } = await flagOnModules();
    const { generateCommands } = await import("../src/lib/server/generation");
    const { OPENAI_DEFAULT_MODEL } =
      await import("../src/lib/openai-model-catalog");
    vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "");
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "0");
    const bodies: string[] = [];
    const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ""));
      const round = rounds.shift();
      if (!round) throw Error("unexpected extra provider call");
      return round;
    });
    vi.stubGlobal("fetch", fetcher);
    const claim = vi.fn(async () => true);
    const stream = await generateCommands({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key: "sk-synthetic-test-key-0000",
      browserModeling: true,
      surfaceSlotEditing: true,
      prompt: "Two rocks.",
      project: harness.fixedProject("flag-on-invalid"),
      signal: new AbortController().signal,
      keepaliveIntervalMs: 0,
      outputFormat: "json-object",
      claimGenerationContinuation: claim,
      ...(streamFeatures ? { streamFeatures } : {}),
    });
    const output = (await new Response(stream).text())
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    // The repair request is the last user message of the second body.
    const repair = bodies[1]
      ? (JSON.parse(
          (
            JSON.parse(bodies[1]) as {
              messages: { role: string; content: string }[];
            }
          ).messages.at(-1)!.content,
        ) as Record<string, unknown>)
      : undefined;
    return { output, bodies, repair, claim };
  }
  const generatedIds = (output: Record<string, unknown>[]) =>
    output
      .filter(
        (record) =>
          record.type === "set_geometry" &&
          (record.geometry as { kind?: string }).kind === "generated",
      )
      .map(({ id }) => id);

  it("skips a rejected detail spec as a rejected record and repairs it with the generator's message", async () => {
    const { output, bodies, repair, claim } = await flagOnGenerate(
      [
        chatRound([
          rockEntity("rock-a"),
          rockEntity("rock-b"),
          rockSpec("rock-a", "castle"),
          rockSpec("rock-b", "boulder"),
          rockCommit,
        ]),
        chatRound([rockSpec("rock-a", "slab"), rockCommit]),
      ],
      { rejectedRecords: true },
    );
    // The invalid spec is a typed rejected record; its valid sibling builds.
    expect(output).toContainEqual(
      expect.objectContaining({
        type: "scene_command_rejected",
        commandType: "set_geometry",
        failure: "rejected",
      }),
    );
    expect(bodies).toHaveLength(2);
    expect(claim).toHaveBeenCalledOnce();
    // The held-commit repair round names the field the model must fix.
    expect(repair?.reason).toBe("rejected-add-on");
    const [skipped] = repair?.skippedCommands as {
      commandType: string;
      modelBuildError?: string;
      rejectedCommand?: unknown;
    }[];
    expect(skipped.commandType).toBe("set_geometry");
    expect(skipped.modelBuildError).toBe(rockStyleError);
    expect(skipped.rejectedCommand).toEqual(rockSpec("rock-a", "castle"));
    // The repaired spec builds and nothing is reported missing.
    expect(generatedIds(output)).toEqual(["rock-b", "rock-a"]);
    expect(output.at(-2)).toEqual({
      type: "scene_command_skips",
      version: 1,
      unresolved: [],
    });
    expect(output.at(-1)).toEqual(rockCommit);
  }, 60_000);

  it("sends the generator's message to the repair round when records are not isolated", async () => {
    const { output, bodies, repair } = await flagOnGenerate([
      chatRound([
        rockEntity("rock-a"),
        rockEntity("rock-b"),
        rockSpec("rock-a", "castle"),
        rockSpec("rock-b", "boulder"),
        rockCommit,
      ]),
      chatRound([
        rockSpec("rock-a", "slab"),
        rockSpec("rock-b", "boulder"),
        rockCommit,
      ]),
    ]);
    expect(bodies).toHaveLength(2);
    expect(repair?.reason).toBe("rejected-command");
    expect(repair?.modelBuildError).toBe(rockStyleError);
    expect(repair?.rejectedCommand).toEqual(rockSpec("rock-a", "castle"));
    expect(generatedIds(output)).toEqual(["rock-a", "rock-b"]);
    expect(output.at(-1)).toEqual(rockCommit);
  }, 60_000);
});
