import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OPENAI_DEFAULT_MODEL,
  openAIModelCapabilities,
} from "../src/lib/openai-model-catalog";
import { blankProject } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";
import { createOpenAIResponsesToChatStream } from "../src/lib/server/openai-responses-adapter";

function sse(...events: object[]) {
  return events
    .map(
      (event) =>
        `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
    )
    .join("");
}

async function translate(body: string) {
  const text = await new Response(
    new Response(body).body!.pipeThrough(createOpenAIResponsesToChatStream()),
  ).text();
  return text
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter((line) => line !== "[DONE]")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function finishReasons(events: Record<string, unknown>[]) {
  return events.flatMap((event) =>
    Array.isArray(event.choices)
      ? event.choices.flatMap((choice: { finish_reason?: unknown }) =>
          choice.finish_reason === undefined ? [] : [choice.finish_reason],
        )
      : [],
  );
}

const partial = {
  type: "response.output_text.delta",
  delta: '{"commands":[{"type":"set_label"',
};
const incomplete = (reason: unknown) => ({
  type: "response.incomplete",
  response: {
    status: "incomplete",
    incomplete_details: { reason },
    usage: { output_tokens: 10 },
  },
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("OpenAI Responses finish reasons", () => {
  it.each([
    ["max_output_tokens", "length"],
    ["content_filter", "content_filter"],
    ["server_error", "other"],
    [undefined, "other"],
  ])("maps incomplete %s to %s", async (reason, expected) => {
    const events = await translate(sse(partial, incomplete(reason)));
    expect(finishReasons(events)).toEqual([expected]);
  });

  it("keeps a completed response as stop", async () => {
    const events = await translate(
      sse(partial, {
        type: "response.completed",
        response: { status: "completed" },
      }),
    );
    expect(finishReasons(events)).toEqual(["stop"]);
  });

  it("does not start a paid repair after a filtered Responses stream", async () => {
    vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "1");
    vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "");
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(
      new Response(sse(partial, incomplete("content_filter"))),
    );
    fetcher.mockRejectedValue(Error("unexpected extra call"));
    vi.stubGlobal("fetch", fetcher);
    const claim = vi.fn(async () => true);
    const stream = await generateCommands({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key: "sk-synthetic-test-key-0000",
      prompt: "Build a tower",
      project: blankProject(),
      signal: new AbortController().signal,
      keepaliveIntervalMs: 0,
      outputFormat: "json-object",
      capabilities: openAIModelCapabilities(),
      catalogTools: true,
      claimCatalogContinuation: claim,
      claimGenerationContinuation: claim,
      claimOutputContinuation: claim,
    });
    const output = (await new Response(stream).text())
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    expect(fetcher).toHaveBeenCalledOnce();
    expect(claim).not.toHaveBeenCalled();
    expect(output.at(-1)).toMatchObject({
      diagnostic: { finishReason: "content_filter" },
    });
  });
});
