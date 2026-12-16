import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const local = vi.hoisted(() => new Map<string, unknown>());
vi.mock("idb-keyval", () => ({
  clear: async () => local.clear(),
  del: async (key: string) => local.delete(key),
  get: async (key: string) => structuredClone(local.get(key)),
  set: async (key: string, value: unknown) =>
    local.set(key, structuredClone(value)),
  update: async (key: string, change: (value: unknown) => unknown) =>
    local.set(key, structuredClone(change(local.get(key)))),
}));
vi.mock("../src/lib/scene-review-observations-client", () => ({
  collectAuthoringReviewEvidence: vi.fn(async () => ({})),
}));

import { getExperienceMetrics } from "../src/lib/experience-metrics";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  applyOperation,
  blankProject,
  type Command,
  type Project,
} from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
import { useOrb } from "../src/lib/store";

const reviewRun = "11111111-1111-4111-8111-111111111111";
const reviewHeaders = {
  "X-Orbsie-Authoring-Run-Id": reviewRun,
};
const extendedHeaders = () => ({
  ...reviewHeaders,
  "X-Orbsie-Authoring-Profile": "extended",
  "X-Orbsie-Authoring-Deadline": String(Date.now() + 60_000),
});
const connection = {
  provider: "openrouter" as const,
  model: "openai/gpt-6-astra",
  key: "synthetic-test-key",
};
const review = { ...connection, authoringReview: true };
const extended = { ...review, authoringReviewProfile: "extended" as const };
const prompt = "Recolor this green";
const update = {
  type: "set_material",
  id: "tree-0",
  color: "#339966",
} as const;
const commit = { type: "commit_revision", message: "Recolored." } as const;
const capFailure = {
  error: "Model response reached its output limit.",
  failure: "output-limit",
  code: "TRUNCATED_SCENE_STREAM",
  diagnostic: { finishReason: "length", issues: [] },
};
const transportFailure = {
  error: "Provider transport closed.",
  failure: "transport-error",
};

function compact(attempt: number, remainingReviewCalls?: number) {
  return {
    type: "generation_compaction",
    version: 1,
    attempt,
    remainingReviewCalls,
  };
}
function pause(attempts: number) {
  return { type: "generation_continuation_paused", version: 1, attempts };
}
function response(records: unknown[], headers?: Record<string, string>) {
  return new Response(
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
    { headers },
  );
}
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
      },
    }),
  );
  const encoder = new TextEncoder();
  return {
    response,
    push(record: unknown) {
      controller.enqueue(encoder.encode(JSON.stringify(record) + "\n"));
    },
    close: () => controller.close(),
    fail: () => controller.error(Error("Connection closed.")),
  };
}

async function reviewReply(
  project: Project,
  correction?: Command,
  remainingCalls = 0,
) {
  const corrections: Command[] = correction
    ? [correction, { type: "commit_revision", message: "Refined." }]
    : [];
  const cursor = { runId: reviewRun, sequence: 0, seen: new Set<string>() };
  let candidate = { project, cursor };
  for (const command of corrections) {
    const sequence = candidate.cursor.sequence + 1;
    candidate = applyOperation(
      candidate.project,
      {
        version: 1,
        projectId: project.id,
        runId: reviewRun,
        operationId: "review-" + sequence,
        sequence,
        baseRevision: candidate.project.revision,
        command,
      },
      candidate.cursor,
    );
  }
  const { revision, digest } = await createSceneBinding(candidate.project);
  const scope = "structural-only";
  return Response.json({
    review: {
      version: 1,
      projectId: project.id,
      reviewedRevision: project.revision,
      scope,
      verdict: correction ? "revise" : "accept",
      summary: correction ? "Refine the tint." : "The tint is ready.",
      issues: correction
        ? [{ summary: "Refine the tint.", entityIds: [update.id] }]
        : [],
      corrections: correction ? [correction] : [],
    },
    corrections,
    binding: { revision, digest },
    revision,
    digest,
    scope,
    remainingCalls,
  });
}

