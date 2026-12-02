import { afterEach, expect, it, vi } from "vitest";
import Module from "manifold-3d";
import type { BrowserModelRecipe } from "../src/lib/browser-modeling";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { readGeneratedModel } from "../src/lib/generated-models";
import { compileParametricAssembly } from "../src/lib/parametric-assembly";
import { PARAMETRIC_ASSEMBLY_STREAM_HEADER } from "../src/lib/parametric-assembly-templates";
import {
  applyModelOperation,
  blankProject,
  projectSchema,
  type Cursor,
  type Project,
} from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";
import { generateCommands } from "../src/lib/server/generation";
import { useOrb } from "../src/lib/store";

const fixtures = vi.hoisted(() => ({
  evaluate: vi.fn(),
  db: new Map<string, unknown>(),
}));
vi.mock("../src/lib/browser-modeling-queue", () => ({
  evaluateBrowserModelRecipeInWorker: fixtures.evaluate,
}));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(fixtures.db.get(key)),
  set: async (key: string, value: unknown) => {
    fixtures.db.set(key, structuredClone(value));
  },
  del: async (key: string) => {
    fixtures.db.delete(key);
  },
  update: async (key: string, change: (value: unknown) => unknown) => {
    fixtures.db.set(key, structuredClone(change(fixtures.db.get(key))));
  },
}));

const assembly = {
  version: 1,
  id: "archway",
  template: "opening-frame",
  position: [0, 0, 0],
  parameters: {
    openingWidth: 2.2,
    openingHeight: 3,
    memberWidth: 0.18,
    depth: 0.24,
  },
};
const macro = { type: "build_parametric_assembly", assembly };
const commit = { type: "commit_revision", message: "The frame is ready." };
const widen = {
  type: "revise_parametric_assembly",
  id: "archway",
  expectedRevision: 0,
  parameter: "openingWidth",
  value: 2.5,
};

afterEach(() => vi.unstubAllGlobals());

function providerResponse(commands: unknown[]) {
  const content = JSON.stringify({ commands });
  return new Response(
    `data: ${JSON.stringify({
      choices: [{ delta: { content }, finish_reason: "stop" }],
    })}\n\ndata: [DONE]\n\n`,
  );
}

function sceneRecords(text: string) {
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

async function replay(
  project: Project,
  browserModeling: boolean,
  records: unknown[] = [macro, commit],
  streamAssemblyParameters = true,
) {
  const fetcher = vi.fn(async () => providerResponse(records));
  vi.stubGlobal("fetch", fetcher);
  const commands = await generateCommands({
    provider: "openrouter",
    model: "synthetic",
    key: "fixture-only",
    browserModeling,
    streamAssemblyParameters,
    project,
    prompt: "Build an editable frame around a 2.2 meter opening.",
    signal: new AbortController().signal,
    outputFormat: "json-object",
  });
  return sceneRecords(await new Response(commands).text());
}

function compiledProject() {
  let project = blankProject();
  let cursor: Cursor = {
    runId: "assembly-fixture",
    sequence: 0,
    seen: new Set(),
  };
  for (const command of compileParametricAssembly(assembly).commands) {
    ({ project, cursor } = applyModelOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        operationId: crypto.randomUUID(),
        sequence: cursor.sequence + 1,
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
  }
  return project;
}

it("expands a single model assembly record into editable parts, anchors and one commit", async () => {
  const expected = compileParametricAssembly(assembly);
  const result = await replay(blankProject(), true);
  expect(result.map(({ type }) => type)).toEqual([
    ...expected.commands.map(({ type }) => type),
    "commit_revision",
  ]);
  expect(result).toContainEqual(
    expect.objectContaining({
      type: "create_group",
      group: expect.objectContaining({ id: "archway" }),
    }),
  );
  for (const { id, recipe } of expected.components)
    expect(result).toContainEqual(
      expect.objectContaining({
        type: "set_geometry",
        id,
        geometry: expect.objectContaining({
          job: { backend: "browser-manifold", recipe },
        }),
      }),
    );
  expect(result.at(-1)).toEqual(commit);
});

it("rejects a colliding late part before publishing any of the assembly", async () => {
  const expected = compileParametricAssembly(assembly);
  const collision = expected.components.at(-1)!;
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: collision.id,
        label: "Existing column",
        position: [7, 0, 0],
        stage: "ready",
        geometry: { kind: "rock", detail: "refined" },
      },
    ],
  });
  const result = await replay(project, true);
  expect(result).toHaveLength(1);
  expect(result[0]).toHaveProperty("error");
});

it("preserves the existing capabilities on clients that cannot bake the templates", async () => {
  const result = await replay(blankProject(), false);
  expect(result).toHaveLength(1);
  expect(result[0]).toHaveProperty("error");
});

