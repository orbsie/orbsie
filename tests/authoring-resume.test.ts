import { afterEach, describe, expect, it, vi } from "vitest";
import { validateAuthoringResume } from "../src/lib/authoring-resume";
import {
  isGameCreationRequest,
  needsGameplayVerification,
} from "../src/lib/authoring-game-intent";
import { blankProject, type Project } from "../src/lib/protocol";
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
  it("preserves the existing plan and emits only newly completed steps", async () => {
    const records = [
      {
        type: "reserve_entity",
        entity: { id: "trim", label: "Trim", position: [0, 0, 0] },
      },
      { type: "set_geometry", id: "trim", geometry: { kind: "crystal" } },
      { type: "authoring_step", version: 1, stepId: "core" },
      { type: "authoring_step", version: 1, stepId: "polish" },
      { type: "commit_revision", message: "Detail added." },
    ];
    const content = JSON.stringify({ commands: records });
    const fetcher = vi.fn(
      async () =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const stream = await generateCommands({
      provider: "openai",
      model: "gpt-6-astra",
      key: "synthetic-resume-key",
      prompt: "Continue building",
      project: project(),
      signal: new AbortController().signal,
      authoringPlan: true,
      authoringCheckpoints: true,
      authoringResume: { completedStepIds: ["core"] },
      outputFormat: "json-object",
    });
    const text = await new Response(stream).text();
    const output = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(output.filter((record) => record.type === "authoring_step")).toEqual(
      [{ type: "authoring_step", version: 1, stepId: "polish" }],
    );
    expect(output.at(-1)).toMatchObject({ type: "commit_revision" });
    expect(fetcher).toHaveBeenCalledOnce();
    const body = JSON.parse(
      String(
        (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body,
      ),
    );
    expect(body.messages[0].content).toContain('Completed step IDs: ["core"]');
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
