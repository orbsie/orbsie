import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OPENAI_DEFAULT_MODEL,
  openAIModelCapabilities,
} from "../src/lib/openai-model-catalog";
import { blankProject } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";

const tower = {
  id: "tower",
  label: "Tower",
  position: [0, 1, 0],
  scale: [1, 1, 1],
  color: "#ba936a",
  stage: "seed",
};
const reserve = { type: "reserve_entity", entity: tower };
const finishTower = {
  type: "set_geometry",
  id: "tower",
  geometry: { kind: "platform", detail: "refined" },
};
// References an entity that was never reserved, so the server rejects it.
const invalid = { type: "set_label", id: "ghost", label: "Ghost" };
const commit = { type: "commit_revision", message: "Ready." };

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

async function records(stream: ReadableStream<Uint8Array>) {
  return (await new Response(stream).text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

beforeEach(() => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "");
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "0");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("repair continuation de-duplication", () => {
  it.each([
    [
      "re-sends the identical accepted reservation",
      [reserve, finishTower, commit],
    ],
    ["omits the accepted reservation", [finishTower, commit]],
  ])("commits when the repair round %s", async (_name, repair) => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(chatRound([reserve, invalid]));
    fetcher.mockResolvedValueOnce(chatRound(repair));
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);
    const claim = vi.fn(async () => true);
    const output = await records(
      await generateCommands({
        provider: "openai",
        model: OPENAI_DEFAULT_MODEL,
        key: "sk-synthetic-test-key-0000",
        prompt: "Build a tower",
        project: blankProject(),
        signal: new AbortController().signal,
        keepaliveIntervalMs: 0,
        outputFormat: "json-object",
        claimGenerationContinuation: claim,
        claimOutputContinuation: async () => true,
      }),
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenCalledOnce();
    // The reservation is relayed exactly once; the replay is a no-op.
    expect(output).toEqual([reserve, finishTower, commit]);
  });

  it("still rejects a repair that re-reserves an accepted ID with a different payload", async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(chatRound([reserve, invalid]));
    fetcher.mockResolvedValueOnce(
      chatRound([
        { ...reserve, entity: { ...tower, position: [3, 1, 0] } },
        finishTower,
        commit,
      ]),
    );
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);
    const output = await records(
      await generateCommands({
        provider: "openai",
        model: OPENAI_DEFAULT_MODEL,
        key: "sk-synthetic-test-key-0000",
        prompt: "Build a tower",
        project: blankProject(),
        signal: new AbortController().signal,
        keepaliveIntervalMs: 0,
        outputFormat: "json-object",
        claimGenerationContinuation: async () => true,
        claimOutputContinuation: async () => true,
      }),
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(output.at(-1)).toMatchObject({
      failure: "parser-failure",
      diagnostic: {
        application: { reason: "duplicate-scene-id" },
        commandType: "reserve_entity",
      },
    });
  });
});

const bridgeId = "kenney.nature.bridge-wood";

