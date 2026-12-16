import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  browserBuild: vi.fn(),
  db: new Map<string, unknown>(),
}));

vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: vi.fn(),
  cancelCloudGenerationRun: vi.fn(),
}));
vi.mock("../src/lib/cloud-generated-models", () => ({
  uploadCloudGeneratedModels: vi.fn(),
  downloadCloudGeneratedModels: async () => true,
}));
vi.mock("../src/lib/browser-modeling-connection", () => ({
  buildBrowserModel: mocks.browserBuild,
}));
vi.mock("idb-keyval", () => ({
  clear: async () => mocks.db.clear(),
  get: async (key: string) => structuredClone(mocks.db.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    mocks.db.set(key, structuredClone(change(mocks.db.get(key))));
  },
}));

import { blankProject, commandSchema, type Command } from "../src/lib/protocol";
import { renderedProject } from "../src/lib/campaign-world";
import { fixtureEntities } from "../src/lib/fixtures";
import { selectableAuthoringActivityEntity, useOrb } from "../src/lib/store";
import {
  hasPendingAuthoringDraw,
  reportAuthoringDraw,
} from "../src/lib/authoring-progress";
import {
  clearGenerationDiagnostics,
  readGenerationDiagnostics,
} from "../src/lib/generation-diagnostics-client";

const connection = { provider: "free" as const, model: "", key: "" };
const browserMetadata = {
  version: 1,
  sha256: "a".repeat(64),
  bytes: 32,
  source: "browser-manifold" as const,
  kernelVersion: "3.3.2",
  bounds: { min: [0, 0, 0], max: [1, 1, 1] },
  createdAt: "2026-09-08T00:00:00.000Z",
};
const browserJob = {
  backend: "browser-manifold" as const,
  recipe: {
    version: 1 as const,
    revision: 0,
    output: "box" as const,
    nodes: [
      {
        id: "box",
        kind: "box" as const,
        size: [2, 2, 2] as [number, number, number],
      },
    ],
  },
};

const replayFixturePath =
  process.env.ORBSIE_GENERATION_DIAGNOSTIC_FIXTURE ??
  new URL(
    "../scripts/fixtures/generation-observability-fixtures.json",
    import.meta.url,
  ).pathname;
const replayFixtures = JSON.parse(
  readFileSync(replayFixturePath, "utf8"),
) as Array<{
  name: string;
  chunks?: string[];
  splitUtf8?: string;
  expected: string;
  readError?: boolean;
  stale?: boolean;
  abort?: string;
}>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function response(commands: Command[]) {
  return new Response(
    `${commands.map((command) => JSON.stringify(command)).join("\n")}\n`,
  );
}

