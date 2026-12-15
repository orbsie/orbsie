import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));

vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
}));

import { blankProject, type Command, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import { OPENAI_ASTRA_MODEL } from "../src/lib/model-modes";

let orb: typeof import("../src/lib/store").useOrb;

function island(): Project {
  return { ...blankProject(), revision: 3, entities: fixtureEntities() };
}

function ndjson(lines: unknown[]) {
  return new Response(lines.map((line) => JSON.stringify(line)).join("\n"));
}

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
  await orb.getState().recover();
});

const slower: Command = {
  type: "set_behavior",
  id: "platform-1",
  behavior: { type: "move", speed: 0.3, amplitude: 0.8, axis: "x" },
};

it("asks to reword a request when the model changes movement it was not asked to", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        { type: "set_material", id: "platform-1", color: "#ed99b5" },
        slower,
        { type: "commit_revision", message: "Done." },
      ]),
    ),
  );

  await orb.getState().run("Make it pink");

  const failed = orb.getState();
  expect(failed.project).toEqual(project);
  expect(failed.error).toBe(
    "This edit was limited to the object’s look, so I didn’t change how it moves. Nothing was changed.",
  );
  expect(failed.generationRecovery).toMatchObject({
    prompt: "Make it pink",
    selected: "platform-1",
    editRequest: true,
  });
});

it("explains a server refusal of an unrequested movement change the same way", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        {
          error: "The model returned a scene change that could not be applied.",
          failure: "parser-failure",
          code: "INVALID_SCENE_PROTOCOL",
          diagnostic: {
            operation: 1,
            finishReason: "stop",
            issues: [],
            protocolSubreason: "edit-scope-rejected",
            commandType: "set_behavior",
          },
        },
      ]),
    ),
  );

  await orb.getState().run("Make it bigger");

  const failed = orb.getState();
  expect(failed.error).toBe(
    "This edit didn’t ask to change how the object moves, so I left its movement as it was. Nothing was changed.",
  );
  expect(failed.generationRecovery?.editRequest).toBe(true);
});

it("keeps Try again when a requested movement change was refused", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  // The model moved another platform; the server refused that set_behavior.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        {
          error: "The model returned a scene change that could not be applied.",
          failure: "parser-failure",
          code: "INVALID_SCENE_PROTOCOL",
          diagnostic: {
            operation: 1,
            finishReason: "stop",
            issues: [],
            protocolSubreason: "edit-scope-rejected",
            commandType: "set_behavior",
          },
        },
      ]),
    ),
  );

  await orb.getState().run("Make it spin");

  const failed = orb.getState();
  expect(failed.project).toEqual(project);
  expect(failed.error).toBe(
    "The model tried to change something outside this edit. Your last working scene is safe.",
  );
  expect(failed.generationRecovery).toMatchObject({
    prompt: "Make it spin",
    selected: "platform-1",
  });
  expect(failed.generationRecovery?.editRequest).toBeUndefined();
});

it("keeps Try again for other refused edits", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  orb.getState().set({ selected: "platform-1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ndjson([
        { type: "set_material", id: "platform-0", color: "#ed99b5" },
        { type: "commit_revision", message: "Done." },
      ]),
    ),
  );

  await orb.getState().run("Make it pink");

  expect(orb.getState().error).toMatch(/outside the selection/);
  expect(orb.getState().generationRecovery).toBeDefined();
  expect(orb.getState().generationRecovery?.editRequest).toBeUndefined();
});

function landing() {
  orb.setState({
    project: blankProject(),
    phase: "landing",
    saved: false,
    building: false,
    error: "",
  });
}

it("says an Orbsie server error happened on our side", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        {
          error:
            "The request could not be completed. Your saved world is safe.",
        },
        { status: 500 },
      ),
    ),
  );

  await orb.getState().run("Add a lighthouse");

  const failed = orb.getState();
  expect(failed.project).toEqual(project);
  expect(failed.error).toBe(
    "Orbsie hit a snag on our side. Your last working scene is safe.",
  );
  expect(failed.error).not.toMatch(/AI provider/);
  expect(failed.generationRecovery).toMatchObject({
    prompt: "Add a lighthouse",
  });
  expect(failed.generationRecovery?.retryAt).toBeUndefined();
});