const readyProject = () => ({
  ...blankProject(),
  revision: 7,
  entities: [fixtureEntities()[0], fixtureEntities()[1]],
});
let before: Project;

beforeEach(async () => {
  local.clear();
  before = readyProject();
  await useOrb.getState().load(before);
  await useOrb.getState().save();
  useOrb.getState().set({ selected: update.id });
});

afterEach(() => vi.unstubAllGlobals());

describe("generation continuation records", () => {
  it("tells an incompatible editor to reload without changing its saved scene", async () => {
    const fetcher = vi.fn(async () =>
      Response.json(
        { code: "EDITOR_UPDATE_REQUIRED", error: "untrusted response text" },
        { status: 409 },
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run(prompt, connection);
    const state = useOrb.getState();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(state.project).toEqual(before);
    expect(state.generationErrorCode).toBe("EDITOR_UPDATE_REQUIRED");
    expect(state.error).toBe(
      "Reload Orbsie to continue. No free build was used.",
    );
  });

  it("shows a waiting update through two compactions without replaying scene operations", async () => {
    const feed = stream();
    const fetcher = vi.fn(async () => feed.response);
    vi.stubGlobal("fetch", fetcher);
    const building = useOrb.getState().run(prompt, connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    feed.push(update);
    await vi.waitFor(() => expect(useOrb.getState().project.revision).toBe(8));
    feed.push(compact(1));
    await vi.waitFor(() =>
      expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
        kind: "continuing",
        message: "Continuing the build from its current state…",
      }),
    );
    expect(useOrb.getState().project.revision).toBe(8);
    feed.push(compact(2));
    feed.push(commit);
    feed.close();
    await expect(building).resolves.toMatchObject({
      projectId: before.id,
      revision: 9,
    });
    const state = useOrb.getState();
    expect(state.history).toHaveLength(1);
    expect(state.project.entities[0].color).toBe(update.color);
    expect(state.project.entities[1]).toEqual(before.entities[1]);
    expect(
      state.authoringActivity.filter(({ kind }) => kind === "continuing"),
    ).toHaveLength(2);
    expect(state.authoringActivity.some(({ kind }) => kind === "failed")).toBe(
      false,
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([1, 2])(
    "keeps the last review verdict-only after %i standard compactions",
    async (attempts) => {
      const phases: string[] = [];
      const notices = [
        compact(1, 2),
        ...(attempts === 2 ? [compact(2, 1)] : []),
      ];
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/generate")
          return response([...notices, update, commit], reviewHeaders);
        expect(url).toBe("/api/generate/review");
        const body = JSON.parse(String(init?.body));
        phases.push(body.phase);
        return reviewReply(
          body.project,
          body.phase === "review" ? { ...update, color: "#336644" } : undefined,
          body.phase === "review" ? 1 : 0,
        );
      });
      vi.stubGlobal("fetch", fetcher);
      const saved = await useOrb.getState().run(prompt, review);
      expect(saved).toMatchObject({ projectId: before.id });
      expect(phases).toEqual(
        attempts === 1 ? ["review", "final-review"] : ["final-review"],
      );
      expect(fetcher).toHaveBeenCalledTimes(phases.length + 1);
    },
  );

  it.each([false, true])(
    "applies the same review balance after a catalog lookup and optional compaction (%s)",
    async (compaction) => {
      const phases: string[] = [];
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/generate")
          return response(
            [
              {
                type: "generation_catalog_lookup",
                version: 1,
                attempt: 1,
                remainingReviewCalls: 2,
              },
              update,
              ...(compaction ? [compact(1, 1)] : []),
              commit,
            ],
            reviewHeaders,
          );
        expect(url).toBe("/api/generate/review");
        const body = JSON.parse(String(init?.body));
        phases.push(body.phase);
        return reviewReply(
          body.project,
          body.phase === "review" ? { ...update, color: "#336644" } : undefined,
          body.phase === "review" ? 1 : 0,
        );
      });
      vi.stubGlobal("fetch", fetcher);
      const saved = await useOrb.getState().run(prompt, review);
      expect(saved).toMatchObject({ projectId: before.id });
      expect(phases).toEqual(
        compaction ? ["final-review"] : ["review", "final-review"],
      );
      expect(useOrb.getState().authoringActivity).toContainEqual(
        expect.objectContaining({
          message: "Looking up models in the catalog…",
        }),
      );
    },
  );

  it("charges a legacy Extended repair before the next compaction", async () => {
    const legacy = {
      type: "authoring_repair",
      version: 1,
      remainingReviewCalls: 8,
    };
    const fetcher = vi.fn(async (url: string, init?: RequestInit) =>
      url === "/api/generate"
        ? response([legacy, compact(1, 7), update, commit], extendedHeaders())
        : reviewReply(JSON.parse(String(init?.body)).project),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(
      useOrb.getState().run(prompt, extended),
    ).resolves.toMatchObject({ projectId: before.id, revision: 9 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    { label: "skipped attempt", records: [compact(2)] },
    { label: "repeated attempt", records: [compact(1), compact(1)] },
    { label: "unbound budget", records: [compact(1, 2)] },
    {
      label: "extra untrusted data",
      records: [{ ...compact(1), prompt: "private fixture prompt" }],
    },
    {
      label: "raised review budget",
      records: [compact(1, 3)],
      headers: reviewHeaders,
    },
    {
      label: "missing review budget",
      records: [compact(1)],
      headers: reviewHeaders,
    },
    { label: "wrong pause count", records: [pause(1)] },
  ])(
    "rejects $label without applying the following commit",
    async ({ records, headers }) => {
      const fetcher = vi.fn(async () =>
        response([update, ...records, commit], headers),
      );
      vi.stubGlobal("fetch", fetcher);
      await useOrb.getState().run(prompt, headers ? review : connection);
      const state = useOrb.getState();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(state.project).toEqual(before);
      expect(state.error).toBeTruthy();
      expect(state.generationRecovery?.pausedAtOutputLimit).toBeUndefined();
      expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
      expect(JSON.stringify(state.authoringActivity)).not.toContain(
        "private fixture prompt",
      );
    },
  );

  // A standard review run may spend one review slot repairing a round whose
  // only output was an unusable plan; nothing was applied before it.
  const planRepair = (remainingReviewCalls: number) => ({
    type: "authoring_repair",
    version: 1,
    remainingReviewCalls,
  });
  const lookup = {
    type: "generation_catalog_lookup",
    version: 1,
    attempt: 1,
    remainingReviewCalls: 2,
  };

  it.each([
    {
      label: "a full budget",
      notices: [planRepair(2)],
      expected: ["review", "final-review"],
    },
    {
      label: "a catalog lookup",
      notices: [lookup, planRepair(1)],
      expected: ["final-review"],
    },
  ])(
    "spends one standard review slot on an unusable-plan repair after $label",
    async ({ notices, expected }) => {
      const phases: string[] = [];
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/generate")
          return response([...notices, update, commit], reviewHeaders);
        expect(url).toBe("/api/generate/review");
        const body = JSON.parse(String(init?.body));
        phases.push(body.phase);
        return reviewReply(
          body.project,
          body.phase === "review" ? { ...update, color: "#336644" } : undefined,
          body.phase === "review" ? 1 : 0,
        );
      });
      vi.stubGlobal("fetch", fetcher);
      const saved = await useOrb.getState().run(prompt, review);
      expect(saved).toMatchObject({ projectId: before.id });
      expect(phases).toEqual(expected);
      expect(fetcher).toHaveBeenCalledTimes(expected.length + 1);
      expect(
        useOrb.getState().authoringActivity.some(
          ({ kind }) => kind === "failed",
        ),
      ).toBe(false);
    },
  );

  it.each([
    {
      label: "an unchanged review budget",
      records: [planRepair(3), update, commit],
      headers: reviewHeaders,
    },
    {
      label: "a second repair",
      records: [planRepair(2), planRepair(1), update, commit],
      headers: reviewHeaders,
    },
    {
      label: "a repair after an applied command",
      records: [update, planRepair(2), commit],
      headers: reviewHeaders,
    },
    {
      label: "a repair outside a review run",
      records: [planRepair(2), update, commit],
    },
  ])(
    "rejects $label in a standard run without applying the commit",
    async ({ records, headers }) => {
      const fetcher = vi.fn(async () => response(records, headers));
      vi.stubGlobal("fetch", fetcher);
      await useOrb.getState().run(prompt, headers ? review : connection);
      const state = useOrb.getState();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(state.project).toEqual(before);
      expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
    },
  );

  it("rejects continuation metadata after a complete commit", async () => {
    const fetcher = vi.fn(async () => response([update, commit, compact(1)]));
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run(prompt, connection);
    const state = useOrb.getState();
    expect(state.project.revision).toBe(9);
    expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
    expect(state.generationRecovery?.pausedAtOutputLimit).toBeUndefined();
  });

  it("does not apply a commit after a pause notice", async () => {
    const fetcher = vi.fn(async () => response([update, pause(0), commit]));
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run(prompt, connection);
    expect(useOrb.getState().project).toEqual(before);
    expect(useOrb.getState().authoringActivity.at(-1)?.kind).toBe("failed");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("ignores a compaction notice from a stream for a different world", async () => {
    const feed = stream();
    const fetcher = vi.fn(async () => feed.response);
    vi.stubGlobal("fetch", fetcher);
    const building = useOrb.getState().run(prompt, connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    const replacement = readyProject();
    await useOrb.getState().load(replacement);
    feed.push(compact(1));
    feed.close();
    await building;
    expect(useOrb.getState().project).toEqual(replacement);
    expect(useOrb.getState().authoringActivity).toEqual([]);
    expect(useOrb.getState().generationRecovery).toBeUndefined();
  });

  it.each([
    {
      notices: [compact(1), pause(1)],
      label: "explicit pause after compaction",
    },
    { notices: [pause(0)], label: "first continuation denied" },
    {
      notices: [compact(1)],
      label: "output limit after compaction without a pause marker",
    },
  ])(
    "rolls back the uncommitted selected change and offers manual continuation after $label",
    async ({ notices }) => {
      const fetcher = vi.fn(async () =>
        response([update, ...notices, capFailure]),
      );
      vi.stubGlobal("fetch", fetcher);
      await expect(
        useOrb.getState().run(prompt, connection),
      ).resolves.toBeUndefined();
      const state = useOrb.getState();
      expect(fetcher).toHaveBeenCalledOnce();
      expect(state.error).toBe("");
      expect(state.notice).toContain("Continue building");
      expect(state.project).toEqual(before);
      expect(state.generationRecovery).toMatchObject({
        checkpoint: before,
        selected: update.id,
        pausedAtOutputLimit: true,
      });
      expect(state.authoringActivity.at(-1)?.kind).toBe("paused");
      expect(getExperienceMetrics(before.id).at(-1)).toMatchObject({
        outcome: "paused",
      });
    },
  );

  it("keeps transport errors as errors after a pause notice", async () => {
    const fetcher = vi.fn(async () =>
      response([update, pause(0), transportFailure]),
    );
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run(prompt, connection);
    const state = useOrb.getState();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(state.project).toEqual(before);
    expect(state.error).toBeTruthy();
    expect(state.generationRecovery?.pausedAtOutputLimit).toBeUndefined();
    expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
  });

  it("keeps reader failures as errors during a compacted build", async () => {
    const feed = stream();
    const fetcher = vi.fn(async () => feed.response);
    vi.stubGlobal("fetch", fetcher);
    const building = useOrb.getState().run(prompt, connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    feed.push(update);
    feed.push(compact(1));
    await vi.waitFor(() =>
      expect(useOrb.getState().authoringActivity.at(-1)?.kind).toBe(
        "continuing",
      ),
    );
    feed.fail();
    await building;
    const state = useOrb.getState();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(state.project).toEqual(before);
    expect(state.error).toBeTruthy();
    expect(state.generationRecovery?.pausedAtOutputLimit).toBeUndefined();
    expect(state.authoringActivity.at(-1)?.kind).toBe("failed");
  });
});
