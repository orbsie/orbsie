import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ values: new Map<string, any>() }));
vi.mock("idb-keyval", () => ({
  get: async (key: string) => structuredClone(db.values.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    db.values.set(key, structuredClone(change(db.values.get(key))));
  },
  clear: async () => db.values.clear(),
}));

import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import { compileAuthoringPlan } from "../src/lib/authoring-plan";
import { evaluateAuthoringContract } from "../src/lib/authoring-contract";
import { wasFollowUpApplied } from "../src/lib/follow-up-draft";
import type { LocalBuildResume } from "../src/lib/local-build-checkpoint";
import {
  compactProjectMessages,
  isMessageSummary,
  PROJECT_MESSAGE_CAP,
} from "../src/lib/kept-draft";

let orb: typeof import("../src/lib/store").useOrb;

function longLivedWorld(count: number): Project {
  return projectSchema.parse({
    ...blankProject(),
    title: "Long-lived garden",
    revision: count,
    entities: [{ ...fixtureEntities()[0], stage: "ready" }],
    messages: Array.from({ length: count }, (_, index) =>
      index % 2 === 0
        ? { role: "user", text: `Request ${index / 2 + 1}` }
        : { role: "assistant", text: `Reply ${(index + 1) / 2}` },
    ),
  });
}

function relayEdit(id: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          [
            { type: "set_material", id, color: "#ff66aa" },
            { type: "commit_revision", message: "The tree is pink now." },
          ]
            .map((record) => JSON.stringify(record))
            .join("\n") + "\n",
        ),
    ),
  );
}

beforeEach(async () => {
  db.values.clear();
  vi.unstubAllGlobals();
  vi.resetModules();
  orb = (await import("../src/lib/store")).useOrb;
}, 60_000);

it.each([498, 499, 500])(
  "keeps a world with %i messages editable",
  async (count) => {
    const world = longLivedWorld(count);
    expect(await orb.getState().load(world)).toBe(true);
    relayEdit(world.entities[0].id);

    const result = await orb.getState().run("Make the tree pink");

    const state = orb.getState();
    expect(state.error).toBe("");
    expect(result).toEqual({
      projectId: world.id,
      revision: state.project.revision,
    });
    expect(state.project.entities[0].color).toBe("#ff66aa");
    const messages = state.project.messages;
    expect(messages.length).toBeLessThanOrEqual(PROJECT_MESSAGE_CAP);
    expect(messages.filter(isMessageSummary)).toHaveLength(1);
    expect(messages[0].text).toMatch(
      new RegExp(
        `^Earlier conversation \\(${count - 400} messages\\) summarized\\.`,
      ),
    );
    expect(messages.slice(-2)).toEqual([
      { role: "user", text: "Make the tree pink" },
      { role: "assistant", text: "The tree is pink now." },
    ]);
    // The newest 400 earlier messages stay verbatim.
    expect(messages.slice(1, -2)).toEqual(world.messages.slice(-400));
    // The saved world still parses under the unchanged schema cap.
    expect(projectSchema.safeParse(state.project).success).toBe(true);
    expect(state.history.at(-1)?.messages[0]).toEqual(messages[0]);
  },
);

it("leaves short transcripts untouched", () => {
  const world = longLivedWorld(40);
  expect(compactProjectMessages(world)).toBe(world);
});

it("folds an earlier summary into one summary entry", () => {
  const once = compactProjectMessages(longLivedWorld(500));
  expect(once.messages).toHaveLength(401);
  const grown = projectSchema.parse({
    ...once,
    messages: [
      ...once.messages,
      ...Array.from({ length: 98 }, (_, index) => ({
        role: index % 2 ? "assistant" : "user",
        text: `Later ${index}`,
      })),
    ],
  });
  const twice = compactProjectMessages(grown);
  expect(twice.messages).toHaveLength(401);
  expect(twice.messages.filter(isMessageSummary)).toHaveLength(1);
  // 100 originally folded + 98 newly folded (the old summary is absorbed).
  expect(twice.messages[0].text).toMatch(
    /^Earlier conversation \(198 messages\) summarized\./,
  );
  expect(twice.messages[0].text.length).toBeLessThanOrEqual(5000);
});

