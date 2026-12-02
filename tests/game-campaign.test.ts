import { describe, expect, it, vi } from "vitest";
import {
  advanceGameCampaignRun,
  createGameCampaignRun,
  gameCampaignManifestSchema,
  getGameCampaignLevelSeed,
  restartGameCampaignLevel,
  restoreGameCampaignRun,
  resumeGameCampaignRun,
  snapshotGameCampaignRun,
  type GameCampaignRun,
} from "../src/lib/game-campaign";
import {
  createGameProgramState,
  gameProgramSchema,
  stepGameProgram,
  type GameProgramState,
} from "../src/lib/game-program";

const manifest = gameCampaignManifestSchema.parse({
  version: 1,
  startLevelId: "harbor",
  levels: [
    { id: "harbor", label: "Harbor" },
    { id: "tower", label: "Tower" },
  ],
  transitions: [{ id: "ferry", fromLevelId: "harbor", toLevelId: "tower" }],
  finishLevelIds: ["tower"],
  carry: { score: true, moduleIds: ["pack", "health", "route", "spawns"] },
});

const harbor = gameProgramSchema.parse({
  modules: [
    {
      type: "inventory",
      id: "pack",
      version: 1,
      items: [
        { id: "key", initial: 0, capacity: 3 },
        { id: "dockPass", initial: 1, capacity: 1 },
      ],
    },
    { type: "health", id: "health", version: 1, initial: 5, max: 5 },
    {
      type: "phases",
      id: "route",
      version: 1,
      phases: ["paused", "open"],
      initial: "paused",
    },
    {
      type: "checkpoints",
      id: "spawns",
      version: 1,
      checkpoints: [{ id: "dock", spawn: [1, 1, 0] }],
    },
    { type: "health", id: "local", version: 1, initial: 9, max: 9 },
  ],
  rules: [
    {
      id: "collectKey",
      trigger: { type: "collect", entityId: "key" },
      actions: [
        {
          type: "inventory_change",
          moduleId: "pack",
          itemId: "key",
          amount: 2,
        },
        { type: "damage", moduleId: "health", amount: 1 },
        { type: "set_phase", moduleId: "route", phaseId: "open" },
        { type: "set_checkpoint", moduleId: "spawns", checkpointId: "dock" },
        { type: "add_score", amount: 10 },
      ],
    },
    {
      id: "boardFerry",
      trigger: { type: "click", entityId: "ferry" },
      conditions: [
        {
          operand: { type: "inventory", moduleId: "pack", itemId: "key" },
          comparison: "gte",
          value: 1,
        },
      ],
      actions: [{ type: "win" }],
    },
  ],
});

const tower = gameProgramSchema.parse({
  modules: [
    {
      type: "inventory",
      id: "pack",
      version: 1,
      items: [
        { id: "key", initial: 0, capacity: 1 },
        { id: "coin", initial: 1, capacity: 2 },
      ],
    },
    { type: "health", id: "health", version: 1, initial: 2, max: 3 },
    {
      type: "phases",
      id: "route",
      version: 1,
      phases: ["closed", "open"],
      initial: "closed",
    },
    {
      type: "checkpoints",
      id: "spawns",
      version: 1,
      checkpoints: [{ id: "door", spawn: [3, 1, 0] }],
      initial: "door",
    },
    { type: "health", id: "local", version: 1, initial: 7, max: 20 },
  ],
  rules: [
    {
      id: "unlock",
      trigger: { type: "click", entityId: "door" },
      conditions: [
        {
          operand: { type: "inventory", moduleId: "pack", itemId: "key" },
          comparison: "eq",
          value: 1,
        },
      ],
      actions: [
        {
          type: "inventory_change",
          moduleId: "pack",
          itemId: "key",
          amount: -1,
        },
        { type: "add_score", amount: 3 },
        { type: "win" },
      ],
    },
  ],
});

function report(run: GameCampaignRun, result: GameProgramState) {
  const { levelId, runId, attempt } = run;
  return { levelId, runId, attempt, result };
}

function winHarbor() {
  const collected = stepGameProgram(harbor, createGameProgramState(harbor), {
    type: "collect",
    entityId: "key",
  });
  return stepGameProgram(harbor, collected, {
    type: "click",
    entityId: "ferry",
  });
}

function serialized(run: GameCampaignRun): unknown {
  return JSON.parse(JSON.stringify(snapshotGameCampaignRun(run)));
}

