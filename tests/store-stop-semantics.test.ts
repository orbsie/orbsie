import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));

import { isInitialAuthoringWait } from "../src/lib/authoring-activity-summary";
import { blankProject, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";

let orb: typeof import("../src/lib/store").useOrb;
let keptDraftContinuation: typeof import("../src/lib/store").keptDraftContinuation;
const encoder = new TextEncoder();

function reserve(id: string) {
  return {
    type: "reserve_entity",
    entity: {
      id,
      label: `Stall ${id}`,
      position: [Number(id.replace(/\D/g, "")) * 1.5 - 6, 0, -2],
      scale: [1, 1, 1],
      color: "#c98d5a",
      assetPolicy: "new-only",
    },
  };
}
function shape(id: string) {
  return {
    type: "set_geometry",
    id,
    geometry: { kind: "rock", detail: "refined" },
  };
}
function finished(count: number) {
  return Array.from({ length: count }, (_, index) => [
    reserve(`stall-${index}`),
    shape(`stall-${index}`),
  ]).flat();
}

/** Relay records, then hold the stream open until the client stops it. */
function heldRelay(records: unknown[]) {
  const fetcher = vi.fn(
    async (_url: string, init?: RequestInit) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const record of records)
              controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`));
            init?.signal?.addEventListener("abort", () =>
              controller.error(new DOMException("Aborted", "AbortError")),
            );
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function existingWorld(): Project {
  return {
    ...blankProject(),
    title: "Harbor",
    revision: 4,
    entities: [{ ...fixtureEntities()[0], stage: "ready" }],
    messages: [
      { role: "user", text: "Plant a friendly tree" },
      { role: "assistant", text: "A friendly tree is ready." },
    ],
  };
}

const nonterminal = (kind: string) =>
  kind !== "cancelled" &&
  kind !== "completed" &&
  kind !== "failed" &&
  kind !== "paused";

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
  ({ useOrb: orb, keptDraftContinuation } = await import("../src/lib/store"));
}, 60_000);

it("keeps five finished objects when the user stops mid-build", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  const before = orb.getState().project;
  heldRelay([...finished(5), reserve("stall-5")]);

  const generation = orb.getState().run("Build a harbor market");
  await vi.waitFor(
    () =>
      expect(
        orb
          .getState()
          .project.entities.filter(
            ({ id, stage }) => id.startsWith("stall-") && stage === "ready",
          ),
      ).toHaveLength(5),
    { timeout: 10_000 },
  );
  await vi.waitFor(
    () =>
      expect(
        orb.getState().project.entities.some(({ id }) => id === "stall-5"),
      ).toBe(true),
    { timeout: 10_000 },
  );
  orb.getState().stop();
  await generation;

  const state = orb.getState();
  expect(state.building).toBe(false);
  expect(
    state.project.entities
      .filter(({ id }) => id.startsWith("stall-"))
      .map(({ id }) => id),
  ).toEqual(["stall-0", "stall-1", "stall-2", "stall-3", "stall-4"]);
  expect(state.project.entities.every(({ stage }) => stage === "ready")).toBe(
    true,
  );
  expect(state.project.revision).toBeGreaterThan(before.revision);
  expect(state.history.at(-1)).toEqual(before);
  expect(state.notice).toBe("Stopped. Kept 5 finished objects.");
  expect(state.project.messages.slice(-2)).toEqual([
    { role: "user", text: "Build a harbor market" },
    { role: "assistant", text: "Stopped. Kept 5 finished objects." },
  ]);

  // The stopped prompt is marked in chat, in order, and its progress folds
  // into the final message. Resending it finishes the kept objects instead
  // of building them again, and the toast offers Continue building / Undo.
  const continuation = keptDraftContinuation("Build a harbor market");
  expect(state.stoppedAttempt).toEqual(
    expect.objectContaining({
      prompt: continuation,
      projectId: before.id,
      messageIndex: state.project.messages.length - 2,
      project: state.project,
    }),
  );
  expect(state.stoppedAttempt?.selected).toBeUndefined();
  expect(state.generationRecovery).toEqual({
    projectId: before.id,
    prompt: continuation,
    checkpoint: state.project,
    keptFinished: 5,
  });
  expect(
    state.authoringActivity.filter(({ kind }) => nonterminal(kind)),
  ).toEqual([]);
  expect(
    state.authoringActivity.map(({ kind, message }) => [kind, message]),
  ).toEqual([["cancelled", "Stopped. Kept 5 finished objects."]]);
  await vi.waitFor(() => expect(orb.getState().saved).toBe(true));
  expect(db.values.get("orbsie-library")[before.id]).toEqual(state.project);

  orb.getState().undo();
  expect(orb.getState().project.entities).toEqual(before.entities);
});

it("says nothing was finished, restores the world, and keeps the prompt out of saved messages", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  const before = orb.getState().project;
  orb.getState().set({ selected: before.entities[0].id });
  heldRelay([reserve("stall-0")]);

  const generation = orb.getState().run("Paint the friendly tree gold");
  await vi.waitFor(
    () =>
      expect(
        orb
          .getState()
          .authoringActivity.some(
            ({ message }) => message === "Waiting for a response…",
          ),
      ).toBe(true),
    { timeout: 10_000 },
  );
  // The chat shows this wait as planning; the two must name the same update.
  expect(orb.getState().authoringActivity.some(isInitialAuthoringWait)).toBe(
    true,
  );
  orb.getState().stop();
  await generation;

  const state = orb.getState();
  expect(state.project).toEqual(before);
  expect(state.notice).toBe("Stopped before anything was finished.");
  expect(state.stoppedAttempt).toEqual(
    expect.objectContaining({
      prompt: "Paint the friendly tree gold",
      selected: before.entities[0].id,
      project: state.project,
    }),
  );
  expect(state.stoppedAttempt?.messageIndex).toBeUndefined();
  // Only the final message remains, so no progress line can render between
  // the earlier prompt and its reply.
  expect(
    state.authoringActivity.map(({ kind, message }) => [kind, message]),
  ).toEqual([["cancelled", "Stopped before anything was finished."]]);
  expect(
    state.project.messages.some(
      ({ text }) =>
        text === "Paint the friendly tree gold" || /^Stopped/.test(text),
    ),
  ).toBe(false);
  await orb.getState().save();
  const saved = db.values.get("orbsie-library")[before.id];
  expect(JSON.stringify(saved)).not.toContain("stoppedAttempt");
  expect(saved.messages).toEqual(before.messages);
});

it("says nothing was finished for a stopped first prompt and lands in editing", async () => {
  heldRelay([]);
  const generation = orb.getState().run("A lighthouse on a cliff");
  await vi.waitFor(() => expect(orb.getState().phase).toBe("descending"));
  orb.getState().stop();
  await generation;

  const state = orb.getState();
  expect(state.phase).toBe("editing");
  expect(state.project.entities).toEqual([]);
  expect(state.project.messages).toEqual([]);
  expect(state.notice).toBe("Stopped before anything was finished.");
  expect(state.stoppedAttempt?.prompt).toBe("A lighthouse on a cliff");
  expect(state.stoppedAttempt?.project).toBe(state.project);
});

it("clears the stopped marker when the next run starts", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  heldRelay([]);
  const generation = orb.getState().run("Add a pier");
  await vi.waitFor(() => expect(orb.getState().building).toBe(true));
  orb.getState().stop();
  await generation;
  expect(orb.getState().stoppedAttempt).toBeDefined();

  heldRelay([]);
  const next = orb.getState().run("Add a pier");
  expect(orb.getState().stoppedAttempt).toBeUndefined();
  orb.getState().stop();
  await next;
});

it("resends a kept Stop as a continuation, so the kept objects are not built twice", async () => {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  heldRelay([...finished(2), reserve("stall-2")]);
  const generation = orb.getState().run("Build a harbor market");
  await vi.waitFor(
    () =>
      expect(
        orb.getState().project.entities.some(({ id }) => id === "stall-2"),
      ).toBe(true),
    { timeout: 10_000 },
  );
  orb.getState().stop();
  await generation;
  const stopped = orb.getState();
  const resend = stopped.stoppedAttempt!.prompt;
  expect(resend).toBe(keptDraftContinuation("Build a harbor market"));
  await vi.waitFor(() => expect(orb.getState().saved).toBe(true));

  const fetcher = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(
        [
          reserve("stall-7"),
          shape("stall-7"),
          { type: "commit_revision", message: "The harbor market is ready." },
        ]
          .map((record) => `${JSON.stringify(record)}\n`)
          .join(""),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  await orb.getState().run(resend);

  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  // The request carries the kept objects and asks only for what remains.
  expect(body.selected).toBeUndefined();
  expect(body.project.entities.map(({ id }: { id: string }) => id)).toEqual(
    expect.arrayContaining(["stall-0", "stall-1"]),
  );
  const state = orb.getState();
  expect(state.generationRecovery).toBeUndefined();
  expect(
    state.project.entities
      .filter(({ id }) => id.startsWith("stall-"))
      .map(({ id }) => id),
  ).toEqual(["stall-0", "stall-1", "stall-7"]);
  expect(
    state.project.messages.filter(({ role }) => role === "user").at(-1)?.text,
  ).toBe(resend);
});

/** Stops a first build of the harbor market after it finished two stalls. */
async function keptHarborMarket() {
  expect(await orb.getState().load(existingWorld())).toBe(true);
  heldRelay([...finished(2), reserve("stall-2")]);
  const generation = orb.getState().run("Build a harbor market");
  await vi.waitFor(
    () =>
      expect(
        orb.getState().project.entities.some(({ id }) => id === "stall-2"),
      ).toBe(true),
    { timeout: 10_000 },
  );
  orb.getState().stop();
  await generation;
  await vi.waitFor(() => expect(orb.getState().saved).toBe(true));
  const continuation = keptDraftContinuation("Build a harbor market");
  expect(orb.getState().generationRecovery?.prompt).toBe(continuation);
  return continuation;
}

function completingRelay(id: string) {
  const fetcher = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(
        [
          reserve(id),
          shape(id),
          { type: "commit_revision", message: "The harbor market is ready." },
        ]
          .map((record) => `${JSON.stringify(record)}\n`)
          .join(""),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

const stallIds = (project: Project) =>
  project.entities
    .filter(({ id }) => id.startsWith("stall-"))
    .map(({ id }) => id);

it("still continues the kept objects after a continuation is stopped before it finishes anything", async () => {
  const continuation = await keptHarborMarket();
  const kept = orb.getState().project;

  heldRelay([]);
  const continued = orb.getState().run(continuation);
  await vi.waitFor(() => expect(orb.getState().building).toBe(true));
  orb.getState().stop();
  await continued;

  const stopped = orb.getState();
  expect(stopped.notice).toBe("Stopped before anything was finished.");
  expect(stallIds(stopped.project)).toEqual(stallIds(kept));
  // The stopped prompt is still the continuation, and so is the recovery
  // the composer's request and Continue building send it from.
  expect(stopped.stoppedAttempt?.prompt).toBe(continuation);
  expect(stopped.generationRecovery).toEqual({
    projectId: kept.id,
    prompt: continuation,
    checkpoint: stopped.project,
    keptFinished: 2,
  });

  // Resending finishes the kept objects, whatever is selected.
  orb.getState().set({ selected: "stall-0" });
  const fetcher = completingRelay("stall-7");
  await orb.getState().run(continuation);
  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  expect(body.selected).toBeUndefined();
  expect(stallIds(orb.getState().project)).toEqual([
    "stall-0",
    "stall-1",
    "stall-7",
  ]);
});

it("continues the kept objects for an edited request instead of editing the selected one", async () => {
  const { keptDraftRequestEdit } =
    await import("../src/lib/kept-draft-continuation");
  const continuation = await keptHarborMarket();
  const edited = keptDraftRequestEdit(
    continuation,
    "Build a harbor market with a fountain",
  );
  // The user clicked a kept stall before sending the edited request.
  orb.getState().set({ selected: "stall-0" });
  heldRelay([reserve("stall-5"), shape("stall-5"), reserve("stall-6")]);
  const generation = orb.getState().run(edited);
  await vi.waitFor(
    () =>
      expect(
        orb.getState().project.entities.some(({ id }) => id === "stall-6"),
      ).toBe(true),
    { timeout: 10_000 },
  );
  const body = JSON.parse(
    (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body as string,
  );
  expect(body.selected).toBeUndefined();
  orb.getState().stop();
  await generation;

  // A new stall outside the selection was kept, and the next continuation
  // is the edited request, not a continuation of a continuation.
  const state = orb.getState();
  expect(stallIds(state.project)).toEqual(["stall-0", "stall-1", "stall-5"]);
  expect(state.generationRecovery?.prompt).toBe(edited);
  expect(state.stoppedAttempt?.prompt).toBe(edited);
});

it("keeps an edited continuation stopped before it finishes anything, so its refill still continues the kept objects", async () => {
  const { keptDraftRequestEdit, splitKeptDraftContinuation } =
    await import("../src/lib/kept-draft-continuation");
  const continuation = await keptHarborMarket();
  const kept = orb.getState().project;
  const edited = keptDraftRequestEdit(
    continuation,
    "Build a harbor market with a fountain",
  );
  heldRelay([]);
  const continued = orb.getState().run(edited);
  await vi.waitFor(() => expect(orb.getState().building).toBe(true));
  orb.getState().stop();
  await continued;

  // The recovery continues with the stopped edit, the request the composer
  // is refilled with, not the continuation from before the edit.
  const stopped = orb.getState();
  expect(stopped.notice).toBe("Stopped before anything was finished.");
  expect(stallIds(stopped.project)).toEqual(stallIds(kept));
  expect(stopped.stoppedAttempt?.prompt).toBe(edited);
  expect(stopped.generationRecovery).toEqual({
    projectId: kept.id,
    prompt: edited,
    checkpoint: stopped.project,
    keptFinished: 2,
  });
  expect(
    splitKeptDraftContinuation(stopped.generationRecovery!.prompt).request,
  ).toBe(splitKeptDraftContinuation(stopped.stoppedAttempt!.prompt).request);

  // Sending it again, with a kept stall selected, still finishes the kept
  // objects; a second Stop keeps the same recovery.
  orb.getState().set({ selected: "stall-0" });
  const fetcher = heldRelay([]);
  const resent = orb.getState().run(edited);
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalled(), {
    timeout: 10_000,
  });
  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  expect(body.prompt).toBe(edited);
  expect(body.selected).toBeUndefined();
  orb.getState().stop();
  await resent;
  expect(orb.getState().generationRecovery).toMatchObject({
    prompt: edited,
    keptFinished: 2,
  });
});

it("keeps a continuation that fails before it finishes anything as a continuation of the kept objects", async () => {
  const continuation = await keptHarborMarket();
  const kept = orb.getState().project;
  // A kept stall is selected when the continuation is sent.
  orb.getState().set({ selected: "stall-0" });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: "The provider is unavailable.",
            code: "PROVIDER_UNAVAILABLE",
          }),
          { status: 502, headers: { "content-type": "application/json" } },
        ),
    ),
  );
  await orb.getState().run(continuation);

  // Continue building and Undo still apply to the kept objects, and the
  // recovery does not scope the continuation to the selected stall.
  const failed = orb.getState();
  expect(failed.error).not.toBe("");
  expect(stallIds(failed.project)).toEqual(stallIds(kept));
  expect(failed.generationRecovery).toEqual({
    projectId: kept.id,
    prompt: continuation,
    checkpoint: failed.project,
    keptFinished: 2,
  });
  expect(failed.failedAuthoringAttempt?.recovery).toBe(
    failed.generationRecovery,
  );

  // Continuing again, even with the stall still selected, finishes the
  // kept objects instead of editing that stall.
  orb.getState().set({ selected: "stall-0", error: "" });
  const retried = heldRelay([]);
  const retry = orb.getState().run(failed.generationRecovery!.prompt);
  await vi.waitFor(() => expect(retried).toHaveBeenCalled(), {
    timeout: 10_000,
  });
  const body = JSON.parse(retried.mock.calls[0][1]!.body as string);
  expect(body.prompt).toBe(continuation);
  expect(body.selected).toBeUndefined();
  orb.getState().stop();
  await retry;
});

it("names the user's request, not the continuation, in Undo", async () => {
  const continuation = await keptHarborMarket();
  completingRelay("stall-7");
  await orb.getState().run(continuation);
  const { undoStepLabel } = await import("../src/lib/store");
  expect(undoStepLabel(orb.getState())).toBe("Build a harbor market");
  orb.getState().undo();
  expect(orb.getState().project.messages.at(-1)).toEqual({
    role: "assistant",
    text: "Undid “Build a harbor market”.",
  });
});