function responsesStream(...events: object[]) {
  return new Response(
    events
      .map(
        (event) =>
          `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(""),
  );
}
const completed = {
  type: "response.completed",
  response: { status: "completed" },
};
const searchCall = [
  {
    type: "response.output_item.added",
    item: {
      id: "fc_1",
      type: "function_call",
      call_id: "call_1",
      name: "search_assets",
    },
  },
  {
    type: "response.output_item.done",
    item: {
      id: "fc_1",
      type: "function_call",
      call_id: "call_1",
      name: "search_assets",
      arguments: JSON.stringify({ query: bridgeId }),
    },
  },
  {
    type: "response.completed",
    response: { status: "completed", usage: { output_tokens: 60 } },
  },
];
const textEnvelope = (...commands: object[]) => ({
  type: "response.output_text.delta",
  delta: JSON.stringify({ commands }),
});

describe("repair continuation context", () => {
  it("carries the assets found by search_assets and drops the catalog-first instruction", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "1");
    const bridge = {
      type: "set_geometry",
      id: "tower",
      geometry: { kind: "asset", assetId: bridgeId, detail: "refined" },
    };
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(responsesStream(...searchCall));
    fetcher.mockResolvedValueOnce(
      responsesStream(textEnvelope(reserve, invalid), completed),
    );
    fetcher.mockResolvedValueOnce(
      responsesStream(textEnvelope(bridge, commit), completed),
    );
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);
    const output = await records(
      await generateCommands({
        provider: "openai",
        model: OPENAI_DEFAULT_MODEL,
        key: "sk-synthetic-test-key-0000",
        prompt: "Build a tower by a wooden bridge",
        project: blankProject(),
        signal: new AbortController().signal,
        keepaliveIntervalMs: 0,
        outputFormat: "json-object",
        capabilities: openAIModelCapabilities(),
        catalogTools: true,
        claimCatalogContinuation: async () => true,
        claimGenerationContinuation: async () => true,
        claimOutputContinuation: async () => true,
      }),
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(output.at(-1)).toEqual(commit);
    const repair = JSON.parse(String(fetcher.mock.calls[2][1]?.body)) as {
      instructions?: string;
      input: { role?: string; content?: unknown }[];
    };
    const wire = JSON.stringify(repair);
    expect(wire).toContain(bridgeId);
    expect(wire).not.toContain("CATALOG-FIRST SCENE QUALITY");
    expect(wire).toContain("rejected-command");
  });
});

describe("add-on isolation", () => {
  const ghostRules = {
    type: "set_game",
    game: {
      variables: [],
      rules: [
        {
          id: "reach-beacon",
          trigger: { type: "collision", entityId: "beacon" },
          conditions: [],
          actions: [{ type: "win" }],
        },
      ],
    },
  };
  const moveBeacon = {
    type: "set_transform",
    id: "beacon",
    position: [0, 2, 0],
  };
  const generate = (project = blankProject(), selected?: string) =>
    generateCommands({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key: "sk-synthetic-test-key-0000",
      prompt: "Add a beacon goal",
      project,
      selected,
      signal: new AbortController().signal,
      keepaliveIntervalMs: 0,
      outputFormat: "json-object",
      streamFeatures: { rejectedRecords: true },
    });

  it("skips a later command that needs a skipped add-on's output", async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(
      chatRound([reserve, finishTower, ghostRules, moveBeacon, commit]),
    );
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);

    const output = await records(await generate());

    expect(fetcher).toHaveBeenCalledOnce();
    expect(output).toEqual([
      reserve,
      finishTower,
      expect.objectContaining({
        type: "scene_command_rejected",
        operation: 3,
        commandType: "set_game",
        failure: "rejected",
      }),
      expect.objectContaining({
        type: "scene_command_rejected",
        operation: 4,
        commandType: "set_transform",
        failure: "dependency-rejected",
        dependsOn: "set_game",
      }),
      commit,
    ]);
  });

  it("never skips a failing core command on its own", async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(chatRound([reserve, moveBeacon, commit]));
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);

    const output = await records(await generate());

    expect(output[0]).toEqual(reserve);
    expect(output.at(-1)).toMatchObject({
      failure: "parser-failure",
      diagnostic: { commandType: "set_transform" },
    });
  });

  it("keeps a selected-object edit atomic", async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(
      chatRound([
        { type: "set_material", id: "tower", color: "#336699" },
        ghostRules,
        commit,
      ]),
    );
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);
    const project = {
      ...blankProject(),
      entities: [
        {
          ...tower,
          stage: "ready",
          geometry: { kind: "platform", detail: "refined" },
        },
      ],
    } as ReturnType<typeof blankProject>;

    const output = await records(await generate(project, "tower"));

    expect(output.some(({ type }) => type === "scene_command_rejected")).toBe(
      false,
    );
    expect(output.some(({ type }) => type === "commit_revision")).toBe(false);
    expect(output.at(-1)).toHaveProperty("error");
  });
});