describe("campaign manifests", () => {
  it("accepts an ordered route independent of level and transition array order", () => {
    expect(
      gameCampaignManifestSchema.parse({
        ...manifest,
        levels: [...manifest.levels].reverse(),
      }).startLevelId,
    ).toBe("harbor");
  });

  it.each([
    { extra: "field" },
    { version: 2 },
    { startLevelId: "missing" },
    { levels: manifest.levels.slice(0, 1) },
    {
      levels: Array.from({ length: 7 }, (_, index) => ({
        id: `L${index}`,
        label: `Level ${index}`,
      })),
    },
    { levels: [manifest.levels[0], ...manifest.levels] },
    { levels: [...manifest.levels, { id: "side", label: "Side" }] },
    { finishLevelIds: [] },
    { finishLevelIds: ["tower", "tower"] },
    { finishLevelIds: ["missing"] },
    { finishLevelIds: ["harbor"] },
    { carry: { score: true, moduleIds: ["pack", "pack"] } },
    {
      transitions: [
        { id: "ferry", fromLevelId: "harbor", toLevelId: "missing" },
      ],
    },
    {
      transitions: [
        { id: "ferry", fromLevelId: "missing", toLevelId: "tower" },
      ],
    },
    {
      transitions: [
        ...manifest.transitions,
        { id: "ferry", fromLevelId: "tower", toLevelId: "harbor" },
      ],
    },
    {
      transitions: [
        ...manifest.transitions,
        { id: "other", fromLevelId: "harbor", toLevelId: "tower" },
      ],
    },
    {
      transitions: [{ id: "loop", fromLevelId: "harbor", toLevelId: "harbor" }],
    },
  ])("rejects invalid route data %#", (change) => {
    expect(
      gameCampaignManifestSchema.safeParse({ ...manifest, ...change }).success,
    ).toBe(false);
  });
});

