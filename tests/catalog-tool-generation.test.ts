import { afterEach, describe, expect, it, vi } from "vitest";
import { createGenerationObservation } from "../src/lib/generation-observability";
import { blankProject } from "../src/lib/protocol";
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

afterEach(() => vi.unstubAllGlobals());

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
    ).toEqual(["inspect_asset", "search_assets"]);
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
