import { afterEach, describe, expect, it, vi } from "vitest";
import { validateAuthoringResume } from "../src/lib/authoring-resume";
import {
  isGameCreationRequest,
  needsGameplayVerification,
} from "../src/lib/authoring-game-intent";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";

const project = (): Project => ({
  ...blankProject(),
  authoring: {
    plan: {
      type: "authoring_plan",
      version: 1,
      intent: "world",
      requirements: [
        { id: "core", kind: "ready-entities", targets: ["core"] },
        { id: "polish", kind: "ready-entities", targets: ["trim"] },
      ],
      steps: [
        {
          id: "core",
          summary: "Build core",
          targets: ["core"],
          dependsOn: [],
          requirements: ["core"],
        },
        {
          id: "polish",
          summary: "Add detail",
          targets: ["trim"],
          dependsOn: ["core"],
          requirements: ["polish"],
        },
      ],
    },
  },
});
afterEach(() => vi.unstubAllGlobals());

async function runResume(
  commands: unknown[],
  saved = project(),
  prompt = "Continue building",
) {
  const content = JSON.stringify({ commands });
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => {
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  vi.stubGlobal("fetch", fetcher);
  const stream = await generateCommands({
    provider: "openai",
    model: "gpt-6-astra",
    key: "synthetic-resume-key",
    prompt,
    project: saved,
    signal: new AbortController().signal,
    authoringPlan: true,
    authoringCheckpoints: true,
    authoringResume: { completedStepIds: ["core"] },
    outputFormat: "json-object",
  });
  const output = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(fetcher).toHaveBeenCalledOnce();
  const body = JSON.parse(String(fetcher.mock.calls[0][1].body));
  return { output, body };
}

describe("saved build continuation", () => {
  it.each([
    { ids: ["missing"] },
    { ids: ["polish"] },
    { ids: ["core", "core"] },
  ])("rejects invalid cursor %j", ({ ids }) => {
    expect(() =>
      validateAuthoringResume(project(), { completedStepIds: ids }),
    ).toThrow();
  });
  it("requires a saved plan and rejects extra cursor authority", () => {
    expect(() =>
      validateAuthoringResume(blankProject(), { completedStepIds: [] }),
    ).toThrow();
    expect(() =>
      validateAuthoringResume(project(), {
        completedStepIds: [],
        verified: true,
      }),
    ).toThrow();
  });
  it("forwards a corrected checklist report and skips previously completed steps", async () => {
    const { output, body } = await runResume([
      { type: "authoring_step", version: 1, stepId: "core" },
      {
        type: "reserve_entity",
        entity: { id: "trim", label: "Trim", position: [0, 0, 0] },
      },
      { type: "authoring_step", version: 1, stepId: "polish" },
      { type: "set_geometry", id: "trim", geometry: { kind: "crystal" } },
      { type: "authoring_step", version: 1, stepId: "polish" },
      { type: "authoring_step", version: 1, stepId: "polish" },
      { type: "commit_revision", message: "Detail added." },
    ]);
    expect(output.map(({ type, stepId }) => stepId ?? type)).toEqual([
      "reserve_entity",
      "polish",
      "set_geometry",
      "polish",
      "commit_revision",
    ]);
    expect(body.messages[0].content).toContain('Completed step IDs: ["core"]');
  });

  it("continues the whole plan when the original prompt names multiple saved objects", async () => {
    const saved = projectSchema.parse({
      ...project(),
      entities: [
        { id: "core", label: "Gate" },
        { id: "beacon", label: "Beacon" },
      ].map((entity) => ({
        ...entity,
        position: [0, 0, 0],
        stage: "ready",
        geometry: { kind: "crystal" },
      })),
    });
    const { output, body } = await runResume(
      [{ type: "commit_revision", message: "Detail retained." }],
      saved,
      "Continue the saved plan.\n\nMake the Gate taller and paint the Beacon red.",
    );
    expect(output.at(-1)).toMatchObject({ type: "commit_revision" });
    expect(JSON.parse(body.messages[1].content)).not.toHaveProperty(
      "editScope",
    );
  });
});

describe("game genre delivery intent", () => {
  it.each([
    "build pacman in 3d",
    "Create a maze chase",
    "Make a tower defense",
    "build a platformer",
    "Make an endless runner",
  ])("requires play for %s", (prompt) => {
    expect(isGameCreationRequest(prompt)).toBe(true);
    const scene = blankProject();
    expect(
      needsGameplayVerification(prompt, scene, scene, false, false, false),
    ).toBe(true);
  });
  it.each([
    "Model a maze-chase courier figurine, no gameplay",
    "Build a Pac-Man statue",
    "Make a 3D model of pacman",
    "Build a maze chase diorama",
    "Make a maze chase without gameplay",
    "Make this pacman yellow",
    "Can you make a platformer?",
  ])("preserves object or edit intent for %s", (prompt) => {
    expect(isGameCreationRequest(prompt)).toBe(false);
  });
});