describe("campaign run", () => {
  it("wins both levels, restores intermission and level entry, and carries the actual cumulative score", () => {
    const start = createGameCampaignRun(manifest, "voyage-1");
    const harborResult = winHarbor();
    expect(harborResult.status).toBe("won");
    const harborReceipt = report(start, harborResult);
    const intermission = advanceGameCampaignRun(manifest, start, harborReceipt);
    expect(intermission).toMatchObject({
      status: "intermission",
      levelId: "harbor",
      pendingLevelId: "tower",
      transitionId: "ferry",
      score: 10,
      modules: {
        pack: { type: "inventory", items: { key: 2, dockPass: 1 } },
        health: { type: "health", value: 4 },
        route: { type: "phases", active: "open" },
      },
    });
    expect(Object.keys(intermission.modules)).toEqual([
      "pack",
      "health",
      "route",
    ]);
    expect(
      getGameCampaignLevelSeed(manifest, intermission, tower.modules),
    ).toBeUndefined();

    const restored = restoreGameCampaignRun(
      manifest,
      serialized(intermission),
    )!;
    expect(restored).toEqual(intermission);
    expect(advanceGameCampaignRun(manifest, restored, harborReceipt)).toBe(
      restored,
    );
    const available = vi.fn((_: string) => false);
    expect(resumeGameCampaignRun(manifest, restored, available)).toBe(restored);
    available.mockReturnValue(true);
    const entered = resumeGameCampaignRun(manifest, restored, available);
    expect(entered).toMatchObject({
      levelId: "tower",
      status: "playing",
      score: 10,
    });
    expect(resumeGameCampaignRun(manifest, entered, available)).toBe(entered);
    expect(available.mock.calls).toEqual([["tower"], ["tower"]]);
    expect(entered).toEqual(
      advanceGameCampaignRun(manifest, start, harborReceipt, () => true),
    );

    const resumed = restoreGameCampaignRun(manifest, serialized(entered))!;
    expect(resumed).toEqual({ ...entered, attempt: entered.attempt + 1 });
    expect(advanceGameCampaignRun(manifest, resumed, harborReceipt)).toBe(
      resumed,
    );
    const seed = getGameCampaignLevelSeed(manifest, resumed, tower.modules);
    expect(seed).toEqual({
      score: 10,
      modules: {
        pack: { type: "inventory", items: { key: 1, coin: 1 } },
        health: { type: "health", value: 3 },
        route: { type: "phases", active: "open" },
        spawns: { type: "checkpoints", active: "door", respawns: {} },
        local: { type: "health", value: 7 },
      },
    });
    const door = { type: "click", entityId: "door" } as const;
    const initial = createGameProgramState(tower);
    expect(stepGameProgram(tower, initial, door).status).toBe("playing");
    const towerResult = stepGameProgram(tower, { ...initial, ...seed }, door);
    expect(towerResult.status).toBe("won");
    expect(
      advanceGameCampaignRun(manifest, resumed, report(entered, towerResult)),
    ).toBe(resumed);
    const completed = advanceGameCampaignRun(
      manifest,
      resumed,
      report(resumed, towerResult),
    );
    expect(completed).toMatchObject({
      status: "completed",
      levelId: "tower",
      score: 13,
      modules: { pack: { type: "inventory", items: { key: 0, coin: 1 } } },
    });
    expect(
      advanceGameCampaignRun(manifest, completed, report(resumed, towerResult)),
    ).toBe(completed);
    expect(restoreGameCampaignRun(manifest, serialized(completed))).toEqual(
      completed,
    );
  });

  it("rejects receipts for other runs, levels, attempts, and non-wins", () => {
    const start = createGameCampaignRun(manifest, "voyage-1");
    const restarted = restartGameCampaignLevel(start);
    const current = report(restarted, winHarbor());
    for (const receipt of [
      { ...current, runId: "voyage-2" },
      { ...current, levelId: "tower" },
      { ...current, attempt: start.attempt },
      { ...current, result: { ...current.result, status: "playing" as const } },
      { ...current, result: { ...current.result, status: "lost" as const } },
      { ...current, result: { ...current.result, score: Infinity } },
    ]) {
      expect(advanceGameCampaignRun(manifest, restarted, receipt)).toBe(
        restarted,
      );
    }
    expect(advanceGameCampaignRun(manifest, restarted, current).status).toBe(
      "intermission",
    );
  });

  it("starts each level at zero when score carry is disabled", () => {
    const noScoreCarry = {
      ...manifest,
      carry: { ...manifest.carry, score: false },
    };
    const start = createGameCampaignRun(noScoreCarry, "voyage-1");
    const intermission = advanceGameCampaignRun(
      noScoreCarry,
      start,
      report(start, winHarbor()),
    );
    expect(intermission.score).toBe(10);
    const next = resumeGameCampaignRun(noScoreCarry, intermission, () => true);
    expect(next.score).toBe(0);
    expect(
      getGameCampaignLevelSeed(noScoreCarry, next, tower.modules)?.modules
        ?.pack,
    ).toEqual({ type: "inventory", items: { key: 1, coin: 1 } });
  });

  it("validates saved shape and binds it to the same route and carry rules", () => {
    const start = createGameCampaignRun(manifest, "voyage-1");
    const waiting = advanceGameCampaignRun(
      manifest,
      start,
      report(start, winHarbor()),
    );
    expect(
      restoreGameCampaignRun(
        {
          ...manifest,
          levels: manifest.levels
            .map((level) => ({ ...level, label: `${level.label} revisited` }))
            .reverse(),
          carry: {
            ...manifest.carry,
            moduleIds: [...manifest.carry.moduleIds].reverse(),
          },
        },
        serialized(waiting),
      ),
    ).toEqual(waiting);
    expect(
      restoreGameCampaignRun(
        {
          ...manifest,
          transitions: [{ ...manifest.transitions[0], id: "train" }],
        },
        serialized(waiting),
      ),
    ).toBeUndefined();
    for (const change of [
      { version: 2 },
      { position: [1, 2, 3] },
      { pendingLevelId: "harbor" },
      { transitionId: "train" },
      { attempt: -1 },
      { score: NaN },
      { modules: { local: { type: "health", value: 1 } } },
      {
        modules: {
          spawns: { type: "checkpoints", active: "dock", respawns: {} },
        },
      },
      { modules: { pack: { type: "inventory", items: { key: -1 } } } },
      { modules: { route: { type: "phases", active: "open", extra: true } } },
    ]) {
      expect(
        restoreGameCampaignRun(manifest, { ...waiting, ...change }),
      ).toBeUndefined();
    }
    expect(
      restoreGameCampaignRun(manifest, { ...start, status: "completed" }),
    ).toBeUndefined();
    expect(
      restoreGameCampaignRun(manifest, { ...start, score: 100 }),
    ).toBeUndefined();
  });

  it("requires valid destination definitions and uses defaults for incompatible carry", () => {
    const start = createGameCampaignRun(manifest, "voyage-1");
    const next = advanceGameCampaignRun(
      manifest,
      start,
      report(start, winHarbor()),
      () => true,
    );
    const destination = gameProgramSchema.parse({
      modules: [
        {
          id: "health",
          version: 1,
          type: "phases",
          phases: ["ready"],
          initial: "ready",
        },
        {
          id: "route",
          version: 1,
          type: "phases",
          phases: ["closed"],
          initial: "closed",
        },
      ],
    }).modules!;
    expect(
      getGameCampaignLevelSeed(manifest, next, destination)?.modules,
    ).toEqual({
      health: { type: "phases", active: "ready" },
      route: { type: "phases", active: "closed" },
    });
    expect(() =>
      getGameCampaignLevelSeed(manifest, next, [
        ...destination,
        destination[0],
      ]),
    ).toThrow("Game module IDs must be unique.");
  });
});
