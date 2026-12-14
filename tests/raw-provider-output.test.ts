import type { PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureRejectedProviderResponse,
  createRawProviderOutput,
  recordAuthoringTrace,
} from "../src/lib/server/raw-provider-output";
import { withDatabaseTransaction } from "../src/lib/server/trial";
import { blankProject } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";
import { executeSceneReview } from "../src/lib/server/scene-review-execution";
import { createChatGPTSceneStream } from "../src/lib/server/chatgpt-scene-stream";
import { createGenerationObservation } from "../src/lib/server/generation-observability";

vi.mock("../src/lib/server/trial", () => ({
  withDatabaseTransaction: vi.fn(),
}));

const MAX_BYTES = 10 * 1024 * 1024;
const requestId = "6f1819a9-468f-4bf7-bdb9-2de27854e771";
const options = {
  requestId,
  source: "review",
  round: 2,
  format: "json",
} as const;
const query = vi.fn<(sql: string, params: unknown[]) => Promise<void>>();
const transaction = vi.mocked(withDatabaseTransaction);

beforeEach(() => {
  vi.stubEnv("ORBSIE_RAW_PROVIDER_LOGS", "1");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  query.mockReset().mockResolvedValue(undefined);
  transaction
    .mockReset()
    .mockImplementation((work) => work({ query } as unknown as PoolClient));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("captures the final bounded catalog/compaction round without admitting arbitrary rounds", async () => {
  for (const round of [4, 5, 6]) {
    const capture = createRawProviderOutput({ ...options, round });
    expect(capture).toBeDefined();
    capture!.append(new TextEncoder().encode("retained fixture"));
    await capture!.finish(true);
  }
  expect(query).toHaveBeenCalledTimes(3);
  expect(createRawProviderOutput({ ...options, round: 7 })).toBeUndefined();
  expect(createRawProviderOutput({ ...options, round: 0 })).toBeUndefined();
});

it("correlates exact API generation and review boundaries under one request ID each", async () => {
  const project = blankProject();
  const prompt = "Build a moonlit lantern";
  const key = "a-private-test-credential";
  const signal = new AbortController().signal;
  const commit =
    JSON.stringify({ type: "commit_revision", message: "Saved." }) + "\n";
  const deltas = `data: ${JSON.stringify({ choices: [{ delta: { content: commit }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;
  const provider = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(deltas),
  );
  vi.stubGlobal("fetch", provider);
  const body = await new Response(
    await generateCommands({
      provider: "openrouter",
      model: "provider/test",
      key,
      prompt,
      project,
      signal,
      outputFormat: "ndjson",
      observability: createGenerationObservation({
        layer: "route",
        requestId,
        sink() {},
      }),
    }),
  ).text();
  expect(body).toBe(commit);

  const stored = () =>
    Object.fromEntries(
      query.mock.calls.map(([, params]) => {
        expect(params[1]).toBe(requestId);
        const output = (params[9] as Buffer).toString();
        expect(output).not.toContain(key);
        return [params[10], output];
      }),
    );
  const generation = stored();
  expect(Object.keys(generation).sort()).toEqual(
    ["scene-input", "provider-input", "provider-output", "scene-output"].sort(),
  );
  expect(JSON.parse(generation["scene-input"])).toMatchObject({
    prompt,
    project,
  });
  expect(generation["provider-input"]).toBe(provider.mock.calls[0][1].body);
  expect(generation["provider-output"]).toBe(deltas);
  expect(generation["scene-output"]).toBe(body);

  query.mockClear();
  const review = {
    version: 1,
    projectId: project.id,
    reviewedRevision: project.revision,
    scope: "structural-only",
    verdict: "accept",
    summary: "Ready.",
    issues: [],
    corrections: [],
  };
  const reply = JSON.stringify({
    choices: [
      { message: { content: JSON.stringify(review) }, finish_reason: "stop" },
    ],
  });
  provider.mockResolvedValueOnce(new Response(reply));
  const reviewed = await executeSceneReview({
    requestId,
    provider: "openrouter",
    model: "provider/test",
    key,
    prompt,
    project,
    signal,
    browserModeling: true,
    phase: "review",
    outputFormat: "ndjson",
  });
  const reviewedStages = stored();
  expect(JSON.parse(reviewedStages["scene-input"])).toMatchObject({
    prompt,
    project,
  });
  expect(reviewedStages["provider-input"]).toBe(provider.mock.calls[1][1].body);
  expect(reviewedStages["provider-output"]).toBe(reply);
  expect(JSON.parse(reviewedStages["scene-output"])).toMatchObject({
    review,
    binding: { digest: reviewed.binding.digest },
  });
});

it("retains redacted output prefixes when the response ends before the provider reader unwinds", async () => {
  const key = "private-test-credential";
  const command =
    JSON.stringify({
      type: "reserve_entity",
      entity: { id: "lantern", label: key, position: [0, 0, 0] },
    }) + "\n";
  const deltas = `data: ${JSON.stringify({ choices: [{ delta: { content: command } }] })}\n\n`;
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(deltas));
          },
          cancel: () => new Promise<void>(() => undefined),
        }),
      ),
  );
  const retainTrace = vi.fn<(persist: () => Promise<void>) => void>();
  const reader = (
    await generateCommands({
      provider: "openrouter",
      model: "provider/test",
      key,
      prompt: "Build a lantern",
      project: blankProject(),
      signal: new AbortController().signal,
      outputFormat: "ndjson",
      observability: createGenerationObservation({
        layer: "route",
        requestId,
        sink() {},
      }),
      retainTrace,
    })
  ).getReader();
  try {
    const { value } = await reader.read();
    expect(retainTrace).toHaveBeenCalledOnce();
    expect(
      query.mock.calls.some(([, params]) => params[10] === "provider-output"),
    ).toBe(false);
    // Next can finish the response before the async generation loop runs cleanup.
    await retainTrace.mock.calls[0][0]();
    const outputs = query.mock.calls
      .map(([, params]) => params)
      .filter(
        (params) =>
          params[10] === "provider-output" || params[10] === "scene-output",
      );
    expect(outputs).toHaveLength(2);
    const provider = outputs.find(
      (params) => params[10] === "provider-output",
    )!;
    const scene = outputs.find((params) => params[10] === "scene-output")!;
    expect(provider.slice(1, 9)).toEqual([
      requestId,
      "generation",
      1,
      "sse",
      deltas.length,
      deltas.length,
      false,
      false,
    ]);
    expect(scene.slice(1, 9)).toEqual([
      requestId,
      "generation",
      1,
      "ndjson",
      value!.byteLength,
      value!.byteLength,
      false,
      false,
    ]);
    expect(provider[9]).toEqual(
      Buffer.from(deltas.replaceAll(key, "*".repeat(key.length))),
    );
    expect(scene[9]).toEqual(
      Buffer.from(
        new TextDecoder().decode(value).replaceAll(key, "*".repeat(key.length)),
      ),
    );
    await reader.cancel();
    await retainTrace.mock.calls[0][0]();
    expect(
      query.mock.calls.filter(
        ([, params]) =>
          params[10] === "provider-output" || params[10] === "scene-output",
      ),
    ).toHaveLength(2);
  } finally {
    await reader.cancel();
  }
});

it("captures hosted inputs and deltas before translating them to editor commands", async () => {
  const request = {
    model: "gpt-5.6-luna",
    effort: "low",
    prompt: "Add an enamel pin",
    project: blankProject(),
  };
  const reply = '{"type":"commit_revision","message":"Saved."}\n';
  type Generator = Parameters<typeof createChatGPTSceneStream>[1];
  const generate = vi.fn<Generator["generate"]>(async (input) => {
    input.onText(reply.slice(0, 18));
    input.onText(reply.slice(18));
  });
  const stream = createChatGPTSceneStream(request, { generate }, undefined, {
    observability: createGenerationObservation({
      layer: "provider",
      requestId,
      sink() {},
    }),
  });
  const delivered = await new Response(stream).text();
  expect(delivered).toBe(reply);

  const stages = Object.fromEntries(
    query.mock.calls.map(([, params]) => {
      expect(params.slice(1, 4)).toEqual([requestId, "hosted-generation", 1]);
      return [params[10], (params[9] as Buffer).toString()];
    }),
  );
  expect(JSON.parse(stages["scene-input"])).toMatchObject(request);
  const { model, effort, instructions, input } = generate.mock.calls[0][0];
  expect(JSON.parse(stages["provider-input"])).toEqual({
    model,
    effort,
    instructions,
    input,
  });
  expect(stages["provider-output"]).toContain(
    JSON.stringify(reply.slice(0, 18)),
  );
  expect(stages["provider-output"]).toContain(JSON.stringify(reply.slice(18)));
  expect(stages["scene-output"]).toBe(delivered);
});

describe("raw provider output", () => {
  it("copies exact received bytes before chunk storage can be reused", async () => {
    const capture = createRawProviderOutput(options)!;
    const reusable = Uint8Array.of(9, 0, 0xfe, 0xf0, 9);
    capture.append(reusable.subarray(1, 4));
    reusable.set([0x9f, 0x92, 0xa9]);
    capture.append(reusable.subarray(0, 3));
    reusable.fill(0);

    const finish = capture.finish(true);
    capture.append(Uint8Array.of(99));
    expect(capture.finish(false)).toBe(finish);
    await finish;

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, [captureId]] = query.mock.calls[0];
    expect(sql).toContain("interval '7 days'");
    expect(sql).toContain("LIMIT 64 FOR UPDATE SKIP LOCKED");
    expect(query.mock.calls[0][1]).toEqual([
      captureId,
      requestId,
      "review",
      2,
      "json",
      6,
      6,
      true,
      false,
      Buffer.from([0, 0xfe, 0xf0, 0x9f, 0x92, 0xa9]),
      "provider-output",
      MAX_BYTES,
    ]);
    expect(JSON.parse(vi.mocked(console.info).mock.calls[0][0])).toEqual({
      schemaVersion: 2,
      event: "raw-provider-output",
      stage: "provider-output",
      captureId,
      requestId,
      source: "review",
      round: 2,
      format: "json",
      observedBytes: 6,
      capturedBytes: 6,
      complete: true,
      truncated: false,
      stored: true,
    });
  });

  it("continues counting observed bytes after its byte-perfect prefix reaches the cap", async () => {
    const capture = createRawProviderOutput(options)!;
    capture.append(Buffer.alloc(MAX_BYTES - 2, 0x9f));
    capture.append(Uint8Array.of(1, 2, 3, 4));
    capture.append(Uint8Array.of(5, 6));
    await capture.finish(true);

    const params = query.mock.calls[0][1];
    expect(params.slice(5, 9)).toEqual([MAX_BYTES + 4, MAX_BYTES, true, true]);
    const body = params[9] as Buffer;
    expect(body.length).toBe(MAX_BYTES);
    expect(body.subarray(-4)).toEqual(Buffer.of(0x9f, 0x9f, 1, 2));
  });

  it("excludes disabled captures and invalid metadata from storage and logs", () => {
    vi.stubEnv("ORBSIE_RAW_PROVIDER_LOGS", "true");
    expect(createRawProviderOutput(options)).toBeUndefined();
    vi.stubEnv("ORBSIE_RAW_PROVIDER_LOGS", "1");
    expect(
      createRawProviderOutput({ ...options, requestId: undefined }),
    ).toBeUndefined();
    expect(
      createRawProviderOutput({ ...options, requestId: "not-a-uuid" }),
    ).toBeUndefined();
    expect(createRawProviderOutput({ ...options, round: 7 })).toBeUndefined();
    expect(
      createRawProviderOutput({ ...options, format: "unexpected" as never }),
    ).toBeUndefined();
    expect(transaction).not.toHaveBeenCalled();
    expect(console.info).not.toHaveBeenCalled();
  });

  it("emits only safe metadata if writing the capture fails", async () => {
    query.mockRejectedValue(
      new Error("private query payload and connection details"),
    );
    const capture = createRawProviderOutput(options)!;
    capture.append(Buffer.from("private payload"));
    await expect(capture.finish(false)).resolves.toBeUndefined();

    expect(JSON.parse(vi.mocked(console.info).mock.calls[0][0])).toEqual({
      schemaVersion: 2,
      event: "raw-provider-output",
      stage: "provider-output",
      captureId: query.mock.calls[0][1][0],
      requestId,
      source: "review",
      round: 2,
      format: "json",
      observedBytes: 15,
      capturedBytes: 15,
      complete: false,
      truncated: false,
      stored: false,
      failure: "storage-unavailable",
    });
  });

  it("stores accepted scene content by stage and masks credentials at byte offsets", async () => {
    const providerKey = "synthetic-connection-key";
    const body = {
      prompt: `Crée une lune près de ${providerKey}`,
      authorization: "hidden-header-value",
      geometry: { vertex: [1.2, 3, 19.3], label: "北" },
    };
    await recordAuthoringTrace(
      {
        ...options,
        stage: "scene-input",
        secrets: [providerKey],
      },
      body,
    );
    const params = query.mock.calls[0][1];
    expect(params[10]).toBe("scene-input");
    expect(params[5]).toBe(Buffer.byteLength(JSON.stringify(body)));
    const stored = JSON.parse((params[9] as Buffer).toString());
    expect(stored.geometry).toEqual(body.geometry);
    expect(stored.prompt).toBe(
      `Crée une lune près de ${"*".repeat(providerKey.length)}`,
    );
    expect(stored.authorization).toBe("*".repeat(body.authorization.length));
    const log = JSON.parse(vi.mocked(console.info).mock.calls[0][0]);
    expect(log).toMatchObject({
      stage: "scene-input",
      event: "authoring-trace",
      stored: true,
    });
    expect(JSON.stringify(log)).not.toContain("Crée");
  });

  it("masks echoed secrets across upstream chunks while retaining the rest verbatim", async () => {
    const capture = createRawProviderOutput({
      ...options,
      secrets: ["one-private-secret"],
    })!;
    capture.append(Buffer.from("data: [one-private-"));
    capture.append(Buffer.from("secret] 🌙\n\n"));
    await capture.finish(true);
    expect((query.mock.calls[0][1][9] as Buffer).toString()).toBe(
      "data: [******************] 🌙\n\n",
    );
  });
});

describe("rejected provider responses", () => {
  it("captures through EOF without decoding an HTTP error reply", async () => {
    const response = new Response(Uint8Array.of(0xff, 0x00, 0x01), {
      status: 500,
    });
    await captureRejectedProviderResponse(
      response,
      createRawProviderOutput(options),
    );
    expect(query.mock.calls[0][1].slice(5, 10)).toEqual([
      3,
      3,
      true,
      false,
      Buffer.of(0xff, 0, 1),
    ]);
  });

  it("cancels an over-limit body and stores the bounded prefix", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_BYTES + 17));
      },
      cancel,
    });
    const response = new Response(body, { status: 500 });
    await captureRejectedProviderResponse(
      response,
      createRawProviderOutput(options),
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][1].slice(5, 9)).toEqual([
      MAX_BYTES + 17,
      MAX_BYTES,
      false,
      true,
    ]);
  });

  it("cancels a stalled rejected body without waiting for upstream cleanup", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => undefined));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(0xff));
      },
      cancel,
    });
    const response = new Response(body, { status: 503 });
    const done = captureRejectedProviderResponse(
      response,
      createRawProviderOutput(options),
    );
    await vi.advanceTimersByTimeAsync(750);
    await done;

    expect(cancel).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][1].slice(5, 10)).toEqual([
      1,
      1,
      false,
      false,
      Buffer.of(0xff),
    ]);
  });

  it("discards the body directly when capture is disabled", async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), {
      status: 500,
    });
    await captureRejectedProviderResponse(response, undefined);
    expect(cancel).toHaveBeenCalledOnce();
    expect(query).not.toHaveBeenCalled();
  });
});
