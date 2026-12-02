import { it, expect, vi, afterEach } from "vitest";
import {
  buildProviderMessages,
  generateCommands,
} from "../src/lib/server/generation";
import { requirePlaybackAsset } from "../src/lib/asset-playback-catalog";
import { deriveAssetPolicy } from "../src/lib/asset-policy";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { shortlistSurfaceMaterials } from "../src/lib/surface-materials";
import { createGenerationObservation } from "../src/lib/server/generation-observability";
afterEach(() => vi.unstubAllGlobals());

const materialPart = {
  id: "part",
  label: "Part",
  position: [0, 0, 0],
  stage: "ready",
  geometry: { kind: "rock", detail: "refined" },
};

function materialRequest(
  project: Project,
  prompt: string,
  selected?: string,
  surfaceSlotEditing = false,
) {
  const messages = buildProviderMessages({
    project,
    prompt,
    selected,
    localModeling: false,
    browserModeling: surfaceSlotEditing,
    surfaceSlotEditing,
    assetPolicy: deriveAssetPolicy(prompt, selected, project),
    assetCatalog: [],
    outputFormat: "ndjson",
  });
  return {
    payload: JSON.parse(String(messages[1].content)),
    bytes: Buffer.byteLength(JSON.stringify({ messages })),
  };
}

