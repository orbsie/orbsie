import { expect, it } from "vitest";
import { blankProject } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import {
  recoveredGenerationInput,
  type GenerationRun,
} from "../src/lib/generation-journal";
import {
  continuesKeptRequest,
  isFirstBuildConversation,
  isLaunchBuild,
  keptDraftContinuation,
  keptDraftRequestEdit,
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

it("keeps the continuation around an edited kept request", () => {
  const kept = keptDraftContinuation(
    "Make an island with five crystals and a pond",
  );
  const edited = keptDraftRequestEdit(
    kept,
    "Make an island with six crystals and a pond",
  );
  expect(edited).toMatch(
    /^Continue this request from the kept objects\. Preserve completed objects and finish only what remains: Make an island with six crystals and a pond$/,
  );
  expect(splitKeptDraftContinuation(edited)).toEqual({
    continuation: true,
    request: "Make an island with six crystals and a pond",
  });
  // A build recovered after a reload keeps its own framing.
  const recovered =
    "Continue this request from the recovered world. Preserve completed objects and finish only what remains: Make a sunny island";
  expect(keptDraftRequestEdit(recovered, "Make a rainy island")).toBe(
    "Continue this request from the recovered world. Preserve completed objects and finish only what remains: Make a rainy island",
  );
  // Text that is not a continuation, or an edit too long to frame, is sent
  // as the user wrote it.
  expect(keptDraftRequestEdit("Make a sunny island", "Add a pier")).toBe(
    "Add a pier",
  );
  const long = "x".repeat(3950);
  expect(keptDraftRequestEdit(kept, long)).toBe(long);
});

it("recognises a kept build's continuation, as it is or edited", () => {
  const kept = keptDraftContinuation("Make an island with five crystals");
  expect(continuesKeptRequest(kept, kept)).toBe(true);
  expect(
    continuesKeptRequest(
      kept,
      keptDraftRequestEdit(kept, "Make an island with six crystals"),
    ),
  ).toBe(true);
  // The request alone, another build's framing, or the framing with no
  // request does not continue it.
  expect(continuesKeptRequest(kept, "Make an island with six crystals")).toBe(
    false,
  );
  expect(
    continuesKeptRequest(
      kept,
      "Continue this request from the recovered world. Preserve completed objects and finish only what remains: Make an island",
    ),
  ).toBe(false);
  expect(
    continuesKeptRequest(kept, kept.slice(0, kept.indexOf(": ") + 2)),
  ).toBe(false);
  expect(continuesKeptRequest("Make an island", "Make an island")).toBe(true);
  expect(continuesKeptRequest("Make an island", "Make a pond")).toBe(false);
});

it("calls only a world built from nothing a launch", () => {
  const user = (text: string) => ({ role: "user", text });
  const reply = (text: string) => ({ role: "assistant", text });
  const empty = { entities: [] };
  const built = { entities: fixtureEntities() };
  const first = [user("Make a sunny island"), reply("Ready.")];
  // An empty world, before and after its first build.
  expect(
    isLaunchBuild({ project: { ...empty, messages: [] }, history: [] }),
  ).toBe(true);
  expect(
    isLaunchBuild({ project: { ...built, messages: first }, history: [empty] }),
  ).toBe(true);
  // The first change to a starter or an imported model is not.
  expect(
    isLaunchBuild({ project: { ...built, messages: first }, history: [built] }),
  ).toBe(false);
  expect(
    isLaunchBuild({ project: { ...built, messages: [] }, history: [] }),
  ).toBe(false);
  // Nor is a second request.
  expect(
    isLaunchBuild({
      project: { ...built, messages: [...first, user("Add a pier")] },
      history: [empty, built],
    }),
  ).toBe(false);
});
