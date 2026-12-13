import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY,
  clearGenerationDiagnostics,
  beginClientGenerationDiagnostic,
  exportGenerationDiagnostics,
  readGenerationDiagnostics,
  recordStartupDiagnostic,
} from "../src/lib/generation-diagnostics-client";

import { orbSessionId } from "../src/lib/orb-session";
import { GENERATION_INCIDENT_OUTBOX_KEY } from "../src/lib/generation-incident-outbox";

const runId = "22222222-2222-4222-8222-222222222222";
const requestId = "11111111-1111-4111-8111-111111111111";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

beforeEach(() => {
  const storage = memoryStorage();
  vi.stubGlobal("window", { localStorage: storage });
  clearGenerationDiagnostics();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browser generation diagnostics", () => {
  it("exports only safe fields from a rejected scene command", () => {
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "free",
    });
    diagnostic.requestId(requestId);
    diagnostic.terminal({
      reason: "parser-failure",
      failureCode: "parser",
      sceneFailure: {
        code: "INVALID_SCENE_UPDATE",
        operation: 2,
        commandType: "set_geometry",
        issues: [{ code: "invalid_type", path: ["geometry", "private-field"] }],
      },
    });
    const exported = exportGenerationDiagnostics();
    expect(JSON.parse(exported).entries[0]).toMatchObject({
      requestId,
      terminal: {
        sceneFailure: {
          code: "INVALID_SCENE_UPDATE",
          operation: 2,
          commandType: "set_geometry",
          issues: [{ code: "invalid_type", path: ["geometry", "?"] }],
        },
      },
    });
    expect(exported).not.toContain("private-");
  });

  it("records only bounded applied-scene metadata and one terminal", () => {
    let clock = 100;
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "chatgpt",
      quality: "Balanced",
      reasoningEffort: "medium",
      serviceTier: "default",
      renderer: "software",
      now: () => clock,
      wallClock: () => 1_757_800_000_000,
      capabilities: { touch: true, coarsePointer: true, online: true },
      initialRevision: 4,
    });
    diagnostic.phase("provider-start");
    diagnostic.requestId(requestId);
    diagnostic.noteInputBytes(12);
    clock += 25;
    diagnostic.noteOutputBytes(18);
    diagnostic.noteCommand("set_geometry");
    diagnostic.noteCommand("set_label");
    diagnostic.commit(7);
    diagnostic.reviewCaptureFailed("timeout");
    diagnostic.reviewCaptureFailed("private capture error");
    clock += 30;
    diagnostic.terminal({ reason: "completed" });
    diagnostic.terminal({
      reason: "transport-error",
      failureCode: "transport",
    });

    const [entry] = readGenerationDiagnostics();
    expect(entry).toMatchObject({
      kind: "generation",
      runId,
      requestId,
      provider: "chatgpt",
      quality: "Balanced",
      reasoningEffort: "medium",
      serviceTier: "default",
      renderer: "software",
      inputBytes: 12,
      outputBytes: 18,
      commandCount: 2,
      commandCounts: { set_geometry: 1, set_label: 1 },
      initialRevision: 4,
      lastCommittedRevision: 7,
      reviewCaptureFailure: "timeout",
      terminal: { reason: "completed" },
    });
    expect(entry && "phases" in entry ? entry.phases : []).toEqual([
      { phase: "admission", elapsedMs: 0 },
      { phase: "provider-start", elapsedMs: 0 },
      { phase: "first-valid-command", elapsedMs: 25 },
      { phase: "commit", elapsedMs: 25 },
      { phase: "finalization", elapsedMs: 55 },
    ]);
    expect(JSON.stringify(entry)).not.toContain("private");
  });

  it("keeps interrupted runs explicitly incomplete and tolerates denied storage reads", () => {
    let getDenied = true;
    const storage = {
      getItem: () => {
        if (getDenied) throw Error("storage denied");
        return null;
      },
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("window", { localStorage: storage });
    clearGenerationDiagnostics();
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "free",
      initialRevision: 2,
    });
    expect(readGenerationDiagnostics()[0]).toMatchObject({
      kind: "generation",
      runId,
      inProgress: true,
    });
    getDenied = false;
    diagnostic.terminal({ reason: "client-abort", abortSource: "client" });
    const completed = readGenerationDiagnostics()[0];
    expect(
      completed && completed.kind === "generation"
        ? completed.terminal
        : undefined,
    ).toMatchObject({ reason: "client-abort" });
  });

  it("accepts completion-record failures as a terminal recovery cause", () => {
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "gateway",
    });
    diagnostic.requestId(requestId);
    diagnostic.terminal({
      reason: "completion-record-failure",
      failureCode: "host-unavailable",
    });
    expect(readGenerationDiagnostics()[0]).toMatchObject({
      runId,
      requestId,
      terminal: {
        reason: "completion-record-failure",
        failureCode: "host-unavailable",
      },
    });
  });

  it("projects persisted entries before exposing them", () => {
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "free",
      initialRevision: 0,
    });
    diagnostic.terminal({ reason: "completed" });
    const [entry] = readGenerationDiagnostics();
    clearGenerationDiagnostics();
    const terminal = entry?.kind === "generation" ? entry.terminal : undefined;
    const persisted = {
      schemaVersion: 1,
      entries: [
        {
          ...entry,
          model: "prompt-secret",
          terminal: { ...terminal, message: "private error" },
        },
      ],
    };
    // Use a new storage object to model a fresh document. A clear in the
    // current document must remain authoritative even when removeItem fails.
    const replacementStorage = memoryStorage();
    vi.stubGlobal("window", { localStorage: replacementStorage });
    replacementStorage.setItem(
      CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY,
      JSON.stringify(persisted),
    );
    const [projected] = readGenerationDiagnostics();
    expect(JSON.stringify(projected)).not.toContain("prompt-secret");
    expect(JSON.stringify(projected)).not.toContain("private error");
  });

  it("keeps a denied storage removal cleared in the current session", () => {
    const storage = memoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "free",
    });
    diagnostic.terminal({ reason: "completed" });
    const persistedBeforeClear = storage.getItem(
      CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY,
    );
    storage.removeItem = () => {
      throw Error("storage denied");
    };

    clearGenerationDiagnostics();

    expect(readGenerationDiagnostics()).toEqual([]);
    expect(storage.getItem(CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY)).toBe(
      persistedBeforeClear,
    );
  });

  it("ignores callbacks from a cleared or already terminal run", () => {
    const diagnostic = beginClientGenerationDiagnostic({
      runId,
      provider: "free",
    });
    diagnostic.terminal({ reason: "completed" });
    diagnostic.requestId(requestId);
    expect(readGenerationDiagnostics()[0]).toMatchObject({
      terminal: { reason: "completed" },
    });

    clearGenerationDiagnostics();
    diagnostic.requestId(requestId);
    diagnostic.phase("commit");
    diagnostic.commit(9);
    diagnostic.terminal({ reason: "transport-error" });
    expect(readGenerationDiagnostics()).toEqual([]);
  });

  it("calls browser crypto randomUUID with its receiver", () => {
    const browserCrypto = {
      randomUUID() {
        if (this !== browserCrypto) throw Error("Illegal invocation");
        return "33333333-3333-4333-8333-333333333333";
      },
    };
    vi.stubGlobal("crypto", browserCrypto);

    recordStartupDiagnostic({
      stage: "session",
      outcome: "transient",
      durationMs: 1,
    });

    expect(readGenerationDiagnostics()[0]).toMatchObject({
      kind: "startup",
      id: "33333333-3333-4333-8333-333333333333",
    });
  });

  it("includes a validated Next public build identifier when configured", () => {
    const previous = process.env.NEXT_PUBLIC_ORBSIE_BUILD_ID;
    delete (globalThis as { __ORBSIE_BUILD_ID__?: unknown })
      .__ORBSIE_BUILD_ID__;
    process.env.NEXT_PUBLIC_ORBSIE_BUILD_ID = "abc1234";
    try {
      recordStartupDiagnostic({
        stage: "configuration",
        outcome: "ready",
        durationMs: 1,
      });
      expect(readGenerationDiagnostics()[0]).toMatchObject({
        kind: "startup",
        buildId: "abc1234",
      });
    } finally {
      if (previous === undefined)
        delete process.env.NEXT_PUBLIC_ORBSIE_BUILD_ID;
      else process.env.NEXT_PUBLIC_ORBSIE_BUILD_ID = previous;
    }
  });

  it("records startup stages, persists a bounded document, and clears on reset", () => {
    for (let index = 0; index < 24; index++)
      recordStartupDiagnostic({
        stage: index % 2 ? "session" : "catalog",
        outcome: index % 3 ? "ready" : "transient",
        tier: "Budget",
        durationMs: index * 5,
      });

    const entries = readGenerationDiagnostics();
    expect(entries).toHaveLength(20);
    expect(entries.every((entry) => entry.kind === "startup")).toBe(true);
    expect(JSON.stringify(entries).includes("prompt-and-secret")).toBe(false);
    const stored = window.localStorage.getItem(
      CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY,
    );
    expect(stored).toBeTruthy();
    expect(new TextEncoder().encode(stored!).byteLength).toBeLessThanOrEqual(
      64 * 1024,
    );
    vi.stubGlobal("__ORBSIE_BUILD_ID__", "abc1234");
    const exported = exportGenerationDiagnostics();
    expect(new TextEncoder().encode(exported).byteLength).toBeLessThanOrEqual(
      64 * 1024,
    );
    expect(exported).toContain("cannot reconstruct a private scene");
    expect(JSON.parse(exported).buildId).toBe("abc1234");

    clearGenerationDiagnostics();
    expect(readGenerationDiagnostics()).toEqual([]);
    expect(
      window.localStorage.getItem(CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY),
    ).toBeNull();
  });
});

