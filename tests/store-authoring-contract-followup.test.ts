import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => new Map<string, unknown>());

vi.mock("idb-keyval", () => ({
  clear: async () => storage.clear(),
  get: async (key: string) => structuredClone(storage.get(key)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    storage.set(key, structuredClone(change(storage.get(key))));
  },
}));

import { evaluateAuthoringContract } from "../src/lib/authoring-contract";
import {
  compileAuthoringPlan,
  type AuthoringRequirement,
} from "../src/lib/authoring-plan";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { useOrb } from "../src/lib/store";

const originalColor = "#6ead60";
const changeColor = "#3366aa";
const signColor = "#ffaa66";
const entityIds = ["deck", "sign"];
const connection = {
  provider: "openrouter" as const,
  model: "openai/gpt-6-luna",
  key: "synthetic-fixture",
  authoringPlan: true,
  authoringCheckpoints: true,
};

function projectFixture(extra: AuthoringRequirement[] = []): Project {
  const project = projectSchema.parse({
    ...blankProject(),
    revision: 3,
    entities: [
      {
        id: "deck",
        label: "Deck",
        position: [0, 0, 0],
        scale: [2, 1, 1],
        color: originalColor,
        materialRole: "primary",
        stage: "ready",
        geometry: { kind: "platform", detail: "refined" },
      },
      {
        id: "sign",
        label: "Sign",
        position: [2, 1, 0],
        scale: [1, 1, 1],
        color: signColor,
        stage: "ready",
        geometry: { kind: "platform", detail: "refined" },
      },
    ],
  });
  const plan = compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "object",
      design: {
        purpose: "An editable deck and matching sign",
        parts: ["Deck", "Sign"],
      },
      requirements: [
        {
          id: "deck-color",
          kind: "entity-material",
          target: "deck",
          color: originalColor,
          role: "primary",
        },
        {
          id: "deck-width",
          kind: "entity-dimensions",
          target: "deck",
          axis: "x",
          min: 1.99,
          max: 2.01,
        },
        {
          id: "sign-color",
          kind: "entity-material",
          target: "sign",
          color: signColor,
        },
        { id: "sign-ready", kind: "ready-entities", targets: ["sign"] },
        ...extra,
      ],
      steps: [
        {
          id: "deck",
          summary: "Build the deck",
          targets: ["deck"],
          dependsOn: [],
          requirements: ["deck-color", "deck-width"],
        },
        {
          id: "sign",
          summary: "Attach the sign",
          targets: ["sign"],
          dependsOn: ["deck"],
          requirements: [
            "sign-color",
            "sign-ready",
            ...extra.map(({ id }) => id),
          ],
        },
      ],
    },
    entityIds,
  );
  return {
    ...project,
    authoring: { plan, progress: evaluateAuthoringContract(plan, project) },
  };
}

function proposal(...requirements: AuthoringRequirement[]) {
  return compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "object",
      design: { purpose: "The revised finish" },
      requirements,
      steps: [
        {
          id: "deck",
          summary: "Check the revised finish",
          targets: entityIds,
          dependsOn: [],
          requirements: requirements.map(({ id }) => id),
        },
      ],
    },
    entityIds,
  );
}

const changedFinish = {
  id: "blue-deck",
  kind: "entity-material",
  target: "deck",
  color: changeColor,
} as const;
const paintDeck = {
  type: "set_material",
  id: "deck",
  color: changeColor,
  materialRole: "primary",
};
const commit = {
  type: "commit_revision",
  message: "The new finish is applied.",
};

async function openFixture(project: Project) {
  await useOrb.getState().load(project);
  await useOrb.getState().save();
}

async function stream(
  records: readonly unknown[],
  prompt = "Paint this blue",
  selected = "deck",
  provider: "openrouter" | "free" = "openrouter",
) {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response(
        records.map((record) => JSON.stringify(record)).join("\n") + "\n",
        { headers: { "Content-Type": "application/x-ndjson" } },
      ),
  );
  vi.stubGlobal("fetch", fetch);
  const run = useOrb
    .getState()
    .run(
      prompt,
      provider === "free"
        ? { ...connection, provider, model: "", key: "" }
        : connection,
      undefined,
      undefined,
      selected,
    );
  // An edit can wait up to 1.5 seconds for the optional renderer capture.
  await vi.advanceTimersByTimeAsync(1_500);
  const result = await run;
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).not.toHaveProperty(
    "authoringCheckpoints",
  );
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  storage.clear();
});