it.each([
  ["hammered-copper", "metal"],
  ["cobalt-ceramic-tile", "glaze"],
  ["dark-walnut-planks", "wood"],
])(
  "keeps %s and its family discoverable for a generic selected edit",
  async (id, family) => {
    const current = { id, repeatMeters: 0.75 };
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        { ...materialPart, surface: current },
        {
          ...materialPart,
          id: "neighbor",
          label: "Neighbor",
          position: [2, 0, 0],
          surface: { id: "natural-linen" },
        },
      ],
    });
    const before = structuredClone(project);
    const commit = { type: "commit_revision", message: "Ready." };
    const fetcher = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: JSON.stringify(commit) + "\n" } }],
          })}\n\ndata: [DONE]\n\n`,
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const stream = await generateCommands({
      provider: "gateway",
      model: "test-model",
      key: "test-key",
      project,
      selected: "part",
      prompt: "Polish this",
      signal: new AbortController().signal,
    });
    expect(JSON.parse(await new Response(stream).text())).toEqual(commit);
    expect(fetcher).toHaveBeenCalledOnce();
    const { messages } = JSON.parse(String(fetcher.mock.calls[0][1].body));
    const payload = JSON.parse(messages[1].content);
    expect(payload.selectedEntityId).toBe("part");
    expect(payload.surfaceMaterials[0]).toMatchObject({ id, family });
    expect(payload.selectedSurface).toEqual({ surface: current });
    expect(payload.surfaceMaterials.length).toBeGreaterThan(1);
    expect(payload.surfaceMaterials.length).toBeLessThanOrEqual(8);
    expect(
      payload.surfaceMaterials.every(
        (entry: { family: string }) => entry.family === family,
      ),
    ).toBe(true);
    expect(project).toEqual(before);
  },
);

it("keeps prompt finishes and fresh-create rankings ahead of a selected surface", () => {
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        ...materialPart,
        surface: { id: "hammered-copper" },
      },
    ],
  });
  for (const prompt of [
    "Polish this, then use satin-brass and ginkgo-leaf-imprint-weathered.",
    "Switch to white oak grain.",
    "Give it a glossy ceramic finish.",
    "Create a bench with a polished teak finish.",
  ]) {
    expect(
      materialRequest(project, prompt, "part").payload.surfaceMaterials,
    ).toEqual(shortlistSurfaceMaterials(prompt));
  }
  const prompt = "Create a bench with a polished finish.";
  const fresh = materialRequest(project, prompt).payload;
  expect(fresh.surfaceMaterials).toEqual(shortlistSurfaceMaterials(prompt));
  expect(fresh).not.toHaveProperty("selectedEntityId");
  expect(fresh).not.toHaveProperty("selectedSurface");
  const stale = materialRequest(project, prompt, "missing").payload;
  expect(stale.surfaceMaterials).toEqual(fresh.surfaceMaterials);
  expect(stale).not.toHaveProperty("selectedSurface");
});

it("bounds selected slot context and prioritizes the named slot using its exact ID", () => {
  const slots = Array.from({ length: 15 }, (_, index) => ({
    slot: `Inset-${"r".repeat(55)}-${index}`,
    surface: { id: "dark-walnut-planks", repeatMeters: 1.5 },
  }));
  const namedSlot = {
    slot: "OuterShell",
    surface: { id: "cobalt-ceramic-tile", repeatMeters: 0.6 },
  };
  slots.push(namedSlot);
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        ...materialPart,
        surface: { id: "hammered-copper" },
        surfaceSlots: slots,
        geometry: {
          kind: "generated",
          detail: "refined",
          job: {
            backend: "browser-manifold",
            recipe: {
              version: 1,
              revision: 0,
              output: "assembly",
              nodes: [
                { id: "base", kind: "box", size: [1, 1, 1] },
                ...slots.map(({ slot }) => ({
                  id: slot,
                  kind: "material",
                  input: "base",
                  color: "#998888",
                })),
                {
                  id: "assembly",
                  kind: "compose",
                  inputs: slots.map(({ slot }) => slot),
                },
              ],
            },
          },
        },
      },
    ],
  });
  const prompt = "Polish the outer shell";
  const targeted = materialRequest(project, prompt, "part", true);
  expect(targeted.payload.selectedSurface).toEqual({
    surfaceSlots: [namedSlot],
  });
  expect(targeted.payload.surfaceMaterials[0].id).toBe(namedSlot.surface.id);
  expect(
    new Set(
      targeted.payload.surfaceMaterials.map(
        ({ family }: { family: string }) => family,
      ),
    ),
  ).toEqual(new Set(["glaze"]));

  const generic = materialRequest(
    project,
    "Make it more polished",
    "part",
    true,
  );
  const unselected = materialRequest(
    project,
    "Make it more polished",
    undefined,
    true,
  );
  expect(generic.payload.selectedSurface.surfaceSlots).toHaveLength(4);
  expect(
    generic.payload.surfaceMaterials
      .slice(0, 2)
      .map(({ id }: { id: string }) => id),
  ).toEqual(["hammered-copper", "dark-walnut-planks"]);
  expect(generic.payload.surfaceMaterials.length).toBeLessThanOrEqual(8);
  expect(generic.bytes - unselected.bytes).toBeLessThan(2048);
  expect(generic.payload.project.entities[0].surfaceSlots).toEqual(slots);

  const unsupported = materialRequest(project, prompt, "part").payload;
  expect(unsupported.selectedSurface).toEqual({
    surface: { id: "hammered-copper" },
  });
});

it("routes OpenRouter Luna through OpenAI, Amazon Bedrock, then Azure", async () => {
  const encoder = new TextEncoder();
  const line = JSON.stringify({ type: "commit_revision", message: "Ready." });
  const fetcher = vi.fn(
    async (_url: string, _options?: RequestInit) =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const fragment of [line.slice(0, 13), line.slice(13) + "\n"]) {
              const data =
                "data: " +
                JSON.stringify({
                  choices: [{ delta: { content: fragment } }],
                }) +
                "\n\n";
              c.enqueue(encoder.encode(data));
            }
            c.enqueue(encoder.encode("data: [DONE]\n\n"));
            c.close();
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  await generateCommands({
    provider: "openrouter",
    model: "openai/gpt-5.6-luna",
    key: "test-key-not-real",
    prompt: "Hello",
    project: blankProject(),
    signal: new AbortController().signal,
  });
  const submitted = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(submitted.provider).toEqual({
    order: ["OpenAI", "Amazon Bedrock", "Azure"],
    allow_fallbacks: false,
  });
});
it("keeps OpenRouter automatic provider routing for other models", async () => {
  const fetcher = vi.fn(
    async (_url: string, _options?: RequestInit) =>
      new Response(
        new ReadableStream({
          start(c) {
            const encoder = new TextEncoder();
            const line = JSON.stringify({
              type: "commit_revision",
              message: "Ready.",
            });
            c.enqueue(
              encoder.encode(
                "data: " +
                  JSON.stringify({ choices: [{ delta: { content: line } }] }) +
                  "\n\n",
              ),
            );
            c.enqueue(encoder.encode("data: [DONE]\n\n"));
            c.close();
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  await generateCommands({
    provider: "openrouter",
    model: "openai/gpt-6-astra",
    key: "test-key-not-real",
    prompt: "Hello",
    project: blankProject(),
    signal: new AbortController().signal,
  });
  const submitted = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  expect(submitted.provider).toBeUndefined();
});
it("relays DeepSeek’s declared shape and commit when one update contains unused recipe nodes", async () => {
  const id = "crown";
  const nodes = [
    { id: "base", kind: "box", size: [2, 2, 2] },
    { id: "cap", kind: "sphere", radius: 1.2 },
    { id: "spike", kind: "box", size: [0.2, 0.4, 0.2] },
    {
      id: "spikes",
      kind: "linear-array",
      input: "spike",
      count: 3,
      offset: [0.6, 0, 0],
    },
    {
      id: "body",
      kind: "boolean",
      operation: "union",
      operands: ["base", "cap"],
    },
    {
      id: "crown-spikes",
      kind: "transform",
      input: "spikes",
      position: [-0.6, 1, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    },
  ];
  const commands = [
    {
      type: "reserve_entity",
      entity: { id, label: "Crown", position: [0, 0, 0], stage: "seed" },
    },
    ...Array.from({ length: 9 }, (_, index) => ({
      type: "set_transform",
      id,
      position: [0, index / 10, 0],
    })),
    {
      type: "set_geometry",
      id,
      geometry: {
        kind: "generated",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: { version: 1, revision: 0, output: "body", nodes },
        },
      },
    },
    { type: "commit_revision", message: "Crown ready." },
  ];
  const sse = (body: object) => `data: ${JSON.stringify(body)}\n\n`;
  const upstream =
    sse({
      choices: [
        {
          delta: {
            content:
              commands.map((command) => JSON.stringify(command)).join("\n") +
              "\n",
          },
        },
      ],
    }) +
    sse({ choices: [{ finish_reason: "stop", delta: {} }] }) +
    "data: [DONE]\n\n";
  const fetcher = vi.fn(async () => new Response(upstream));
  vi.stubGlobal("fetch", fetcher);
  const result = await generateCommands({
    provider: "gateway",
    model: "deepseek/deepseek-v4.1-flash-1017",
    key: "test-key",
    prompt: "Make a carved crown",
    project: blankProject(),
    browserModeling: true,
    signal: new AbortController().signal,
  });
  const records = (await new Response(result).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(records, JSON.stringify(records.at(-1))).toHaveLength(12);
  expect(records[10]).toMatchObject({
    type: "set_geometry",
    id,
    geometry: {
      job: {
        recipe: { output: "body", nodes: [nodes[0], nodes[1], nodes[4]] },
      },
    },
  });
  expect(records[11]).toMatchObject({ type: "commit_revision" });
  expect(fetcher).toHaveBeenCalledOnce();
});

for (const provider of ["openrouter", "gateway"] as const) {
  it(`${provider} buffers fragments until a complete validated command arrives`, async () => {
    const encoder = new TextEncoder();
    const line = JSON.stringify({ type: "commit_revision", message: "Ready." });
    const fetcher = vi.fn(
      async (_url: string, _options?: RequestInit) =>
        new Response(
          new ReadableStream({
            start(c) {
              for (const fragment of [
                line.slice(0, 13),
                line.slice(13) + "\n",
              ]) {
                const data =
                  "data: " +
                  JSON.stringify({
                    choices: [{ delta: { content: fragment } }],
                  }) +
                  "\n\n";
                c.enqueue(encoder.encode(data.slice(0, 17)));
                c.enqueue(encoder.encode(data.slice(17)));
              }
              c.enqueue(encoder.encode("data: [DONE]\n\n"));
              c.close();
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const project = blankProject();
    project.messages = [{ role: "user", text: "Keep the garden pink" }];
    const stream = await generateCommands({
      provider,
      model: "openai/gpt-6-astra",
      key: "test-key-not-real",
      prompt: "Hello",
      project,
      signal: new AbortController().signal,
    });
    const text = await new Response(stream).text();
    expect(JSON.parse(text)).toEqual({
      type: "commit_revision",
      message: "Ready.",
    });
    expect(fetcher.mock.calls[0][0]).toContain(
      provider === "gateway" ? "ai-gateway.vercel.sh" : "openrouter.ai",
    );
    const submitted = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(submitted.model).toBe("openai/gpt-6-astra");
    expect(submitted.reasoning).toEqual({ effort: "low" });
    expect(
      JSON.parse(submitted.messages[1].content).recentConversation,
    ).toEqual(project.messages);
    expect(JSON.parse(submitted.messages[1].content).browserModeling).toBe(
      false,
    );
  });
}

it("preserves escaped newlines in a command while the SSE frame is chunked", async () => {
  const encoder = new TextEncoder();
  const command = {
    type: "commit_revision" as const,
    message: "First line\nSecond line",
  };
  const event = `data: ${JSON.stringify({
    choices: [{ delta: { content: `${JSON.stringify(command)}\n` } }],
  })}\n\ndata: [DONE]\n\n`;
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const bytes = encoder.encode(event);
            for (let offset = 0; offset < bytes.length; offset += 5)
              controller.enqueue(bytes.slice(offset, offset + 5));
            controller.close();
          },
        }),
      ),
  );
  const stream = await generateCommands({
    provider: "gateway",
    model: "test-model",
    key: "test-key",
    prompt: "make a shape",
    project: blankProject(),
    signal: new AbortController().signal,
  });
  expect(JSON.parse(await new Response(stream).text())).toEqual(command);
});

for (const provider of ["openrouter", "gateway"] as const) {
  it.each([false, true])(
    `${provider} gates browser recipes by the advertised capability (%s)`,
    async (browserModeling) => {
      const commands = [
        {
          type: "reserve_entity",
          entity: {
            id: "browser-box",
            label: "Browser box",
            position: [0, 0, 0],
            scale: [1, 1, 1],
            color: "#6ead60",
            stage: "seed",
          },
        },
        {
          type: "set_geometry",
          id: "browser-box",
          geometry: {
            kind: "generated",
            detail: "refined",
            job: {
              backend: "browser-manifold",
              recipe: {
                version: 1,
                revision: 0,
                output: "box",
                nodes: [{ id: "box", kind: "box", size: [2, 2, 2] }],
              },
            },
          },
        },
        { type: "commit_revision", message: "Ready" },
      ];
      const encoder = new TextEncoder();
      const payload =
        commands.map((command) => JSON.stringify(command)).join("\n") + "\n";
      const fetcher = vi.fn(
        async (_url: string, _options?: RequestInit) =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({ choices: [{ delta: { content: payload } }] })}\n\n`,
                  ),
                );
                controller.enqueue(encoder.encode("data: [DONE]\n\n"));
                controller.close();
              },
            }),
          ),
      );
      vi.stubGlobal("fetch", fetcher);
      const stream = await generateCommands({
        provider,
        model: "catalog-model",
        key: "test-key",
        prompt: "Make a box",
        project: blankProject(),
        browserModeling,
        signal: new AbortController().signal,
      });
      const text = await new Response(stream).text();
      if (browserModeling) expect(text).toContain('"commit_revision"');
      else {
        const records = text
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        expect(records[0]).toMatchObject({ type: "reserve_entity" });
        expect(records[1]).toMatchObject({
          error: "The model returned a scene change that could not be applied.",
          failure: "parser-failure",
          code: "INVALID_SCENE_PROTOCOL",
          diagnostic: {
            operation: 2,
            issues: [],
            finishReason: null,
          },
        });
      }
      const request = JSON.parse(
        String((fetcher.mock.calls[0]?.[1] as RequestInit | undefined)?.body),
      );
      const context = JSON.parse(request.messages[1].content);
      expect(context.browserModeling).toBe(browserModeling);
      if (browserModeling)
        expect(Object.keys(context.editableModelingBlocks)).toEqual([
          "coordinates",
          "profilesAndPaths",
          "solidModifiers",
          "assemblyConnections",
          "instancesAndPatterns",
          "surfaceAssignments",
        ]);
      else expect(context.editableModelingBlocks).toBeUndefined();
      expect(request.messages[0].content).toContain(
        browserModeling ? "browser-manifold" : "3D worlds",
      );
    },
  );
}

