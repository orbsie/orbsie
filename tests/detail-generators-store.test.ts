// The editor path for server-expanded detail generator records: the parallel
// geometry prefetch must accept the stored recipe shape (shading) and its
// generator provenance, and the ordered path must apply the same record and
// keep that provenance with the baked model.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  append: vi.fn(),
  upload: vi.fn(),
  browserBuild: vi.fn(),
  db: new Map<string, unknown>(),
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: mocks.append,
  cancelCloudGenerationRun: async () => undefined,
}));
vi.mock("../src/lib/cloud-generated-models", () => ({
  uploadCloudGeneratedModels: mocks.upload,
  downloadCloudGeneratedModels: async () => true,
}));
vi.mock("../src/lib/browser-modeling-connection", () => ({
  buildBrowserModel: mocks.browserBuild,
}));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(mocks.db.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    mocks.db.set(key, structuredClone(change(mocks.db.get(key))));
  },
}));
import { expandDetailCommand } from "../src/lib/detail-generators/expand";
import {
  applyOperation,
  blankProject,
  type Envelope,
} from "../src/lib/protocol";
import { useOrb, type GenerationJournalConnection } from "../src/lib/store";
import {
  generationRunSchema,
  type GenerationRun,
} from "../src/lib/generation-journal";

let durable: GenerationRun;
const journal: GenerationJournalConnection = {
  isCurrent: () => true,
  begin: async (project, id, prompt, selected) =>
    (durable = {
      id,
      projectId: project.id,
      sequence: 0,
      state: "running",
      checkpoint: project,
      prompt,
      selected,
      baseRevision: project.revision,
      cloudBaselineCurrent: true,
    }),
};
const connection = { provider: "free" as const, model: "", key: "" };
const metadata = {
  version: 1,
  sha256: "d".repeat(64),
  bytes: 32,
  source: "browser-manifold" as const,
  kernelVersion: "3.3.2",
  bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
  createdAt: "2026-12-15T00:00:00.000Z",
};

function accept(envelope: Envelope) {
  durable = generationRunSchema.parse({
    ...durable,
    sequence: envelope.sequence,
    state: envelope.command.type === "commit_revision" ? "complete" : "running",
    checkpoint: applyOperation(durable.checkpoint, envelope, {
      runId: durable.id,
      sequence: durable.sequence,
      seen: new Set(),
    }).project,
  });
  return durable;
}

beforeEach(() => {
  mocks.db.clear();
  mocks.append
    .mockReset()
    .mockImplementation(async (envelope: Envelope) => accept(envelope));
  mocks.upload.mockReset().mockResolvedValue(true);
  mocks.browserBuild.mockReset().mockResolvedValue(metadata);
  vi.stubGlobal("Worker", class {});
  useOrb.getState().load(blankProject());
});
afterEach(() => {
  useOrb.getState().stop();
  vi.unstubAllGlobals();
});

it("prefetches and applies a server-expanded detail record with its provenance", async () => {
  const [expanded] = expandDetailCommand(
    {
      type: "set_geometry",
      id: "boulder",
      geometry: {
        kind: "detail",
        generator: "rock",
        seed: 7,
        size: [1, 1, 1],
        params: { style: "boulder" },
      },
    },
    { surfaceSlotEditing: true },
  );
  if (
    expanded.type !== "set_geometry" ||
    expanded.geometry.kind !== "generated" ||
    !("backend" in expanded.geometry.job) ||
    expanded.geometry.job.backend !== "browser-manifold"
  )
    throw Error("Expected an expanded browser recipe.");
  const { recipe, authoring } = expanded.geometry.job;
  // Rocks rely on the stored-only shading field the prefetch must accept.
  expect(recipe.shading).toEqual({ creaseDegrees: 0.5 });
  expect(authoring && "generator" in authoring).toBe(true);
  const records = [
    {
      type: "reserve_entity",
      entity: {
        id: "boulder",
        label: "Boulder",
        position: [0, 0, 0],
        color: "#7d776c",
      },
    },
    expanded,
    { type: "commit_revision", message: "A boulder." },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response(
          records.map((record) => JSON.stringify(record)).join("\n") + "\n",
        ),
    ),
  );

  await useOrb.getState().run("A boulder", connection, journal);

  // One bake: the parallel prefetch, with the stored recipe and its shading.
  expect(mocks.browserBuild).toHaveBeenCalledOnce();
  const [built, options] = mocks.browserBuild.mock.calls[0];
  expect(built).toEqual(recipe);
  expect(options).toMatchObject({ color: "#7d776c", allowParallel: true });
  // The ordered path applied the record and kept the generator provenance.
  expect(
    mocks.append.mock.calls.map(
      ([envelope]) => (envelope as Envelope).command.type,
    ),
  ).toEqual(["reserve_entity", "set_geometry", "commit_revision"]);
  const boulder = useOrb
    .getState()
    .project.entities.find(({ id }) => id === "boulder");
  expect(boulder?.geometry).toMatchObject({
    kind: "generated",
    job: { backend: "browser-manifold", recipe, authoring },
    model: metadata,
  });
  expect(durable.state).toBe("complete");
});