describe("automatic generation failure reports", () => {
  const projectId = "44444444-4444-4444-8444-444444444444";

  function browserWithFetch(storage = memoryStorage()) {
    const fetch = vi.fn(
      async (_url: string, _options: RequestInit) =>
        new Response(null, { status: 202 }),
    );
    vi.stubGlobal("window", { localStorage: storage, fetch });
    return { storage, fetch };
  }

  it("posts one content-free terminal report with a session and keeps the local download", async () => {
    const { fetch } = browserWithFetch();
    const diagnostic = beginClientGenerationDiagnostic({
      projectId,
      runId,
      provider: "openai",
    });
    diagnostic.requestId(requestId);
    diagnostic.noteInputBytes(155);
    diagnostic.noteOutputBytes(65);
    diagnostic.terminal({
      reason: "parser-failure",
      failureCode: "parser",
      sceneFailure: {
        code: "INVALID_SCENE_UPDATE",
        operation: 3,
        commandType: "set_geometry",
        issues: [{ code: "invalid_type", path: ["geometry", "private-label"] }],
        modelingFailure: {
          stage: "asset-bake",
          code: "mesh-workload",
          ...{ recipe: "private geometry" },
        },
      },
      ...{
        prompt: "private prompt",
        error: "private error",
        key: "private key",
      },
    });
    diagnostic.terminal({ reason: "transport-error" });
    readGenerationDiagnostics();
    readGenerationDiagnostics();

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("/api/generation-diagnostics");
    expect(options).toMatchObject({
      method: "POST",
      keepalive: true,
      referrerPolicy: "no-referrer",
    });
    const body = String(options.body);
    expect(JSON.parse(body)).toMatchObject({
      sessionId: orbSessionId(projectId),
      runId,
      requestId,
      inputBytes: 155,
      outputBytes: 65,
      terminal: {
        reason: "parser-failure",
        sceneFailure: {
          operation: 3,
          commandType: "set_geometry",
          issues: [{ code: "invalid_type", path: ["geometry", "?"] }],
          modelingFailure: { stage: "asset-bake", code: "mesh-workload" },
        },
      },
    });
    expect(body).not.toContain("private");
    expect(JSON.parse(exportGenerationDiagnostics()).entries).toHaveLength(1);
    await vi.waitFor(() =>
      expect(window.localStorage.getItem(GENERATION_INCIDENT_OUTBOX_KEY)).toBe(
        "[]",
      ),
    );
  });

  it("keeps failed delivery independent of generation and retries on the next app load", async () => {
    const { fetch, storage } = browserWithFetch();
    fetch.mockRejectedValueOnce(Error("network failure"));
    const diagnostic = beginClientGenerationDiagnostic({
      projectId,
      runId,
      provider: "openai",
    });
    expect(() =>
      diagnostic.terminal({ reason: "provider-error", failureCode: "timeout" }),
    ).not.toThrow();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(readGenerationDiagnostics()[0]).toMatchObject({
      terminal: { reason: "provider-error" },
    });
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(1);

    const resumed = browserWithFetch({ ...storage });
    readGenerationDiagnostics();
    await vi.waitFor(() => expect(resumed.fetch).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(storage.getItem(GENERATION_INCIDENT_OUTBOX_KEY)).toBe("[]"),
    );

    const reopened = browserWithFetch({ ...storage });
    readGenerationDiagnostics();
    await Promise.resolve();
    expect(reopened.fetch).not.toHaveBeenCalled();
  });

  it("migrates recent local failures without guessing their session from the current URL", async () => {
    const { fetch, storage } = browserWithFetch();
    const report = {
      schemaVersion: 1,
      kind: "generation",
      runId,
      requestId,
      provider: "free",
      renderer: "unknown",
      coarseCapabilities: { touch: false, coarsePointer: false, online: true },
      startedAt: new Date().toISOString(),
      phases: [],
      durationMs: 10,
      initialRevision: 0,
      inputBytes: 1,
      outputBytes: 2,
      commandCount: 0,
      commandCounts: {},
      buildId: "local-private-tag",
      prompt: "private local prompt",
      terminal: { reason: "stream-error", message: "private stream error" },
    };
    storage.setItem(
      CLIENT_GENERATION_DIAGNOSTIC_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        entries: [report],
      }),
    );
    Object.assign(window, {
      location: {
        href: `https://orbsie.test/?session=${orbSessionId(projectId)}`,
      },
    });

    expect(readGenerationDiagnostics()).toHaveLength(1);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const body = String(fetch.mock.calls[0][1].body);
    expect(JSON.parse(body)).toMatchObject({ runId, requestId });
    expect(JSON.parse(body)).not.toHaveProperty("sessionId");
    expect(body).not.toContain("private");
  });

  it("does not upload successful, stopped, or superseded runs", async () => {
    const { fetch } = browserWithFetch();
    for (const reason of ["completed", "client-abort", "stale-run"] as const) {
      beginClientGenerationDiagnostic({
        runId: crypto.randomUUID(),
        provider: "openai",
      }).terminal({ reason });
    }
    expect(readGenerationDiagnostics()).toHaveLength(3);
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
  });
});
