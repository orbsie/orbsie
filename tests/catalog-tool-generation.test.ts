import { afterEach, describe, expect, it, vi } from "vitest";
import { createGenerationObservation } from "../src/lib/generation-observability";
import {
  OPENAI_DEFAULT_MODEL,
  openAIModelCapabilities,
} from "../src/lib/openai-model-catalog";
import { blankProject } from "../src/lib/protocol";
import type { SceneFailure } from "../src/lib/scene-binding";
import { generateCommands } from "../src/lib/server/generation";

const bridgeId = "kenney.nature.bridge-wood";
const reserve = {
  type: "reserve_entity",
  entity: {
    id: "bridge",
    label: "Bridge",
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#a87341",
    stage: "seed",
  },
};
const geometry = {
  type: "set_geometry",
  id: "bridge",
  geometry: { kind: "asset", assetId: bridgeId, detail: "refined" },
};
const commit = { type: "commit_revision", message: "Ready." };
const line = (command: object) => `${JSON.stringify(command)}\n`;
const delta = (value: object) => ({ choices: [{ delta: value }] });
const finished = (reason: string) => ({ choices: [{ finish_reason: reason }] });
const usage = (completion_tokens: number) => ({
  choices: [],
  usage: { completion_tokens },
});
const tool = (name: string, args: string, index = 0) => ({
  index,
  id: `call_${index}`,
  type: "function",
  function: { name, arguments: args },
});
function providerResponse(...events: object[]) {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
      "data: [DONE]\n\n",
  );
}