it("keeps older browser streams compatible with the ordinary assembly component commands", async () => {
  const built = await replay(blankProject(), true, [macro, commit], false);
  expect(built.some(({ type }) => type === "set_geometry")).toBe(true);
  expect(built.some(({ type }) => type === "record_parametric_assembly")).toBe(
    false,
  );
  expect(built.at(-1)).toEqual(commit);
  const edited = await replay(compiledProject(), true, [widen, commit], false);
  expect(edited).toHaveLength(1);
  expect(edited[0]).toHaveProperty("error");
});

it.each([
  "stale-parametric-assembly",
  "missing-parametric-assembly",
  "customized-parametric-assembly",
  "invalid-parametric-assembly-edit",
] as const)(
  "rejects %s before streaming changes to the frame",
  async (reason) => {
    const project = compiledProject();
    const edit = { ...widen };
    switch (reason) {
      case "stale-parametric-assembly":
        edit.expectedRevision = 1;
        break;
      case "missing-parametric-assembly":
        delete project.groups![0].assembly;
        break;
      case "customized-parametric-assembly":
        project.entities[0].position[0] -= 1;
        break;
      case "invalid-parametric-assembly-edit":
        edit.value = 31;
        break;
    }
    const result = await replay(project, true, [edit, commit]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      diagnostic: { application: { reason } },
    });
  },
);

it.each(["missing part", "changed recipe", "moved socket"])(
  "protects a %s before producing any child command",
  async (condition) => {
    const project = compiledProject();
    if (condition === "missing part") project.entities.pop();
    if (condition === "moved socket")
      project.groups![0].anchors![0].position[0] += 1;
    if (condition === "changed recipe") {
      const geometry = project.entities.find(
        ({ id }) => id === "archway--head",
      )?.geometry;
      if (geometry?.kind !== "generated" || !("backend" in geometry.job))
        throw Error("Invalid test frame.");
      const node = geometry.job.recipe.nodes[0];
      if (node.kind !== "box") throw Error("Invalid test rail geometry.");
      node.size[0] += 0.1;
    }
    const result = await replay(project, true, [widen, commit]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      diagnostic: { application: { reason: "customized-parametric-assembly" } },
    });
  },
);

it("rejects a model-proposed internal state update", async () => {
  const state = compileParametricAssembly(assembly).commands.at(-1)!;
  const result = await replay(compiledProject(), true, [state, commit]);
  expect(result).toHaveLength(1);
  expect(result[0]).toHaveProperty("error");
});

