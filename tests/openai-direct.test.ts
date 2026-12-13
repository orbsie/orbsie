import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../src/app/api/models/route";
import {
  OPENAI_DEFAULT_MODEL,
  openAIModelCapabilities,
} from "../src/lib/openai-model-catalog";
import { blankProject } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";
import {
  parseGenerationFormatOverrides,
  resolveGenerationOutputFormat,
} from "../src/lib/server/generation-output-format";
import { requireGenerationModel } from "../src/lib/server/model-preflight";
import { executeSceneReview } from "../src/lib/server/scene-review-execution";

const key = "synthetic-openai-project-key";
const modelsURL = "https://api.openai.com/v1/models";
const completionsURL = "https://api.openai.com/v1/chat/completions";
const origin = "https://orbsie.test";
const commit = { type: "commit_revision", message: "The scene is ready." };

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", undefined);
  vi.stubEnv("ORBSIE_GENERATION_FORMAT_OVERRIDES", undefined);
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function catalog(...ids: string[]) {
  return Response.json({
    object: "list",
    data: ids.map((id) => ({ id, object: "model" })),
  });
}

function modelsRequest(body: unknown, requestOrigin = origin) {
  return new Request(origin + "/api/models", {
    method: "POST",
    headers: { origin: requestOrigin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function providerRound(content: string, finishReason: "length" | "stop") {
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

function payload(
  fetcher: ReturnType<typeof vi.fn<typeof fetch>>,
  index: number,
) {
  return JSON.parse(String(fetcher.mock.calls[index][1]?.body));
}

function expectNativeRequest(
  call: Parameters<typeof fetch>,
  body: Record<string, unknown>,
  cap: number,
  stream: boolean,
) {
  expect(call[0]).toBe(completionsURL);
  expect(call[1]).toMatchObject({
    method: "POST",
    cache: "no-store",
    redirect: "error",
  });
  expect(Object.fromEntries(new Headers(call[1]?.headers))).toEqual({
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
  });
  expect(body).toMatchObject({
    model: OPENAI_DEFAULT_MODEL,
    max_completion_tokens: cap,
    reasoning_effort: "low",
    service_tier: "default",
    store: false,
    stream,
  });
  for (const field of [
    "provider",
    "reasoning",
    "max_tokens",
    "tools",
    "tool_choice",
  ])
    expect(body).not.toHaveProperty(field);
  expect(JSON.stringify(body)).not.toContain(key);
}

describe("direct OpenAI model discovery", () => {
  it("returns first-party aliases available to the key with account-scoped authentication", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      catalog("other-model", "gpt-6-luna", key, "gpt-6-astra", "gpt-6-luna"),
    );
    vi.stubGlobal("fetch", fetcher);
    const response = await POST(modelsRequest({ provider: "openai", key }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body.models.map(({ id }: { id: string }) => id)).toEqual([
      "gpt-6-astra",
      "gpt-6-luna",
    ]);
    expect(body.models[0]).toMatchObject({
      id: "gpt-6-astra",
      inputPrice: null,
      cachedInputPrice: null,
      outputPrice: null,
      qualityRank: null,
      capabilities: {
        imageInput: { supported: true, source: "provider-contract" },
        jsonObject: { supported: true, source: "provider-contract" },
        jsonSchema: { supported: true, source: "provider-contract" },
      },
    });
    expect(JSON.stringify(body)).not.toContain(key);
    expect(fetcher.mock.calls[0]).toEqual([
      modelsURL,
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { Authorization: `Bearer ${key}` },
      }),
    ]);
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty("next");
  });

  it.each([401, 403, 429, 503])(
    "sanitizes OpenAI model discovery failure %i",
    async (status) => {
      const fetcher = vi.fn<typeof fetch>(async () =>
        Response.json(
          { error: { message: `Invalid token ${key}` } },
          { status },
        ),
      );
      vi.stubGlobal("fetch", fetcher);
      const response = await POST(modelsRequest({ provider: "openai", key }));
      expect(response.status).toBe(status);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.text()).not.toContain(key);
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("rejects cross-origin, oversized, URL-key, and unauthenticated discovery before any provider request", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(
      (
        await POST(
          modelsRequest({ provider: "openai", key }, "https://other.test"),
        )
      ).status,
    ).toBe(403);
    expect(
      (await POST(modelsRequest({ provider: "openai", key: "x".repeat(4096) })))
        .status,
    ).toBe(413);
    expect(
      (await POST(modelsRequest({ provider: "openai", key: "" }))).status,
    ).toBe(400);
    expect(
      (
        await POST(
          new Request(origin + "/api/models?key=" + key, {
            method: "POST",
            headers: { origin },
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (await GET(new Request(origin + "/api/models?provider=openai"))).status,
    ).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preflights available models independently for each account and denies unsupported aliases", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(catalog("gpt-6-astra"))
      .mockResolvedValueOnce(catalog("gpt-6-sol"));
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(
      requireGenerationModel("openai", "gpt-6-astra", signal, key),
    ).resolves.toMatchObject({ id: "gpt-6-astra" });
    const secondKey = "synthetic-second-openai-key";
    await expect(
      requireGenerationModel("openai", "gpt-6-astra", signal, secondKey),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      requireGenerationModel("openai", "unsupported-model", signal, key),
    ).rejects.toMatchObject({ status: 400 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]).toEqual([
      modelsURL,
      expect.objectContaining({
        headers: { Authorization: `Bearer ${secondKey}` },
        cache: "no-store",
      }),
    ]);
  });
});

describe("direct OpenAI completions", () => {
  it("keeps the native 32,768-token wire request across two bounded compactions", async () => {
    const reserve = {
      type: "reserve_entity",
      entity: {
        id: "gear",
        label: "Gear",
        position: [0, 0, 0],
        color: "#aa7766",
        stage: "seed",
      },
    };
    const geometry = {
      type: "set_geometry",
      id: "gear",
      geometry: { kind: "platform", detail: "refined" },
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        providerRound(
          `{"commands":[${JSON.stringify(reserve)}, {"type":"unfinished`,
          "length",
        ),
      )
      .mockResolvedValueOnce(
        providerRound(
          `{"commands":[${JSON.stringify(geometry)}, {"type":"unfinished`,
          "length",
        ),
      )
      .mockResolvedValueOnce(
        providerRound(JSON.stringify({ commands: [commit] }), "stop"),
      );
    vi.stubGlobal("fetch", fetcher);
    const claimOutputContinuation = vi.fn(async () => true);
    const stream = await generateCommands({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key,
      prompt: "Make a gear.",
      project: blankProject(),
      signal: new AbortController().signal,
      claimOutputContinuation,
    });
    const records = (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((record) => JSON.parse(record));
    expect(records.map(({ type }) => type)).toEqual([
      "reserve_entity",
      "generation_compaction",
      "set_geometry",
      "generation_compaction",
      "commit_revision",
    ]);
    expect(claimOutputContinuation).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [index, call] of fetcher.mock.calls.entries()) {
      const body = payload(fetcher, index);
      expectNativeRequest(call, body, 32_768, true);
      expect(body).toMatchObject({
        response_format: { type: "json_object" },
        stream_options: { include_usage: true },
      });
      if (index > 0) {
        const userContent = body.messages[1].content;
        expect(userContent).not.toContain("unfinished");
        expect(JSON.parse(userContent).project.entities[0]).toMatchObject({
          id: "gear",
          stage: index === 1 ? "seed" : "ready",
        });
      }
    }
  });

  it("uses native structured output for an explicit strict format override", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        providerRound(JSON.stringify({ commands: [commit] }), "stop"),
      );
    vi.stubGlobal("fetch", fetcher);
    const overrides = parseGenerationFormatOverrides(
      '{"openai:gpt-6-astra":"json-schema-strict"}',
    );
    const outputFormat = resolveGenerationOutputFormat({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      overrides,
    });
    const stream = await generateCommands({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key,
      prompt: "Keep it.",
      project: blankProject(),
      signal: new AbortController().signal,
      outputFormat,
    });
    expect(JSON.parse((await new Response(stream).text()).trim())).toEqual(
      commit,
    );
    expect(payload(fetcher, 0)).toMatchObject({
      response_format: { type: "json_schema", json_schema: { strict: true } },
    });
  });

  it("reviews a revision-bound image with the same native provider and review budget", async () => {
    const project = blankProject();
    const image =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const content = JSON.stringify({
      version: 1,
      projectId: project.id,
      reviewedRevision: project.revision,
      scope: "visual+structural",
      verdict: "accept",
      summary: "The layout is visible.",
      issues: [],
      corrections: [],
    });
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          choices: [{ finish_reason: "stop", message: { content } }],
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    const result = await executeSceneReview({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key,
      project,
      prompt: "Make the layout readable.",
      phase: "review",
      browserModeling: false,
      signal: new AbortController().signal,
      capabilities: openAIModelCapabilities(),
      reviewImage: {
        projectId: project.id,
        revision: project.revision,
        renderer: "webgl",
        width: 1,
        height: 1,
        image,
      },
    });
    expect(result.review).toMatchObject({
      verdict: "accept",
      scope: "visual+structural",
    });
    const body = payload(fetcher, 0);
    expectNativeRequest(fetcher.mock.calls[0], body, 4_096, false);
    expect(body).toMatchObject({ response_format: { type: "json_object" } });
    expect(body).not.toHaveProperty("stream_options");
    expect(body.messages[1].content).toContainEqual({
      type: "image_url",
      image_url: { url: image },
    });
  });

  it("rejects a direct completion without disclosing provider error text", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json(
          { error: { message: `Rejected: ${key}` } },
          { status: 401 },
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      generateCommands({
        provider: "openai",
        model: OPENAI_DEFAULT_MODEL,
        key,
        prompt: "Make a gear.",
        project: blankProject(),
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({
      status: 401,
      message:
        "The provider rejected your API key. Check your provider connection.",
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
