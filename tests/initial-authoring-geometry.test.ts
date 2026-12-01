import { execFileSync } from "node:child_process";
import Module from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  parseBrowserModelRecipe,
  type BrowserModelRecipe,
} from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { hashBrowserProceduralSource } from "../src/lib/browser-procedural";
import { evaluateBrowserProceduralSource } from "../src/lib/browser-procedural-evaluator";
import { describeGeneratedModel } from "../src/lib/generated-models";
import {
  applyModelOperation,
  blankProject,
  compactSceneGeometry,
  type Cursor,
  type Entity,
  type ModelCommand,
  type Project,
} from "../src/lib/protocol";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
  initialSceneProvenance,
  updateSceneProvenance,
} from "../src/lib/scene-binding";
import { materializeInitialAuthoringGeometry } from "../src/lib/server/initial-authoring-geometry";
import * as manifoldPreflight from "../src/lib/server/manifold-preflight";

const source = {
  version: 1,
  language: "quickjs",
  seed: 20,
  code: "({version:1,revision:0,output:'deck',nodes:[{id:'deck',kind:'box',size:[4,0.5,3]}]})",
} as const;
const deckColor = "#345678";
const beamColor = "#473523";
const beamRecipe = parseBrowserModelRecipe({
  version: 1,
  revision: 0,
  output: "cedar",
  nodes: [
    { id: "beam", kind: "box", size: [3, 1, 2] },
    { id: "cedar", kind: "material", input: "beam", color: "#ac937d" },
  ],
});

function readyEntity(id: string, color = "#415060"): Entity {
  return {
    id,
    label: id,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color,
    stage: "ready",
    geometry: { kind: "rock", detail: "refined" },
  };
}

