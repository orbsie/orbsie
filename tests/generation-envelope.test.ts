import { afterEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import {
  generateCommands,
  systemPromptForCapabilities,
  withStreamKeepalive,
} from "../src/lib/server/generation";
import {
  modelCommandJSONSchemaForCapabilities,
  blankProject,
  projectSchema,
} from "../src/lib/protocol";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import {
  createGenerationObservation,
  observeGenerationStream,
} from "../src/lib/server/generation-observability";
import { withDatabaseTransaction } from "../src/lib/server/trial";
import { AUTHORING_NOTE_LIMIT } from "../src/lib/authoring-activity";
import { compileAuthoringPlan } from "../src/lib/authoring-plan";
import lanternWorldPlan from "./fixtures/interactive-lantern-world-plan.json";

vi.mock("../src/lib/server/trial", () => ({
  withDatabaseTransaction: vi.fn(),
}));

it("shares repeated definitions in NDJSON instructions while retaining the full command schema", () => {
  for (const recipePatches of [false, true]) {
    const expanded = modelCommandJSONSchemaForCapabilities(
      false,
      true,
      recipePatches,
    );
    const shared = modelCommandJSONSchemaForCapabilities(
      false,
      true,
      recipePatches,
      "shared",
    );
    const definitions = (shared as { $defs: Record<string, unknown> }).$defs;
    expect(Object.keys(definitions)).not.toHaveLength(0);
    function expand(value: unknown): unknown {
      if (Array.isArray(value)) return value.map(expand);
      if (!value || typeof value !== "object") return value;
      const { $ref, $defs: _, ...fields } = value as Record<string, unknown>;
      const decoded = Object.fromEntries(
        Object.entries(fields).map(([name, nested]) => [name, expand(nested)]),
      );
      if (typeof $ref !== "string") return decoded;
      expect($ref).toMatch(/^#\/\$defs\//u);
      const definition = expand(definitions[$ref.slice("#/$defs/".length)]);
      expect(definition).toBeTypeOf("object");
      return { ...(definition as Record<string, unknown>), ...decoded };
    }
    expect(expand(shared)).toEqual(expanded);
    const instructions = systemPromptForCapabilities(
      false,
      true,
      "ndjson",
      recipePatches,
    );
    expect(instructions).toContain(JSON.stringify(shared));
  }
});

const reservation = {
  type: "reserve_entity" as const,
  entity: {
    id: "tree-0",
    label: "Tree",
    position: [0, 0, 0] as [number, number, number],
    scale: [1, 1, 1] as [number, number, number],
    color: "#88aa55",
    stage: "seed" as const,
  },
};
const commit = { type: "commit_revision" as const, message: "Ready." };
const verifiedCommit = {
  ...commit,
  verification: {
    version: 1,
    cases: [
      {
        id: "finish",
        gridRoute: { targets: ["exit"] },
        checks: [{ type: "outcome", outcome: "won" }, { type: "restart" }],
      },
    ],
  },
};
const commitMissingCasesCloser = JSON.stringify(verifiedCommit).replace(
  /\]\}\]\}\}$/,
  "]}}}",
);
const ndjsonCommit = [reservation, commit]
  .map((command) => JSON.stringify(command) + "\n")
  .join("");
const plan = {
  type: "authoring_plan",
  version: 1,
  intent: "object",
  requirements: [{ id: "shape", kind: "ready-entities", targets: ["tree-0"] }],
  steps: [
    {
      id: "finish",
      summary: "Refine the silhouette",
      targets: ["tree-0"],
      dependsOn: ["place"],
      requirements: ["shape"],
    },
    {
      id: "place",
      summary: "Place the tree",
      targets: ["tree-0"],
      dependsOn: [],
      requirements: ["shape"],
    },
  ],
};

function sseEvent(content?: string, finishReason?: string) {
  return `data: ${JSON.stringify({
    choices: [
      {
        delta: content === undefined ? {} : { content },
        ...(finishReason === undefined ? {} : { finish_reason: finishReason }),
      },
    ],
  })}\n\n`;
}

function responseFor(content: string, finishReason = "stop", splitAt?: number) {
  const encoder = new TextEncoder();
  const event = sseEvent(content);
  const finish = sseEvent(undefined, finishReason);
  return new Response(
    new ReadableStream({
      start(controller) {
        if (splitAt === undefined) controller.enqueue(encoder.encode(event));
        else {
          const bytes = encoder.encode(event);
          controller.enqueue(bytes.slice(0, splitAt));
          controller.enqueue(bytes.slice(splitAt));
        }
        controller.enqueue(encoder.encode(finish));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }),
  );
}

function responseWithoutFinish(content: string) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent(content)));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }),
  );
}

function responseWithTrailingDataLine(content: string, data: string) {
  const encoder = new TextEncoder();
  const trailingLine = encoder.encode(`data: ${data}`);
  const splitAt = Math.floor(trailingLine.byteLength / 2);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(sseEvent(content)));
        controller.enqueue(trailingLine.slice(0, splitAt));
        controller.enqueue(trailingLine.slice(splitAt));
        controller.close();
      },
    }),
  );
}

function responseWithReadError(
  chunks: (string | Uint8Array)[],
  afterError?: () => void,
) {
  const encoder = new TextEncoder();
  let nextChunk = 0;
  return new Response(
    new ReadableStream(
      {
        pull(controller) {
          const chunk = chunks[nextChunk++];
          if (chunk === undefined) {
            controller.error(new Error("provider stream interrupted"));
            afterError?.();
            return;
          }
          controller.enqueue(
            typeof chunk === "string" ? encoder.encode(chunk) : chunk,
          );
        },
      },
      { highWaterMark: 0 },
    ),
  );
}

function controlledProviderResponse(...chunks: string[]) {
  const encoder = new TextEncoder();
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const enqueue = (chunk: string) => upstream.enqueue(encoder.encode(chunk));
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        upstream = controller;
        for (const chunk of chunks) enqueue(chunk);
      },
      cancel,
    }),
  );
  return { response, enqueue, close: () => upstream.close(), cancel };
}

function bodyOf(fetcher: ReturnType<typeof vi.fn>) {
  return JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
}