function rawResponse(body: string) {
  return new Response(body, {
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

function responseForReplayFixture(fixture: (typeof replayFixtures)[number]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (fixture.readError) {
        controller.error(new Error("fixture reader failure"));
        return;
      }
      if (fixture.splitUtf8 !== undefined) {
        const bytes = encoder.encode(fixture.splitUtf8);
        const splitAt = bytes.findIndex((value) => value === 0xc3);
        controller.enqueue(bytes.slice(0, splitAt + 1));
        controller.enqueue(bytes.slice(splitAt + 1));
      } else {
        for (const chunk of fixture.chunks ?? [])
          controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

function commandsForLantern() {
  const reserve = commandSchema.parse({
    type: "reserve_entity",
    entity: {
      id: "lantern",
      label: "Lantern",
      position: [0, 0, 0],
      color: "#6ead60",
    },
  });
  const geometry = commandSchema.parse({
    type: "set_geometry",
    id: "lantern",
    geometry: {
      kind: "generated",
      detail: "refined",
      collision: "none",
      job: browserJob,
    },
  });
  const commit = commandSchema.parse({
    type: "commit_revision",
    message: "Done",
  });
  return [reserve, geometry, commit];
}

beforeEach(async () => {
  vi.useFakeTimers();
  clearGenerationDiagnostics();
  mocks.db.clear();
  mocks.browserBuild.mockReset();
  vi.stubGlobal("Worker", class {});
  await useOrb.getState().load({
    ...blankProject(),
    entities: [fixtureEntities()[0]],
  });
});

afterEach(() => {
  useOrb.getState().stop();
  clearGenerationDiagnostics();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function waitForPreparation() {
  for (let i = 0; i < 25; i++) {
    if (useOrb.getState().authoringActivity.at(-1)?.kind === "preparing")
      return;
    await vi.advanceTimersByTimeAsync(100);
  }
  throw new Error("The throttled preparation activity was not published.");
}

async function expireEditCaptureWithoutRenderer() {
  // The optional capture polls for a renderer until its 1.5-second deadline.
  await vi.advanceTimersByTimeAsync(1_500);
}

describe("store authoring activity", () => {
  it("ends the initial wait only after a complete, accepted planning note", async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller;
              },
            }),
          ),
      ),
    );
    const encoder = new TextEncoder();
    const run = useOrb.getState().run("Build a lantern", connection);
    await vi.advanceTimersByTimeAsync(0);
    const initial = useOrb.getState();
    expect(initial.initialAuthoringWait?.runId).toBe(
      initial.authoringActivity[0]?.runId,
    );

    stream.enqueue(encoder.encode('{"type":"authoring_note","version":1,'));
    await vi.advanceTimersByTimeAsync(0);
    expect(useOrb.getState().initialAuthoringWait).toBe(
      initial.initialAuthoringWait,
    );

    stream.enqueue(encoder.encode('"message":"<discard>"}\n'));
    await vi.advanceTimersByTimeAsync(0);
    expect(useOrb.getState().initialAuthoringWait).toBe(
      initial.initialAuthoringWait,
    );
    expect(useOrb.getState().authoringActivity).toEqual(
      initial.authoringActivity,
    );

    stream.enqueue(
      encoder.encode(
        '{"type":"authoring_note","version":1,"message":"A frame and a shade."}\n',
      ),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(useOrb.getState().initialAuthoringWait).toBeUndefined();
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "A frame and a shade.",
    );
    stream.close();
    await run;
  });

  it("clears the wait on project switch and keeps stale records out of the next run", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
    );
    const firstRun = useOrb.getState().run("Build a lantern", connection);
    await vi.advanceTimersByTimeAsync(0);
    const firstWait = useOrb.getState().initialAuthoringWait;
    expect(firstWait).toBeDefined();

    await useOrb.getState().load(blankProject());
    expect(useOrb.getState().initialAuthoringWait).toBeUndefined();
    const secondRun = useOrb
      .getState()
      .run("Build another lantern", connection);
    await vi.advanceTimersByTimeAsync(0);
    const secondWait = useOrb.getState().initialAuthoringWait;
    expect(secondWait?.runId).not.toBe(firstWait?.runId);

    first.resolve(response(commandsForLantern()));
    await firstRun;
    expect(useOrb.getState().initialAuthoringWait).toBe(secondWait);
    expect(useOrb.getState().authoringActivity.map(({ kind }) => kind)).toEqual(
      ["waiting"],
    );

    useOrb.getState().stop();
    expect(useOrb.getState().initialAuthoringWait).toBeUndefined();
    second.resolve(response(commandsForLantern()));
    await secondRun;
    expect(useOrb.getState().authoringActivity.at(-1)?.kind).toBe("cancelled");
  });

  it("streams a planning update during geometry work and applies parallel parts in order", async () => {
    const first = deferred<typeof browserMetadata>();
    const second = deferred<typeof browserMetadata>();
    mocks.browserBuild
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const [reserve, geometry, commit] = commandsForLantern();
    if (reserve.type !== "reserve_entity" || geometry.type !== "set_geometry")
      throw Error("Invalid fixture.");
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller;
              },
            }),
          ),
      ),
    );
    const add = (command: unknown) =>
      stream.enqueue(new TextEncoder().encode(JSON.stringify(command) + "\n"));
    const run = useOrb
      .getState()
      .run("Build a lantern and shade in one scene.", connection);
    await vi.advanceTimersByTimeAsync(0);
    add(reserve);
    add({
      ...reserve,
      entity: { ...reserve.entity, id: "shade", label: "Shade" },
    });
    add(geometry);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.browserBuild).toHaveBeenCalledTimes(1);
    const note = {
      type: "authoring_note",
      version: 1,
      message: "I’ll leave a gap between the frame and shade.",
    };
    add(note);
    add(note);
    add({ ...note, message: "<invalid>" });
    add({ ...note, message: "Select the lantern.", entityId: "lantern" });
    await vi.advanceTimersByTimeAsync(0);
    expect(
      useOrb
        .getState()
        .authoringActivity.filter(({ kind }) => kind === "planning"),
    ).toMatchObject([{ message: note.message }]);
    expect(
      useOrb
        .getState()
        .authoringActivity.find(({ kind }) => kind === "planning"),
    ).not.toHaveProperty("entityId");
    expect(
      useOrb.getState().project.messages.map(({ text }) => text),
    ).not.toContain(note.message);
    add({ ...geometry, id: "shade" });
    add(commit);
    stream.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.browserBuild).toHaveBeenCalledTimes(2);
    expect(
      mocks.browserBuild.mock.calls.map((call) => call[1].allowParallel),
    ).toEqual([true, true]);
    second.resolve({ ...browserMetadata, sha256: "b".repeat(64) });
    await vi.advanceTimersByTimeAsync(0);
    const part = (id: string) =>
      useOrb.getState().project.entities.find((entity) => entity.id === id);
    expect(part("lantern")?.stage).toBe("seed");
    expect(part("shade")?.stage).toBe("seed");
    first.resolve(browserMetadata);
    const saved = await run;
    expect(part("lantern")?.geometry).toMatchObject({
      model: { sha256: browserMetadata.sha256 },
    });
    expect(part("shade")?.geometry).toMatchObject({
      model: { sha256: "b".repeat(64) },
    });
    expect(saved?.revision).toBe(useOrb.getState().project.revision);
  });

  it.each([
    [
      "connected plan",
      "completed",
      "Game saved. The playtest reached the expected win and verified restart.",
    ],
    [
      "free commit",
      "completed",
      "Game saved. The playtest reached the expected win and verified restart.",
    ],
    [
      "unreachable objective",
      "failed",
      "Game scene saved. The playtest could not verify the objective and restart.",
    ],
    [
      "malformed proposal",
      "failed",
      "Game scene saved. Gameplay still needs verification.",
    ],
    [
      "missing rules",
      "failed",
      "Scene saved. This draft still needs gameplay rules.",
    ],
    [
      "static game board",
      "completed",
      "Generation complete. Changes are applied.",
    ],
  ])(
    "reports and saves the right completion for %s",
    async (scenario, kind, message) => {
      vi.useRealTimers();
      const playtest = {
        expected: "won",
        collect: ["gem"],
        segments: [{ frames: 60, held: ["right"] }],
      };
      const plan = {
        type: "authoring_plan",
        version: 1,
        intent: "game",
        requirements: [
          {
            id: "goal",
            kind: "gameplay",
            summary: "Collect the crystal",
            playtest,
          },
        ],
        steps: [
          {
            id: "objective",
            summary: "Set up the crystal goal",
            targets: ["gem"],
            dependsOn: [],
            requirements: ["goal"],
          },
        ],
      };
      const scene = [
        {
          type: "reserve_entity",
          entity: {
            id: "gem",
            label: "Crystal",
            position: [1.75, 0.5, -0.96],
            behavior: { type: "collect" },
          },
        },
        {
          type: "set_geometry",
          id: "gem",
          geometry: { kind: "crystal", detail: "refined" },
        },
        {
          type: "set_game",
          game: {
            spawn: [0, 0.42, 0],
            variables: [],
            rules: [
              {
                id: "goal",
                trigger: { type: "collect", entityId: "gem" },
                conditions: [],
                actions: [{ type: "win" }],
              },
            ],
          },
        },
      ];
      await useOrb.getState().load(blankProject());
      const connected = scenario === "connected plan";
      const proposal =
        scenario === "free commit"
          ? playtest
          : scenario === "unreachable objective"
            ? { ...playtest, segments: [{ frames: 60, held: ["left"] }] }
            : scenario === "malformed proposal"
              ? { ...playtest, segments: [{ frames: 181, held: ["right"] }] }
              : undefined;
      const stream = [
        ...(connected ? [plan] : []),
        ...(scenario === "missing rules" || scenario === "static game board"
          ? scene.slice(0, 2)
          : scene),
        {
          type: "commit_revision",
          message: "Crystal built.",
          playtest: proposal,
        },
      ];
      const fetcher = vi.fn(async () =>
        rawResponse(
          stream.map((event) => JSON.stringify(event) + "\n").join(""),
        ),
      );
      vi.stubGlobal("fetch", fetcher);
      const savedGeneration = await useOrb.getState().run(
        scenario === "static game board"
          ? "Build a game board with a crystal model"
          : "Build a crystal collecting game",
        connected
          ? {
              provider: "openrouter",
              model: "openai/gpt-6-luna",
              key: "synthetic-fixture",
              authoringPlan: true,
            }
          : connection,
      );
      const state = useOrb.getState();
      expect(savedGeneration).toEqual(
        kind === "completed"
          ? { projectId: state.project.id, revision: state.project.revision }
          : undefined,
      );
      expect(state.saved).toBe(true);
      expect(state.authoringActivity.at(-1)).toMatchObject({
        kind,
        revision: state.project.revision,
        message,
      });
      expect(state.project.messages.at(-1)?.text).toBe(
        scenario === "static game board" ? "Crystal built." : message,
      );
      expect(state.project.entities[0]?.id).toBe("gem");
      expect(state.error).toBe("");
      expect(state.won).toBe(false);
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("keeps the finished game conversation and history when reopening from the planet", async () => {
    const fetcher = vi.fn(async () =>
      response([
        {
          type: "set_game",
          game: {
            variables: [],
            rules: [
              {
                id: "finish",
                trigger: { type: "input", action: "jump" },
                conditions: [],
                actions: [{ type: "win" }],
              },
            ],
          },
        },
        { type: "commit_revision", message: "Game built." },
      ]),
    );
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Build a game where jumping wins", connection);
    const finished = useOrb.getState();
    const { project, history, future } = finished;
    expect(finished.saved).toBe(true);
    expect(history).toHaveLength(1);
    expect(project.messages.at(-1)?.text).toBe(
      "Game scene saved. Gameplay still needs verification.",
    );
    const checkpoint = { project, history, future };
    expect(mocks.db.get("orbsie-draft")).toMatchObject(checkpoint);

    finished.stop();
    finished.set({ phase: "landing", playing: false });
    expect(useOrb.getState().project).toEqual(project);
    await useOrb.getState().load(useOrb.getState().recovered!);

    expect(useOrb.getState()).toMatchObject({ ...checkpoint, saved: true });
    expect(mocks.db.get("orbsie-library")).toEqual({ [project.id]: project });
    expect(mocks.db.get("orbsie-history")).toEqual({
      [project.id]: checkpoint,
    });
    expect(mocks.db.get("orbsie-draft")).toMatchObject(checkpoint);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("announces visible formation only for the drawn entity revision and discards pending updates on Stop", async () => {
    mocks.browserBuild.mockResolvedValue(browserMetadata);
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller: ReadableStreamDefaultController<Uint8Array>) {
                stream = controller;
              },
            }),
          ),
      ),
    );
    const append = (command: Command) =>
      stream.enqueue(new TextEncoder().encode(`${JSON.stringify(command)}\n`));
    const activities = () =>
      useOrb.getState().authoringActivity.map(({ message }) => message);
    const getLantern = () =>
      useOrb
        .getState()
        .project.entities.find((entry) => entry.id === "lantern");
    const [reserve, geometry] = commandsForLantern();
    const run = useOrb.getState().run("Build a lantern", {
      ...connection,
      groundedAuthoringProgress: true,
    });
    await vi.advanceTimersByTimeAsync(0);
    append(reserve);
    await vi.advanceTimersByTimeAsync(2_000);
    const seed = getLantern()!;
    const projectId = useOrb.getState().project.id;
    expect(hasPendingAuthoringDraw(projectId, seed)).toBe(true);
    // Each update reads as a plain summary linked to its object.
    expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
      message: "Planting a lantern…",
      entityId: seed.id,
      projectId,
      revision: useOrb.getState().project.revision,
    });
    const afterSeed = activities().length;
    reportAuthoringDraw(projectId, { ...seed }, "seed");
    await vi.advanceTimersByTimeAsync(2_000);
    // A draw of a copy is not the lantern's: nothing is announced.
    expect(activities()).toHaveLength(afterSeed);
    reportAuthoringDraw(projectId, seed, "seed");
    await vi.advanceTimersByTimeAsync(0);
    expect(activities()).toHaveLength(afterSeed + 1);
    expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
      message: "Planting a lantern…",
      entityId: seed.id,
    });

    append(geometry);
    await vi.advanceTimersByTimeAsync(2_000);
    const next = getLantern()!;
    expect(hasPendingAuthoringDraw(projectId, seed)).toBe(false);
    expect(hasPendingAuthoringDraw(projectId, next)).toBe(true);
    expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
      message: "Shaping a lantern…",
      entityId: next.id,
    });
    const afterGeometry = activities().length;
    reportAuthoringDraw(projectId, next, "forming");
    reportAuthoringDraw(projectId, next, "forming");
    await vi.advanceTimersByTimeAsync(2_000);
    // The two draws of one revision are one update.
    expect(activities()).toHaveLength(afterGeometry + 1);
    expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
      message: "Shaping a lantern…",
      entityId: next.id,
    });

    reportAuthoringDraw(projectId, next, "ready");
    await vi.advanceTimersByTimeAsync(0);
    useOrb.getState().stop();
    stream.close();
    await run;
    await vi.advanceTimersByTimeAsync(4_000);
    // Stop keeps the finished lantern and folds the run's progress lines into
    // its final message; the pending ready draw is never published.
    expect(activities().at(-1)).toBe("Stopped. Kept 1 finished object.");
    expect(activities()).not.toContain("Shaping a lantern…");
  });

  it("guards queued entity actions through duplicate labels, removal and ID reuse", async () => {
    mocks.browserBuild.mockResolvedValue(browserMetadata);
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller;
              },
            }),
          ),
      ),
    );
    const append = (command: unknown) =>
      stream.enqueue(new TextEncoder().encode(`${JSON.stringify(command)}\n`));
    const [reserve, geometry, commit] = commandsForLantern();
    if (reserve.type !== "reserve_entity") throw Error("Invalid fixture.");
    const run = useOrb.getState().run("Build two lanterns", {
      ...connection,
      groundedAuthoringProgress: true,
    });
    await vi.advanceTimersByTimeAsync(0);

    append(reserve);
    await vi.advanceTimersByTimeAsync(0);
    expect(useOrb.getState().initialAuthoringWait).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(useOrb.getState().authoringActivity.map(({ kind }) => kind)).toEqual(
      ["waiting"],
    );
    await vi.advanceTimersByTimeAsync(1);
    const first = useOrb.getState().authoringActivity.at(-1)!;

    append({ ...reserve, entity: { ...reserve.entity, id: "other-lantern" } });
    await vi.advanceTimersByTimeAsync(2_000);
    const state = useOrb.getState();
    const second = state.authoringActivity.at(-1)!;
    // Two objects with one label read as two lanterns; links tell them apart.
    expect(first.message).toBe("Planting a lantern…");
    expect(second.message).toBe("Planting a second lantern…");
    expect(selectableAuthoringActivityEntity(first, state)?.id).toBe("lantern");
    expect(selectableAuthoringActivityEntity(second, state)?.id).toBe(
      "other-lantern",
    );
    expect(
      selectableAuthoringActivityEntity(second, { ...state, playing: true }),
    ).toBeUndefined();
    expect(
      selectableAuthoringActivityEntity(second, {
        ...state,
        phase: "descending",
      }),
    ).toBeUndefined();
    expect(
      selectableAuthoringActivityEntity(second, { ...state, readOnly: true }),
    ).toBeUndefined();
    expect(
      selectableAuthoringActivityEntity(second, {
        ...state,
        authoringActivity: [],
      }),
    ).toBeUndefined();

    useOrb.getState().set({ selected: first.entityId });
    append(geometry);
    await vi.advanceTimersByTimeAsync(0);
    expect(
      useOrb.getState().project.entities.find(({ id }) => id === "lantern")
        ?.stage,
    ).toBe("ready");
    expect(useOrb.getState().selected).toBe("lantern");
    expect(
      selectableAuthoringActivityEntity(first, useOrb.getState())?.stage,
    ).toBe("ready");
    append({ type: "remove_entity", id: "lantern" });
    await vi.advanceTimersByTimeAsync(2_000);
    const removed = useOrb.getState();
    expect(removed.project.entities.map(({ id }) => id)).not.toContain(
      "lantern",
    );
    expect(removed.selected).toBeUndefined();
    expect(removed.authoringActivity.at(-1)).toMatchObject({
      message: "Shaping a lantern…",
    });
    expect(removed.authoringActivity.at(-1)).not.toHaveProperty("entityId");
    expect(selectableAuthoringActivityEntity(first, removed)).toBeUndefined();

    append(reserve);
    await vi.advanceTimersByTimeAsync(2_000);
    const replacement = useOrb.getState().authoringActivity.at(-1)!;
    expect(useOrb.getState().selected).toBeUndefined();
    expect(
      selectableAuthoringActivityEntity(first, useOrb.getState()),
    ).toBeUndefined();
    expect(
      selectableAuthoringActivityEntity(replacement, useOrb.getState())?.id,
    ).toBe("lantern");

    append(geometry);
    await vi.advanceTimersByTimeAsync(2_000);
    const shaped = useOrb
      .getState()
      .project.entities.find(({ id }) => id === "lantern")!;
    expect(hasPendingAuthoringDraw(state.project.id, shaped)).toBe(true);
    reportAuthoringDraw(state.project.id, shaped, "ready");
    await vi.advanceTimersByTimeAsync(2_000);
    const ready = useOrb.getState().authoringActivity.at(-1)!;
    expect(ready.message).toBe("Shaping a lantern…");
    expect(selectableAuthoringActivityEntity(ready, useOrb.getState())).toBe(
      shaped,
    );

    append(commit);
    stream.close();
    await run;
    expect(
      selectableAuthoringActivityEntity(second, useOrb.getState())?.id,
    ).toBe("other-lantern");
    expect(useOrb.getState().authoringActivity.at(-1)).not.toHaveProperty(
      "entityId",
    );
  });

  it("correlates the generation request and clears diagnostics with local data", async () => {
    mocks.browserBuild.mockResolvedValue(browserMetadata);
    const fetcher = vi.fn<typeof fetch>(async () =>
      response(commandsForLantern()),
    );
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Build a lantern", connection);
    const [diagnostic] = readGenerationDiagnostics();
    expect(diagnostic).toMatchObject({
      kind: "generation",
      provider: "free",
      terminal: { reason: "completed" },
      initialRevision: 0,
      commandCounts: {
        reserve_entity: 1,
        set_geometry: 1,
        commit_revision: 1,
      },
    });
    const requestInit = fetcher.mock.calls[0]?.[1];
    expect(requestInit?.headers).toMatchObject({
      "X-Orbsie-Client-Run-Id": expect.any(String),
    });
    await useOrb.getState().resetLocalData();
    expect(readGenerationDiagnostics()).toEqual([]);
  });

  it("reports waiting, entity, geometry, applied, and completion at real milestones", async () => {
    const build = deferred<typeof browserMetadata>();
    mocks.browserBuild.mockImplementation(() => build.promise);
    const fetcher = vi.fn<typeof fetch>(async () =>
      response(commandsForLantern()),
    );
    vi.stubGlobal("fetch", fetcher);

    const run = useOrb.getState().run("Build a lantern", connection);
    expect(
      useOrb.getState().authoringActivity.map((event) => event.kind),
    ).toEqual(["waiting"]);
    await waitForPreparation();
    expect(
      useOrb.getState().authoringActivity.map((event) => event.kind),
    ).toEqual(["waiting", "preparing"]);
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Shaping a lantern…",
    );

    build.resolve(browserMetadata);
    await run;
    const activity = useOrb.getState().authoringActivity;
    expect(activity.map((event) => event.kind)).toEqual([
      "waiting",
      "preparing",
      "completed",
    ]);
    expect(new Set(activity.map((event) => event.projectId))).toEqual(
      new Set([useOrb.getState().project.id]),
    );
    expect(activity.every((event) => event.runId === activity[0].runId)).toBe(
      true,
    );
    expect(activity.map((event) => event.revision)).toEqual([0, 1, 3]);
    expect(activity[1]!.at - activity[0]!.at).toBeGreaterThanOrEqual(2000);
    expect(
      activity.some((event) => /backend|json|inspect/i.test(event.message)),
    ).toBe(false);
  });

  it("names steps without an object in plain in-progress words", async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller;
              },
            }),
            { headers: { "Content-Type": "application/x-ndjson" } },
          ),
      ),
    );
    const encoder = new TextEncoder();
    const send = (command: unknown) =>
      stream.enqueue(encoder.encode(`${JSON.stringify(command)}\n`));
    const messages = () =>
      useOrb.getState().authoringActivity.map(({ message }) => message);

    const run = useOrb.getState().run("Make the sky golden", connection);
    await vi.advanceTimersByTimeAsync(0);
    send({ type: "set_environment", sky: "#ffcc66" });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(messages().at(-1)).toBe("Updating the sky and light…");
    send({ type: "commit_revision", message: "The sky is golden." });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(messages()).toContain("Adding the finishing touches…");
    stream.close();
    await expireEditCaptureWithoutRenderer();
    await run;
    expect(useOrb.getState().authoringActivity.at(-1)?.kind).toBe("completed");
    expect(
      messages().filter((message) =>
        /Previewing|Applied the final|world (?:rules|atmosphere)/.test(message),
      ),
    ).toEqual([]);
  });

  it("labels an uncommitted edit as a preview and rolls it back on clean EOF", async () => {
    const before = structuredClone(useOrb.getState().project);
    const previewCommand = commandSchema.parse({
      type: "set_label",
      id: before.entities[0]!.id,
      label: "Giant pink mushroom",
    });
    const finishStream = deferred<void>();
    const encoder = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  encoder.encode(`${JSON.stringify(previewCommand)}\n`),
                );
                void finishStream.promise.then(() => controller.close());
              },
            }),
            { headers: { "Content-Type": "application/x-ndjson" } },
          ),
      ),
    );

    const run = useOrb.getState().run("Edit the selected object", connection);
    for (let i = 0; i < 25; i++) {
      if (useOrb.getState().project.revision === before.revision + 1) break;
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(useOrb.getState().project.entities[0]?.label).toBe(
      "Giant pink mushroom",
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(
      useOrb
        .getState()
        .authoringActivity.some(
          (event) => event.message === "Updating the mushroom…",
        ),
    ).toBe(true);
    expect(
      useOrb
        .getState()
        .authoringActivity.some(({ message }) => /^Updated\b/.test(message)),
    ).toBe(false);

    finishStream.resolve();
    await run;
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({
      reason: "clean-eof-without-commit",
    });
    expect(useOrb.getState().project).toEqual(before);
    expect(mocks.db.get("orbsie-draft")).toMatchObject({ project: before });
    const failed = useOrb.getState();
    expect(failed.failedAuthoringAttempt).toMatchObject({
      runId: failed.authoringActivity.at(-1)?.runId,
      recovery: {
        projectId: before.id,
        prompt: "Edit the selected object",
      },
    });
    expect(failed.failedAuthoringAttempt?.recovery).toBe(
      failed.generationRecovery,
    );
    expect(
      useOrb
        .getState()
        .authoringActivity.some((event) =>
          /Applied a change to Giant pink mushroom/i.test(event.message),
        ),
    ).toBe(false);
  });

  it.each([
    { ending: "Stop", mode: "Edit" },
    { ending: "stream failure", mode: "Edit" },
    { ending: "Stop", mode: "Play" },
    { ending: "stream failure", mode: "Play" },
  ])(
    "keeps $mode after $ending rolls back a follow-up",
    async ({ ending, mode }) => {
      const checked = useOrb.getState().project;
      useOrb.setState({ checkedBuild: checked });
      expect(useOrb.getState().playCheckedBuild()).toBe(true);
      const target = checked.entities[0]!.id;
      const finishStream = deferred<void>();
      let cancelled = false;
      const encoder = new TextEncoder();
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(
          async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(
                    encoder.encode(
                      `${JSON.stringify({
                        type: "set_label",
                        id: target,
                        label: "Uncommitted label",
                      })}\n`,
                    ),
                  );
                  void finishStream.promise.then(() => {
                    if (!cancelled) controller.close();
                  });
                },
                cancel() {
                  cancelled = true;
                },
              }),
            ),
        ),
      );

      const run = useOrb.getState().run("Rename this object", connection);
      await vi.waitFor(() =>
        expect(useOrb.getState().project.revision).toBe(checked.revision + 1),
      );
      const activeReset = useOrb.getState().reset + 1;
      useOrb.getState().set({ gameScore: 4, won: true, reset: activeReset });
      if (mode === "Edit")
        useOrb.getState().set({ playing: false, selected: target });
      if (ending === "Stop") useOrb.getState().stop();
      finishStream.resolve();
      await run;

      const scene = useOrb.getState();
      expect(scene.project).toEqual(checked);
      expect(scene.building).toBe(false);
      expect(scene.playing).toBe(mode === "Play");
      expect(scene.roundProject).toBe(mode === "Play" ? checked : undefined);
      expect(renderedProject(scene)).toBe(
        mode === "Play" ? checked : scene.project,
      );
      expect(scene.selected).toBe(mode === "Edit" ? target : undefined);
      expect(scene).toMatchObject({
        gameScore: 4,
        won: true,
        reset: activeReset,
      });
    },
  );

  it("classifies invalid streamed commands as client validation failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => rawResponse('{"type":"invalid"}\n')),
    );

    await useOrb.getState().run("Build a lantern", connection);
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({
      reason: "parser-failure",
      failureCode: "invalid-input",
    });
    expect(
      diagnostic && diagnostic.kind === "generation" ? diagnostic.phases : [],
    ).toContainEqual(expect.objectContaining({ phase: "apply" }));
  });

  it("classifies a parsed command rejected by the current scene as validation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        rawResponse(
          '{"type":"set_transform","id":"missing-object","position":[0,0,0]}\n',
        ),
      ),
    );

    await useOrb.getState().run("Move the missing object", connection);
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({
      reason: "parser-failure",
      failureCode: "invalid-input",
    });
    expect(useOrb.getState().error).toContain(
      "Your last working scene is safe.",
    );
    expect(
      useOrb.getState().authoringActivity.every((event) => !event.entityId),
    ).toBe(true);
  });

  it("replays stream fixtures through the production store", async () => {
    const storeCases = replayFixtures.filter(
      (fixture) => !fixture.stale && fixture.abort === undefined,
    );
    for (const fixture of storeCases) {
      clearGenerationDiagnostics();
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async () => responseForReplayFixture(fixture)),
      );

      const run = useOrb.getState().run(`Replay ${fixture.name}`, connection);
      await expireEditCaptureWithoutRenderer();
      await run;
      const diagnostic = readGenerationDiagnostics().find(
        (entry) => entry.kind === "generation",
      );
      expect(
        diagnostic && diagnostic.kind === "generation"
          ? diagnostic.terminal?.reason
          : undefined,
        fixture.name,
      ).toBe(fixture.expected);
    }
  });

  it("does not return a saved generation for an unfinished planned build", async () => {
    await useOrb.getState().load(blankProject());
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        rawResponse(
          [
            {
              type: "authoring_plan",
              version: 1,
              intent: "object",
              requirements: [
                { id: "shape", kind: "ready-entities", targets: ["orb"] },
              ],
              steps: [
                {
                  id: "build-orb",
                  summary: "Build the orb",
                  targets: ["orb"],
                  dependsOn: [],
                  requirements: ["shape"],
                },
              ],
            },
            { type: "commit_revision", message: "The build is underway." },
          ]
            .map((event) => JSON.stringify(event))
            .join("\n") + "\n",
        ),
      ),
    );

    const savedGeneration = await useOrb.getState().run("Build an orb", {
      provider: "openrouter",
      model: "openai/gpt-6-luna",
      key: "synthetic-fixture",
      authoringPlan: true,
    });

    expect(savedGeneration).toBeUndefined();
    expect(useOrb.getState().authoringActivity.at(-1)?.kind).toBe("failed");
    expect(useOrb.getState().saved).toBe(true);
  });

  it.each([false, true])(
    "saves actual measurements and restores an open required visual criterion (optional=%s)",
    async (optional) => {
      await useOrb.getState().load(blankProject());
      const plan = {
        type: "authoring_plan",
        version: 1,
        intent: "object",
        design: { purpose: "A one-metre platform", parts: ["Platform"] },
        requirements: [
          {
            id: "size",
            kind: "entity-dimensions",
            target: "deck",
            axis: "x",
            min: 0.99,
            max: 1.01,
          },
          {
            id: "silhouette",
            kind: "visual",
            summary: "A distinctive silhouette",
            ...(optional ? { optional: true } : {}),
          },
        ],
        steps: [
          {
            id: "deck",
            summary: "Build the platform",
            targets: ["deck"],
            dependsOn: [],
            requirements: ["size", "silhouette"],
          },
        ],
      };
      const records = [
        plan,
        {
          type: "reserve_entity",
          entity: { id: "deck", label: "Platform", position: [0, 0, 0] },
        },
        {
          type: "set_geometry",
          id: "deck",
          geometry: { kind: "platform", detail: "refined" },
        },
        { type: "commit_revision", message: "Everything is complete." },
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async () =>
          rawResponse(
            records.map((record) => JSON.stringify(record)).join("\n") + "\n",
          ),
        ),
      );

      const generation = await useOrb
        .getState()
        .run("Build a platform with a distinctive silhouette", {
          provider: "openrouter",
          model: "openai/gpt-6-luna",
          key: "synthetic-fixture",
          authoringPlan: true,
        });

      const { project, authoringActivity } = useOrb.getState();
      expect(project.authoring).toMatchObject({
        plan,
        progress: {
          revision: project.revision,
          status: optional ? "verified" : "partial",
          results: [
            {
              requirementId: "size",
              status: "verified",
              observed: { meters: 1 },
            },
            { requirementId: "silhouette", status: "unverified" },
          ],
        },
      });
      expect(authoringActivity.at(-1)?.kind).toBe(
        optional ? "completed" : "failed",
      );
      expect(
        project.messages.some(({ text }) => text === "Everything is complete."),
      ).toBe(false);
      if (optional)
        expect(generation).toEqual({
          projectId: project.id,
          revision: project.revision,
        });
      else {
        expect(generation).toBeUndefined();
        expect(authoringActivity.at(-1)?.message).toContain("Still to verify");
      }
      const library = mocks.db.get("orbsie-library") as Record<
        string,
        typeof project
      >;
      await useOrb.getState().load(blankProject());
      await useOrb.getState().load(library[project.id]);
      expect(useOrb.getState().project.authoring).toEqual(project.authoring);
      if (optional)
        expect(useOrb.getState().generationRecovery).toBeUndefined();
      else
        expect(useOrb.getState().generationRecovery?.prompt).toContain(
          "outstanding requirements",
        );
    },
  );

  it("classifies a thrown reader as transport failure without exposing detail", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("private reader detail"));
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => new Response(body)),
    );

    await useOrb.getState().run("Build a lantern", connection);
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({
      reason: "transport-error",
      failureCode: "transport",
    });
    expect(useOrb.getState().error).toContain(
      "Your last working scene is safe.",
    );
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "The provider response was interrupted. Your last working scene is safe.",
    );
    expect(JSON.stringify(readGenerationDiagnostics())).not.toContain(
      "private reader detail",
    );
  });

  it("separates the client output bound from passive observer limits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => rawResponse("x".repeat(100_001))),
    );

    await useOrb.getState().run("Build a lantern", connection);
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({
      reason: "output-limit",
      failureCode: "output-limit",
    });
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "The model reached its output limit before finishing. Your last working scene is safe.",
    );
  });

  it("maps provider quota responses, including HTTP 429", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        Response.json({ error: "quota detail" }, { status: 429 }),
      ),
    );

    await useOrb.getState().run("Build a lantern", connection);
    expect(useOrb.getState().initialAuthoringWait).toBeUndefined();
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({
      reason: "provider-error",
      failureCode: "quota",
      httpStatus: 429,
    });
  });

  it("keeps cancellation terminal when delayed geometry finishes late", async () => {
    const build = deferred<typeof browserMetadata>();
    mocks.browserBuild.mockImplementation(() => build.promise);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => response(commandsForLantern())),
    );

    const run = useOrb.getState().run("Build a lantern", connection);
    await waitForPreparation();
    useOrb.getState().stop();
    build.resolve(browserMetadata);
    const savedGeneration = await run;

    const activity = useOrb.getState().authoringActivity;
    expect(savedGeneration).toBeUndefined();
    expect(activity.at(-1)?.kind).toBe("cancelled");
    expect(activity.some((event) => event.kind === "completed")).toBe(false);
    expect(useOrb.getState().building).toBe(false);
    const diagnostic = readGenerationDiagnostics().find(
      (entry) => entry.kind === "generation",
    );
    expect(
      diagnostic && diagnostic.kind === "generation"
        ? diagnostic.terminal
        : undefined,
    ).toMatchObject({ reason: "client-abort" });
  });

  it("does not repopulate cleared activity from a late worker callback", async () => {
    const build = deferred<typeof browserMetadata>();
    mocks.browserBuild.mockImplementation(() => build.promise);
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => response(commandsForLantern())),
    );

    const run = useOrb.getState().run("Build a lantern", connection);
    await waitForPreparation();
    await useOrb.getState().resetLocalData();
    build.resolve(browserMetadata);
    await run;

    expect(useOrb.getState().authoringActivity).toEqual([]);
    expect(useOrb.getState().building).toBe(false);
    expect(readGenerationDiagnostics()).toEqual([]);
  });

  it("reports a truthful bounded failure without exposing implementation details", async () => {
    mocks.browserBuild.mockRejectedValueOnce(
      new Error("private worker implementation detail"),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        response(commandsForLantern().slice(0, 2)),
      ),
    );

    await useOrb.getState().run("Build a lantern", connection);
    const activity = useOrb.getState().authoringActivity;
    expect(activity.at(-1)?.kind).toBe("failed");
    expect(activity.at(-1)?.message).toBe(
      "The model returned a scene change that could not be applied. Your last working scene is safe.",
    );
    expect(
      activity.some((event) => event.message.includes("private worker")),
    ).toBe(false);
  });

  it("drops late callbacks when a new request replaces the active run", async () => {
    const build = deferred<typeof browserMetadata>();
    mocks.browserBuild.mockImplementation(() => build.promise);
    const first = commandsForLantern();
    const second = commandSchema.parse({
      type: "commit_revision",
      message: "Done",
    });
    let request = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () =>
        response(request++ === 0 ? first : [second]),
      ),
    );

    const firstRun = useOrb.getState().run("Build a lantern", connection);
    await waitForPreparation();
    const secondRun = useOrb.getState().run("Finish the world", connection);
    // Let the replacement's optional screenshot attempt expire while the
    // first geometry worker is still pending.
    await expireEditCaptureWithoutRenderer();
    await secondRun;
    expect(request).toBe(2);
    build.resolve(browserMetadata);
    await firstRun;

    const activity = useOrb.getState().authoringActivity;
    expect(activity.at(-1)?.kind).toBe("completed");
    expect(new Set(activity.map((event) => event.runId)).size).toBe(1);
    expect(activity.map((event) => event.message)).not.toContain(
      "Preparing Lantern geometry…",
    );
    expect(
      readGenerationDiagnostics().some(
        (entry) =>
          entry.kind === "generation" && entry.runId !== activity.at(-1)?.runId,
      ),
    ).toBe(true);
  });

  it("ignores blank NDJSON keepalive lines before, during, and after reasoning", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("\n"));
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ type: "authoring_note", version: 1, message: "Planning the scene…" })}\n`,
          ),
        );
        controller.enqueue(encoder.encode("\n"));
        controller.enqueue(encoder.encode("\n"));
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ type: "commit_revision", message: "Scene ready." })}\n`,
          ),
        );
        controller.enqueue(encoder.encode("\n"));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        async () =>
          new Response(body, {
            headers: { "Content-Type": "application/x-ndjson" },
          }),
      ),
    );

    await useOrb.getState().run("Princesses dancing inside a laje", connection);
    const state = useOrb.getState();
    expect(state.error).toBe("");
    expect(state.project.revision).toBe(1);
    expect(state.authoringActivity.map((event) => event.message)).toContain(
      "Planning the scene…",
    );
    expect(state.authoringActivity.at(-1)?.kind).toBe("completed");
    expect(
      readGenerationDiagnostics().find((entry) => entry.kind === "generation"),
    ).toMatchObject({
      terminal: { reason: "completed" },
    });
  });
});