function shadowFor(initial: Project, commands: ModelCommand[]) {
  const provenance = initialSceneProvenance(initial);
  let project = initial;
  let cursor: Cursor = { runId: "generation", sequence: 0, seen: new Set() };
  for (const command of commands) {
    ({ project, cursor } = applyModelOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        operationId: String(cursor.sequence + 1),
        sequence: cursor.sequence + 1,
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
    updateSceneProvenance(provenance, command, project);
  }
  return { project, provenance };
}

describe("initial authoring geometry materialization", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["scripts/build-modeling-worker.mjs"]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("matches browser bakes and keeps linked instances, assignments, and existing geometry", async () => {
    const wasm = await Module();
    wasm.setup();
    async function browserMesh(recipe: BrowserModelRecipe, color: string) {
      const mesh = evaluateManifoldBrowserModelRecipe(recipe, wasm);
      return describeGeneratedModel(bakeBrowserModelGLB(mesh, { color }), {
        source: "browser-manifold",
        kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
        bounds: mesh.bounds,
      });
    }

    const existing = readyEntity("existing");
    existing.geometry = {
      kind: "generated",
      job: { backend: "browser-manifold", recipe: beamRecipe },
      collision: "none",
      detail: "refined",
      model: await browserMesh(beamRecipe, existing.color),
    };
    const fixture = blankProject();
    fixture.entities = [
      readyEntity("deck", deckColor),
      readyEntity("beam", beamColor),
      readyEntity("rock"),
      existing,
    ];
    const { project, provenance } = shadowFor(fixture, [
      {
        type: "set_geometry",
        id: "deck",
        geometry: {
          kind: "generated",
          job: { backend: "browser-procedural", source },
          detail: "refined",
          collision: "platform",
          tint: "#656168",
        },
      },
      {
        type: "duplicate_entity",
        id: "deck-copy",
        sourceId: "deck",
        label: "Deck copy",
        position: [4, 1, 0],
        rotation: [0, 1, 0],
        scale: [2, 1, 1],
        linked: true,
      },
      { type: "set_material", id: "deck", color: "#154201" },
      {
        type: "set_surface",
        id: "deck-copy",
        surface: { id: "green-veined-marble", repeatMeters: 2 },
      },
      {
        type: "set_geometry",
        id: "beam",
        geometry: {
          kind: "generated",
          job: { backend: "browser-manifold", recipe: beamRecipe },
          detail: "refined",
          collision: "none",
          tint: "#104052",
        },
      },
      {
        type: "set_surface",
        id: "beam",
        slot: "cedar",
        surface: { id: "green-veined-marble" },
      },
      {
        type: "duplicate_entity",
        id: "beam-copy",
        sourceId: "beam",
        label: "Beam copy",
        position: [0, 3, 1],
        linked: true,
      },
      { type: "commit_revision", message: "Built a deck and two beams." },
    ]);
    const binding = await createSceneBinding(project, provenance);
    const createWorker = manifoldPreflight.createManifoldPreflight;
    const bake = vi.fn();
    vi.spyOn(manifoldPreflight, "createManifoldPreflight").mockImplementation(
      (signal) => {
        const worker = createWorker(signal);
        return {
          ...worker,
          bake(job, color) {
            bake(job, color);
            return worker.bake(job, color);
          },
        };
      },
    );
    const candidate = await materializeInitialAuthoringGeometry(
      compactSceneGeometry(project),
      provenance,
      binding,
      new AbortController().signal,
      new Map([
        ["deck", deckColor],
        ["beam", beamColor],
      ]),
    );
    if (!candidate) throw Error("Expected the committed candidate to bake.");
    expect(bake.mock.calls.map(([job, color]) => [job.backend, color])).toEqual(
      [
        ["browser-procedural", deckColor],
        ["browser-manifold", beamColor],
      ],
    );

    const recipe = await evaluateBrowserProceduralSource(source);
    const browserDeck = await browserMesh(recipe, deckColor);
    const browserBeam = await browserMesh(beamRecipe, beamColor);
    const deckGeometry = {
      kind: "generated",
      detail: "refined",
      collision: "platform",
      tint: "#154201",
      job: {
        backend: "browser-manifold",
        recipe,
        authoring: {
          source,
          sourceHash: await hashBrowserProceduralSource(source),
        },
      },
      model: browserDeck,
    } satisfies Entity["geometry"];
    const beamGeometry = {
      kind: "generated",
      detail: "refined",
      collision: "none",
      tint: "#104052",
      job: { backend: "browser-manifold", recipe: beamRecipe },
      model: browserBeam,
    } satisfies Entity["geometry"];
    const browser: Project = {
      ...project,
      entities: project.entities.map((entity) => {
        const root = entity.geometrySourceId ?? entity.id;
        if (root === "deck") return { ...entity, geometry: deckGeometry };
        if (root === "beam") return { ...entity, geometry: beamGeometry };
        return entity;
      }),
    };
    expect(candidate.entities).toMatchObject(
      browser.entities.map((entity) =>
        entity.geometry?.kind === "generated" && entity.geometry.model
          ? {
              ...entity,
              geometry: {
                ...entity.geometry,
                model: {
                  ...entity.geometry.model,
                  createdAt: expect.any(String),
                },
              },
            }
          : entity,
      ),
    );
    expect(candidate.entities[4].geometry).toBe(candidate.entities[0].geometry);
    expect(candidate.entities[5].geometry).toBe(candidate.entities[1].geometry);
    expect(candidate.entities[2]).toBe(project.entities[2]);
    expect(candidate.entities[3]).toBe(project.entities[3]);
    expect(project.entities[0].geometry).toBeUndefined();
    expect((await createSceneBinding(candidate)).digest).toBe(binding.digest);
    expect(await createGameplayGeometryDigest(candidate)).toBe(
      await createGameplayGeometryDigest(browser),
    );
    expect(browserDeck.bounds).toEqual({
      min: [-2, -0.25, -1.5],
      max: [2, 0.25, 1.5],
    });
    expect((await browserMesh(recipe, "#154201")).sha256).not.toBe(
      browserDeck.sha256,
    );
  });

  it("refuses a mismatched binding, unrecognized shadow geometry, and cancellation before baking", async () => {
    const fixture = blankProject();
    fixture.entities = [readyEntity("unknown")];
    fixture.entities[0].geometry = undefined;
    const sidecar = initialSceneProvenance(fixture);
    const binding = await createSceneBinding(fixture, sidecar);
    const signal = new AbortController().signal;
    const createWorker = manifoldPreflight.createManifoldPreflight;
    const bake = vi.fn();
    vi.spyOn(manifoldPreflight, "createManifoldPreflight").mockImplementation(
      (signal) => ({ ...createWorker(signal), bake }),
    );

    await expect(
      materializeInitialAuthoringGeometry(fixture, sidecar, binding, signal),
    ).resolves.toBeUndefined();
    const validSidecar = new Map([
      [
        "unknown",
        { source, detail: "refined", collision: "platform" } as const,
      ],
    ]);
    const exact = await createSceneBinding(fixture, validSidecar);
    await expect(
      materializeInitialAuthoringGeometry(
        fixture,
        validSidecar,
        { ...exact, digest: "f".repeat(64) },
        signal,
      ),
    ).resolves.toBeUndefined();
    await expect(
      materializeInitialAuthoringGeometry(
        fixture,
        validSidecar,
        exact,
        AbortSignal.abort(),
      ),
    ).resolves.toBeUndefined();
    expect(bake).not.toHaveBeenCalled();
  });

  it("preflights the distinct bake budget before starting a job", async () => {
    const fixture = blankProject();
    fixture.entities = Array.from({ length: 17 }, (_, revision) => ({
      ...readyEntity(`beam-${revision}`),
      geometry: {
        kind: "generated",
        job: {
          backend: "browser-manifold",
          recipe: { ...beamRecipe, revision },
        },
        detail: "refined",
        collision: "none",
      },
    }));
    const provenance = initialSceneProvenance(fixture);
    const binding = await createSceneBinding(fixture, provenance);
    const createWorker = manifoldPreflight.createManifoldPreflight;
    const bake = vi.fn();
    vi.spyOn(manifoldPreflight, "createManifoldPreflight").mockImplementation(
      (signal) => ({ ...createWorker(signal), bake }),
    );
    await expect(
      materializeInitialAuthoringGeometry(
        fixture,
        provenance,
        binding,
        new AbortController().signal,
      ),
    ).resolves.toBeUndefined();
    expect(bake).not.toHaveBeenCalled();
  });
});