async function recordsOf(stream: ReadableStream<Uint8Array>) {
  return (await new Response(stream).text())
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function generationOptions(
  outputFormat: "json-object" | "json-schema" | "json-schema-strict" | "ndjson",
  provider: "openrouter" | "gateway" = "openrouter",
) {
  return {
    provider,
    model: "openai/gpt-5.6-luna",
    key: "test-key",
    prompt: "Make a shape",
    project: blankProject(),
    signal: new AbortController().signal,
    outputFormat,
  } as const;
}

it.each(["ndjson", "json-object"] as const)(
  "streams public DeepSeek progress over %s without forwarding provider reasoning",
  async (format) => {
    let upstream!: ReadableStreamDefaultController<Uint8Array>;
    const fetcher = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              upstream = controller;
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const stream = await generateCommands({
      ...generationOptions(format),
      model: DEEPSEEK_FLASH_1017_MODEL,
      authoringPlan: true,
      authoringNotes: true,
    });
    const text = new TextEncoder();
    const reader = stream.getReader();
    const read = async () =>
      JSON.parse(new TextDecoder().decode((await reader.read()).value));
    const rawReasoning = "This provider reasoning must never reach the editor.";
    upstream.enqueue(
      text.encode(
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning: rawReasoning } }] })}\n\n`,
      ),
    );
    const progress = (message: string) => ({
      type: "authoring_note",
      version: 1,
      message,
    });
    expect(await read()).toEqual(progress("Planning the scene…"));
    const authored = progress(
      "I’ll shape the mount first to give the frame a fixed reference.",
    );
    const records = [
      authored,
      authored,
      progress("<invalid>"),
      plan,
      reservation,
    ];
    const stringify = (record: unknown) => JSON.stringify(record);
    upstream.enqueue(
      text.encode(
        sseEvent(
          format === "ndjson"
            ? `${records.map(stringify).join("\n")}\n`
            : `{"commands":[${records.map(stringify).join(",")},`,
        ),
      ),
    );
    expect(await read()).toEqual(authored);
    expect(await read()).toMatchObject({ type: "authoring_plan" });
    expect(await read()).toMatchObject(reservation);

    const laterNotes = [
      "Check the frame.",
      "Check the mount.",
      "Check the clearance.",
      "Fit the base to keep the lantern upright.",
      "Give the glass a translucent finish.",
      "Set the light inside the case.",
      "Check that the shade leaves room for the light.",
      "This update exceeds the limit.",
    ].map(progress);
    const rest = [
      ...laterNotes,
      commit,
      progress("This update follows the commit."),
    ];
    upstream.enqueue(
      text.encode(
        sseEvent(
          format === "ndjson"
            ? `${rest.map(stringify).join("\n")}\n`
            : `${rest.map(stringify).join(",")}]}`,
        ),
      ),
    );
    upstream.enqueue(text.encode(sseEvent(undefined, "stop")));
    upstream.close();
    for (const note of laterNotes.slice(0, AUTHORING_NOTE_LIMIT - 2))
      expect(await read()).toEqual(note);
    expect(await read()).toEqual(commit);
    expect((await reader.read()).done).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it("shows a shared source recipe once and gives DeepSeek both stable object identities", async () => {
  const geometry = { kind: "tree", detail: "refined" };
  const root = {
    ...reservation.entity,
    id: "source",
    stage: "ready",
    geometry,
  };
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      root,
      {
        ...root,
        id: "linked",
        position: [2, 0, 0],
        geometrySourceId: "source",
      },
    ],
  });
  const commands = [
    {
      type: "set_geometry",
      id: "source",
      geometry: { kind: "arch", detail: "refined" },
    },
    commit,
  ];
  const fetcher = vi.fn(async () =>
    responseFor(
      commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const stream = await generateCommands({
    ...generationOptions("ndjson"),
    model: DEEPSEEK_FLASH_1017_MODEL,
    project,
    prompt: "Turn both linked objects into archways.",
  });
  expect(await recordsOf(stream)).toEqual(commands);
  const { messages } = bodyOf(fetcher);
  expect(messages[0].content).toContain("make_instance_unique");
  const snapshot = JSON.parse(messages[1].content).project;
  expect(snapshot.entities[0]).toMatchObject({ id: "source", geometry });
  expect(snapshot.entities[1]).toMatchObject({
    id: "linked",
    geometrySourceId: "source",
    position: [2, 0, 0],
  });
  expect(snapshot.entities[1]).not.toHaveProperty("geometry");
});

it("relays DeepSeek alignment of named anchors saved in an earlier prompt", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    revision: 4,
    entities: [
      {
        ...reservation.entity,
        stage: "ready",
        anchors: [{ name: "mount", position: [0, 1, 0] }],
      },
    ],
    groups: [
      {
        id: "frame",
        label: "Frame",
        position: [2, 0, 0],
        anchors: [{ name: "socket", position: [0, 2, 0] }],
      },
    ],
  });
  const alignment = {
    type: "align_anchors",
    source: { id: reservation.entity.id, name: "mount" },
    target: { id: "frame", name: "socket" },
  };
  const fetcher = vi.fn(async () =>
    responseFor(
      [alignment, commit].map((command) => JSON.stringify(command)).join("\n") +
        "\n",
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const stream = await generateCommands({
    ...generationOptions("ndjson"),
    model: DEEPSEEK_FLASH_1017_MODEL,
    prompt: "Fit the existing part to the frame socket.",
    project,
  });
  expect(await recordsOf(stream)).toEqual([alignment, commit]);
  const { messages } = bodyOf(fetcher);
  expect(messages[0].content).toContain("align_anchors");
  expect(JSON.parse(messages[1].content).project).toMatchObject({
    entities: [{ anchors: project.entities[0].anchors }],
    groups: [{ anchors: project.groups?.[0].anchors }],
  });
});

const strictReservation = {
  type: "reserve_entity" as const,
  entity: {
    id: "tree-0",
    label: "Tree",
    position: [0, 0, 0] as [number, number, number],
    scale: [1, 1, 1] as [number, number, number],
    rotation: { present: false },
    parentId: { present: false },
    color: "#88aa55",
    materialRole: { present: false },
    behavior: { present: false },
    assetPolicy: { present: false },
    stage: "seed" as const,
  },
};

const strictGeneratedRevolve = {
  type: "set_geometry" as const,
  id: "tree-0",
  geometry: {
    kind: "generated" as const,
    collision: "none" as const,
    detail: "refined" as const,
    job: {
      backend: "browser-manifold" as const,
      recipe: {
        version: 1 as const,
        revision: 0,
        output: "revolve",
        nodes: [
          {
            id: "revolve",
            kind: "revolve",
            profile: [
              { item0: 0.2, item1: -0.5 },
              { item0: 0.4, item1: 0.5 },
              { item0: 0.2, item1: 1 },
            ],
            segments: 16,
          },
        ],
      },
    },
    tint: { present: false },
  },
  assetPolicy: { present: false },
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("structured generation envelopes", () => {
  it("relays the captured interactive world plan before its first scene command", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({ commands: [lanternWorldPlan, reservation, commit] }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("json-object"),
        authoringPlan: true,
      }),
    );
    expect(records).toEqual([
      compileAuthoringPlan(lanternWorldPlan, []),
      reservation,
      commit,
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("normalizes an interactive object plan with a valid verification suite to world intent", async () => {
    const interactiveObjectPlan = {
      ...lanternWorldPlan,
      intent: "object" as const,
    };
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({
          commands: [interactiveObjectPlan, reservation, commit],
        }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("json-object"),
        authoringPlan: true,
      }),
    );
    expect(records).toEqual([
      compileAuthoringPlan(lanternWorldPlan, []),
      reservation,
      commit,
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  const tolerantLayout = {
    type: "build_grid_layout",
    id: "layout",
    label: "Grid",
    origin: [0, 0, 0],
    cellSize: 1.5,
    rows: ["###", "# .", "#★"],
    tiles: [
      {
        key: "#",
        label: "Wall",
        color: "#556677",
        shape: "box",
        behavior: "solid",
        height: 1,
        merge: true,
      },
      {
        key: ".",
        label: "Floor",
        color: "#aaccee",
        shape: "box",
        behavior: "static",
        height: 0.1,
      },
      {
        key: "★",
        label: "Star",
        color: "#ffee66",
        shape: "sphere",
        behavior: "collect",
        height: 0.4,
      },
    ],
  };

  it("relays a valid layout with an explicit dot tile, Unicode, and a short row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseFor(
          [tolerantLayout, commit]
            .map((record) => JSON.stringify(record))
            .join("\n") + "\n",
        ),
      ),
    );
    const records = await recordsOf(
      await generateCommands(generationOptions("ndjson")),
    );
    expect(records).toEqual([tolerantLayout, commit]);
  });

  it("relays incompatible grid merge hints as separate tiles for existing clients", async () => {
    const proposal = {
      ...tolerantLayout,
      rows: ["###", "★.★"],
      tiles: tolerantLayout.tiles.map((tile) =>
        tile.key === "★" ? { ...tile, merge: true, footprint: 0.4 } : tile,
      ),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseFor(
          [proposal, commit]
            .map((record) => JSON.stringify(record))
            .join("\n") + "\n",
        ),
      ),
    );
    const records = await recordsOf(
      await generateCommands(generationOptions("ndjson")),
    );
    expect(records).toEqual([
      {
        ...proposal,
        tiles: proposal.tiles.map((tile) =>
          tile.key === "★" ? { ...tile, merge: false } : tile,
        ),
      },
      commit,
    ]);
  });

  it("logs the actual rejected row with the request ID and sends safe client diagnostics", async () => {
    const badRow = "#✶";
    const requestId = crypto.randomUUID();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseFor(
          JSON.stringify({ ...tolerantLayout, rows: [badRow] }) + "\n",
        ),
      ),
    );
    try {
      const records = await recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          observability: createGenerationObservation({
            layer: "provider",
            requestId,
            provider: "gateway",
            sink: vi.fn(),
          }),
        }),
      );
      expect(records[0]).toMatchObject({
        failure: "parser-failure",
        diagnostic: {
          commandType: "build_grid_layout",
          issues: [{ path: ["rows", 0, 1], reason: "grid-undefined-tile" }],
        },
      });
      expect(JSON.stringify(records)).not.toContain(badRow);
      const rejection = warn.mock.calls
        .map(([line]) => JSON.parse(String(line)))
        .find(({ event }) => event === "generation-rejected-values");
      expect(rejection).toMatchObject({
        requestId,
        commandType: "build_grid_layout",
        fields: [{ path: ["rows", 0], value: badRow }],
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("logs proposed grid spawn operands rejected during scene application", async () => {
    const requestId = crypto.randomUUID();
    const spawn = {
      type: "set_grid_spawn",
      groupId: "missing-grid",
      row: 11,
      column: 23,
      elevation: -0.5,
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responseFor(JSON.stringify(spawn) + "\n")),
    );
    try {
      const records = await recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          observability: createGenerationObservation({
            layer: "provider",
            requestId,
            provider: "gateway",
            sink: vi.fn(),
          }),
        }),
      );
      expect(records[0]).toMatchObject({
        failure: "parser-failure",
        diagnostic: {
          application: { reason: "grid-spawn-controller-required" },
        },
      });
      expect(JSON.stringify(records)).not.toContain(spawn.groupId);
      const rejection = warn.mock.calls
        .map(([line]) => JSON.parse(String(line)))
        .find(({ event }) => event === "generation-rejected-values");
      expect(rejection).toMatchObject({
        requestId,
        commandType: "set_grid_spawn",
        protocolSubreason: "command-apply-rejected",
        application: { reason: "grid-spawn-controller-required" },
        fields: expect.arrayContaining([
          { path: ["groupId"], value: spawn.groupId },
          { path: ["row"], value: spawn.row },
          { path: ["column"], value: spawn.column },
          { path: ["elevation"], value: spawn.elevation },
        ]),
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps malformed command structure without publishing provider content", async () => {
    const requestId = crypto.randomUUID();
    const malformed =
      '{"type":"set_transform","position":[12,"private invented text",}';
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => responseFor(malformed + "\n")),
    );
    try {
      const records = await recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          observability: createGenerationObservation({
            layer: "provider",
            requestId,
            provider: "gateway",
            sink: vi.fn(),
          }),
        }),
      );
      expect(records[0]).toMatchObject({
        failure: "parser-failure",
        code: "INVALID_SCENE_JSON",
      });
      expect(JSON.stringify(records)).not.toContain("private invented text");
      expect(
        warn.mock.calls.map(([line]) => JSON.parse(String(line))),
      ).toContainEqual(
        expect.objectContaining({
          event: "generation-rejected-values",
          requestId,
          malformedRecord: {
            length: malformed.length,
            structure: '{"type":?,"position":[?,?,}',
          },
        }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain(
        "private invented text",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("repairs one missing verification array closer after an explicit provider stop", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify(reservation) + "\n" + commitMissingCasesCloser + "\n",
      ),
    );
    const sink = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("ndjson"),
        observability: createGenerationObservation({
          layer: "provider",
          requestId: "scene-commit-repair",
          provider: "gateway",
          sink,
        }),
      }),
    );
    expect(records).toEqual([reservation, verifiedCommit]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "phase",
        phase: "commit-delimiter-repaired",
      }),
    );
  });

  it.each(["length", "refusal", "no-status"])(
    "withholds a repaired commit when the provider ends with %s",
    async (finish) => {
      const content =
        JSON.stringify(reservation) + "\n" + commitMissingCasesCloser + "\n";
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          finish === "no-status"
            ? new Response(sseEvent(content) + "data: [DONE]\n\n")
            : responseFor(content, finish),
        ),
      );
      const records = await recordsOf(
        await generateCommands(generationOptions("ndjson")),
      );
      expect(records).toHaveLength(2);
      expect(records[0]).toEqual(reservation);
      expect(records[1]).toMatchObject({
        failure: finish === "length" ? "output-limit" : "parser-failure",
      });
    },
  );

  it("rejects a repaired commit followed by another scene update", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseFor(
          commitMissingCasesCloser + "\n" + JSON.stringify(reservation) + "\n",
        ),
      ),
    );
    const records = await recordsOf(
      await generateCommands(generationOptions("ndjson")),
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      failure: "parser-failure",
      diagnostic: { protocolSubreason: "command-after-commit" },
    });
  });

  it("supplies cloud-backed catalog assets as regular approved IDs", async () => {
    const windmill = "kaykit.hexagon.windmill";
    const commands = [
      reservation,
      {
        type: "set_geometry",
        id: reservation.entity.id,
        geometry: { kind: "asset", assetId: windmill, detail: "refined" },
      },
      commit,
    ];
    const fetcher = vi.fn(async () =>
      responseFor(
        commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
      ),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("ndjson"),
        model: DEEPSEEK_FLASH_1017_MODEL,
        prompt:
          "Build a hexagonal countryside with a village windmill and a winding river tile.",
      }),
    );

    expect(records).toEqual(commands);
    const { assetCatalog } = JSON.parse(bodyOf(fetcher).messages[1].content);
    expect(assetCatalog.length).toBeLessThanOrEqual(12);
    expect(assetCatalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: windmill }),
        expect.objectContaining({ id: "kaykit.hexagon.curving-river-tile" }),
      ]),
    );
    expect(JSON.stringify(assetCatalog)).not.toContain("/models/catalog/");
  });

  it("finds modular dungeon assets and applies an approved doorway by ID", async () => {
    const doorway = "kaykit.dungeon.stone-doorway";
    const geometry = {
      type: "set_geometry",
      id: reservation.entity.id,
      geometry: { kind: "asset", assetId: doorway, detail: "refined" },
    };
    const commands = [reservation, geometry, commit];
    const fetcher = vi.fn(async () =>
      responseFor(
        commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
      ),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("ndjson"),
        model: DEEPSEEK_FLASH_1017_MODEL,
        prompt:
          "Build a dungeon with a stone doorway, stone stairs, and a wooden treasure chest.",
      }),
    );

    expect(records).toEqual(commands);
    const { assetCatalog } = JSON.parse(bodyOf(fetcher).messages[1].content);
    expect(assetCatalog.length).toBeLessThanOrEqual(12);
    expect(assetCatalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: doorway, bounds: expect.any(Object) }),
        expect.objectContaining({ id: "kaykit.dungeon.stone-stairs" }),
        expect.objectContaining({ id: "kaykit.dungeon.treasure-chest" }),
      ]),
    );
  });

  it("finds a landing pad and rover from the admitted space kit", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify(commit) + "\n"),
    );
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("ndjson"),
        model: DEEPSEEK_FLASH_1017_MODEL,
        prompt: "Build a moonbase with a landing pad and a rover.",
      }),
    );
    expect(records).toEqual([commit]);
    const { assetCatalog } = JSON.parse(bodyOf(fetcher).messages[1].content);
    expect(assetCatalog.length).toBeLessThanOrEqual(12);
    expect(assetCatalog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "kaykit.space-base.landing-pad",
          bounds: expect.any(Object),
        }),
        expect.objectContaining({ id: "kaykit.space-base.utility-truck" }),
      ]),
    );
  });

  it.each(["ndjson", "json-schema-strict"] as const)(
    "sends a prompt-specific asset shortlist and accepts matching geometry over %s",
    async (format) => {
      const bridge = "kenney.nature.bridge-wood";
      const mushroom = "assetquest.mushroom.fly-agaric-basic";
      const update = {
        type: "set_geometry",
        id: reservation.entity.id,
        geometry: { kind: "asset", assetId: bridge, detail: "refined" },
      };
      const strict = format === "json-schema-strict";
      const commands = strict
        ? [
            strictReservation,
            {
              ...update,
              geometry: { ...update.geometry, tint: { present: false } },
              assetPolicy: { present: false },
            },
            commit,
          ]
        : [reservation, update, commit];
      const fetcher = vi.fn(async () =>
        responseFor(
          strict
            ? JSON.stringify({ commands })
            : commands.map((record) => JSON.stringify(record)).join("\n") +
                "\n",
        ),
      );
      vi.stubGlobal("fetch", fetcher);
      const events: unknown[] = [];
      const observation = createGenerationObservation({
        layer: "provider",
        requestId: "11111111-1111-4111-8111-111111111111",
        provider: "openrouter",
        admittedModel: DEEPSEEK_FLASH_1017_MODEL,
        sink: (event) => events.push(event),
      });
      const rows = await recordsOf(
        await generateCommands({
          ...generationOptions(format),
          model: DEEPSEEK_FLASH_1017_MODEL,
          prompt: "Place wooden footbridges and a fly agaric.",
          observability: observation,
        }),
      );
      expect(rows).toEqual([reservation, update, commit]);
      const { messages, response_format: responseFormat } = bodyOf(fetcher);
      const { assetCatalog } = JSON.parse(messages[1].content);
      expect(assetCatalog.map(({ id }: { id: string }) => id)).toEqual(
        expect.arrayContaining([bridge, mushroom]),
      );
      expect(assetCatalog.map(({ id }: { id: string }) => id)).not.toContain(
        "kenney.nature.tree-default",
      );
      const schema = strict
        ? JSON.stringify(responseFormat)
        : messages[0].content;
      expect(schema).toContain('"assetId"');
      expect(schema).not.toContain(bridge);
      expect(events).toContainEqual(
        expect.objectContaining({
          phase: "provider-start",
          catalogShortlist: {
            count: assetCatalog.length,
            durationMs: expect.any(Number),
          },
        }),
      );
    },
  );

  const editableProject = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        ...reservation.entity,
        stage: "ready",
        geometry: {
          kind: "generated",
          detail: "refined",
          collision: "platform",
          tint: "#556677",
          job: {
            backend: "browser-manifold",
            recipe: {
              version: 1,
              revision: 5,
              output: "main",
              nodes: [{ id: "main", kind: "box", size: [1, 1, 1] }],
            },
          },
        },
      },
    ],
  });
  const recipePatch = {
    type: "patch_model_recipe",
    id: "tree-0",
    expectedRevision: 5,
    replacements: [{ id: "main", kind: "box", size: [2, 1, 1] }],
  };

  it.each([
    "ndjson",
    "json-object",
    "json-schema",
    "json-schema-strict",
  ] as const)(
    "lowers a compact recipe edit over %s before streaming the canonical command",
    async (format) => {
      const records = [recipePatch, commit];
      const fetcher = vi.fn(async () =>
        responseFor(
          format === "ndjson"
            ? records.map((record) => JSON.stringify(record)).join("\n") + "\n"
            : JSON.stringify({ commands: records }),
        ),
      );
      vi.stubGlobal("fetch", fetcher);
      const stream = await generateCommands({
        ...generationOptions(format),
        project: editableProject,
        selected: "tree-0",
        browserModeling: true,
      });
      const [update, final] = await recordsOf(stream);
      expect(final).toEqual(commit);
      expect(update).toMatchObject({
        type: "set_geometry",
        id: "tree-0",
        geometry: {
          kind: "generated",
          collision: "platform",
          tint: "#556677",
          job: {
            backend: "browser-manifold",
            recipe: { revision: 6, nodes: recipePatch.replacements },
          },
        },
      });
      expect(update.geometry).not.toHaveProperty("model");
      const request = bodyOf(fetcher);
      expect(request.messages[0].content).toContain("patch_model_recipe");
      if (format === "json-schema" || format === "json-schema-strict")
        expect(JSON.stringify(request.response_format)).toContain(
          "patch_model_recipe",
        );
    },
  );

  it("reports stale recipe edits without forwarding a partial edit or commit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseFor(
          JSON.stringify({ ...recipePatch, expectedRevision: 4 }) +
            "\n" +
            JSON.stringify(commit) +
            "\n",
        ),
      ),
    );
    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("ndjson"),
        project: editableProject,
        browserModeling: true,
      }),
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      failure: "parser-failure",
      diagnostic: {
        commandType: "patch_model_recipe",
        application: { reason: "stale-model-recipe" },
      },
    });
  });

  it.each([false, true])(
    "relays plan and scene records before EOF with one provider request (checkpoints: %s)",
    async (checkpoints) => {
      let upstream!: ReadableStreamDefaultController<Uint8Array>;
      const fetcher = vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                upstream = controller;
              },
            }),
          ),
      );
      vi.stubGlobal("fetch", fetcher);
      const stream = await generateCommands({
        ...generationOptions("json-object"),
        authoringPlan: true,
        authoringCheckpoints: checkpoints,
      });
      const reader = stream.getReader();
      const encode = (data?: string, finishReason?: string) =>
        new TextEncoder().encode(sseEvent(data, finishReason));
      const line = async () =>
        JSON.parse(new TextDecoder().decode((await reader.read()).value));
      upstream.enqueue(
        encode(
          `{"commands":[${JSON.stringify(plan)},${JSON.stringify(reservation)},`,
        ),
      );
      expect((await line()).steps.map(({ id }: { id: string }) => id)).toEqual([
        "place",
        "finish",
      ]);
      expect(await line()).toMatchObject(reservation);
      if (checkpoints) {
        const step = { type: "authoring_step", version: 1, stepId: "place" };
        upstream.enqueue(
          encode(
            `${JSON.stringify({ ...step, stepId: "unknown" })},${JSON.stringify(step)},`,
          ),
        );
        expect(await line()).toEqual(step);
      }
      upstream.enqueue(encode(`${JSON.stringify(commit)}]}`, "stop"));
      upstream.close();
      expect(await line()).toEqual(commit);
      expect((await reader.read()).done).toBe(true);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(bodyOf(fetcher).messages[0].content).toContain("authoring_plan");
      expect(
        bodyOf(fetcher).messages[0].content.includes("authoring_step"),
      ).toBe(checkpoints);
    },
  );

  it("never relays a cyclic proposal and still applies the scene commands after it", async () => {
    const cyclic = structuredClone(plan);
    cyclic.steps[1].dependsOn = ["finish"];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        responseFor(
          [cyclic, reservation, commit]
            .map((entry) => JSON.stringify(entry))
            .join("\n") + "\n",
        ),
      ),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("ndjson"),
        authoringPlan: true,
      }),
    );
    expect(records).toEqual([reservation, commit]);
    expect(
      warn.mock.calls.some(([line]) =>
        String(line).includes('"reason":"step-dependency"'),
      ),
    ).toBe(true);
    warn.mockRestore();
  });
  it("includes custom-part contact guidance in every capability and format branch", () => {
    const formats = [
      "ndjson",
      "json-object",
      "json-schema",
      "json-schema-strict",
    ] as const;
    const capabilities = [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ] as const;

    for (const [localModeling, browserModeling] of capabilities) {
      for (const format of formats) {
        const prompt = systemPromptForCapabilities(
          localModeling,
          browserModeling,
          format,
        );
        expect(prompt).toContain("Custom-part geometry is part-local");
        expect(prompt).toContain(
          "unit-height support cylinder top is partY + scaleY/2",
        );
        expect(prompt).toContain("lathe bottom is partY + scaleY*minProfileY");
        expect(prompt).toContain("camera-facing outer/upper surface");
        expect(prompt).toContain("Preserve intentional floating gaps");
        expect(prompt).toContain(
          "Explicit new-only policy prohibits catalog reuse",
        );
        expect(prompt).toContain('behavior.type as "bounce"');
      }
    }
  });

  it("requests JSON object output and removes NDJSON-only prompt guidance", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify({ commands: [commit] })),
    );
    vi.stubGlobal("fetch", fetcher);

    const stream = await generateCommands(generationOptions("json-object"));
    expect(await recordsOf(stream)).toEqual([commit]);

    const body = bodyOf(fetcher);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.provider).toEqual({
      order: ["OpenAI", "Amazon Bedrock", "Azure"],
      allow_fallbacks: false,
      require_parameters: true,
    });
    expect(body.messages[0].content).not.toContain("NDJSON");
    expect(body.messages[0].content).not.toContain("before the newline");
    expect(body.messages[0].content).toContain("commands array");
    expect(body.messages[0].content).toContain('"$schema"');
    expect(body.messages[0].content).toContain("unscaled local bounds");
  });

  it("adds only bounded retry feedback to the server correction instruction", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify({ commands: [commit] })),
    );
    vi.stubGlobal("fetch", fetcher);
    const project = blankProject();

    await generateCommands({
      ...generationOptions("json-object"),
      project,
      generationFeedback: {
        version: 1,
        projectId: project.id,
        code: "INVALID_SCENE_UPDATE",
        finishReason: "stop",
        issues: [
          {
            code: "invalid_type",
            path: ["geometry", "job", "recipe"],
            reason: "unreachable_recipe_node",
          },
        ],
      },
    });

    const body = bodyOf(fetcher);
    expect(body.messages[0].content).toContain("INVALID_SCENE_UPDATE");
    expect(body.messages[0].content).toContain("unreachable_recipe_node");
    expect(body.messages[1].content).not.toContain("generationFeedback");
  });

  it("asks the sponsored route for a smaller complete core after an output-limit retry", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify({ commands: [commit] })),
    );
    vi.stubGlobal("fetch", fetcher);
    const project = blankProject();

    await generateCommands({
      ...generationOptions("ndjson"),
      model: DEEPSEEK_FLASH_1017_MODEL,
      maxTokens: 4096,
      generationFeedback: {
        version: 1,
        projectId: project.id,
        code: "TRUNCATED_SCENE_STREAM",
        finishReason: "length",
        issues: [],
      },
    });

    const body = bodyOf(fetcher);
    expect(body.max_tokens).toBe(4096);
    expect(body.reasoning).toEqual({ effort: "low" });
    expect(body.provider.require_parameters).toBe(true);
    expect(body.messages[0].content).toContain(
      "For this retry, produce a smaller complete core pass",
    );
    expect(body.messages[0].content).toContain(
      "emit the commit as soon as the core is complete",
    );
  });

  it("requests a compact one-call core and usage for bounded Gateway DeepSeek builds", async () => {
    const events: unknown[] = [];
    const reported = {
      prompt_tokens: 900,
      completion_tokens: 500,
      completion_tokens_details: { reasoning_tokens: 0 },
    };
    const fetcher = vi.fn(
      async () =>
        new Response(
          sseEvent(JSON.stringify(commit) + "\n") +
            sseEvent(undefined, "stop") +
            `data: ${JSON.stringify({ choices: [], usage: reported })}\n\n` +
            "data: [DONE]\n\n",
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const stream = await generateCommands({
      ...generationOptions("ndjson"),
      provider: "gateway",
      model: DEEPSEEK_FLASH_1017_MODEL,
      maxTokens: 4096,
      prompt:
        "Make a tile garden game with two seeds and a reachable greenhouse.",
      observability: createGenerationObservation({
        layer: "provider",
        requestId: crypto.randomUUID(),
        sink: (event) => events.push(event),
      }),
    });
    await expect(new Response(stream).text()).resolves.toContain(
      "commit_revision",
    );
    expect(fetcher).toHaveBeenCalledOnce();
    expect(bodyOf(fetcher)).toMatchObject({
      max_tokens: 4096,
      reasoning: { effort: "low" },
      stream_options: { include_usage: true },
    });
    expect(bodyOf(fetcher).messages[0].content).toMatch(
      /^COMPLETE THE CORE IN THIS PASS/,
    );
    expect(events.at(-1)).toMatchObject({
      terminalReason: "completed",
      providerTokenUsage: [
        {
          round: 1,
          promptTokens: 900,
          completionTokens: 500,
          reasoningTokens: 0,
        },
      ],
    });
  });

  it.each([
    { configured: undefined, allowance: 65_536, effort: "xhigh" },
    { configured: "16384", allowance: 16_384, effort: "low" },
  ])(
    "clamps the OpenRouter output budget to $allowance with $effort effort",
    async ({ configured, allowance, effort }) => {
      vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", configured);
      const fetcher = vi.fn(async () =>
        responseFor(JSON.stringify(commit) + "\n"),
      );
      vi.stubGlobal("fetch", fetcher);
      const stream = await generateCommands({
        ...generationOptions("ndjson"),
        provider: "openrouter",
        model: DEEPSEEK_FLASH_1017_MODEL,
        maxTokens: 393_216,
        reasoningEffort: "xhigh",
      });
      await new Response(stream).text();
      expect(bodyOf(fetcher)).toMatchObject({
        max_tokens: allowance,
        reasoning: { effort },
        stream_options: { include_usage: true },
      });
      expect(bodyOf(fetcher).messages[0].content).toContain(
        "COMPLETE THE CORE IN THIS PASS",
      );
    },
  );

  it("generates with low reasoning effort for Astra at the sponsored allowance", async () => {
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", undefined);
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify(commit) + "\n"),
    );
    vi.stubGlobal("fetch", fetcher);
    const stream = await generateCommands({
      ...generationOptions("ndjson"),
      provider: "openrouter",
      model: "openai/gpt-6-astra",
    });
    await expect(recordsOf(stream)).resolves.toEqual([commit]);
    expect(bodyOf(fetcher)).toMatchObject({
      model: "openai/gpt-6-astra",
      max_tokens: 65_536,
      reasoning: { effort: "low" },
    });
  });

  it.each(["ndjson", "json-object"] as const)(
    "saves a complete DeepSeek %s commit if the provider then reports length",
    async (format) => {
      const content =
        format === "ndjson"
          ? JSON.stringify(commit)
          : JSON.stringify({ commands: [commit] });
      const fetcher = vi.fn(
        async () => new Response(sseEvent(content, "length")),
      );
      const claim = vi.fn(async () => true);
      vi.stubGlobal("fetch", fetcher);
      const stream = await generateCommands({
        ...generationOptions(format),
        model: DEEPSEEK_FLASH_1017_MODEL,
        claimGenerationContinuation: claim,
      });
      await expect(recordsOf(stream)).resolves.toEqual([commit]);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(claim).not.toHaveBeenCalled();
    },
  );

  it("requires complete framing even if a capped DeepSeek envelope contains a commit object", async () => {
    const content = `{"commands":[${JSON.stringify(commit)}`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sseEvent(content, "length"))),
    );
    const stream = await generateCommands({
      ...generationOptions("json-object"),
      model: DEEPSEEK_FLASH_1017_MODEL,
    });
    const output = await recordsOf(stream);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatchObject({ failure: "output-limit" });
  });

  it("requests the capability-specific non-strict JSON schema", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify({ commands: [commit] })),
    );
    vi.stubGlobal("fetch", fetcher);

    const stream = await generateCommands({
      ...generationOptions("json-schema"),
      browserModeling: true,
    });
    await recordsOf(stream);

    const body = bodyOf(fetcher);
    expect(body.response_format).toEqual({
      type: "json_schema",
      json_schema: {
        name: "orbsie_scene_commands",
        strict: false,
        schema: {
          type: "object",
          properties: {
            commands: {
              type: "array",
              items: modelCommandJSONSchemaForCapabilities(false, true),
            },
          },
          required: ["commands"],
          additionalProperties: false,
        },
      },
    });
    expect(body.provider.require_parameters).toBe(true);
    expect(body.messages[0].content).not.toContain("NDJSON");
    expect(body.messages[0].content).not.toContain('"$schema"');
    expect(body.messages[0].content).toContain("response_format");
    expect(body.messages[0].content).toContain("unscaled local bounds");
    expect(body.messages[0].content).toContain("parent transform");
  });

  it("requests the strict wire schema and decodes wrappers before applying commands", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({
          commands: [strictReservation, strictGeneratedRevolve, commit],
        }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("json-schema-strict"),
        browserModeling: true,
      }),
    );
    expect(records).toEqual([
      reservation,
      {
        type: "set_geometry",
        id: "tree-0",
        geometry: {
          kind: "generated",
          collision: "none",
          detail: "refined",
          job: {
            backend: "browser-manifold",
            recipe: {
              version: 1,
              revision: 0,
              output: "revolve",
              nodes: [
                {
                  id: "revolve",
                  kind: "revolve",
                  profile: [
                    [0.2, -0.5],
                    [0.4, 0.5],
                    [0.2, 1],
                  ],
                  segments: 16,
                },
              ],
            },
          },
        },
      },
      commit,
    ]);

    const body = bodyOf(fetcher);
    expect(body.response_format).toMatchObject({
      type: "json_schema",
      json_schema: {
        name: "orbsie_scene_commands",
        strict: true,
        schema: {
          type: "object",
          properties: { commands: { type: "array" } },
          required: ["commands"],
          additionalProperties: false,
        },
      },
    });
    expect(
      body.response_format.json_schema.schema.properties.commands.items,
    ).toEqual(expect.objectContaining({ anyOf: expect.any(Array) }));
    expect(body.messages[0].content).toContain("present:false");
    expect(body.messages[0].content).toContain("item0");
    expect(body.messages[0].content).not.toContain('"$schema"');
    expect(body.messages[0].content).toContain(
      "canonical set_geometry example is conceptual only",
    );
  });

  it("carries a strict final gameplay proposal through to the browser", async () => {
    const playtest = {
      expected: "won",
      segments: [{ frames: 60, held: ["right"] }],
    };
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({
          commands: [
            {
              ...commit,
              playtest: {
                present: true,
                value: {
                  ...playtest,
                  collect: { present: false },
                  segments: [
                    {
                      ...playtest.segments[0],
                      click: { present: false },
                    },
                  ],
                },
              },
            },
          ],
        }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands(generationOptions("json-schema-strict")),
    );
    expect(records).toEqual([{ ...commit, playtest }]);
  });

  it("carries a strict multi-case verification plan through to the browser", async () => {
    const verification = {
      version: 1,
      cases: [
        {
          id: "finish",
          segments: [{ frames: 60, held: ["right"] }],
          checks: [
            { type: "input-response" },
            { type: "outcome", outcome: "won" },
            { type: "score", comparison: "eq", value: 5 },
            { type: "restart" },
          ],
        },
        {
          id: "mistake",
          segments: [{ frames: 60, held: ["left"], click: "confirm" }],
          checks: [{ type: "outcome", outcome: "lost" }],
        },
      ],
    } satisfies GameVerificationPlan;
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({
          commands: [
            {
              ...commit,
              verification: {
                present: true,
                value: {
                  ...verification,
                  cases: verification.cases.map((item) => ({
                    ...item,
                    segments: item.segments.map((segment) => ({
                      ...segment,
                      click:
                        "click" in segment
                          ? { present: true, value: segment.click }
                          : { present: false },
                    })),
                  })),
                },
              },
            },
          ],
        }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands(generationOptions("json-schema-strict")),
    );
    expect(records).toEqual([{ ...commit, verification }]);
  });

  it("keeps a usable world when its verification proposal exceeds the trace budget", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({
          ...commit,
          verification: {
            version: 1,
            cases: ["first", "second"].map((id) => ({
              id,
              segments: Array.from({ length: 5 }, () => ({
                frames: 180,
                held: [],
              })),
              checks: [{ type: "restart" }],
            })),
          },
        }) + "\n",
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const records = await recordsOf(
      await generateCommands(generationOptions("ndjson")),
    );
    expect(records).toEqual([commit]);
  });

  it("emits a reservation before the envelope closes", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const envelopePrefix = `{"commands":[${JSON.stringify(reservation)},`;
    const envelopeSuffix = `${JSON.stringify(commit)}]}`;
    const fetcher = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              const encoder = new TextEncoder();
              controller.enqueue(encoder.encode(sseEvent(envelopePrefix)));
              void gate.then(() => {
                controller.enqueue(encoder.encode(sseEvent(envelopeSuffix)));
                controller.enqueue(encoder.encode(sseEvent(undefined, "stop")));
                controller.enqueue(encoder.encode("data: [DONE]\n\n"));
                controller.close();
              });
            },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetcher);

    const stream = await generateCommands(generationOptions("json-object"));
    const reader = stream.getReader();
    const first = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(first.value))).toEqual(
      reservation,
    );
    release();
    const rest: string[] = [];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      rest.push(new TextDecoder().decode(next.value));
    }
    expect(rest.map((line) => JSON.parse(line))).toEqual([commit]);
  });

  it("preserves early commands but never commits a malformed remainder", async () => {
    const malformed = `{"commands":[${JSON.stringify(reservation)},]}`;
    const fetcher = vi.fn(async () => responseFor(malformed));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_JSON",
      diagnostic: { operation: 1, finishReason: null },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("rejects an invalid strict wire wrapper without committing", async () => {
    const invalid = {
      type: "set_transform",
      id: "tree-0",
      position: { present: true, value: null },
      rotation: { present: false },
      scale: { present: false },
      assetPolicy: { present: false },
    };
    const fetcher = vi.fn(async () =>
      responseFor(
        JSON.stringify({ commands: [strictReservation, invalid, commit] }),
      ),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-schema-strict")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_UPDATE",
      diagnostic: { operation: 2 },
    });
    expect(JSON.stringify(records[1])).not.toContain("tree-0");
    expect(JSON.stringify(records[1])).not.toContain('"value":null');
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("holds a strict-wire commit when the envelope is truncated", async () => {
    const incomplete = JSON.stringify({
      commands: [strictReservation, commit],
    }).slice(0, -3);
    const fetcher = vi.fn(async () => responseFor(incomplete, "length"));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-schema-strict")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "TRUNCATED_SCENE_STREAM",
      diagnostic: { operation: 1, finishReason: "length" },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("classifies an incomplete envelope with a length finish as truncated", async () => {
    const incomplete = `{"commands":[${JSON.stringify(reservation)},`;
    const fetcher = vi.fn(async () => responseFor(incomplete, "length"));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "TRUNCATED_SCENE_STREAM",
      diagnostic: { operation: 1, finishReason: "length" },
    });
  });

  it("does not commit a complete envelope when the provider truncates", async () => {
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const fetcher = vi.fn(async () => responseFor(envelope, "length"));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-schema")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "TRUNCATED_SCENE_STREAM",
      diagnostic: { operation: 2, finishReason: "length" },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("does not commit when the provider marks the response as a refusal", async () => {
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const fetcher = vi.fn(async () => responseFor(envelope, "refusal"));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { operation: 2, finishReason: "other" },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("does not invent a commit after a complete structured envelope and normal stop", async () => {
    const command = { type: "set_environment", sky: "#123456" };
    const fetcher = vi.fn(async () =>
      responseFor(JSON.stringify({ commands: [command] }), "stop"),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(command);
    expect(records[1]).toMatchObject({
      error: "Generation ended before committing this turn.",
      failure: "clean-eof-without-commit",
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { operation: 1, finishReason: "stop" },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("does not commit on a non-success terminal finish reason", async () => {
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const fetcher = vi.fn(async () => responseFor(envelope, "content_filter"));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { operation: 2, finishReason: "content_filter" },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("does not commit without a successful terminal finish reason", async () => {
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const fetcher = vi.fn(async () => responseWithoutFinish(envelope));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { operation: 2, finishReason: null },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("accepts a complete structured finish event at EOF without a newline", async () => {
    const terminalEvent = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
    });
    const fetcher = vi.fn(async () =>
      responseWithTrailingDataLine(
        JSON.stringify({ commands: [commit] }),
        terminalEvent,
      ),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records).toEqual([commit]);
  });

  it("does not commit when the trailing EOF finish event is truncated", async () => {
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const fetcher = vi.fn(async () =>
      responseWithTrailingDataLine(
        envelope,
        '{"choices":[{"delta":{},"finish_reason":"stop"',
      ),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { operation: 2, finishReason: null },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("does not accept a trailing finish fragment when the provider stream errors", async () => {
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const terminalEvent = JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
    });
    const fetcher = vi.fn(async () =>
      responseWithReadError([sseEvent(envelope), `data: ${terminalEvent}`]),
    );
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      error: "The provider response was interrupted.",
      failure: "stream-error",
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  const stop = sseEvent(undefined, "stop");
  const cutoff = sseEvent(undefined, "length");
  it.each(["ndjson", "json-object"] as const)(
    "commits a complete DeepSeek %s scene after a framed cutoff on a held-open stream",
    async (format) => {
      vi.useFakeTimers();
      const abort = new AbortController();
      const content =
        format === "ndjson"
          ? ndjsonCommit
          : JSON.stringify({ commands: [reservation, commit] });
      const upstream = controlledProviderResponse(
        sseEvent(content),
        cutoff.slice(0, -1),
      );
      const fetcher = vi.fn(async () => upstream.response);
      vi.stubGlobal("fetch", fetcher);
      let finishCancel!: () => void;
      upstream.cancel.mockReturnValue(
        new Promise<void>((resolve) => {
          finishCancel = resolve;
        }),
      );
      const claim = vi.fn(async () => true);
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      const sink = vi.fn();
      const completed = vi.fn();
      const output = recordsOf(
        await generateCommands({
          ...generationOptions(format),
          model: DEEPSEEK_FLASH_1017_MODEL,
          signal: abort.signal,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete, onFailure },
          observability: createGenerationObservation({
            layer: "provider",
            requestId: crypto.randomUUID(),
            sink,
          }),
        }),
      ).then(completed);
      try {
        await vi.advanceTimersByTimeAsync(1_000);
        expect(vi.getTimerCount()).toBe(0);
        expect(upstream.cancel).not.toHaveBeenCalled();
        upstream.enqueue("\n");
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(600);
        upstream.enqueue(cutoff);
        upstream.enqueue(
          'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\n',
        );
        await vi.advanceTimersByTimeAsync(399);
        expect(completed).not.toHaveBeenCalled();
        expect(upstream.cancel).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(upstream.cancel).toHaveBeenCalledOnce();
        await output;
        expect(completed).toHaveBeenCalledExactlyOnceWith([
          reservation,
          commit,
        ]);
        expect(onComplete).toHaveBeenCalledOnce();
        expect(onFailure).not.toHaveBeenCalled();
        expect(claim).not.toHaveBeenCalled();
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
        expect(sink).toHaveBeenCalledWith(
          expect.objectContaining({ phase: "provider-stop-grace-expired" }),
        );
        expect(sink).toHaveBeenCalledWith(
          expect.objectContaining({ phase: "commit-after-output-limit" }),
        );
        expect(sink).toHaveBeenLastCalledWith(
          expect.objectContaining({
            terminalReason: "completed",
            finishReason: "length",
            providerTokenUsage: [
              { round: 1, promptTokens: 11, completionTokens: 7 },
            ],
          }),
        );
      } finally {
        abort.abort();
        finishCancel();
        await output;
      }
    },
  );

  it.each([
    {
      name: "an unclosed envelope",
      incomplete: true,
      code: "TRUNCATED_SCENE_STREAM",
    },
    {
      name: "late envelope content on a repeated cutoff",
      incomplete: true,
      trailer: sseEvent("}", "length"),
    },
    {
      name: "a later refusal",
      trailer: 'data: {"choices":[{"delta":{"refusal":"Declined"}}]}\n\n',
    },
    { name: "an unframed trailer", trailer: "data: [DO" },
  ])("withholds a held-open cutoff commit with $name", async (testCase) => {
    vi.useFakeTimers();
    const abort = new AbortController();
    const envelope = JSON.stringify({ commands: [reservation, commit] });
    const upstream = controlledProviderResponse(
      sseEvent(testCase.incomplete ? envelope.slice(0, -1) : envelope),
      cutoff,
      testCase.trailer ?? "",
    );
    const fetcher = vi.fn(async () => upstream.response);
    vi.stubGlobal("fetch", fetcher);
    const claim = vi.fn(async () => true);
    const onComplete = vi.fn();
    const onFailure = vi.fn();
    const output = recordsOf(
      await generateCommands({
        ...generationOptions("json-object"),
        model: DEEPSEEK_FLASH_1017_MODEL,
        signal: abort.signal,
        claimGenerationContinuation: claim,
        lifecycle: { onComplete, onFailure },
      }),
    );
    try {
      await vi.advanceTimersByTimeAsync(1_000);
      expect(upstream.cancel).toHaveBeenCalledOnce();
      expect(await output).toEqual([
        reservation,
        expect.objectContaining({
          failure: "output-limit",
          ...(testCase.code && {
            code: testCase.code,
            diagnostic: expect.objectContaining({ finishReason: "length" }),
          }),
        }),
      ]);
      expect(onFailure).toHaveBeenCalledOnce();
      expect(onComplete).not.toHaveBeenCalled();
      expect(claim).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      abort.abort();
      await output;
    }
  });

  it.each(["json-object", "ndjson"] as const)(
    "commits a %s scene within one second of a framed stop on a held-open stream",
    async (format) => {
      vi.useFakeTimers();
      const abort = new AbortController();
      const content =
        format === "ndjson"
          ? ndjsonCommit
          : JSON.stringify({ commands: [reservation, commit] });
      const upstream = controlledProviderResponse(sseEvent(content), stop);
      const fetcher = vi.fn(async () => upstream.response);
      vi.stubGlobal("fetch", fetcher);
      let finishCancel!: () => void;
      upstream.cancel.mockReturnValue(
        new Promise<void>((resolve) => {
          finishCancel = resolve;
        }),
      );

      const completed = vi.fn();
      const output = recordsOf(
        await generateCommands({
          ...generationOptions(format),
          signal: abort.signal,
        }),
      ).then(completed);
      try {
        await vi.advanceTimersByTimeAsync(999);
        expect(completed).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(completed).toHaveBeenCalledExactlyOnceWith([
          reservation,
          commit,
        ]);
        expect(fetcher).toHaveBeenCalledOnce();
        expect(upstream.cancel).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        abort.abort();
        finishCancel();
        await output;
      }
    },
  );

  it.each(["grace", "EOF"])(
    "keeps trailer usage and exact raw bytes when finishing via %s",
    async (ending) => {
      vi.useFakeTimers();
      vi.stubEnv("ORBSIE_RAW_PROVIDER_LOGS", "1");
      const log = vi.spyOn(console, "info").mockImplementation(() => {});
      const query = vi.fn<(sql: string, params: unknown[]) => Promise<void>>();
      const transaction = vi.mocked(withDatabaseTransaction);
      transaction.mockImplementation((work) =>
        work({ query } as unknown as PoolClient),
      );
      const initial = sseEvent(ndjsonCommit) + stop;
      const repeatStop = ": keepalive\n\n" + stop;
      const usage =
        'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\n';
      const eof = ending === "EOF";
      const done = eof ? "data: [DONE]\n\n" : "";
      const upstream = controlledProviderResponse(initial);
      const fetcher = vi.fn(async () => upstream.response);
      vi.stubGlobal("fetch", fetcher);
      const abort = new AbortController();
      const sink = vi.fn();
      const completed = vi.fn();
      const requestId = crypto.randomUUID();
      const output = recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          signal: abort.signal,
          observability: createGenerationObservation({
            layer: "provider",
            requestId,
            sink,
          }),
        }),
      ).then(completed);
      try {
        await vi.advanceTimersByTimeAsync(600);
        upstream.enqueue(repeatStop);
        await vi.advanceTimersByTimeAsync(200);
        upstream.enqueue(usage.slice(0, -1));
        await vi.advanceTimersByTimeAsync(100);
        upstream.enqueue(usage.slice(-1));
        if (eof) {
          upstream.enqueue(done);
          upstream.close();
          await output;
        } else {
          await vi.advanceTimersByTimeAsync(99);
          expect(completed).not.toHaveBeenCalled();
          await vi.advanceTimersByTimeAsync(1);
          expect(upstream.cancel).toHaveBeenCalledOnce();
          await output;
        }
        expect(completed).toHaveBeenCalledExactlyOnceWith([
          reservation,
          commit,
        ]);
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
        const bytes = Buffer.from(initial + repeatStop + usage + done);
        const capture = query.mock.calls.find(
          ([, params]) => params[10] === "provider-output",
        )?.[1];
        expect(capture?.slice(1, 11)).toEqual([
          requestId,
          "generation",
          1,
          "sse",
          bytes.length,
          bytes.length,
          eof,
          false,
          bytes,
          "provider-output",
        ]);
        expect(sink).toHaveBeenLastCalledWith(
          expect.objectContaining({
            terminalReason: "completed",
            providerTokenUsage: [
              { round: 1, promptTokens: 11, completionTokens: 7 },
            ],
          }),
        );
        expect(
          sink.mock.calls.filter(
            ([event]) => event.phase === "provider-stop-grace-expired",
          ),
        ).toHaveLength(eof ? 0 : 1);
      } finally {
        abort.abort();
        await output;
        log.mockRestore();
        transaction.mockReset();
      }
    },
  );

  it.each([
    { format: "json-object", tail: "data: [DO" },
    { format: "json-object", tail: "garbage\n\n" + stop },
    { format: "ndjson", tail: sseEvent("\n", "stop") },
    { format: "ndjson", tail: sseEvent(undefined, "refusal") + stop },
    { format: "ndjson", tail: 'data: {"choices":[]}\n' },
    {
      format: "json-object",
      tail: sseEvent(undefined, "length"),
      failure: "output-limit",
    },
    { format: "json-object", partial: true, failure: "parser-failure" },
  ] as const)(
    "withholds the $format commit on grace expiry with trailer $tail (partial envelope: $partial)",
    async ({
      format,
      tail = "",
      partial = false,
      failure = "stream-error",
    }) => {
      vi.useFakeTimers();
      const abort = new AbortController();
      const envelope = JSON.stringify({ commands: [reservation, commit] });
      const content =
        format === "ndjson"
          ? ndjsonCommit
          : partial
            ? envelope.slice(0, -1)
            : envelope;
      const upstream = controlledProviderResponse(
        sseEvent(content),
        stop,
        tail,
      );
      const fetcher = vi.fn(async () => upstream.response);
      vi.stubGlobal("fetch", fetcher);
      const claim = vi.fn(async () => true);
      const onComplete = vi.fn();
      const completed = vi.fn();
      const output = recordsOf(
        await generateCommands({
          ...generationOptions(format),
          model: DEEPSEEK_FLASH_1017_MODEL,
          signal: abort.signal,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete },
        }),
      ).then(completed);
      try {
        await vi.advanceTimersByTimeAsync(1_000);
        expect(completed).toHaveBeenCalledExactlyOnceWith([
          reservation,
          expect.objectContaining({ failure }),
        ]);
        expect(onComplete).not.toHaveBeenCalled();
        expect(claim).not.toHaveBeenCalled();
        expect(fetcher).toHaveBeenCalledOnce();
      } finally {
        abort.abort();
        await output;
      }
    },
  );

  it.each([
    {
      name: "an incomplete SSE stop",
      content: ndjsonCommit,
      finish: stop.slice(0, -1),
    },
    {
      name: "incomplete NDJSON before stop",
      content: ndjsonCommit.slice(0, -1),
      finish: stop,
    },
    {
      name: "incomplete NDJSON before a DeepSeek cutoff",
      content: ndjsonCommit.slice(0, -1),
      finish: cutoff,
      deepSeek: true,
    },
    {
      name: "a repaired NDJSON commit before a DeepSeek cutoff",
      content:
        JSON.stringify(reservation) + "\n" + commitMissingCasesCloser + "\n",
      finish: cutoff,
      deepSeek: true,
    },
    {
      name: "a complete cutoff from a model outside the DeepSeek core path",
      content: ndjsonCommit,
      finish: cutoff,
    },
  ])(
    "does not arm a grace for $name",
    async ({ content, finish, deepSeek }) => {
      vi.useFakeTimers();
      const abort = new AbortController();
      const upstream = controlledProviderResponse(sseEvent(content), finish);
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => upstream.response),
      );
      const output = recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          ...(deepSeek && { model: DEEPSEEK_FLASH_1017_MODEL }),
          signal: abort.signal,
        }),
      );
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(upstream.cancel).not.toHaveBeenCalled();
      } finally {
        abort.abort();
        await output;
      }
      expect(await output).toEqual([
        reservation,
        expect.objectContaining({
          failure: finish === cutoff ? "output-limit" : "stream-error",
        }),
      ]);
    },
  );

  it.each(["stop", "length"])(
    "honors caller abort when %s grace expiry cancels the reader",
    async (finishReason) => {
      vi.useFakeTimers();
      const abort = new AbortController();
      const reason = new Error("Caller cancelled.");
      const upstream = controlledProviderResponse(
        sseEvent(ndjsonCommit),
        sseEvent(undefined, finishReason),
      );
      upstream.cancel.mockImplementation(() => abort.abort(reason));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => upstream.response),
      );
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      const sink = vi.fn();
      const output = recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          ...(finishReason === "length" && {
            model: DEEPSEEK_FLASH_1017_MODEL,
          }),
          signal: abort.signal,
          lifecycle: { onComplete, onFailure },
          observability: createGenerationObservation({
            layer: "provider",
            requestId: crypto.randomUUID(),
            sink,
          }),
        }),
      );
      try {
        await vi.advanceTimersByTimeAsync(1_000);
        expect(upstream.cancel).toHaveBeenCalledOnce();
      } finally {
        abort.abort(reason);
        await output;
      }
      expect(await output).toEqual([
        reservation,
        expect.objectContaining({
          failure: finishReason === "length" ? "output-limit" : "stream-error",
        }),
      ]);
      expect(onComplete).not.toHaveBeenCalled();
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ error: reason }),
      );
      expect(sink).toHaveBeenLastCalledWith(
        expect.objectContaining({
          terminalReason: "client-abort",
          finishReason,
        }),
      );
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["json-object", "ndjson"] as const)(
    "commits a ready %s scene when the reader errors after a complete stop event",
    async (format) => {
      const geometry = {
        type: "set_geometry",
        id: reservation.entity.id,
        geometry: { kind: "tree", detail: "refined" },
      };
      const commands = [reservation, geometry, commit];
      const content =
        format === "ndjson"
          ? commands.map((command) => JSON.stringify(command) + "\n").join("")
          : JSON.stringify({ commands });
      const fetcher = vi.fn(async () =>
        responseWithReadError([
          sseEvent(content),
          stop.slice(0, -1),
          stop.slice(-1),
        ]),
      );
      const claim = vi.fn(async () => true);
      const onComplete = vi.fn();
      const sink = vi.fn();
      vi.stubGlobal("fetch", fetcher);

      const records = await recordsOf(
        await generateCommands({
          ...generationOptions(format),
          model: DEEPSEEK_FLASH_1017_MODEL,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete },
          observability: createGenerationObservation({
            layer: "provider",
            requestId: "framed-stop-reader-error",
            provider: "openrouter",
            sink,
          }),
        }),
      );
      expect(records).toEqual(commands);
      expect(onComplete).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          project: expect.objectContaining({
            revision: commands.length,
            entities: [expect.objectContaining({ stage: "ready" })],
          }),
        }),
      );
      expect(fetcher).toHaveBeenCalledOnce();
      expect(claim).not.toHaveBeenCalled();
      expect(sink).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "phase",
          phase: "provider-read-failed-after-stop",
        }),
      );
    },
  );

  it.each([
    {
      name: "no commit",
      chunks: [sseEvent(JSON.stringify(reservation) + "\n"), stop],
    },
    {
      name: "a done marker without a stop",
      chunks: [sseEvent(ndjsonCommit), "data: [DONE]\n\n"],
    },
    {
      name: "an undelimited SSE stop",
      chunks: [sseEvent(ndjsonCommit), stop.slice(0, -1)],
    },
    {
      name: "a stop with a whitespace-only SSE separator",
      chunks: [sseEvent(ndjsonCommit), stop.slice(0, -1) + " \n"],
    },
    {
      name: "a commit missing its NDJSON newline",
      chunks: [sseEvent(ndjsonCommit.slice(0, -1)), stop],
    },
    {
      name: "a partial record after the commit",
      chunks: [sseEvent(ndjsonCommit + '{"type":'), stop],
    },
    {
      name: "an unterminated whitespace record",
      chunks: [sseEvent(ndjsonCommit + " "), stop],
    },
    {
      name: "a repaired commit",
      chunks: [
        sseEvent(
          JSON.stringify(reservation) + "\n" + commitMissingCasesCloser + "\n",
        ),
        stop,
      ],
    },
    {
      name: "a refusal",
      chunks: [sseEvent(ndjsonCommit), sseEvent(undefined, "refusal"), stop],
    },
    {
      name: "an incomplete SSE trailer",
      chunks: [sseEvent(ndjsonCommit), stop, "data: [DO"],
    },
    {
      name: "SSE garbage before a repeated stop",
      chunks: [sseEvent(ndjsonCommit), stop, "garbage\n\n", stop],
    },
    {
      name: "late content before a repeated stop",
      chunks: [sseEvent(ndjsonCommit.slice(0, -1)), stop, sseEvent("\n"), stop],
    },
    {
      name: "late content carried by a repeated stop",
      chunks: [sseEvent(ndjsonCommit), stop, sseEvent("\n", "stop")],
    },
    {
      name: "a trailing authoring note",
      chunks: [
        sseEvent(
          ndjsonCommit +
            '{"type":"authoring_note","version":1,"message":"Late note"}\n',
        ),
        stop,
      ],
    },
    {
      name: "an ignored malformed authoring note",
      chunks: [sseEvent('{"type":"authoring_note",\n' + ndjsonCommit), stop],
      authoringNotes: true,
    },
    {
      name: "a malformed NDJSON record",
      chunks: [sseEvent(ndjsonCommit), stop, sseEvent("garbage\n")],
      failure: "parser-failure",
    },
    {
      name: "a late scene command",
      chunks: [
        sseEvent(ndjsonCommit),
        stop,
        sseEvent(JSON.stringify(commit) + "\n"),
      ],
      failure: "parser-failure",
    },
    {
      name: "a malformed SSE event",
      chunks: [sseEvent(ndjsonCommit), stop, "data: {\n\n"],
      failure: "parser-failure",
    },
    {
      name: "a provider error",
      chunks: [
        sseEvent(ndjsonCommit),
        stop,
        'data: {"error":{"code":502}}\n\n',
      ],
      failure: "provider-error",
    },
  ])(
    "withholds the NDJSON commit after $name",
    async ({ chunks, failure, authoringNotes }) => {
      const fetcher = vi.fn(async () => responseWithReadError(chunks));
      const onComplete = vi.fn();
      vi.stubGlobal("fetch", fetcher);

      const records = await recordsOf(
        await generateCommands({
          ...generationOptions("ndjson"),
          ...(authoringNotes && {
            authoringNotes,
            model: DEEPSEEK_FLASH_1017_MODEL,
          }),
          lifecycle: { onComplete },
        }),
      );
      expect(records).toEqual([
        reservation,
        expect.objectContaining({ failure: failure ?? "stream-error" }),
      ]);
      expect(onComplete).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it.each([
    {
      name: "an undelimited stop data line",
      tail: [sseEvent(undefined, "stop").slice(0, -1)],
    },
    {
      name: "a refusal followed by stop",
      tail: [sseEvent(undefined, "refusal"), sseEvent(undefined, "stop")],
    },
    {
      name: "undelimited trailer data",
      tail: [sseEvent(undefined, "stop"), "data: [DO"],
    },
    {
      name: "a trailer data line without its delimiter",
      tail: [sseEvent(undefined, "stop"), 'data: {"choices":[]}\n'],
    },
    {
      name: "framed trailing garbage",
      tail: [sseEvent(undefined, "stop"), "garbage\n\n"],
    },
    {
      name: "an incomplete UTF-8 trailer",
      tail: [sseEvent(undefined, "stop"), Uint8Array.of(0xe2)],
    },
    {
      name: "a framed DeepSeek cutoff",
      tail: [cutoff],
      deepSeek: true,
    },
  ])("rejects a reader failure after $name", async ({ tail, deepSeek }) => {
    const content = sseEvent(
      JSON.stringify({ commands: [reservation, commit] }),
    );
    const fetcher = vi.fn(async () =>
      responseWithReadError([content, ...tail]),
    );
    vi.stubGlobal("fetch", fetcher);
    const onFailure = vi.fn();

    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("json-object"),
        ...(deepSeek && { model: DEEPSEEK_FLASH_1017_MODEL }),
        lifecycle: { onFailure },
      }),
    );
    expect(records).toEqual([
      reservation,
      expect.objectContaining({
        failure: deepSeek ? "output-limit" : "stream-error",
      }),
    ]);
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        error: new Error("provider stream interrupted"),
      }),
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each(["", "}"])(
    "rejects a framed stop before the envelope closes (suffix %j)",
    async (suffix) => {
      const content = JSON.stringify({ commands: [reservation, commit] }).slice(
        0,
        -1,
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          responseWithReadError([
            sseEvent(content),
            sseEvent(undefined, "stop"),
            ...(suffix ? [sseEvent(suffix)] : []),
          ]),
        ),
      );

      const records = await recordsOf(
        await generateCommands(generationOptions("json-object")),
      );
      expect(records).toEqual([
        reservation,
        expect.objectContaining({
          failure: suffix ? "stream-error" : "parser-failure",
        }),
      ]);
    },
  );

  it.each([
    {
      name: "decoding",
      prefix: JSON.stringify({ commands: [reservation, commit] }),
      suffix: "trailing",
      code: "INVALID_SCENE_JSON",
    },
    {
      name: "scene application",
      prefix: `{"commands":[${JSON.stringify(reservation)},`,
      suffix: `{"type":"set_transform","id":"missing","position":[1,0,0]},${JSON.stringify(commit)}]}`,
      code: "INVALID_SCENE_PROTOCOL",
    },
  ])(
    "preserves a $name failure after a framed stop",
    async ({ prefix, suffix, code }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          responseWithReadError([
            sseEvent(prefix),
            sseEvent(undefined, "stop"),
            sseEvent(suffix),
          ]),
        ),
      );

      const records = await recordsOf(
        await generateCommands(generationOptions("json-object")),
      );
      expect(records).toEqual([
        reservation,
        expect.objectContaining({
          failure: "parser-failure",
          code,
        }),
      ]);
    },
  );

  it.each(["json-object", "ndjson"] as const)(
    "does not commit %s when cancellation coincides with a reader error after stop",
    async (format) => {
      const abort = new AbortController();
      const cancellation = new Error("Generation cancelled.");
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          responseWithReadError(
            [
              sseEvent(
                format === "ndjson"
                  ? ndjsonCommit
                  : JSON.stringify({ commands: [reservation, commit] }),
              ),
              sseEvent(undefined, "stop"),
            ],
            () => abort.abort(cancellation),
          ),
        ),
      );

      const records = await recordsOf(
        await generateCommands({
          ...generationOptions(format),
          signal: abort.signal,
          lifecycle: { onComplete, onFailure },
        }),
      );
      expect(records).toEqual([
        reservation,
        expect.objectContaining({ failure: "stream-error" }),
      ]);
      expect(onComplete).not.toHaveBeenCalled();
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ error: cancellation }),
      );
    },
  );

  it("does not commit when the closed envelope has trailing garbage", async () => {
    const envelope = `${JSON.stringify({ commands: [reservation, commit] })} trailing`;
    const fetcher = vi.fn(async () => responseFor(envelope));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_JSON",
      diagnostic: { operation: 2, finishReason: null },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("rejects duplicate commits and commands after a pending commit", async () => {
    const envelope = JSON.stringify({
      commands: [reservation, commit, commit],
    });
    const fetcher = vi.fn(async () => responseFor(envelope));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("json-object")),
    );
    expect(records[0]).toEqual(reservation);
    expect(records[1]).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { operation: 3, finishReason: null },
    });
    expect(records.some((record) => record.type === "commit_revision")).toBe(
      false,
    );
  });

  it("accepts a generated browser recipe through the existing pipeline", async () => {
    const geometry = {
      kind: "generated" as const,
      collision: "none" as const,
      detail: "refined" as const,
      job: {
        backend: "browser-manifold" as const,
        recipe: {
          version: 1 as const,
          revision: 0,
          output: "box",
          nodes: [{ id: "box", kind: "box", size: [2, 2, 2] }],
        },
      },
    };
    const command = { type: "set_geometry" as const, id: "tree-0", geometry };
    const envelope = JSON.stringify({
      commands: [reservation, command, commit],
    });
    const fetcher = vi.fn(async () => responseFor(envelope));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands({
        ...generationOptions("json-schema"),
        browserModeling: true,
      }),
    );
    expect(records).toEqual([reservation, command, commit]);
  });

  it("keeps the existing NDJSON request and stream behavior by default", async () => {
    const line = JSON.stringify(commit);
    const fetcher = vi.fn(async () => responseFor(`${line}\n`));
    vi.stubGlobal("fetch", fetcher);

    const records = await recordsOf(
      await generateCommands(generationOptions("ndjson")),
    );
    expect(records).toEqual([commit]);
    const body = bodyOf(fetcher);
    expect(body.response_format).toBeUndefined();
    expect(body.provider.require_parameters).toBeUndefined();
    expect(systemPromptForCapabilities(false, false)).toContain(
      "newline-delimited JSON",
    );
    expect(systemPromptForCapabilities(false, true)).toContain('"$schema"');
    expect(systemPromptForCapabilities(false, true)).toContain(
      "meters in a Y-up world",
    );
    expect(systemPromptForCapabilities(false, false)).toContain(
      "raw scale values across different catalog assets are not comparable",
    );
    expect(systemPromptForCapabilities(false, false)).toContain(
      "compare the replacement's transformed physical dimensions with the existing object's bounds",
    );
    const prompt = systemPromptForCapabilities(false, false);
    expect(prompt).toContain(
      "The final command must be one model-issued commit_revision; reserve enough output budget for it.",
    );
    expect(prompt).toContain(
      "Satisfy the request with the smallest complete set of scene commands",
    );
    expect(prompt).toContain(
      'keep the entity behavior.type as "bounce" and use a game-program move_path action on that same entity',
    );
    expect(prompt).toContain(
      "A set_position action only repositions the platform; it never launches the player",
    );
    expect(prompt).toContain("JUMP_SPEED 6 and gravity 15 (ideal rise 1.2");
  });

  it.each([
    ['{"type":"authoring_note","version', "INVALID_SCENE_PROTOCOL"],
    [JSON.stringify({ commands: [reservation] }), "INVALID_SCENE_PROTOCOL"],
    [
      JSON.stringify({ commands: [{ type: "set_transform", id: 123 }] }),
      "INVALID_SCENE_UPDATE",
    ],
  ])(
    "keeps a failed root-format repair from committing (%s)",
    async (repair, code) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(responseFor('{"type":"authoring_note","version'))
        .mockResolvedValueOnce(responseFor(repair));
      vi.stubGlobal("fetch", fetcher);
      const claim = vi.fn(async () => true);
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      const records = await recordsOf(
        await generateCommands({
          ...generationOptions("json-object"),
          model: DEEPSEEK_FLASH_1017_MODEL,
          authoringNotes: true,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete, onFailure },
        }),
      );
      expect(records.at(-1)).toMatchObject({ code });
      expect(records.some(({ type }) => type === "commit_revision")).toBe(
        false,
      );
      expect(claim).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(onComplete).not.toHaveBeenCalled();
      expect(onFailure).toHaveBeenCalledOnce();
      const retry = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
      expect(JSON.parse(retry.messages.at(-1).content)).toMatchObject({
        reason: "invalid-envelope",
        validationFailure: {
          code: "INVALID_SCENE_PROTOCOL",
          operation: 0,
          protocolSubreason: "structured-root-record",
        },
      });
    },
  );

  const notesOnly = JSON.stringify({
    commands: [
      "I’ll start with the frame.",
      "I’ll check the existing parts.",
      "I’ll match the material.",
      "I’ll preserve the layout.",
    ].map((message) => ({ type: "authoring_note", version: 1, message })),
  });

  const compiledPlan = { ...plan, steps: [plan.steps[1], plan.steps[0]] };
  const savedTree = {
    ...reservation.entity,
    stage: "ready",
    geometry: { kind: "tree", detail: "refined" },
  };
  const savedMarker = { ...savedTree, id: "marker", position: [3, 0, 0] };
  const refine = {
    type: "set_geometry",
    id: "tree-0",
    geometry: { kind: "arch", detail: "refined" },
  };
  const planNote = {
    type: "authoring_note",
    version: 1,
    message: "I’ll refine the silhouette.",
  };

  function planStopOptions(format: "ndjson" | "json-object") {
    const options = generationOptions(format);
    return {
      ...options,
      model: DEEPSEEK_FLASH_1017_MODEL,
      project: projectSchema.parse({
        ...options.project,
        revision: 53,
        entities: [savedTree, savedMarker],
      }),
      authoringPlan: true,
      authoringNotes: true,
      selected: "tree-0",
    };
  }

  function encodePlanResponse(
    format: "ndjson" | "json-object",
    commands: unknown[],
  ) {
    return format === "ndjson"
      ? commands.map((command) => JSON.stringify(command) + "\n").join("")
      : JSON.stringify({ commands });
  }

  it.each([
    { format: "json-object", withNotes: true },
    { format: "ndjson", withNotes: false },
  ] as const)(
    "resumes from the accepted plan and untouched scene after a clean $format stop",
    async ({ format, withNotes }) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          responseFor(
            encodePlanResponse(format, withNotes ? [planNote, plan] : [plan]),
          ),
        )
        .mockResolvedValueOnce(
          responseFor(encodePlanResponse(format, [refine, commit])),
        );
      vi.stubGlobal("fetch", fetcher);
      const options = planStopOptions(format);
      const claim = vi.fn(async () => ({ remainingReviewCalls: 1 }));
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      const records = await recordsOf(
        await generateCommands({
          ...options,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete, onFailure },
        }),
      );

      expect(claim).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledTimes(2);
      const retry = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
      expect(JSON.parse(retry.messages.at(-1).content)).toEqual({
        reason: "plan-only",
        continuation: expect.stringContaining("first scene command"),
        plan: compiledPlan,
        project: options.project,
      });
      expect(records).toEqual([
        ...(withNotes ? [planNote] : []),
        compiledPlan,
        {
          type: "authoring_repair",
          version: 1,
          remainingReviewCalls: 1,
        },
        refine,
        commit,
      ]);
      expect(onComplete).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          project: expect.objectContaining({
            id: options.project.id,
            revision: 55,
            entities: [
              { ...savedTree, geometry: refine.geometry },
              savedMarker,
            ],
          }),
        }),
      );
      expect(onFailure).not.toHaveBeenCalled();
    },
  );

  it("ignores a plan repeated during plan-only recovery and applies the scene commands", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [plan])),
      )
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [plan, refine, commit])),
      );
    vi.stubGlobal("fetch", fetcher);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const options = planStopOptions("json-object");
    const onComplete = vi.fn();
    const onFailure = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...options,
        claimGenerationContinuation: vi.fn(async () => true),
        lifecycle: { onComplete, onFailure },
      }),
    );

    expect(records).toEqual([compiledPlan, refine, commit]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onFailure).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        project: expect.objectContaining({
          entities: [{ ...savedTree, geometry: refine.geometry }, savedMarker],
        }),
      }),
    );
    expect(
      warn.mock.calls.some(([line]) =>
        String(line).includes('"reason":"position"'),
      ),
    ).toBe(true);
    warn.mockRestore();
  });

  it.each([
    {
      name: "the continuation budget is exhausted",
      response: undefined,
      subreason: "plan-only-budget-unavailable",
      failure: "clean-eof-without-commit",
    },
    {
      name: "the provider sends only progress notes during recovery",
      response: [planNote],
      subreason: "plan-only",
      failure: "clean-eof-without-commit",
    },
    {
      name: "the provider commits without applying a scene command",
      response: [commit],
      subreason: "plan-only",
      failure: "clean-eof-without-commit",
    },
  ])("preserves the exact saved scene when $name", async (test) => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [plan])),
      );
    if (test.response)
      fetcher.mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", test.response)),
      );
    vi.stubGlobal("fetch", fetcher);
    const options = planStopOptions("json-object");
    const claim = vi.fn(async () => Boolean(test.response));
    const onComplete = vi.fn();
    const onFailure = vi.fn();
    const sink = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...options,
        claimGenerationContinuation: claim,
        lifecycle: { onComplete, onFailure },
        observability: createGenerationObservation({ layer: "provider", sink }),
      }),
    );

    expect(records).toEqual([
      compiledPlan,
      ...(test.response?.[0] === planNote ? [planNote] : []),
      expect.objectContaining({
        code: "INVALID_SCENE_PROTOCOL",
        failure: test.failure,
        diagnostic: expect.objectContaining({
          protocolSubreason: test.subreason,
        }),
      }),
    ]);
    expect(claim).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(test.response ? 2 : 1);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ project: options.project }),
    );
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: test.response
          ? "plan-only-continuation"
          : "plan-only-continuation-budget-unavailable",
      }),
    );
    expect(sink).toHaveBeenLastCalledWith(
      expect.objectContaining({
        terminalReason: test.failure,
        commandCount: 0,
        sceneFailure: expect.objectContaining({
          protocolSubreason: test.subreason,
        }),
      }),
    );
  });

  // A round whose only record is a plan the server drops gets one repair
  // round that names the failed check, instead of ending the build.
  const unusablePlan = { ...plan, version: 2 };
  it.each([
    { format: "json-object", withNotes: false },
    { format: "json-object", withNotes: true },
    { format: "ndjson", withNotes: false },
  ] as const)(
    "repairs a $format round that carried only an unusable plan (notes: $withNotes)",
    async ({ format, withNotes }) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          responseFor(
            encodePlanResponse(
              format,
              withNotes ? [planNote, unusablePlan] : [unusablePlan],
            ),
          ),
        )
        .mockResolvedValueOnce(
          responseFor(encodePlanResponse(format, [refine, commit])),
        );
      vi.stubGlobal("fetch", fetcher);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const options = planStopOptions(format);
      const claim = vi.fn(async () => ({ remainingReviewCalls: 1 }));
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      const sink = vi.fn();
      const records = await recordsOf(
        await generateCommands({
          ...options,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete, onFailure },
          observability: createGenerationObservation({
            layer: "provider",
            sink,
          }),
        }),
      );

      expect(claim).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledTimes(2);
      const retry = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
      const repair = JSON.parse(retry.messages.at(-1).content);
      expect(repair).toEqual({
        reason: "invalid-plan",
        continuation: expect.stringContaining(
          "Do not send another authoring_plan",
        ),
        planCheck: "schema",
        planIssues: [expect.objectContaining({ path: "version" })],
        project: options.project,
      });
      expect(JSON.stringify(repair)).not.toContain(
        '"authoring_plan","version"',
      );
      expect(records).toEqual([
        ...(withNotes ? [planNote] : []),
        { type: "authoring_repair", version: 1, remainingReviewCalls: 1 },
        refine,
        commit,
      ]);
      expect(onFailure).not.toHaveBeenCalled();
      expect(onComplete).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          project: expect.objectContaining({
            revision: 55,
            entities: [
              { ...savedTree, geometry: refine.geometry },
              savedMarker,
            ],
          }),
        }),
      );
      expect(sink).toHaveBeenCalledWith(
        expect.objectContaining({ phase: "authoring-plan-dropped" }),
      );
      expect(sink).toHaveBeenCalledWith(
        expect.objectContaining({ phase: "invalid-plan-continuation" }),
      );
      expect(sink).toHaveBeenLastCalledWith(
        expect.objectContaining({ terminalReason: "completed" }),
      );
      warn.mockRestore();
    },
  );

  it.each([
    {
      name: "the repair budget is exhausted",
      response: undefined,
      phase: "invalid-plan-continuation-budget-unavailable",
    },
    {
      name: "the repair sends only progress notes",
      response: [planNote],
      phase: "invalid-plan-continuation",
    },
    {
      name: "the repair sends another unusable plan",
      response: [unusablePlan],
      phase: "invalid-plan-continuation",
    },
  ])("still fails as invalid-authoring-plan when $name", async (test) => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [unusablePlan])),
      );
    if (test.response)
      fetcher.mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", test.response)),
      );
    vi.stubGlobal("fetch", fetcher);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const options = planStopOptions("json-object");
    const claim = vi.fn(async () => Boolean(test.response));
    const onComplete = vi.fn();
    const onFailure = vi.fn();
    const sink = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...options,
        claimGenerationContinuation: claim,
        lifecycle: { onComplete, onFailure },
        observability: createGenerationObservation({
          layer: "provider",
          sink,
        }),
      }),
    );

    expect(records.at(-1)).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { protocolSubreason: "invalid-authoring-plan" },
    });
    // One repair at most: the build never loops on a bad plan.
    expect(claim).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(test.response ? 2 : 1);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ project: options.project }),
    );
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({ phase: test.phase }),
    );
    warn.mockRestore();
  });

  // A standard review-bound run has no general repair budget. It may spend
  // one review slot on this repair, and on no other kind of repair.
  it("repairs an unusable plan with the review-slot claim when no repair budget exists", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [unusablePlan])),
      )
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [refine, commit])),
      );
    vi.stubGlobal("fetch", fetcher);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const reviewSlot = vi.fn(async () => ({ remainingReviewCalls: 2 }));
    const onFailure = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...planStopOptions("json-object"),
        claimInvalidPlanRepair: reviewSlot,
        lifecycle: { onFailure },
      }),
    );

    expect(reviewSlot).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(2);
    const retry = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(JSON.parse(retry.messages.at(-1).content)).toMatchObject({
      reason: "invalid-plan",
      planCheck: "schema",
    });
    expect(records).toEqual([
      { type: "authoring_repair", version: 1, remainingReviewCalls: 2 },
      refine,
      commit,
    ]);
    expect(onFailure).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it.each([
    { name: "a notes-only round", commands: [planNote] },
    { name: "a round without commit", commands: [refine] },
  ])(
    "spends no review slot to repair $name",
    async ({ commands }) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          responseFor(encodePlanResponse("json-object", commands)),
        );
      vi.stubGlobal("fetch", fetcher);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const reviewSlot = vi.fn(async () => ({ remainingReviewCalls: 2 }));
      const records = await recordsOf(
        await generateCommands({
          ...planStopOptions("json-object"),
          claimInvalidPlanRepair: reviewSlot,
        }),
      );

      expect(reviewSlot).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(records.some((record) => record.type === "authoring_repair")).toBe(
        false,
      );
      expect(records.at(-1)).toMatchObject({ code: "INVALID_SCENE_PROTOCOL" });
      warn.mockRestore();
    },
  );

  it("keeps the general repair budget ahead of the review-slot claim", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [unusablePlan])),
      )
      .mockResolvedValueOnce(
        responseFor(encodePlanResponse("json-object", [refine, commit])),
      );
    vi.stubGlobal("fetch", fetcher);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const general = vi.fn(async () => true);
    const reviewSlot = vi.fn(async () => ({ remainingReviewCalls: 2 }));
    const records = await recordsOf(
      await generateCommands({
        ...planStopOptions("json-object"),
        claimGenerationContinuation: general,
        claimInvalidPlanRepair: reviewSlot,
      }),
    );

    expect(general).toHaveBeenCalledOnce();
    expect(reviewSlot).not.toHaveBeenCalled();
    expect(records).toEqual([refine, commit]);
    warn.mockRestore();
  });

  const prematureStep = {
    type: "authoring_step",
    version: 1,
    stepId: "place",
  };
  it.each([
    { commands: [], subreason: "no-supported-commands" },
    { commands: [prematureStep], subreason: "invalid-authoring-step" },
    { commands: [plan, prematureStep], subreason: "invalid-authoring-step" },
    {
      commands: [plan, prematureStep],
      subreason: "invalid-authoring-step",
      checkpoints: false,
    },
    {
      commands: [plan, { ...prematureStep, stepId: "unknown" }],
      subreason: "invalid-authoring-step",
    },
    {
      commands: [plan, { ...planNote, version: 2 }],
      subreason: "missing-commit",
    },
  ])("keeps $subreason outside the plan-only recovery", async (test) => {
    const fetcher = vi.fn(async () =>
      responseFor(encodePlanResponse("json-object", test.commands)),
    );
    vi.stubGlobal("fetch", fetcher);
    const options = planStopOptions("json-object");
    const claim = vi.fn(async () => true);
    const onFailure = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...options,
        authoringCheckpoints: test.checkpoints ?? true,
        claimGenerationContinuation: claim,
        lifecycle: { onFailure },
      }),
    );

    expect(records.at(-1)).toMatchObject({
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { protocolSubreason: test.subreason },
    });
    expect(records.slice(0, -1)).toEqual(
      test.commands[0] === plan ? [compiledPlan] : [],
    );
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ project: options.project }),
    );
    expect(claim).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each(["json-object", "ndjson"] as const)(
    "keeps a refusal followed by stop outside $format plan-only recovery",
    async (format) => {
      const upstream = controlledProviderResponse(
        sseEvent(encodePlanResponse(format, [plan])),
        sseEvent(undefined, "refusal"),
        sseEvent(undefined, "stop"),
      );
      upstream.close();
      const fetcher = vi.fn(async () => upstream.response);
      vi.stubGlobal("fetch", fetcher);
      const claim = vi.fn(async () => true);
      const records = await recordsOf(
        await generateCommands({
          ...planStopOptions(format),
          claimGenerationContinuation: claim,
        }),
      );

      expect(records).toEqual([
        compiledPlan,
        expect.objectContaining({
          failure: "parser-failure",
          diagnostic: expect.objectContaining({
            protocolSubreason: "provider-incomplete",
          }),
        }),
      ]);
      expect(claim).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("honors cancellation while claiming the plan-only continuation", async () => {
    const fetcher = vi.fn(async () =>
      responseFor(encodePlanResponse("json-object", [plan])),
    );
    vi.stubGlobal("fetch", fetcher);
    const options = planStopOptions("json-object");
    const abort = new AbortController();
    const error = new Error("Generation cancelled.");
    const claim = vi.fn(async () => {
      abort.abort(error);
      return true;
    });
    const onComplete = vi.fn();
    const onFailure = vi.fn();
    const sink = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...options,
        signal: abort.signal,
        claimGenerationContinuation: claim,
        lifecycle: { onComplete, onFailure },
        observability: createGenerationObservation({ layer: "provider", sink }),
      }),
    );

    expect(records).toEqual([
      compiledPlan,
      expect.objectContaining({ failure: "stream-error" }),
    ]);
    expect(claim).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error, project: options.project }),
    );
    expect(sink).toHaveBeenLastCalledWith(
      expect.objectContaining({ terminalReason: "client-abort" }),
    );
  });

  it.each([
    {
      name: "an incomplete commit",
      format: "ndjson",
      content:
        encodePlanResponse("ndjson", [refine]) +
        commitMissingCasesCloser +
        "\n",
      error: { code: "INVALID_SCENE_JSON" },
    },
    {
      name: "two commits",
      format: "json-object",
      content: encodePlanResponse("json-object", [refine, commit, commit]),
      error: {
        code: "INVALID_SCENE_PROTOCOL",
        diagnostic: expect.objectContaining({
          protocolSubreason: "command-after-commit",
        }),
      },
    },
  ] as const)(
    "does not save a plan-only continuation that sends $name",
    async ({ format, content, error }) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(responseFor(encodePlanResponse(format, [plan])))
        .mockResolvedValueOnce(responseFor(content));
      vi.stubGlobal("fetch", fetcher);
      const claim = vi.fn(async () => true);
      const onComplete = vi.fn();
      const records = await recordsOf(
        await generateCommands({
          ...planStopOptions(format),
          claimGenerationContinuation: claim,
          lifecycle: { onComplete },
        }),
      );

      expect(records).toEqual([
        compiledPlan,
        refine,
        expect.objectContaining(error),
      ]);
      expect(claim).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(onComplete).not.toHaveBeenCalled();
    },
  );

  it("recovers a clean stop after four progress notes on a saved edit", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(responseFor(notesOnly))
      .mockResolvedValueOnce(
        responseFor(
          JSON.stringify({
            commands: [reservation, commit],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    const options = generationOptions("json-object");
    const claim = vi.fn(async () => ({ remainingReviewCalls: 1 }));
    const onComplete = vi.fn();
    const records = await recordsOf(
      await generateCommands({
        ...options,
        model: DEEPSEEK_FLASH_1017_MODEL,
        project: { ...options.project, revision: 53 },
        authoringNotes: true,
        claimGenerationContinuation: claim,
        lifecycle: { onComplete },
      }),
    );
    expect(
      records.filter(({ type }) => type === "authoring_note"),
    ).toHaveLength(4);
    expect(records).toContainEqual({
      type: "authoring_repair",
      version: 1,
      remainingReviewCalls: 1,
    });
    expect(records.at(-1)).toEqual(commit);
    expect(onComplete).toHaveBeenCalledOnce();
    expect(claim).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(2);
    const retry = JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(JSON.parse(retry.messages.at(-1).content)).toMatchObject({
      reason: "notes-only",
      continuation: expect.stringContaining("first scene command"),
      project: { revision: 53 },
    });
  });

  it.each([true, false])(
    "keeps a notes-only draft unsaved when recovery cannot finish (admitted %s)",
    async (admitted) => {
      const fetcher = vi.fn(async () => responseFor(notesOnly));
      vi.stubGlobal("fetch", fetcher);
      const claim = vi.fn(async () => admitted);
      const onComplete = vi.fn();
      const onFailure = vi.fn();
      const records = await recordsOf(
        await generateCommands({
          ...generationOptions("json-object"),
          model: DEEPSEEK_FLASH_1017_MODEL,
          authoringNotes: true,
          claimGenerationContinuation: claim,
          lifecycle: { onComplete, onFailure },
        }),
      );
      expect(records.some(({ type }) => type === "commit_revision")).toBe(
        false,
      );
      expect(records.at(-1)).toMatchObject({
        code: "INVALID_SCENE_PROTOCOL",
        failure: "clean-eof-without-commit",
        diagnostic: { operation: 0, protocolSubreason: "notes-only" },
      });
      expect(claim).toHaveBeenCalledOnce();
      expect(fetcher).toHaveBeenCalledTimes(admitted ? 2 : 1);
      expect(onComplete).not.toHaveBeenCalled();
      expect(onFailure).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { format: "json-object", content: '{"type":123}' },
    { format: "json-object", content: '{"type":"authoring_' },
    {
      format: "json-schema-strict",
      content: '{"type":"authoring_note","version',
    },
  ] as const)(
    "does not repair malformed or strict envelope input ($format, $content)",
    async ({ format, content }) => {
      const fetcher = vi.fn(async () => responseFor(content));
      vi.stubGlobal("fetch", fetcher);
      const claim = vi.fn(async () => true);
      const records = await recordsOf(
        await generateCommands({
          ...generationOptions(format),
          model: DEEPSEEK_FLASH_1017_MODEL,
          authoringNotes: true,
          claimGenerationContinuation: claim,
        }),
      );
      expect(records.at(-1)).toMatchObject({ code: "INVALID_SCENE_JSON" });
      expect(claim).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("emits blank NDJSON keepalives during silent reasoning without affecting scene commit or observation", async () => {
    const encoder = new TextEncoder();
    const events: unknown[] = [];
    const upstream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "Thinking" } }] })}\n\n`,
          ),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { reasoning: " more..." } }] })}\n\n`,
          ),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    content: JSON.stringify({ commands: [commit] }),
                  },
                  finish_reason: "stop",
                },
              ],
            })}\n\ndata: [DONE]\n\n`,
          ),
        );
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(upstream)),
    );
    const routeObservation = createGenerationObservation({
      layer: "route",
      requestId: crypto.randomUUID(),
      sink: (event) => events.push(event),
    });
    const stream = await generateCommands({
      ...generationOptions("json-object"),
      model: DEEPSEEK_FLASH_1017_MODEL,
      authoringNotes: true,
      reasoningEffort: "medium",
      keepaliveIntervalMs: 15,
    });
    const observed = observeGenerationStream(stream, routeObservation);
    const rawText = await new Response(observed).text();
    const lines = rawText.split("\n");
    const nonEmpty = lines.filter((line) => line.trim());
    // At least one blank keepalive newline arrived between the planning note and commit.
    expect(lines.length).toBeGreaterThan(nonEmpty.length + 1);
    expect(nonEmpty.map((line) => JSON.parse(line))).toEqual([
      {
        type: "authoring_note",
        version: 1,
        message: "Planning the scene…",
      },
      commit,
    ]);
    expect(events.at(-1)).toMatchObject({
      event: "terminal",
      terminalReason: "completed",
    });
  });

  it("emits timer keepalives on silent streams and stops cleanly when cancelled", async () => {
    const encoder = new TextEncoder();
    const cancelSpy = vi.fn();
    const silent = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            '{"type":"authoring_note","version":1,"message":"Planning the scene…"}\n',
          ),
        );
      },
      cancel: cancelSpy,
    });
    const wrapped = withStreamKeepalive(silent, undefined, 15);
    const reader = wrapped.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(new TextDecoder().decode(first.value)).toContain(
      "Planning the scene…",
    );
    const keepalive = await reader.read();
    expect(keepalive.done).toBe(false);
    expect(new TextDecoder().decode(keepalive.value)).toBe("\n");
    await reader.cancel("client-disconnected");
    expect(cancelSpy).toHaveBeenCalledWith("client-disconnected");
    // Ensure a cancelled stream's timer does not fire and throw after teardown.
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

  it("never injects a keepalive newline inside a split JSON line", async () => {
    const encoder = new TextEncoder();
    const record = JSON.stringify(commit);
    const midpoint = Math.floor(record.length / 2);
    const splitStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(record.slice(0, midpoint)));
        // Wait longer than the keepalive interval while mid-line.
        await new Promise((resolve) => setTimeout(resolve, 40));
        controller.enqueue(encoder.encode(record.slice(midpoint) + "\n"));
        // Wait longer than the keepalive interval now that we are at a line boundary.
        await new Promise((resolve) => setTimeout(resolve, 40));
        controller.close();
      },
    });
    const wrapped = withStreamKeepalive(splitStream, undefined, 15);
    const text = await new Response(wrapped).text();
    const lines = text.split("\n");
    const nonEmpty = lines.filter((line) => line.trim());
    expect(nonEmpty).toHaveLength(1);
    expect(JSON.parse(nonEmpty[0])).toEqual(commit);
    // Keepalive fired only after the line terminated, never splitting the JSON line.
    expect(lines.length).toBeGreaterThan(2);
  });
});

