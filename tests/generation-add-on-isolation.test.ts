import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEVEL_LAYOUT_LIMITS } from "../src/lib/level-layout";
import { OPENAI_DEFAULT_MODEL } from "../src/lib/openai-model-catalog";
import { blankProject } from "../src/lib/protocol";
import {
  ADD_ON_REPAIR_COMMIT_RESERVE_MS,
  generateCommands,
  MIN_CONTINUATION_WINDOW_MS,
} from "../src/lib/server/generation";

const tower = {
  id: "tower",
  label: "Tower",
  position: [0, 1, 0],
  scale: [1, 1, 1],
  color: "#ba936a",
  stage: "seed",
};
const reserve = { type: "reserve_entity", entity: tower };
const finishTower = {
  type: "set_geometry",
  id: "tower",
  geometry: { kind: "platform", detail: "refined" },
};
const commit = { type: "commit_revision", message: "Ready." };
const verifiedCommit = {
  type: "commit_revision",
  message: "Your beacon game is ready.",
  verification: {
    version: 1,
    cases: [
      {
        id: "reach",
        segments: [{ frames: 60, held: ["up"] }],
        checks: [{ type: "outcome", outcome: "won" }],
      },
    ],
  },
};
const winAt = (entityId: string) => ({
  type: "set_game",
  game: {
    variables: [],
    rules: [
      {
        id: "reach-goal",
        trigger: { type: "collision", entityId },
        conditions: [],
        actions: [{ type: "win" }],
      },
    ],
  },
});
const ghostRules = winAt("beacon");
// A climb above the single-flight limit: the server rejects the layout.
const steepYard = {
  type: "build_level_layout",
  id: "yard",
  label: "Yard",
  zones: [
    { id: "a", label: "A", center: [0, 0], elevation: 0, size: [4, 4] },
    {
      id: "b",
      label: "B",
      center: [6, 0],
      elevation: LEVEL_LAYOUT_LIMITS.maxElevationDelta + 1,
      size: [4, 4],
      endpoints: [{ id: "goal", role: "goal", offset: [0, 0] }],
    },
  ],
  connectors: [
    {
      id: "st",
      from: { zoneId: "a", edge: "east" },
      to: { zoneId: "b", edge: "west" },
      kind: "stairs",
      traversal: "walk",
    },
  ],
};
const yardLamp = {
  type: "reserve_entity",
  entity: {
    id: "yard-lamp",
    label: "Lamp",
    position: [0, 1, 0],
    scale: [1, 1, 1],
    color: "#ffcc66",
    stage: "seed",
    parentId: "yard--z-a",
  },
};

function chatRound(commands: unknown[]) {
  return new Response(
    `data: ${JSON.stringify({
      choices: [
        {
          delta: { content: JSON.stringify({ commands }) },
          finish_reason: "stop",
        },
      ],
    })}\n\ndata: [DONE]\n\n`,
  );
}
function parse(text: string) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
async function records(stream: ReadableStream<Uint8Array>) {
  return parse(await new Response(stream).text());
}
const rejected = (record: Record<string, unknown>) =>
  record.type === "scene_command_rejected";
const summary = (output: Record<string, unknown>[]) =>
  output.find(({ type }) => type === "scene_command_skips");