for (const provider of ["openrouter", "gateway"] as const) {
  it(`${provider} forwards browser modeling feedback to the model`, async () => {
    const feedback = {
      version: 1 as const,
      projectId: "project-a",
      entityId: "tree-0",
      backend: "browser-manifold" as const,
      nodeId: "compose",
      error:
        "[browser-modeling-kernel] node compose contains touching or overlapping solids.",
      recipe: {
        version: 1 as const,
        revision: 0,
        output: "box",
        nodes: [
          {
            id: "box",
            kind: "box" as const,
            size: [2, 2, 2] as [number, number, number],
          },
        ],
      },
    };
    const fetcher = vi.fn(
      async (_url: string, _options?: RequestInit) =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ type: "commit_revision", message: "Ready." }) + "\n" } }] })}\n\ndata: [DONE]\n\n`,
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const stream = await generateCommands({
      provider,
      model: "catalog-model",
      key: "test-key",
      prompt: "Fix the rejected shape",
      project: blankProject(),
      browserModeling: true,
      modelingFeedback: feedback,
      signal: new AbortController().signal,
    });
    await new Response(stream).text();
    const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(JSON.parse(request.messages[1].content).modelingFeedback).toEqual(
      feedback,
    );
  });
}

it("invalid generated operations fail closed without executing code", async () => {
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        "data: " +
          JSON.stringify({
            choices: [
              { delta: { content: '{"type":"eval","code":"alert(1)"}\n' } },
            ],
          }) +
          "\n\n",
      ),
  );
  const stream = await generateCommands({
    provider: "gateway",
    model: "catalog-model",
    key: "test-key",
    prompt: "Test",
    project: blankProject(),
    signal: new AbortController().signal,
  });
  expect(JSON.parse(await new Response(stream).text())).toMatchObject({
    error: "The model returned a scene change that could not be applied.",
    failure: "parser-failure",
    code: "INVALID_SCENE_UPDATE",
  });
});

it("reports truncated generation after valid partial commands instead of claiming completion", async () => {
  const command = {
    type: "reserve_entity",
    entity: {
      id: "partial",
      label: "Unfinished tree",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      color: "#88aa55",
      stage: "seed",
    },
  };
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        "data: " +
          JSON.stringify({
            choices: [
              {
                delta: { content: JSON.stringify(command) + "\n" },
                finish_reason: "length",
              },
            ],
          }) +
          "\n\n",
      ),
  );
  const stream = await generateCommands({
    provider: "gateway",
    model: "catalog-model",
    key: "test-key",
    prompt: "Test",
    project: blankProject(),
    signal: new AbortController().signal,
  });
  const records = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(records[0]).toEqual(command);
  expect(records[1]).toMatchObject({
    error: "The model reached its output limit before finishing.",
    failure: "output-limit",
  });
  expect(records[1]).toMatchObject({
    code: "TRUNCATED_SCENE_STREAM",
    diagnostic: {
      operation: 1,
      issues: [],
      finishReason: "length",
    },
  });
});

it("reports normal provider EOF without a commit and withholds any success marker", async () => {
  const events: unknown[] = [];
  const observation = createGenerationObservation({
    layer: "provider",
    requestId: "11111111-1111-4111-8111-111111111111",
    clientRunId: "22222222-2222-4222-8222-222222222222",
    provider: "gateway",
    sink: (event) => events.push(event),
  });
  const partial = JSON.stringify({
    type: "set_environment",
    sky: "#123456",
  });
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: `${partial}\n` } }] })}\n\ndata: [DONE]\n\n`,
      ),
  );
  const stream = await generateCommands({
    provider: "gateway",
    model: "catalog-model",
    key: "test-key",
    prompt: "Test",
    project: blankProject(),
    signal: new AbortController().signal,
    observability: observation,
  });
  const records = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(records).toHaveLength(2);
  expect(records[0]).toEqual({ ...JSON.parse(partial) });
  expect(records[1]).toMatchObject({
    failure: "clean-eof-without-commit",
    code: "INVALID_SCENE_PROTOCOL",
  });
  expect(records.some((record) => record.type === "commit_revision")).toBe(
    false,
  );
  expect(events.at(-1)).toMatchObject({
    event: "terminal",
    terminalReason: "clean-eof-without-commit",
    failureCode: "parser",
    sceneFailure: { protocolSubreason: "missing-commit" },
    requestId: "11111111-1111-4111-8111-111111111111",
    clientRunId: "22222222-2222-4222-8222-222222222222",
  });
});

