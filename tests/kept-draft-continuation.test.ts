import { expect, it } from "vitest";
import { blankProject } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  recoveredGenerationInput,
  type GenerationRun,
} from "../src/lib/generation-journal";
import {
  isFirstBuildConversation,
  keptDraftContinuation,
  splitKeptDraftContinuation,
} from "../src/lib/kept-draft-continuation";

it("asks to finish only what remains and fits the prompt limit", () => {
  const continuation = keptDraftContinuation("Build a harbor market");
  expect(continuation).toMatch(
    /^Continue this request from the kept objects\. .*: Build a harbor market$/,
  );
  const long = "x".repeat(3950);
  expect(keptDraftContinuation(long)).toBe(long);
});

it("recovers the user's own request from a continuation", () => {
  expect(
    splitKeptDraftContinuation(keptDraftContinuation("Build a harbor market")),
  ).toEqual({ continuation: true, request: "Build a harbor market" });
  expect(splitKeptDraftContinuation("Build a harbor market")).toEqual({
    continuation: false,
    request: "Build a harbor market",
  });
  // Text is returned as it is unless it is a continuation.
  expect(splitKeptDraftContinuation("  Add a pier ")).toEqual({
    continuation: false,
    request: "  Add a pier ",
  });
  expect(
    splitKeptDraftContinuation(
      keptDraftContinuation(keptDraftContinuation("Add a pier")),
    ),
  ).toEqual({ continuation: true, request: "Add a pier" });
});

it("recognises the continuation of a build recovered after a reload", () => {
  const project = { ...blankProject(), entities: fixtureEntities() };
  const run: GenerationRun = {
    id: "recovery-run",
    projectId: project.id,
    sequence: 2,
    state: "interrupted",
    checkpoint: { ...project, revision: 2 },
    prompt: "Make a sunny island",
    baseRevision: 0,
    cloudBaselineCurrent: true,
  };
  const { prompt } = recoveredGenerationInput(run);
  expect(prompt).not.toBe(run.prompt);
  expect(splitKeptDraftContinuation(prompt)).toEqual({
    continuation: true,
    request: "Make a sunny island",
  });
});

it("treats a first request and its continuations as the first build", () => {
  const user = (text: string) => ({ role: "user", text });
  const reply = (text: string) => ({ role: "assistant", text });
  const request = "Make a sunny island";
  expect(isFirstBuildConversation([])).toBe(true);
  expect(isFirstBuildConversation([user(request), reply("Ready.")])).toBe(true);
  expect(
    isFirstBuildConversation([
      user(request),
      reply("Stopped. Kept 3 finished objects."),
      user(keptDraftContinuation(request)),
      reply("Done."),
    ]),
  ).toBe(true);
  expect(
    isFirstBuildConversation([
      user(request),
      reply("Ready."),
      user("Add a pier"),
    ]),
  ).toBe(false);
});