beforeEach(() => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "");
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "0");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function generate(
  extra: Partial<Parameters<typeof generateCommands>[0]> = {},
  project = blankProject(),
  selected?: string,
) {
  return generateCommands({
    provider: "openai",
    model: OPENAI_DEFAULT_MODEL,
    key: "sk-synthetic-test-key-0000",
    prompt: "Add a beacon goal",
    project,
    selected,
    signal: new AbortController().signal,
    keepaliveIntervalMs: 0,
    outputFormat: "json-object",
    streamFeatures: { rejectedRecords: true, pauseReasons: true },
    ...extra,
  });
}
function upstream(...rounds: Response[]) {
  const fetcher = vi.fn<typeof fetch>();
  for (const round of rounds) fetcher.mockResolvedValueOnce(round);
  fetcher.mockRejectedValue(Error("unexpected extra call"));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("add-on dependencies", () => {
  it("skips a command that names a scene node a skipped layout would have created", async () => {
    const fetcher = upstream(
      chatRound([reserve, finishTower, steepYard, yardLamp, commit]),
    );

    const output = await records(await generate());

    expect(fetcher).toHaveBeenCalledOnce();
    expect(output).toEqual([
      reserve,
      finishTower,
      expect.objectContaining({
        type: "scene_command_rejected",
        operation: 3,
        commandType: "build_level_layout",
        failure: "rejected",
      }),
      expect.objectContaining({
        type: "scene_command_rejected",
        operation: 4,
        commandType: "reserve_entity",
        failure: "dependency-rejected",
        dependsOn: "build_level_layout",
      }),
      {
        type: "scene_command_skips",
        version: 1,
        unresolved: [
          { commandType: "build_level_layout" },
          { commandType: "reserve_entity", dependsOn: "build_level_layout" },
        ],
      },
      commit,
    ]);
  });

  it("never treats an unrelated core failure as a set_game dependency (P3)", async () => {
    const beacon = {
      type: "reserve_entity",
      entity: { ...tower, id: "beacon", label: "Beacon" },
    };
    const badGeometry = {
      type: "set_geometry",
      id: "beacon",
      geometry: { kind: "not-a-kind" },
    };
    upstream(
      chatRound([
        reserve,
        finishTower,
        ghostRules,
        beacon,
        badGeometry,
        commit,
      ]),
    );

    const output = await records(await generate());

    expect(output.filter(rejected)).toEqual([
      expect.objectContaining({ commandType: "set_game", failure: "rejected" }),
    ]);
    expect(output.some(({ type }) => type === "commit_revision")).toBe(false);
    expect(output.at(-1)).toMatchObject({
      failure: "parser-failure",
      diagnostic: { commandType: "set_geometry" },
    });
  });

  it("never skips a malformed command on a skipped layout's node", async () => {
    const badFloor = {
      type: "set_geometry",
      id: "yard--z-a--floor",
      geometry: { kind: "not-a-kind" },
    };
    upstream(chatRound([reserve, finishTower, steepYard, badFloor, commit]));

    const output = await records(await generate());

    expect(output.filter(rejected)).toEqual([
      expect.objectContaining({ commandType: "build_level_layout" }),
    ]);
    expect(output.at(-1)).toMatchObject({
      failure: "parser-failure",
      diagnostic: { commandType: "set_geometry" },
    });
  });

  it("never skips a failing core command on its own", async () => {
    const moveGhost = {
      type: "set_transform",
      id: "ghost",
      position: [0, 2, 0],
    };
    upstream(chatRound([reserve, moveGhost, commit]));

    const output = await records(await generate());

    expect(output[0]).toEqual(reserve);
    expect(output.at(-1)).toMatchObject({
      failure: "parser-failure",
      diagnostic: { commandType: "set_transform" },
    });
  });

  it("keeps a selected-object edit atomic", async () => {
    upstream(
      chatRound([
        { type: "set_material", id: "tower", color: "#336699" },
        ghostRules,
        commit,
      ]),
    );
    const project = {
      ...blankProject(),
      entities: [
        {
          ...tower,
          stage: "ready",
          geometry: { kind: "platform", detail: "refined" },
        },
      ],
    } as ReturnType<typeof blankProject>;

    const output = await records(await generate({}, project, "tower"));

    expect(output.some(rejected)).toBe(false);
    expect(output.some(({ type }) => type === "commit_revision")).toBe(false);
    expect(output.at(-1)).toHaveProperty("error");
  });

  it("reports game rules skipped as a layout dependency without verifying them", async () => {
    const claim = vi.fn(async () => false as const);
    upstream(
      chatRound([
        reserve,
        finishTower,
        steepYard,
        winAt("yard--z-b--ep-goal"),
        verifiedCommit,
      ]),
    );

    const output = await records(
      await generate({ claimGenerationContinuation: claim }),
    );

    expect(output.filter(rejected)).toEqual([
      expect.objectContaining({ commandType: "build_level_layout" }),
      expect.objectContaining({
        commandType: "set_game",
        failure: "dependency-rejected",
        dependsOn: "build_level_layout",
      }),
    ]);
    // The model's "ready" message and its check would describe rules that
    // were never applied.
    expect(output.at(-1)).toEqual({
      type: "commit_revision",
      message: "Here’s the world so far.",
    });
  });
});

describe("skip resolution", () => {
  it("resolves a skipped compound game add-on when a later set_game applies", async () => {
    const badSystem = { type: "build_game_system", recipe: { bogus: true } };
    upstream(
      chatRound([
        reserve,
        finishTower,
        badSystem,
        winAt("tower"),
        verifiedCommit,
      ]),
    );

    const output = await records(await generate());

    expect(output.filter(rejected)).toEqual([
      expect.objectContaining({ commandType: "build_game_system" }),
    ]);
    expect(summary(output)).toEqual({
      type: "scene_command_skips",
      version: 1,
      unresolved: [],
    });
    // The game was applied, so its proposed check and message stand.
    expect(output.at(-1)).toEqual(verifiedCommit);
  });

  it("keeps a skipped setter unresolved when a later setter targets another node", async () => {
    const ghostLabel = { type: "set_label", id: "ghost", label: "Ghost" };
    const towerLabel = { type: "set_label", id: "tower", label: "Lookout" };
    upstream(chatRound([reserve, finishTower, ghostLabel, towerLabel, commit]));

    const output = await records(await generate());

    expect(summary(output)).toEqual({
      type: "scene_command_skips",
      version: 1,
      unresolved: [{ commandType: "set_label" }],
    });
    expect(output.at(-1)).toEqual(commit);
  });
});

describe("held-commit add-on repair", () => {
  it("repairs skipped game rules once and reports nothing missing", async () => {
    const claim = vi.fn(async () => true);
    const fetcher = upstream(
      chatRound([reserve, finishTower, ghostRules, verifiedCommit]),
      chatRound([winAt("tower"), verifiedCommit]),
    );

    const output = await records(
      await generate({ claimGenerationContinuation: claim }),
    );

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenCalledOnce();
    expect(output.slice(-3)).toEqual([
      winAt("tower"),
      { type: "scene_command_skips", version: 1, unresolved: [] },
      verifiedCommit,
    ]);
  });

  it("commits a cosmetic skip without a paid repair round (P4)", async () => {
    const claim = vi.fn(async () => true);
    const ghostLabel = { type: "set_label", id: "ghost", label: "Ghost" };
    const fetcher = upstream(
      chatRound([reserve, finishTower, ghostLabel, commit]),
    );

    const output = await records(
      await generate({ claimGenerationContinuation: claim }),
    );

    expect(fetcher).toHaveBeenCalledOnce();
    expect(claim).not.toHaveBeenCalled();
    expect(summary(output)).toMatchObject({
      unresolved: [{ commandType: "set_label" }],
    });
    expect(output.at(-1)).toEqual(commit);
  });

  it("does not start the add-on repair without room for the held commit", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const claim = vi.fn(async () => true);
    const fetcher = upstream(
      chatRound([reserve, finishTower, ghostRules, verifiedCommit]),
    );

    const output = await records(
      await generate({
        claimGenerationContinuation: claim,
        // Enough for an ordinary round, not for one plus the commit reserve.
        deadlineAt: Date.now() + MIN_CONTINUATION_WINDOW_MS + 1_000,
      }),
    );

    expect(fetcher).toHaveBeenCalledOnce();
    expect(claim).not.toHaveBeenCalled();
    expect(output.at(-1)).toMatchObject({ type: "commit_revision" });
  });

  it("closes the repair before the request deadline and keeps the held commit (P2)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const window = MIN_CONTINUATION_WINDOW_MS + ADD_ON_REPAIR_COMMIT_RESERVE_MS;
    const deadlineAt = Date.now() + window + 5_000;
    const request = new AbortController();
    // The hosting request aborts at its deadline, as the route's timeout does.
    setTimeout(
      () => request.abort(new DOMException("deadline", "TimeoutError")),
      deadlineAt - Date.now(),
    );
    const claim = vi.fn(async () => true);
    const fetcher = upstream(
      chatRound([reserve, finishTower, ghostRules, verifiedCommit]),
      // The repair round connects, then never finishes.
      new Response(new ReadableStream<Uint8Array>({ start() {} })),
    );

    const stream = await generate({
      signal: request.signal,
      claimGenerationContinuation: claim,
      deadlineAt,
    });
    const text = new Response(stream).text();
    for (let step = 0; step < 50 && fetcher.mock.calls.length < 2; step++)
      await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
    // Just before the reserve, the repair is still running.
    await vi.advanceTimersByTimeAsync(
      deadlineAt - Date.now() - ADD_ON_REPAIR_COMMIT_RESERVE_MS - 1,
    );
    expect(request.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const output = parse(await text);

    expect(request.signal.aborted).toBe(false);
    expect(claim).toHaveBeenCalledOnce();
    expect(output.some((record) => "error" in record)).toBe(false);
    expect(output.slice(-2)).toEqual([
      {
        type: "scene_command_skips",
        version: 1,
        unresolved: [{ commandType: "set_game" }],
      },
      { type: "commit_revision", message: "Here’s the world so far." },
    ]);
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining("generation-add-on-repair-window-closed"),
    );
  });
});