function generate(input: Partial<Parameters<typeof generateCommands>[0]> = {}) {
  return generateCommands({
    provider: "gateway",
    model: "deepseek/deepseek-v4.1-flash-1017",
    key: "synthetic-connected-key",
    prompt: "Make a tiny waiting room",
    project: blankProject(),
    signal: new AbortController().signal,
    maxTokens: 900,
    catalogTools: true,
    ...input,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("catalog tools in the connected provider stream", () => {
  it("continues the same scene after fragmented tool calls and carries only the remaining token budget", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        providerResponse(
          delta({ reasoning_content: "bounded internal provider text" }),
          delta({ content: line(reserve) }),
          delta({ tool_calls: [{ ...tool("search_assets", '{"que') }] }),
          delta({
            tool_calls: [
              { index: 0, function: { arguments: `ry":"${bridgeId}"}` } },
            ],
          }),
          delta({
            tool_calls: [
              tool("inspect_asset", JSON.stringify({ assetId: bridgeId }), 1),
            ],
          }),
          finished("tool_calls"),
          usage(144),
        ),
      )
      .mockResolvedValueOnce(
        providerResponse(
          delta({ content: line(geometry) + line(commit) }),
          finished("stop"),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const sink = vi.fn();
    const observability = createGenerationObservation({
      layer: "provider",
      requestId: crypto.randomUUID(),
      sink,
    });
    const result = await new Response(await generate({ observability })).text();
    expect(result).toBe(line(reserve) + line(geometry) + line(commit));
    expect(fetch).toHaveBeenCalledTimes(2);
    const first = JSON.parse(fetch.mock.calls[0][1].body);
    const second = JSON.parse(fetch.mock.calls[1][1].body);
    expect(first.max_tokens).toBe(900);
    expect(first.stream_options).toEqual({ include_usage: true });
    expect(
      first.tools
        .map((entry: { function: { name: string } }) => entry.function.name)
        .sort(),
    ).toEqual(["inspect_asset", "search_assets", "search_scene_kits"]);
    expect(
      JSON.parse(first.messages[1].content).assetCatalog.map(
        (a: { id: string }) => a.id,
      ),
    ).not.toContain(bridgeId);
    expect(second.max_tokens).toBe(756);
    expect(second.tool_choice).toBe("none");
    expect(second.messages.slice(0, 2)).toEqual(first.messages);
    expect(second.messages[2]).toMatchObject({
      role: "assistant",
      content: line(reserve),
      reasoning_content: "bounded internal provider text",
      tool_calls: [
        tool("search_assets", JSON.stringify({ query: bridgeId })),
        tool("inspect_asset", JSON.stringify({ assetId: bridgeId }), 1),
      ].map(({ index: _, ...rest }) => rest),
    });
    expect(second.messages[3]).toMatchObject({
      role: "tool",
      tool_call_id: "call_0",
    });
    expect(second.messages[3].content).toContain(bridgeId);
    expect(second.messages[4]).toMatchObject({
      role: "tool",
      tool_call_id: "call_1",
    });
    expect(second.messages[4].content).toMatch(/[a-f0-9]{64}/);
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: "catalog-tool-continuation",
        catalogTools: expect.objectContaining({ count: 2 }),
      }),
    );
    expect(JSON.stringify(sink.mock.calls)).not.toContain(
      "bounded internal provider text",
    );
    expect(JSON.stringify(sink.mock.calls)).not.toContain(bridgeId);
  });

  it.each([
    {
      partial: "",
      finish: "tool_calls",
      tokens: undefined,
      code: "catalog-tool-budget-unavailable",
    },
    {
      partial: "",
      finish: "tool_calls",
      tokens: 800,
      code: "catalog-tool-budget-unavailable",
    },
    {
      partial: '{"type":',
      finish: "tool_calls",
      tokens: 60,
      code: "catalog-tool-turn-invalid",
    },
    {
      partial: line(commit),
      finish: "tool_calls",
      tokens: 60,
      code: "catalog-tool-turn-invalid",
    },
    {
      partial: "",
      finish: "stop",
      tokens: 60,
      code: "catalog-tool-turn-invalid",
    },
  ])(
    "rejects an unsafe continuation with $code",
    async ({ partial, finish, tokens, code }) => {
      const fetch = vi.fn().mockResolvedValueOnce(
        providerResponse(
          delta({ content: line(reserve) + partial }),
          delta({
            tool_calls: [tool("search_assets", '{"query":"bridge"}')],
          }),
          finished(finish),
          ...(tokens === undefined ? [] : [usage(tokens)]),
        ),
      );
      vi.stubGlobal("fetch", fetch);
      const result = await new Response(await generate()).text();
      expect(result).toContain(line(reserve));
      expect(result).not.toContain(line(commit));
      expect(result).toContain(code);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects an additional native tool round and never makes a third request", async () => {
    const events = [
      delta({ tool_calls: [tool("search_assets", '{"query":"bridge"}')] }),
      finished("tool_calls"),
      usage(40),
    ];
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(providerResponse(...events))
      .mockResolvedValueOnce(providerResponse(...events));
    vi.stubGlobal("fetch", fetch);
    const result = await new Response(await generate()).text();
    expect(result).toContain("catalog-tool-turn-invalid");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("aborts a pending follow-up when the stream consumer cancels", async () => {
    let started: (signal: AbortSignal) => void = () => {};
    const pending = new Promise<AbortSignal>((resolve) => {
      started = resolve;
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        providerResponse(
          delta({ content: line(reserve) }),
          delta({ tool_calls: [tool("search_assets", '{"query":"bridge"}')] }),
          finished("tool_calls"),
          usage(40),
        ),
      )
      .mockImplementationOnce(
        (_url, { signal }: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
            started(signal);
          }),
      );
    vi.stubGlobal("fetch", fetch);
    const stream = await generate();
    const reader = stream.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe(line(reserve));
    const signal = await pending;
    await reader.cancel();
    expect(signal.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps ordinary and from-scratch generations to one request", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        providerResponse(
          delta({ content: line(reserve) + line(commit) }),
          finished("stop"),
        ),
      )
      .mockResolvedValueOnce(
        providerResponse(
          delta({ content: line(reserve) + line(commit) }),
          finished("stop"),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const ordinary = await new Response(await generate()).text();
    const original = await new Response(
      await generate({ prompt: "Make an original model from scratch" }),
    ).text();
    expect(ordinary).toBe(line(reserve) + line(commit));
    expect(original).toBe(
      line({
        ...reserve,
        entity: { ...reserve.entity, assetPolicy: "new-only" },
      }) + line(commit),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[0][1].body).tools).toBeDefined();
    expect(JSON.parse(fetch.mock.calls[1][1].body).tools).toBeUndefined();
  });
});

function generateNative(
  input: Partial<Parameters<typeof generateCommands>[0]> = {},
) {
  return generate({
    provider: "openai",
    model: OPENAI_DEFAULT_MODEL,
    capabilities: openAIModelCapabilities(),
    claimCatalogContinuation: async () => true,
    ...input,
  });
}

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

function responsesCompleted(outputTokens?: number) {
  return {
    type: "response.completed",
    response: {
      status: "completed",
      ...(outputTokens === undefined
        ? {}
        : { usage: { output_tokens: outputTokens } }),
    },
  };
}

function responsesIncomplete(outputTokens?: number) {
  return {
    type: "response.incomplete",
    response: {
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      ...(outputTokens === undefined
        ? {}
        : { usage: { output_tokens: outputTokens } }),
    },
  };
}

function responsesTextDelta(deltaText: string) {
  return { type: "response.output_text.delta", delta: deltaText };
}

function responsesToolEvents(
  id: string,
  name: string,
  args: string,
  itemId = `fc_${id}`,
  reasoningEncrypted?: string,
) {
  return [
    ...(reasoningEncrypted
      ? [
          {
            type: "response.output_item.done",
            item: {
              id: `rs_${id}`,
              type: "reasoning",
              summary: [],
              encrypted_content: reasoningEncrypted,
            },
          },
        ]
      : []),
    {
      type: "response.output_item.added",
      item: { id: itemId, type: "function_call", call_id: id, name },
    },
    ...(args
      ? [
          {
            type: "response.function_call_arguments.delta",
            item_id: itemId,
            delta: args,
          },
        ]
      : []),
    {
      type: "response.output_item.done",
      item: {
        id: itemId,
        type: "function_call",
        call_id: id,
        name,
        arguments: args,
      },
    },
  ];
}

function nativeToolResponse(
  id: string,
  name: string,
  args: unknown,
  tokens?: number,
  reasoningEncrypted?: string,
) {
  return responsesStream(
    ...responsesToolEvents(
      id,
      name,
      JSON.stringify(args),
      `fc_${id}`,
      reasoningEncrypted,
    ),
    responsesCompleted(tokens),
  );
}

const searchBridge = (id = "call_search", tokens = 60) =>
  nativeToolResponse(id, "search_assets", { query: bridgeId }, tokens);
const envelope = (...commands: object[]) =>
  delta({ content: JSON.stringify({ commands }) });
const responsesEnvelope = (...commands: object[]) =>
  responsesTextDelta(JSON.stringify({ commands }));
const nativeRequest = (fetch: ReturnType<typeof vi.fn>, round: number) =>
  JSON.parse(fetch.mock.calls[round - 1][1].body);
const nativeRecords = async (stream: ReadableStream<Uint8Array>) =>
  (await new Response(stream).text())
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((record) => JSON.parse(record));

describe("direct Astra catalog lookup", () => {
  it("serves three lookup turns with the actual native request format and one aggregate completion allowance", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "3");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        responsesStream(
          {
            type: "response.output_item.done",
            item: {
              id: "rs_round1",
              type: "reasoning",
              summary: [],
              encrypted_content: "enc_round1",
            },
          },
          {
            type: "response.output_item.added",
            item: {
              id: "fc_0",
              type: "function_call",
              call_id: "call_0",
              name: "search_assets",
            },
          },
          {
            type: "response.function_call_arguments.delta",
            item_id: "fc_0",
            delta: '{"que',
          },
          {
            type: "response.function_call_arguments.delta",
            item_id: "fc_0",
            delta: `ry":"${bridgeId}"}`,
          },
          {
            type: "response.output_item.done",
            item: {
              id: "fc_0",
              type: "function_call",
              call_id: "call_0",
              name: "search_assets",
              arguments: JSON.stringify({ query: bridgeId }),
            },
          },
          responsesCompleted(100),
        ),
      )
      .mockResolvedValueOnce(
        nativeToolResponse(
          "call_inspect",
          "inspect_asset",
          { assetId: bridgeId },
          75,
        ),
      )
      .mockResolvedValueOnce(searchBridge("call_recheck", 60))
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope(reserve, geometry, commit),
          responsesCompleted(230),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const claim = vi.fn(async () => true);
    const sink = vi.fn();
    const observability = createGenerationObservation({
      layer: "provider",
      requestId: crypto.randomUUID(),
      sink,
    });
    const records = await nativeRecords(
      await generateNative({
        claimCatalogContinuation: claim,
        observability,
      }),
    );
    expect(records).toEqual([
      ...[1, 2, 3].map((attempt) => ({
        type: "generation_catalog_lookup",
        version: 1,
        attempt,
      })),
      reserve,
      geometry,
      commit,
    ]);
    expect(claim).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenCalledTimes(4);
    for (const [index, expectedTokens] of [900, 800, 725, 665].entries()) {
      const request = nativeRequest(fetch, index + 1);
      expect(fetch.mock.calls[index][0]).toBe(
        "https://api.openai.com/v1/responses",
      );
      expect(request).toMatchObject({
        max_output_tokens: expectedTokens,
        parallel_tool_calls: false,
        text: { format: { type: "json_object" } },
        service_tier: "default",
        reasoning: { effort: "low" },
        include: ["reasoning.encrypted_content"],
        store: false,
      });
      expect(request).not.toHaveProperty("max_tokens");
      expect(request).not.toHaveProperty("max_completion_tokens");
      expect(request.tools.every((t: { strict: boolean }) => t.strict === false)).toBe(true);
      expect(
        request.input.filter(
          (item: { type: string; role?: string }) =>
            item.type === "message" && item.role === "user",
        ),
      ).toHaveLength(1);
      expect(request.tool_choice).toBe(
        [undefined, "auto", "auto", "none"][index],
      );
    }
    const finalInput = nativeRequest(fetch, 4).input;
    expect(finalInput[2]).toEqual({
      type: "reasoning",
      id: "rs_round1",
      summary: [],
      encrypted_content: "enc_round1",
    });
    expect(finalInput[3]).toEqual({
      type: "function_call",
      call_id: "call_0",
      name: "search_assets",
      arguments: JSON.stringify({ query: bridgeId }),
    });
    expect(finalInput[4]).toMatchObject({
      type: "function_call_output",
      call_id: "call_0",
    });
    expect(JSON.parse(finalInput[4].output).results[0].id).toBe(bridgeId);
    expect(JSON.parse(finalInput[6].output)).toMatchObject({
      id: bridgeId,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "terminal",
        catalogTools: expect.objectContaining({ count: 3 }),
        providerTokenUsage: [100, 75, 60, 230].map(
          (completionTokens, index) => ({
            round: index + 1,
            completionTokens,
          }),
        ),
      }),
    );
  });

  // Production regression (2026-12-14): Astra sent two lookup rounds, then a
  // commands round whose first record was a plan the server could not
  // compile. The whole build after it was discarded as a terminal
  // invalid-authoring-plan parser failure.
  it("drops an unusable build plan after lookups and builds from the commands that follow it", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "3");
    const invalidPlan = {
      type: "authoring_plan",
      version: 1,
      intent: "game",
      requirements: [
        { id: "bridge-ready", kind: "ready-entities", targets: ["bridge"] },
      ],
      steps: [
        {
          id: "place",
          summary: "Place the bridge",
          targets: ["bridge"],
          dependsOn: [],
          // Names a requirement the plan never declares.
          requirements: ["bridge-ready", "restart-replay"],
        },
      ],
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(searchBridge("call_first", 60))
      .mockResolvedValueOnce(searchBridge("call_second", 60))
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope(invalidPlan, reserve, geometry, commit),
          responsesCompleted(230),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const repair = vi.fn(async () => true);
    const sink = vi.fn();
    const failures: SceneFailure[] = [];
    const records = await nativeRecords(
      await generateNative({
        authoringPlan: true,
        authoringCheckpoints: true,
        authoringNotes: true,
        claimGenerationContinuation: repair,
        lifecycle: { onFailure: (failure) => void failures.push(failure) },
        observability: createGenerationObservation({
          layer: "provider",
          requestId: crypto.randomUUID(),
          sink,
        }),
      }),
    );

    expect(records).toEqual([
      { type: "generation_catalog_lookup", version: 1, attempt: 1 },
      { type: "generation_catalog_lookup", version: 1, attempt: 2 },
      reserve,
      geometry,
      commit,
    ]);
    expect(failures).toEqual([]);
    expect(repair).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({ phase: "authoring-plan-dropped" }),
    );
    expect(sink).toHaveBeenLastCalledWith(
      expect.objectContaining({
        event: "terminal",
        terminalReason: "completed",
      }),
    );
    const dropped = warn.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes("generation-authoring-plan-dropped"))
      .map((line) => JSON.parse(line));
    expect(dropped).toEqual([
      expect.objectContaining({ reason: "unknown-requirement" }),
    ]);
    expect(JSON.stringify(dropped)).not.toContain("restart-replay");
    warn.mockRestore();
  });

  // The same production shape, but the commands round carried nothing except
  // the unusable plan. One repair round names the failed check and builds.
  it("repairs a commands round after lookups that carried only an unusable plan", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "3");
    const invalidPlan = {
      type: "authoring_plan",
      version: 1,
      intent: "game",
      requirements: [
        { id: "bridge-ready", kind: "ready-entities", targets: ["bridge"] },
      ],
      steps: [
        {
          id: "place",
          summary: "Place the bridge",
          targets: ["bridge"],
          dependsOn: [],
          requirements: ["bridge-ready", "restart-replay"],
        },
      ],
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(searchBridge("call_first", 60))
      .mockResolvedValueOnce(searchBridge("call_second", 60))
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope(invalidPlan),
          responsesCompleted(120),
        ),
      )
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope(reserve, geometry, commit),
          responsesCompleted(230),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const repair = vi.fn(async () => true);
    const sink = vi.fn();
    const failures: SceneFailure[] = [];
    const records = await nativeRecords(
      await generateNative({
        authoringPlan: true,
        authoringCheckpoints: true,
        authoringNotes: true,
        claimGenerationContinuation: repair,
        lifecycle: { onFailure: (failure) => void failures.push(failure) },
        observability: createGenerationObservation({
          layer: "provider",
          requestId: crypto.randomUUID(),
          sink,
        }),
      }),
    );

    expect(records).toEqual([
      { type: "generation_catalog_lookup", version: 1, attempt: 1 },
      { type: "generation_catalog_lookup", version: 1, attempt: 2 },
      reserve,
      geometry,
      commit,
    ]);
    expect(failures).toEqual([]);
    expect(repair).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(4);
    const repairBody = JSON.stringify(JSON.parse(fetch.mock.calls[3][1].body));
    expect(repairBody).toContain('\\"planCheck\\":\\"unknown-requirement\\"');
    expect(repairBody).toContain('\\"reason\\":\\"invalid-plan\\"');
    // The plan itself is never replayed to the model.
    expect(repairBody).not.toContain("bridge-ready");
    expect(sink).toHaveBeenCalledWith(
      expect.objectContaining({ phase: "invalid-plan-continuation" }),
    );
    expect(sink).toHaveBeenLastCalledWith(
      expect.objectContaining({
        event: "terminal",
        terminalReason: "completed",
      }),
    );
    warn.mockRestore();
  });

  it("preserves the strict response format across stateless catalog exchanges", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "1");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(searchBridge())
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope({
            ...commit,
            playtest: { present: false },
            verification: { present: false },
          }),
          responsesCompleted(),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const records = await nativeRecords(
      await generateNative({
        outputFormat: "json-schema-strict",
      }),
    );
    expect(records.at(-1)).toEqual(commit);
    const format = nativeRequest(fetch, 1).text.format;
    expect(format).toMatchObject({
      type: "json_schema",
      strict: true,
    });
    expect(nativeRequest(fetch, 2).text.format).toEqual(format);
  });

  it.each([undefined, 0, 773])(
    "does not admit or replay a round with unverified or exhausted budget (%s)",
    async (tokens) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          nativeToolResponse(
            "call_search",
            "search_assets",
            { query: "bridge" },
            tokens,
          ),
        );
      vi.stubGlobal("fetch", fetch);
      const claim = vi.fn(async () => true);
      const result = await new Response(
        await generateNative({ claimCatalogContinuation: claim }),
      ).text();
      expect(result).toContain("catalog-tool-budget-unavailable");
      expect(claim).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it("fails closed when admission rejects the next inference", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(searchBridge());
    vi.stubGlobal("fetch", fetch);
    const claim = vi.fn(async () => false);
    const result = await new Response(
      await generateNative({ claimCatalogContinuation: claim }),
    ).text();
    expect(result).toContain("catalog-tool-budget-unavailable");
    expect(result).not.toContain("generation_catalog_lookup");
    expect(claim).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("refunds a refused lookup on the legacy path but not to an authoring run", async () => {
    const refused = async () => false;
    // Legacy: the shared pool could not pay for the lookup.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(searchBridge()));
    const legacyRefund = vi.fn();
    const legacy = await new Response(
      await generateNative({
        claimCatalogContinuation: refused,
        onProviderFailureBeforeOutput: legacyRefund,
      }),
    ).text();
    expect(legacy).toContain("catalog-tool-budget-unavailable");
    expect(legacyRefund).toHaveBeenCalledOnce();

    // Authoring: the run's own reservation is spent, so the prompt stays.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(searchBridge()));
    const failures: SceneFailure[] = [];
    const authoring = await new Response(
      await generateNative({
        claimCatalogContinuation: refused,
        lifecycle: { onFailure: (failure) => void failures.push(failure) },
      }),
    ).text();
    expect(authoring).toContain("catalog-tool-budget-unavailable");
    expect(failures).toHaveLength(1);
    expect(failures[0]).not.toHaveProperty("providerFailedBeforeOutput");
  });

  it("falls back to a complete envelope from a partial envelope before any command was applied", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        responsesStream(
          responsesTextDelta('{"commands":[{"type":"reserve'),
          ...responsesToolEvents(
            "call_0",
            "search_assets",
            '{"query":"bridge"}',
          ),
          responsesCompleted(150),
        ),
      )
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope(reserve, geometry, commit),
          responsesCompleted(),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const claim = vi.fn(async () => ({ remainingReviewCalls: 2 }));
    const records = await nativeRecords(
      await generateNative({ claimCatalogContinuation: claim }),
    );
    expect(records).toEqual([
      {
        type: "generation_catalog_lookup",
        version: 1,
        attempt: 1,
        remainingReviewCalls: 2,
      },
      reserve,
      geometry,
      commit,
    ]);
    expect(claim).toHaveBeenCalledOnce();
    const second = nativeRequest(fetch, 2);
    expect(second).toMatchObject({
      tool_choice: "none",
      max_output_tokens: 750,
      text: { format: { type: "json_object" } },
    });
    expect(
      second.input.map((item: { role?: string }) => item.role),
    ).toEqual(["developer", "user", "developer"]);
  });

  it("offers procedural fallback after malformed or oversize tool arguments without echoing them", async () => {
    const invalid = "x".repeat(4097);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        responsesStream(
          ...responsesToolEvents("call_0", "search_assets", invalid),
          responsesCompleted(160),
        ),
      )
      .mockResolvedValueOnce(
        responsesStream(responsesEnvelope(reserve, commit), responsesCompleted()),
      );
    vi.stubGlobal("fetch", fetch);
    const records = await nativeRecords(await generateNative());
    expect(records.slice(1)).toEqual([reserve, commit]);
    expect(nativeRequest(fetch, 2)).toMatchObject({
      max_output_tokens: 740,
      tool_choice: "none",
    });
    expect(fetch.mock.calls[1][1].body).not.toContain(invalid);
  });

  it("rejects a tool call after a scene prefix was streamed without rebuilding the prefix", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      responsesStream(
        responsesTextDelta(
          `{"commands":[${JSON.stringify(reserve)},{"type":"partial`,
        ),
        ...responsesToolEvents("call_0", "search_assets", '{"query":"bridge"}'),
        responsesCompleted(150),
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const claim = vi.fn(async () => true);
    const result = await new Response(
      await generateNative({ claimCatalogContinuation: claim }),
    ).text();
    expect(result).toContain(line(reserve));
    expect(result).not.toContain(line(commit));
    expect(result).toContain("catalog-tool-turn-invalid");
    expect(claim).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("compacts at a fresh structured envelope and carries only the accepted scene and approved catalog hints", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "1");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(searchBridge())
      .mockResolvedValueOnce(
        responsesStream(
          responsesTextDelta(
            `{"commands":[${JSON.stringify(reserve)},{"type":"partial`,
          ),
          responsesIncomplete(840),
        ),
      )
      .mockResolvedValueOnce(
        responsesStream(
          responsesEnvelope(geometry, commit),
          responsesCompleted(),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const claims = ["catalog", "compact"];
    const order: string[] = [];
    const records = await nativeRecords(
      await generateNative({
        claimCatalogContinuation: async () => {
          order.push(claims[0]);
          return { remainingReviewCalls: 2 };
        },
        claimOutputContinuation: async () => {
          order.push(claims[1]);
          return { remainingReviewCalls: 1 };
        },
      }),
    );
    expect(order).toEqual(claims);
    expect(records).toEqual([
      {
        type: "generation_catalog_lookup",
        version: 1,
        attempt: 1,
        remainingReviewCalls: 2,
      },
      reserve,
      {
        type: "generation_compaction",
        version: 1,
        attempt: 1,
        remainingReviewCalls: 1,
      },
      geometry,
      commit,
    ]);
    expect(nativeRequest(fetch, 2)).toMatchObject({
      tool_choice: "none",
      max_output_tokens: 840,
    });
    const compacted = nativeRequest(fetch, 3);
    expect(compacted).not.toHaveProperty("tools");
    expect(compacted).not.toHaveProperty("parallel_tool_calls");
    expect(compacted).toMatchObject({
      max_output_tokens: 900,
      text: { format: { type: "json_object" } },
    });
    const resumed = JSON.parse(compacted.input[1].content[0].text);
    expect(resumed.continuation.acceptedCommands).toBe(1);
    expect(resumed.project.entities).toMatchObject([
      { id: "bridge", stage: "seed" },
    ]);
    expect(resumed.assetCatalog.map(({ id }: { id: string }) => id)).toContain(
      bridgeId,
    );
    expect(compacted.input).toHaveLength(2);
    expect(JSON.stringify(compacted.input)).not.toContain('"partial');
  });

  it.each(["TimeoutError", "AbortError"])(
    "cancels an in-flight admission on %s without fetching again",
    async (name) => {
      const fetch = vi.fn().mockResolvedValueOnce(searchBridge());
      vi.stubGlobal("fetch", fetch);
      const controller = new AbortController();
      const claim = vi.fn(async (signal: AbortSignal) => {
        controller.abort(new DOMException("Canceled", name));
        expect(signal.aborted).toBe(true);
        return true;
      });
      await new Response(
        await generateNative({
          signal: controller.signal,
          claimCatalogContinuation: claim,
        }),
      ).text();
      expect(claim).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { prompt: "Make this model entirely from scratch" },
    { claimCatalogContinuation: undefined },
    { capabilities: openAIModelCapabilities("gpt-6-sol") },
    { catalogLookupRounds: 0 },
  ])(
    "keeps the original-only and non-admitted no-tool paths ($#)",
    async (input) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          providerResponse(envelope(commit), finished("stop")),
        );
      vi.stubGlobal("fetch", fetch);
      await new Response(await generateNative(input)).text();
      expect(nativeRequest(fetch, 1)).not.toHaveProperty("tools");
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
});

it("keeps legacy continuation-off runs tool-free unless catalog turns are explicitly bounded", async () => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "0");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      providerResponse(envelope(commit), finished("stop")),
    );
  vi.stubGlobal("fetch", fetch);
  await new Response(await generateNative()).text();
  expect(nativeRequest(fetch, 1)).not.toHaveProperty("tools");
  expect(fetch).toHaveBeenCalledOnce();
});
it("admits explicitly configured catalog lookups while keeping output compaction disabled", async () => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "0");
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "3");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(searchBridge())
    .mockResolvedValueOnce(
      responsesStream(responsesEnvelope(reserve), responsesIncomplete()),
    );
  vi.stubGlobal("fetch", fetch);
  const catalogClaim = vi.fn(async () => true);
  const compaction = vi.fn(async () => true);
  const records = await nativeRecords(
    await generateNative({
      claimCatalogContinuation: catalogClaim,
      claimOutputContinuation: compaction,
    }),
  );
  expect(records.at(-1)).toMatchObject({ failure: "output-limit" });
  expect(catalogClaim).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(compaction).not.toHaveBeenCalled();
});