afterEach(() => {
  useOrb.getState().stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("production store follow-up contracts", () => {
  it("checks and saves the authorized material edit with the original geometry and neighboring requirements", async () => {
    const before = projectFixture();
    const plan = before.authoring!.plan;
    await openFixture(before);
    const result = await stream([
      proposal(
        changedFinish,
        {
          id: "deck-width",
          kind: "entity-dimensions",
          target: "deck",
          axis: "x",
          min: 4,
          max: 5,
        },
        {
          id: "sign-color",
          kind: "entity-material",
          target: "sign",
          color: changeColor,
        },
      ),
      paintDeck,
      commit,
    ]);
    const { authoringActivity, history, project } = useOrb.getState();
    const expected = {
      ...plan,
      requirements: plan.requirements.map((entry) =>
        entry.id === "deck-color" ? { ...entry, color: changeColor } : entry,
      ),
    };
    expect(result).toEqual({
      projectId: before.id,
      revision: before.revision + 2,
    });
    expect(project.authoring?.plan).toEqual(expected);
    expect(project.authoring?.progress).toEqual(
      evaluateAuthoringContract(expected, project),
    );
    expect(project.authoring?.progress?.status).toBe("verified");
    expect(project.entities[0]).toMatchObject({
      scale: [2, 1, 1],
      color: changeColor,
      materialRole: "primary",
    });
    expect(project.entities[1]).toEqual(before.entities[1]);
    expect(history).toEqual([before]);
    expect(authoringActivity.at(-1)?.kind).toBe("completed");
    const library = storage.get("orbsie-library") as Record<string, Project>;
    await useOrb.getState().load(blankProject());
    await useOrb.getState().load(library[before.id]);
    expect(useOrb.getState().project.authoring).toEqual(project.authoring);
  });

  it("keeps the old contract and reports an unmet measurement when the provider omits a plan", async () => {
    const before = projectFixture();
    await openFixture(before);
    expect(await stream([paintDeck, commit])).toBeUndefined();
    const { project, authoringActivity, generationRecovery } =
      useOrb.getState();
    expect(project.entities[0].color).toBe(changeColor);
    expect(project.authoring?.plan).toEqual(before.authoring!.plan);
    expect(project.authoring?.progress).toMatchObject({
      revision: before.revision + 2,
      status: "partial",
      results: [
        {
          requirementId: "deck-color",
          status: "unmet",
          observed: { color: changeColor },
        },
        {
          requirementId: "deck-width",
          status: "verified",
          observed: { meters: 2 },
        },
        { requirementId: "sign-color", status: "verified" },
        { requirementId: "sign-ready", status: "verified" },
      ],
    });
    expect(authoringActivity.at(-1)).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("Still to complete"),
    });
    expect(generationRecovery?.localBuildCheckpoint).toBe(true);
  });

  it("replaces the contract on an explicitly requested whole-world redesign", async () => {
    const before = projectFixture();
    await openFixture(before);
    const replacement = proposal(changedFinish);
    const result = await stream(
      [replacement, { type: "remove_entity", id: "sign" }, paintDeck, commit],
      "Redesign the entire world",
    );
    const { project, history } = useOrb.getState();
    expect(result).toEqual({
      projectId: before.id,
      revision: before.revision + 3,
    });
    expect(project.entities.map(({ id }) => id)).toEqual(["deck"]);
    expect(project.authoring?.plan).toEqual(replacement);
    expect(project.authoring?.progress?.status).toBe("verified");
    expect(history).toEqual([before]);
  });

  it.each(["duplicate", "capacity"] as const)(
    "rejects a %s conflict before applying a scene command",
    async (conflict) => {
      const before = projectFixture(
        conflict === "capacity"
          ? Array.from({ length: 8 }, (_, index) => ({
              id: `visual-${index}`,
              kind: "visual",
              summary: `Optional polish ${index}`,
              optional: true,
            }))
          : [],
      );
      await openFixture(before);
      const snapshots: Project[] = [];
      const unsubscribe = useOrb.subscribe(({ project }) =>
        snapshots.push(project),
      );
      const conflictingPlan =
        conflict === "duplicate"
          ? proposal(changedFinish, {
              ...changedFinish,
              id: "other-color",
              color: "#889900",
            })
          : proposal({
              id: "sign-role",
              kind: "entity-material",
              target: "sign",
              role: "accent",
            });
      const command =
        conflict === "duplicate"
          ? paintDeck
          : { type: "set_material", id: "sign", materialRole: "accent" };
      try {
        expect(
          await stream(
            [conflictingPlan, command, commit],
            conflict === "duplicate"
              ? "Paint this blue"
              : "Change this material role",
            conflict === "duplicate" ? "deck" : "sign",
          ),
        ).toBeUndefined();
      } finally {
        unsubscribe();
      }
      const state = useOrb.getState();
      const message =
        conflict === "duplicate"
          ? "two checks for the same selected property"
          : "do not fit the saved build plan";
      expect(state.error).toContain(message);
      expect(state.authoringActivity.at(-1)).toMatchObject({
        kind: "failed",
        message: expect.stringContaining(message),
      });
      expect(state.project).toEqual(before);
      expect(state.history).toEqual([]);
      expect(snapshots.map(({ revision }) => revision)).toEqual(
        expect.arrayContaining([before.revision]),
      );
      expect(
        snapshots.every(
          ({ revision, entities }) =>
            revision === before.revision &&
            entities[0].color === originalColor &&
            entities[1].materialRole === undefined,
        ),
      ).toBe(true);
      expect(storage.get("orbsie-draft")).toMatchObject({ project: before });
    },
  );
});

it("persists the same mandatory plan for a sponsored OpenRouter edit without another request", async () => {
  const before = projectFixture();
  await openFixture(before);
  await stream(
    [
      proposal(changedFinish),
      {
        type: "set_material",
        id: "deck",
        color: changeColor,
        materialRole: "primary",
      },
      commit,
    ],
    "Paint this blue",
    "deck",
    "free",
  );
  const saved = useOrb.getState().project;
  expect(
    saved.authoring?.plan.requirements.find(({ id }) => id === "deck-color"),
  ).toMatchObject({ color: changeColor, role: "primary" });
  expect(
    saved.authoring?.plan.requirements.find(({ id }) => id === "sign-color"),
  ).toEqual(
    before.authoring?.plan.requirements.find(({ id }) => id === "sign-color"),
  );
});
