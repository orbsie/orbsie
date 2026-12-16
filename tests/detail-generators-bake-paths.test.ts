// Bake paths a shaded generator recipe crosses outside the generator code:
// the editor's model cache, the server preflight worker and the initial
// authoring bake. A shaded recipe must bake to the same bytes everywhere,
// keep its own cache entry, and keep its generator provenance.
import { build } from "esbuild";
import { copyFile, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Module from "manifold-3d";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  BROWSER_MANIFOLD_KERNEL_VERSION,
  type BrowserModelRecipe,
} from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { expandDetailCommand } from "../src/lib/detail-generators/expand";
import type { DetailGeneratorProvenance } from "../src/lib/detail-generators/schema";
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
  createSceneBinding,
  initialSceneProvenance,
  updateSceneProvenance,
} from "../src/lib/scene-binding";
import { materializeInitialAuthoringGeometry } from "../src/lib/server/initial-authoring-geometry";
import { createManifoldPreflight } from "../src/lib/server/manifold-preflight";

const ROCK_COLOR = "#7d776c";

function expandedRock(seed: number) {
  const [command] = expandDetailCommand(
    {
      type: "set_geometry",
      id: "boulder",
      geometry: {
        kind: "detail",
        generator: "rock",
        seed,
        size: [1.2, 0.9, 1],
        params: { style: "boulder" },
      },
    },
    { surfaceSlotEditing: true },
  );
  if (
    command.type !== "set_geometry" ||
    command.geometry.kind !== "generated" ||
    !("backend" in command.geometry.job) ||
    command.geometry.job.backend !== "browser-manifold" ||
    !command.geometry.job.authoring ||
    !("generator" in command.geometry.job.authoring)
  )
    throw Error("Expected an expanded generator recipe.");
  return {
    command,
    recipe: command.geometry.job.recipe,
    provenance: command.geometry.job.authoring as DetailGeneratorProvenance,
  };
}

function unshaded({ shading: _shading, ...recipe }: BrowserModelRecipe) {
  return recipe;
}

describe("editor model cache", () => {
  afterEach(() => {
    vi.doUnmock("../src/lib/browser-modeling-queue");
    vi.doUnmock("../src/lib/browser-modeling-glb");
    vi.doUnmock("../src/lib/generated-models");
    vi.resetModules();
  });

  it("bakes a recipe with and without shading as separate cache entries", async () => {
    const evaluation = {
      vertices: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2]),
      bounds: {
        min: [-1, -1, 0] as [number, number, number],
        max: [1, 1, 0] as [number, number, number],
      },
      statistics: { triangles: 1, vertices: 3, bytes: 48 },
    };
    const plainGlb = new Uint8Array([1, 2, 3]);
    const shadedGlb = new Uint8Array([4, 5, 6]);
    const evaluate = vi.fn().mockResolvedValue(evaluation);
    const bake = vi.fn(
      (_evaluation: unknown, options: { creaseDegrees?: number }) =>
        options.creaseDegrees === undefined ? plainGlb : shadedGlb,
    );
    const save = vi.fn(async (glb: Uint8Array) => ({
      version: 1,
      sha256: (glb === plainGlb ? "a" : "b").repeat(64),
      bytes: 3,
      source: "browser-manifold" as const,
      kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
      bounds: evaluation.bounds,
      createdAt: "2026-12-15T00:00:00.000Z",
    }));
    vi.doMock("../src/lib/browser-modeling-queue", async (importOriginal) => ({
      ...(await importOriginal<
        typeof import("../src/lib/browser-modeling-queue")
      >()),
      evaluateBrowserModelRecipeInWorker: evaluate,
    }));
    vi.doMock("../src/lib/browser-modeling-glb", async (importOriginal) => ({
      ...(await importOriginal<
        typeof import("../src/lib/browser-modeling-glb")
      >()),
      bakeBrowserModelGLB: bake,
    }));
    vi.doMock("../src/lib/generated-models", () => ({
      saveGeneratedModel: save,
    }));
    vi.resetModules();
    const { buildBrowserModel } =
      await import("../src/lib/browser-modeling-connection");
    const { recipe } = expandedRock(11);
    const plain = unshaded(recipe);
    const options = { color: ROCK_COLOR };

    const first = await buildBrowserModel(plain, options);
    const second = await buildBrowserModel(recipe, options);
    expect(first.sha256).toBe("a".repeat(64));
    expect(second.sha256).toBe("b".repeat(64));
    // Shading changes only the baked normals: one shared evaluation.
    expect(evaluate).toHaveBeenCalledOnce();
    expect(bake.mock.calls.map(([, bakeOptions]) => bakeOptions)).toEqual([
      { color: ROCK_COLOR },
      { color: ROCK_COLOR, creaseDegrees: 0.5 },
    ]);
    // Each variant is its own cache entry; neither replaces the other.
    expect((await buildBrowserModel(plain, options)).sha256).toBe(
      "a".repeat(64),
    );
    expect((await buildBrowserModel(recipe, options)).sha256).toBe(
      "b".repeat(64),
    );
    expect(bake).toHaveBeenCalledTimes(2);
  });
});