it.each([
  { output: "shape", conflictingRoot: false, recovers: true },
  { output: "shape", conflictingRoot: true, recovers: false },
  { output: "disc", conflictingRoot: false, recovers: true },
])(
  "only recovers a broken model output when the terminal node is unique ($output, $conflictingRoot)",
  async ({ output, conflictingRoot, recovers }) => {
    const nodes = [
      {
        id: "disc",
        kind: "cylinder",
        radius: 1,
        depth: 0.06,
        axis: "y",
        segments: 48,
      },
      {
        id: "flat",
        kind: "transform",
        input: "disc",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      ...(conflictingRoot
        ? [{ id: "other", kind: "box", size: [1, 1, 1] }]
        : []),
    ];
    const commands = [
      {
        type: "reserve_entity",
        entity: {
          id: "plate",
          label: "Plate",
          position: [0, 0, 0],
          stage: "seed",
        },
      },
      {
        type: "set_geometry",
        id: "plate",
        geometry: {
          kind: "generated",
          detail: "refined",
          job: {
            backend: "browser-manifold",
            recipe: { version: 1, revision: 0, output, nodes },
          },
        },
      },
      { type: "commit_revision", message: "Plate ready." },
    ];
    const content = commands
      .map((command) => JSON.stringify(command))
      .join("\n");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          ),
      ),
    );
    const stream = await generateCommands({
      provider: "gateway",
      model: "deepseek/deepseek-v4.1-flash-1017",
      key: "synthetic",
      prompt: "Create a slim round plate",
      project: blankProject(),
      browserModeling: true,
      signal: new AbortController().signal,
    });
    const records = (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    if (!recovers) {
      expect(records.at(-1)).toMatchObject({
        code: "INVALID_SCENE_UPDATE",
        failure: "parser-failure",
      });
      expect(records.some(({ type }) => type === "commit_revision")).toBe(
        false,
      );
      return;
    }
    const unchangedOutput = output === "disc";
    expect(records[1]).toMatchObject({
      type: "set_geometry",
      geometry: {
        job: {
          recipe: {
            output: unchangedOutput ? "disc" : "flat",
            nodes: unchangedOutput ? [nodes[0]] : nodes,
          },
        },
      },
    });
    expect(records.at(-1)).toEqual(commands[2]);
  },
);

it.each([false, true])(
  "includes playback metadata before the first asset use only for opted-in clients (%s)",
  async (streamCatalogPlayback) => {
    const assetId = "kenney.nature.tree-default";
    const scene = projectSchema.parse({
      ...blankProject(),
      entities: [materialPart, { ...materialPart, id: "part-two" }],
    });
    const geometry = { kind: "asset", assetId, detail: "refined" };
    const first = { type: "set_geometry", id: "part", geometry };
    const second = { type: "set_geometry", id: "part-two", geometry };
    const commit = { type: "commit_revision", message: "Ready." };
    const content =
      [first, second, commit].map((entry) => JSON.stringify(entry)).join("\n") +
      "\n";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          ),
      ),
    );
    const stream = await generateCommands({
      provider: "openrouter",
      model: "test-model",
      key: "test-key",
      prompt: "Place the catalog trees.",
      project: scene,
      signal: new AbortController().signal,
      streamCatalogPlayback,
    });
    const records = (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records).toEqual([
      ...(streamCatalogPlayback
        ? [
            {
              type: "catalog_playback",
              version: 1,
              asset: requirePlaybackAsset(assetId),
            },
          ]
        : []),
      first,
      second,
      commit,
    ]);
  },
);
