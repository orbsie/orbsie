import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  PROMPT_GOLDEN_PATH,
  promptIdentityDigests,
} from "./fixtures/detail-generators/identity";
import {
  REPLAY_GOLDEN_PATH,
  replayCases,
  runReplay,
  type ReplayResult,
} from "./fixtures/detail-generators/replay-harness";

const writeGoldens = process.env.DETAIL_GOLDEN_WRITE === "1";

vi.mock("idb-keyval", () => ({
  get: async () => undefined,
  set: async () => undefined,
  del: async () => undefined,
  update: async () => undefined,
}));

describe("flag-off identity with the base", () => {
  it("keeps every system prompt and advertised schema byte-identical", () => {
    const digests = promptIdentityDigests();
    if (writeGoldens)
      writeFileSync(
        PROMPT_GOLDEN_PATH,
        JSON.stringify(digests, null, 1) + "\n",
      );
    const golden = JSON.parse(readFileSync(PROMPT_GOLDEN_PATH, "utf8"));
    // Stored shapes widen to carry generator provenance and recipe shading;
    // none of them is sent to a model (commandJSONSchema is exported only).
    const widened = new Set([
      "canonical-command-schema",
      "command-json-schema",
      "project-schema",
    ]);
    const changed = Object.keys(golden).filter(
      (name) =>
        !widened.has(name) &&
        JSON.stringify(golden[name]) !== JSON.stringify(digests[name]),
    );
    expect(changed).toEqual([]);
    expect(Object.keys(digests).sort()).toEqual(Object.keys(golden).sort());
  });

  it("replays recorded streams to byte-identical scene records and requests", async () => {
    const results: Record<string, ReplayResult> = {};
    for (const replay of replayCases)
      results[replay.name] = await runReplay(replay);
    if (writeGoldens)
      writeFileSync(
        REPLAY_GOLDEN_PATH,
        JSON.stringify(results, null, 1) + "\n",
      );
    const golden = JSON.parse(readFileSync(REPLAY_GOLDEN_PATH, "utf8"));
    for (const replay of replayCases) {
      const expected = golden[replay.name] as ReplayResult;
      const actual = results[replay.name];
      expect(actual.records, replay.name).toBe(expected.records);
      expect(actual.requests, replay.name).toEqual(expected.requests);
    }
  }, 120_000);
});

describe("GLB byte identity with the base", () => {
  it("bakes every corpus recipe without shading to identical bytes", async () => {
    const { GLB_GOLDEN_PATH, glbCorpusDigests } =
      await import("./fixtures/detail-generators/glb-corpus");
    const digests = await glbCorpusDigests();
    if (writeGoldens)
      writeFileSync(GLB_GOLDEN_PATH, JSON.stringify(digests, null, 1) + "\n");
    const golden = JSON.parse(readFileSync(GLB_GOLDEN_PATH, "utf8"));
    expect(Object.keys(digests).length).toBeGreaterThan(40);
    expect(digests).toEqual(golden);
  }, 300_000);
});