it("keeps an independently moved part out of automatic generation repair", async () => {
  const project = compiledProject();
  project.entities[0].position[0] -= 1;
  const fetcher = vi.fn(async () => providerResponse([widen, commit]));
  vi.stubGlobal("fetch", fetcher);
  const admitRepair = vi.fn(async () => true);
  const stream = await generateCommands({
    provider: "openrouter",
    model: DEEPSEEK_FLASH_1017_MODEL,
    key: "fixture-only",
    project,
    browserModeling: true,
    prompt: "Widen the opening by 0.3 m.",
    signal: new AbortController().signal,
    outputFormat: "json-object",
    claimGenerationContinuation: admitRepair,
  });
  const records = sceneRecords(await new Response(stream).text());
  expect(records).toEqual([
    expect.objectContaining({
      diagnostic: expect.objectContaining({
        protocolSubreason: "parametric-assembly-revision-rejected",
        application: { reason: "customized-parametric-assembly" },
      }),
    }),
  ]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(admitRepair).not.toHaveBeenCalled();
});

it("widens a saved opening by 0.3 m in a normal editor follow-up", async () => {
  const manifold = await Module();
  manifold.setup();
  fixtures.db.clear();
  fixtures.evaluate.mockImplementation(async (recipe: BrowserModelRecipe) =>
    evaluateManifoldBrowserModelRecipe(recipe, manifold),
  );
  vi.stubGlobal(
    "Worker",
    class {
      terminate() {}
    },
  );
  const proposals = [
    [macro, commit],
    [
      {
        type: "set_material",
        id: "archway--head",
        color: "#c79042",
        materialRole: "accent",
      },
      commit,
    ],
    [widen, commit],
  ];
  const providerRequests: RequestInit[] = [];
  const expansions: unknown[][] = [];
  vi.stubGlobal("fetch", async (url: string, request: RequestInit) => {
    if (url === "https://openrouter.ai/api/v1/chat/completions") {
      providerRequests.push(request);
      const response = proposals.shift();
      if (!response) throw Error("Unexpected fixture inference request.");
      return providerResponse(response);
    }
    if (url !== "/api/generate")
      throw Error(`Unexpected fixture request: ${url}`);
    const body = JSON.parse(String(request.body));
    const supportsAssembly =
      new Headers(request.headers).get(PARAMETRIC_ASSEMBLY_STREAM_HEADER) ===
      "1";
    expect(supportsAssembly).toBe(true);
    const commands = await generateCommands({
      provider: "openrouter",
      model: body.model,
      key: body.key,
      browserModeling: body.browserModeling,
      streamAssemblyParameters: supportsAssembly,
      project: projectSchema.parse(body.project),
      prompt: body.prompt,
      signal: request.signal!,
      outputFormat: "json-object",
    });
    const ndjson = await new Response(commands).text();
    expansions.push(sceneRecords(ndjson));
    return new Response(ndjson);
  });

  const connection = {
    provider: "openrouter",
    model: "synthetic",
    key: "fixture-only",
  };
  const roundTrip = (project: Project) =>
    projectSchema.parse(JSON.parse(JSON.stringify(project)));
  function part(project: Project, key: string) {
    const entity = project.entities.find(({ id }) => id === `archway--${key}`);
    const geometry = entity?.geometry;
    if (
      !entity ||
      geometry?.kind !== "generated" ||
      !("backend" in geometry.job) ||
      !geometry.model
    )
      throw Error("Missing baked frame part.");
    return {
      entity,
      geometry,
      model: geometry.model,
      recipe: geometry.job.recipe,
    };
  }
  try {
    await useOrb.getState().load(blankProject());
    await useOrb
      .getState()
      .run("Build a frame around a 2.2 meter opening.", connection);
    expect(useOrb.getState().saved).toBe(true);
    await useOrb.getState().run("Paint only the head rail brass.", connection);
    const previous = roundTrip(useOrb.getState().project);
    expect(previous.groups![0].assembly).toMatchObject({
      revision: 0,
      parameters: { openingWidth: 2.2 },
    });
    expect(part(previous, "head").entity.color).toBe("#c79042");
    await useOrb.getState().load(previous);

    await useOrb.getState().run("Widen the opening by 0.3 m.", connection);
    expect(useOrb.getState().error).toBe("");
    expect(useOrb.getState().saved).toBe(true);
    const revised = roundTrip(useOrb.getState().project);
    const left = part(revised, "left-jamb");
    const right = part(revised, "right-jamb");
    const head = part(revised, "head");
    expect(revised.groups![0]).toMatchObject({
      id: "archway",
      assembly: {
        revision: 1,
        parameters: { openingWidth: 2.5, openingHeight: 3 },
      },
      anchors: expect.arrayContaining([
        { name: "opening-left", position: [-1.25, 1.5, 0] },
      ]),
    });
    expect(revised.entities.map(({ id }) => id)).toEqual(
      previous.entities.map(({ id }) => id),
    );
    expect(
      right.entity.position[0] +
        right.model.bounds.min[0] -
        left.entity.position[0] -
        left.model.bounds.max[0],
    ).toBeCloseTo(2.5);
    expect(left.model.sha256).toBe(part(previous, "left-jamb").model.sha256);
    expect(right.model.sha256).toBe(part(previous, "right-jamb").model.sha256);
    expect(head.recipe).toMatchObject({
      revision: 1,
      output: "rail-stock",
      nodes: [{ id: "rail-stock", size: [2.86, 0.18, 0.24] }],
    });
    expect(head.entity).toMatchObject({
      color: "#c79042",
      materialRole: "accent",
      geometry: { tint: "#c79042" },
    });
    expect(head.model.sha256).not.toBe(part(previous, "head").model.sha256);
    expect(
      (await readGeneratedModel(head.model.sha256)).metadata.bounds.max[0],
    ).toBeCloseTo(1.43);
    expect(
      expansions[2].filter(
        (record) => (record as { type: string }).type === "set_geometry",
      ),
    ).toEqual([
      expect.objectContaining({ id: "archway--head" }),
      expect.objectContaining({ id: "archway--sill" }),
    ]);
    expect(providerRequests).toHaveLength(3);
    const followUpMessages = JSON.parse(
      String(providerRequests[2].body),
    ).messages;
    expect(
      JSON.parse(followUpMessages.at(-1).content).project.groups[0].assembly,
    ).toEqual(previous.groups![0].assembly);
    expect(followUpMessages[0].content).toContain("revise_parametric_assembly");
    const reloadedBinding = await createSceneBinding(revised);
    const oldMetadata = {
      ...revised,
      groups: [
        { ...revised.groups![0], assembly: previous.groups![0].assembly },
      ],
    };
    expect((await createSceneBinding(oldMetadata)).digest).not.toBe(
      reloadedBinding.digest,
    );
    await useOrb.getState().load(revised);
    expect(useOrb.getState().project.groups![0].assembly).toEqual(
      revised.groups![0].assembly,
    );
  } finally {
    useOrb.getState().stop();
  }
});
