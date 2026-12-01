import type { PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureRejectedProviderResponse,
  createRawProviderOutput,
} from "../src/lib/server/raw-provider-output";
import { withDatabaseTransaction } from "../src/lib/server/trial";

vi.mock("../src/lib/server/trial", () => ({
  withDatabaseTransaction: vi.fn(),
}));

const MAX_BYTES = 2 * 1024 * 1024;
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
    ]);
    expect(JSON.parse(vi.mocked(console.info).mock.calls[0][0])).toEqual({
      schemaVersion: 1,
      event: "raw-provider-output",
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
    expect(createRawProviderOutput({ ...options, round: 4 })).toBeUndefined();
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
      schemaVersion: 1,
      event: "raw-provider-output",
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
    expect(query.mock.calls[0][1].slice(5)).toEqual([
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
    expect(query.mock.calls[0][1].slice(5)).toEqual([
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
