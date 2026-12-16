import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GenerationIncident } from "../src/lib/generation-incident";
import {
  createGenerationIncidentOutbox,
  GENERATION_INCIDENT_OUTBOX_KEY,
  GENERATION_INCIDENT_RETRY_BASE_MS,
  GENERATION_INCIDENT_SESSION_RETRIES,
} from "../src/lib/generation-incident-outbox";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

function incident(): GenerationIncident {
  return {
    version: 1,
    runId: randomUUID(),
    provider: "free",
    renderer: "webgl",
    coarseCapabilities: { touch: false, coarsePointer: false, online: true },
    startedAt: new Date().toISOString(),
    durationMs: 50255,
    phases: [{ phase: "finalization", elapsedMs: 50255 }],
    initialRevision: 0,
    inputBytes: 1200,
    outputBytes: 4500,
    commandCount: 25,
    commandCounts: { reserve_entity: 9 },
    lastCommittedRevision: 25,
    terminal: { reason: "review-failure", failureCode: "review" },
  };
}

const status = (code: number) => new Response(null, { status: code });
const pendingRuns = (storage: Storage) =>
  (
    JSON.parse(storage.getItem(GENERATION_INCIDENT_OUTBOX_KEY) ?? "[]") as {
      runId: string;
    }[]
  ).map(({ runId }) => runId);
const postedRuns = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).runId);

// Production (2026-12-16): the first post of a page load got 503, and the
// outbox sent the next report straight after it. The failed report then
// waited for the next page load, where it was again the first post.
describe("incident outbox delivery backoff", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T05:25:44.258Z"));
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function outboxWith(fetch: ReturnType<typeof vi.fn>, reports: number) {
    vi.stubGlobal("window", { fetch });
    const storage = memoryStorage();
    const saved = Array.from({ length: reports }, incident);
    const outbox = createGenerationIncidentOutbox(storage, saved);
    return { outbox, storage, saved };
  }

  it("waits after a 503 instead of sending the rest of the queue, then delivers all", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(status(503))
      .mockResolvedValue(status(202));
    const { outbox, storage, saved } = outboxWith(fetch, 2);
    outbox.schedule();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledOnce();

    // Another schedule (any diagnostics read) does not cut the wait short.
    outbox.schedule();
    await vi.advanceTimersByTimeAsync(GENERATION_INCIDENT_RETRY_BASE_MS - 1);
    expect(fetch).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(1);
    expect(postedRuns(fetch)).toEqual([
      saved[0].runId,
      saved[0].runId,
      saved[1].runId,
    ]);
    expect(pendingRuns(storage)).toEqual([]);
  });

  it("doubles the wait after each failure and keeps the report for the next app load", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("network"));
    const { outbox, storage, saved } = outboxWith(fetch, 1);
    outbox.schedule();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    for (let retry = 1; retry <= GENERATION_INCIDENT_SESSION_RETRIES; retry++) {
      const wait = GENERATION_INCIDENT_RETRY_BASE_MS * 2 ** (retry - 1);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(fetch).toHaveBeenCalledTimes(retry);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetch).toHaveBeenCalledTimes(retry + 1);
    }
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetch).toHaveBeenCalledTimes(
      GENERATION_INCIDENT_SESSION_RETRIES + 1,
    );
    expect(pendingRuns(storage)).toEqual([saved[0].runId]);
  });

  it("leaves a rate-limited report for the next app load without retrying", async () => {
    const fetch = vi.fn().mockResolvedValue(status(429));
    const { outbox, storage, saved } = outboxWith(fetch, 2);
    outbox.schedule();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(pendingRuns(storage)).toEqual(saved.map(({ runId }) => runId));
  });

  it("sends a report added during the wait with the retry, not before it", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(status(503))
      .mockResolvedValue(status(202));
    const { outbox, storage, saved } = outboxWith(fetch, 1);
    outbox.schedule();
    await vi.advanceTimersByTimeAsync(0);
    const later = incident();
    outbox.add(later);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(GENERATION_INCIDENT_RETRY_BASE_MS);
    expect(postedRuns(fetch)).toEqual([
      saved[0].runId,
      saved[0].runId,
      later.runId,
    ]);
    expect(pendingRuns(storage)).toEqual([]);
  });

  it("stops a pending retry when a replacement outbox takes over", async () => {
    const fetch = vi.fn().mockResolvedValue(status(503));
    const { outbox } = outboxWith(fetch, 1);
    outbox.schedule();
    await vi.advanceTimersByTimeAsync(0);
    outbox.dispose();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
