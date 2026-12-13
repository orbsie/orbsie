import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  confirmedLiveConfig,
  creationCases,
  edits,
  liveConfig,
  maxRequests,
  openLiveLedger,
  requestMatchesCase,
} from "../scripts/lib/game-delight-live-budget.mjs";

it("requires direct OpenAI Astra low, 16k tokens and disabled reviews/continuations", () => {
  expect(confirmedLiveConfig(liveConfig)).toBe(true);
  for (const key of Object.keys(liveConfig))
    expect(confirmedLiveConfig({ ...liveConfig, [key]: null })).toBe(false);
  expect(creationCases.map(({ kind }) => kind)).toEqual([
    "game",
    "game",
    "game",
    "game",
    "model",
    "world",
  ]);
  expect(creationCases.at(-1).prompt).toBe(
    "build the littler prince world, with him turning on and off the lights. make it very detailed.",
  );
});

it("admits only planned sponsored requests on the bound project and selection", () => {
  const planned = creationCases[0];
  const project = { id: "world-a", revision: 0, entities: [] };
  const creation = {
    provider: "free",
    model: "",
    key: "",
    prompt: planned.prompt,
    authoringReview: false,
    project,
  };
  expect(requestMatchesCase(creation, planned)).toBe(true);
  for (const badFields of [
    { provider: "openai" },
    { key: "dummy-key" },
    { model: "other" },
    { prompt: "retry" },
    { authoringReview: true },
    { authoringResume: {} },
    { project: { ...project, revision: 1 } },
    { project: { ...project, entities: [{}] } },
  ]) {
    expect(requestMatchesCase({ ...creation, ...badFields }, planned)).toBe(
      false,
    );
  }

  const followUp = {
    ...creation,
    prompt: edits.appearance.prompt,
    project: { ...project, revision: 3, entities: [{ id: "lantern" }] },
    selected: "lantern",
  };
  const binding = { projectId: "world-a", selectedId: "lantern" };
  expect(requestMatchesCase(followUp, edits.appearance, binding)).toBe(true);
  expect(
    requestMatchesCase(followUp, edits.appearance, {
      ...binding,
      projectId: "wrong",
    }),
  ).toBe(false);
  expect(
    requestMatchesCase(followUp, edits.appearance, {
      ...binding,
      selectedId: "wrong",
    }),
  ).toBe(false);
  expect(requestMatchesCase(followUp, edits.appearance)).toBe(false);
});

it("persists each of the eight fixed reservations and refuses ledger replay", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orbsie-delight-budget-"));
  const path = join(directory, "ledger.jsonl");
  const ledger = await openLiveLedger(path);
  try {
    await expect(openLiveLedger(path)).rejects.toThrow("EEXIST");
    const cases = [...creationCases, ...Object.values(edits)];
    for (const planned of cases) {
      const reservation = await ledger.reserve(planned);
      const onDisk = (await readFile(path, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(onDisk.at(-1)).toEqual(reservation);
      await expect(ledger.reserve(planned)).rejects.toThrow(
        "reservation-denied",
      );
    }
    expect(cases).toHaveLength(maxRequests);
    expect(maxRequests).toBe(8);
    await expect(ledger.reserve({ id: "ninth" })).rejects.toThrow(
      "reservation-denied",
    );
  } finally {
    await ledger.close();
    await rm(directory, { recursive: true, force: true });
  }
});