it("records a queued follow-up at the index its request lands on after compaction", async () => {
  const world = longLivedWorld(500);
  expect(await orb.getState().load(world)).toBe(true);
  relayEdit(world.entities[0].id);
  // submit() records this index before run() folds the transcript.
  const messageIndex = compactProjectMessages(world).messages.length;

  await orb.getState().run("Make the tree pink");

  const saved = orb.getState().project;
  expect(saved.messages[messageIndex]).toEqual({
    role: "user",
    text: "Make the tree pink",
  });
  const draft = {
    projectId: world.id,
    accountId: null,
    text: "Make the tree pink",
    selected: null,
    attempt: { revision: world.revision, messageIndex },
  };
  expect(wasFollowUpApplied(draft, saved)).toBe(true);
  // The pre-compaction index would bring an applied follow-up back.
  expect(
    wasFollowUpApplied(
      { ...draft, attempt: { ...draft.attempt, messageIndex: 500 } },
      saved,
    ),
  ).toBe(false);
});

it("continues a held build checkpoint with a long transcript as a resume", async () => {
  const plan = compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "object",
      design: { purpose: "An editable platform", scale: "One metre wide" },
      requirements: [
        {
          id: "width",
          kind: "entity-dimensions",
          target: "platform",
          axis: "x",
          min: 0.99,
          max: 1.01,
        },
        { id: "silhouette", kind: "visual", summary: "A crisp silhouette" },
      ],
      steps: [
        {
          id: "build",
          summary: "Build the platform",
          targets: ["platform"],
          dependsOn: [],
          requirements: ["width", "silhouette"],
        },
      ],
    },
    [],
  );
  const project = projectSchema.parse({
    ...longLivedWorld(495),
    entities: [
      {
        id: "platform",
        label: "Platform",
        position: [0, 0, 0],
        geometry: { kind: "platform", detail: "refined" },
        stage: "ready",
      },
    ],
  });
  project.authoring = {
    plan,
    progress: evaluateAuthoringContract(plan, project),
  };
  const resume = {
    version: 1,
    runId: crypto.randomUUID(),
    sequence: 2,
    prompt: "Build a platform. Make the platform silhouette crisp.",
    plan,
    completedStepIds: ["build"],
    remainingRequirementIds: ["silhouette"],
  } satisfies LocalBuildResume;
  db.values.set("orbsie-history", {
    [project.id]: { project, buildResume: resume, history: [], future: [] },
  });
  expect(await orb.getState().load(project)).toBe(true);
  const held = orb.getState().generationRecovery!;
  expect(held.localBuildCheckpoint).toBe(true);
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json(
      { error: "No allowance remains", code: "FREE_LIMIT_REACHED" },
      { status: 429 },
    ),
  );
  vi.stubGlobal("fetch", fetcher);

  await orb.getState().run(held.prompt, {
    provider: "free",
    model: "",
    key: "",
    authoringPlan: true,
    authoringCheckpoints: true,
  });

  const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
  // The run resumed the checkpoint instead of starting a fresh edit, on a
  // transcript folded under the cap.
  expect(body.authoringResume).toEqual({ completedStepIds: ["build"] });
  expect(body.project.messages.length).toBeLessThanOrEqual(PROJECT_MESSAGE_CAP);
  expect(body.project.messages.filter(isMessageSummary)).toHaveLength(1);
  // The refused attempt keeps the checkpoint for the next Continue building.
  expect(orb.getState().generationRecovery).toEqual(
    expect.objectContaining({
      localBuildCheckpoint: true,
      prompt: held.prompt,
    }),
  );
});