it("waits for Retry-After before offering the retry", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("Too many requests", {
          status: 429,
          headers: { "Retry-After": "20" },
        }),
    ),
  );
  const started = Date.now();

  await orb.getState().run("Add a lighthouse");

  const failed = orb.getState();
  expect(failed.error).toBe(
    "Orbsie is busy right now. Your last working scene is safe.",
  );
  const retryAt = failed.generationRecovery?.retryAt ?? 0;
  expect(retryAt - started).toBeGreaterThanOrEqual(20_000);
  expect(retryAt - Date.now()).toBeLessThanOrEqual(20_000);
});

it("returns a busy free first build to the planet with the server's words", async () => {
  landing();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        {
          error:
            "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider.",
          code: "FREE_PROVIDER_UNAVAILABLE",
        },
        { status: 503 },
      ),
    ),
  );

  await orb.getState().run("Make a sunny island");

  const failed = orb.getState();
  expect(failed.phase).toBe("landing");
  expect(failed.generationErrorCode).toBe("FREE_PROVIDER_UNAVAILABLE");
  expect(failed.error).toBe(
    "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider. Your prompt is ready to send again.",
  );
  expect(failed.generationRecovery?.prompt).toBe("Make a sunny island");
});

it("returns a first build that never reached Orbsie to the planet", async () => {
  landing();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
  );

  await orb.getState().run("Make a sunny island", {
    provider: "openai",
    model: OPENAI_ASTRA_MODEL,
    key: "sk-test-connection-key",
  });

  const failed = orb.getState();
  expect(failed.phase).toBe("landing");
  expect(failed.project.entities).toEqual([]);
  expect(failed.error).toBe(
    "Orbsie couldn't be reached. Check your connection and try again. Your prompt is ready to send again.",
  );
  expect(failed.generationRecovery).toMatchObject({
    prompt: "Make a sunny island",
    unreachable: true,
  });
});

it("leaves a spent free allowance to the connection dialog", async () => {
  landing();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        { error: "No allowance remains", code: "FREE_LIMIT_REACHED" },
        { status: 429, headers: { "X-Orbsie-Trial-Remaining": "0" } },
      ),
    ),
  );

  await orb.getState().run("Make a sunny island");

  const failed = orb.getState();
  expect(failed.generationErrorCode).toBe("FREE_LIMIT_REACHED");
  expect(failed.error).toBe("");
  expect(failed.phase).toBe("landing");
  expect(failed.generationRecovery?.prompt).toBe("Make a sunny island");
});

it.each([
  [
    "FREE_LIMIT_REACHED",
    "No free prompts are available right now, so this prompt didn’t start.",
  ],
  [
    "FREE_POOL_AT_CAPACITY",
    "Free building is at capacity today, so this prompt didn’t start.",
  ],
])(
  "says in the chat that a spent allowance (%s) stopped the prompt",
  async (code, line) => {
    const project = island();
    await orb.getState().load(project);
    await orb.getState().save();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "No allowance remains", code, remaining: 0 },
          { status: 429 },
        ),
      ),
    );

    await orb.getState().run("Add a lighthouse");

    // The dialog explains the allowance; the toast stays empty.
    expect(orb.getState().error).toBe("");
    await vi.waitFor(() =>
      expect(orb.getState().authoringActivity.at(-1)).toMatchObject({
        kind: "failed",
        message: line,
      }),
    );
    expect(
      orb.getState().authoringActivity.filter(({ message }) => !message.trim()),
    ).toEqual([]);
  },
);

it("ends a build whose stream goes silent and says so", async () => {
  const project = island();
  await orb.getState().load(project);
  await orb.getState().save();
  let cancelled: unknown;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            cancel(reason) {
              cancelled = reason;
            },
          }),
        ),
    ),
  );
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout"],
    shouldAdvanceTime: true,
  });
  try {
    const run = orb.getState().run("Add a lighthouse");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled(), {
      timeout: 10_000,
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(orb.getState().building).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    await run;
  } finally {
    vi.useRealTimers();
  }

  const failed = orb.getState();
  expect(failed.building).toBe(false);
  expect(failed.project).toEqual(project);
  expect(failed.error).toBe(
    "The build stopped sending updates. Your last working scene is safe.",
  );
  expect(cancelled).toBeInstanceOf(Error);
  expect(failed.generationRecovery?.prompt).toBe("Add a lighthouse");
}, 20_000);