it("does not claim or send an automatic continuation when the operator disables it", async () => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "0");
  const fetcher = vi.fn(async () =>
    responseFor(JSON.stringify(reservation) + "\n"),
  );
  vi.stubGlobal("fetch", fetcher);
  const claim = vi.fn(async () => true);
  const records = await recordsOf(
    await generateCommands({
      ...generationOptions("ndjson"),
      model: DEEPSEEK_FLASH_1017_MODEL,
      claimGenerationContinuation: claim,
    }),
  );
  expect(fetcher).toHaveBeenCalledOnce();
  expect(claim).not.toHaveBeenCalled();
  expect(records.some(({ type }) => type === "commit_revision")).toBe(false);
});

it("rejects an unrelated selected-edit command without committing or retrying", async () => {
  const project = projectSchema.parse({
    ...blankProject(),
    revision: 2,
    entities: [
      {
        ...reservation.entity,
        stage: "ready",
        geometry: { kind: "rock", detail: "refined" },
      },
      {
        ...reservation.entity,
        id: "marker",
        label: "Marker",
        stage: "ready",
        geometry: { kind: "rock", detail: "refined" },
      },
    ],
  });
  const fetcher = vi.fn(async () =>
    responseFor(
      [
        { type: "set_material", id: "tree-0", color: "#ff0000" },
        { type: "set_material", id: "marker", color: "#ff0000" },
        commit,
      ]
        .map((value) => JSON.stringify(value))
        .join("\n") + "\n",
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const claim = vi.fn(async () => true);
  const onComplete = vi.fn();
  const records = await recordsOf(
    await generateCommands({
      ...generationOptions("ndjson"),
      model: DEEPSEEK_FLASH_1017_MODEL,
      project,
      prompt: "Paint this red.",
      selected: "tree-0",
      claimGenerationContinuation: claim,
      lifecycle: { onComplete },
    }),
  );
  expect(records.some(({ type }) => type === "commit_revision")).toBe(false);
  expect(records.some(({ id }) => id === "marker")).toBe(false);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(claim).not.toHaveBeenCalled();
  expect(onComplete).not.toHaveBeenCalled();
});