describe("server bakes of a shaded generator recipe", () => {
  // An isolated copy of the preflight worker, so this file never races other
  // test files that rebuild the shared .orbsie worker.
  let root: string;
  let browserBake: (
    recipe: BrowserModelRecipe,
    color: string,
  ) => Promise<string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "detail-preflight-"));
    const workerDirectory = join(root, ".orbsie/manifold-preflight");
    await mkdir(workerDirectory, { recursive: true });
    await mkdir(join(root, "public/modeling"), { recursive: true });
    await symlink(
      resolve("node_modules/manifold-3d/manifold.wasm"),
      join(root, "public/modeling/manifold.wasm"),
    );
    await copyFile(
      resolve(
        "node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm",
      ),
      join(workerDirectory, "emscripten-module.wasm"),
    );
    await build({
      entryPoints: [resolve("src/lib/server/manifold-preflight-worker.ts")],
      bundle: true,
      minify: true,
      format: "esm",
      platform: "node",
      target: "node22",
      outfile: join(workerDirectory, "worker.mjs"),
      logLevel: "silent",
    });
    const wasm = await Module();
    wasm.setup();
    browserBake = async (recipe, color) => {
      // The editor's bake: kernel evaluation, then the recipe's crease.
      const mesh = evaluateManifoldBrowserModelRecipe(recipe, wasm);
      const glb = bakeBrowserModelGLB(mesh, {
        color,
        ...(recipe.shading
          ? { creaseDegrees: recipe.shading.creaseDegrees }
          : {}),
      });
      return (
        await describeGeneratedModel(glb, {
          source: "browser-manifold",
          kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
          bounds: mesh.bounds,
        })
      ).sha256;
    };
  }, 60_000);
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("gives the preflight bake and the editor bake the same bytes", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(root);
    const { recipe } = expandedRock(19);
    const worker = createManifoldPreflight(new AbortController().signal);
    try {
      const shaded = await worker.bake(
        { backend: "browser-manifold", recipe },
        ROCK_COLOR,
      );
      if (shaded.status !== "baked") throw Error(`Bake ${shaded.status}.`);
      expect(shaded.recipe).toEqual(recipe);
      expect(shaded.metadata.sha256).toBe(
        await browserBake(recipe, ROCK_COLOR),
      );
      const plain = await worker.bake(
        { backend: "browser-manifold", recipe: unshaded(recipe) },
        ROCK_COLOR,
      );
      if (plain.status !== "baked") throw Error(`Bake ${plain.status}.`);
      // The crease reached the worker's bake: the bytes differ.
      expect(plain.metadata.sha256).not.toBe(shaded.metadata.sha256);
      expect(plain.metadata.sha256).toBe(
        await browserBake(unshaded(recipe), ROCK_COLOR),
      );
    } finally {
      await worker.close();
    }
  }, 60_000);

  it("keeps generator provenance through the initial authoring bake", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(root);
    const { command, recipe, provenance } = expandedRock(23);
    const entity: Entity = {
      id: "boulder",
      label: "Boulder",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      color: ROCK_COLOR,
      stage: "ready",
      geometry: { kind: "rock", detail: "refined" },
    };
    const initial: Project = { ...blankProject(), entities: [entity] };
    const sidecar = initialSceneProvenance(initial);
    let project = initial;
    let cursor: Cursor = { runId: "generation", sequence: 0, seen: new Set() };
    for (const next of [
      command,
      { type: "commit_revision", message: "A boulder." },
    ] as ModelCommand[]) {
      ({ project, cursor } = applyModelOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: cursor.runId,
          operationId: String(cursor.sequence + 1),
          sequence: cursor.sequence + 1,
          baseRevision: project.revision,
          command: next,
        },
        cursor,
      ));
      updateSceneProvenance(sidecar, next, project);
    }
    const binding = await createSceneBinding(project, sidecar);
    const candidate = await materializeInitialAuthoringGeometry(
      compactSceneGeometry(project),
      sidecar,
      binding,
      new AbortController().signal,
    );
    if (!candidate) throw Error("Expected the committed candidate to bake.");
    const geometry = candidate.entities[0].geometry;
    if (
      geometry?.kind !== "generated" ||
      !("backend" in geometry.job) ||
      geometry.job.backend !== "browser-manifold"
    )
      throw Error("Expected a baked browser recipe.");
    expect(geometry.job.authoring).toEqual(provenance);
    expect(geometry.job.recipe).toEqual(recipe);
    expect(geometry.model?.sha256).toBe(await browserBake(recipe, ROCK_COLOR));
    // Provenance is derived metadata: the scene binding is unchanged.
    expect((await createSceneBinding(candidate)).digest).toBe(binding.digest);
  }, 60_000);
});
