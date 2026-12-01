import { describe, expect, it, vi } from "vitest";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import {
  applyOperation,
  blankProject,
  modelCommandSchemaForCapabilities,
  type Cursor,
  type GeneratedGeometryRecipe,
  type ModelCommand,
  type Project,
} from "../src/lib/protocol";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
} from "../src/lib/scene-binding";
import type { AuthoringReviewAdmission } from "../src/lib/server/authoring-run-admission";
import { MAX_EXTENDED_REVIEW_RESULT_BYTES } from "../src/lib/server/authoring-run-limits";
import {
  buildAuthoringReviewResponse,
  continueDetachedAuthoringReview,
} from "../src/lib/server/detached-authoring-review";
import { verifyDetachedGameplay } from "../src/lib/server/detached-gameplay-verification";
import type { SceneReviewExecutionResult } from "../src/lib/server/scene-review-execution";

type DetachedReviewInput = Parameters<
  typeof continueDetachedAuthoringReview
>[0];

const generatedGeometry: GeneratedGeometryRecipe = {
  kind: "generated",
  collision: "none",
  detail: "refined",
  job: {
    backend: "browser-manifold",
    recipe: {
      version: 1,
      revision: 0,
      output: "body",
      nodes: [{ id: "body", kind: "box", size: [1, 1, 1] }],
    },
  },
};
const bakedGeometry: GeneratedGeometryRecipe = {
  ...generatedGeometry,
  model: {
    version: 1,
    sha256: "a".repeat(64),
    bytes: 1024,
    bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
    createdAt: "2026-09-14T00:00:00.000Z",
    source: "browser-manifold",
    kernelVersion: "test",
  },
};
const changeColor: ModelCommand = {
  type: "set_material",
  id: "subject",
  color: "#708090",
};
const changeGeometry: ModelCommand = {
  type: "set_geometry",
  id: "subject",
  geometry: generatedGeometry,
};

function savedProject(): Project {
  return {
    ...blankProject(),
    revision: 3,
    entities: [
      {
        id: "subject",
        label: "Subject",
        stage: "ready",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#ffffff",
        geometry: { kind: "platform", detail: "refined" },
      },
    ],
  };
}

const gameplayPrompt = "Win a point and finish by moving right.";
const gameplayPlan: GameVerificationPlan = {
  version: 1,
  cases: [
    {
      id: "play-and-restart",
      segments: [{ frames: 18, held: ["right"] }],
      checks: [
        { type: "input-response" },
        { type: "score", comparison: "eq", value: 1 },
        { type: "outcome", outcome: "won" },
        { type: "restart" },
      ],
    },
  ],
};

function playableProject(correctInput = true): Project {
  return {
    ...savedProject(),
    game: {
      variables: [],
      rules: [
        {
          id: "finish",
          trigger: { type: "input", action: correctInput ? "right" : "left" },
          conditions: [],
          actions: [{ type: "add_score", amount: 1 }, { type: "win" }],
        },
      ],
    },
  };
}

const testGameplay = (project: Project, signal: AbortSignal) =>
  verifyDetachedGameplay(project, [gameplayPlan], gameplayPrompt, signal);

function simulationData(feedback: string) {
  expect(feedback).toMatch(/^GAMEPLAY SIMULATION: /);
  return JSON.parse(feedback.slice("GAMEPLAY SIMULATION: ".length));
}

it("combines coverage from two passing suites and rejects surplus suites", async () => {
  const project = playableProject();
  const signal = new AbortController().signal;
  const scenario = gameplayPlan.cases[0];
  const controls: GameVerificationPlan = {
    version: 1,
    cases: [
      { ...scenario, id: "controls", checks: scenario.checks.slice(0, 2) },
    ],
  };
  const objective: GameVerificationPlan = {
    version: 1,
    cases: [{ ...scenario, id: "objective", checks: scenario.checks.slice(2) }],
  };

  const evidence = await verifyDetachedGameplay(
    project,
    [controls, objective],
    gameplayPrompt,
    signal,
  );
  expect(evidence?.passed).toBe(true);
  expect(simulationData(evidence!.feedback)).toMatchObject({
    status: "passed",
    missingCoverage: [],
    suites: [
      { status: "passed", cases: [{ id: "controls" }] },
      { status: "passed", cases: [{ id: "objective" }] },
    ],
  });
  await expect(
    verifyDetachedGameplay(
      project,
      [controls, objective, gameplayPlan],
      gameplayPrompt,
      signal,
    ),
  ).resolves.toBeUndefined();
});

it("keeps large gameplay evidence within the feedback limit", async () => {
  const suite: GameVerificationPlan = {
    version: 1,
    cases: Array.from({ length: 4 }, (_, index) => ({
      id: `long-trace-${index}`,
      segments: Array.from({ length: 36 }, () => ({
        frames: 1,
        held: [],
        click: "a".repeat(80),
      })),
      checks: [{ type: "restart" }],
    })),
  };
  const evidence = await verifyDetachedGameplay(
    playableProject(),
    [suite, suite],
    gameplayPrompt,
    new AbortController().signal,
  );
  expect(evidence?.passed).toBe(false);
  expect(Buffer.byteLength(evidence!.feedback)).toBeLessThanOrEqual(24 * 1024);
  const data = simulationData(evidence!.feedback);
  expect(data.suites).toHaveLength(2);
  for (const suite of data.suites) {
    expect(suite.cases).toHaveLength(4);
    expect(suite.cases[0]).not.toHaveProperty("segments");
    expect(suite.cases[0]).toMatchObject({
      id: "long-trace-0",
      checks: [{ type: "restart", observed: "inconclusive" }],
    });
  }
});

async function reviewResult(
  original: Project,
  correction: ModelCommand | null = changeColor,
  verdict: "revise" | "accept" = "revise",
): Promise<SceneReviewExecutionResult> {
  const reviewCorrections = correction ? [correction] : [];
  const corrections: ModelCommand[] = correction
    ? [
        ...reviewCorrections,
        { type: "commit_revision", message: "Corrections applied." },
      ]
    : [];
  let project = original;
  let cursor: Cursor = { runId: "review", sequence: 0, seen: new Set() };
  for (const command of corrections) {
    ({ project, cursor } = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        operationId: String(cursor.sequence + 1),
        sequence: cursor.sequence + 1,
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
  }
  return {
    project,
    corrections,
    reviewedBinding: await createSceneBinding(original),
    binding: await createSceneBinding(project),
    provenance: new Map(),
    review: {
      version: 1,
      projectId: original.id,
      reviewedRevision: original.revision,
      scope: "structural-only",
      verdict,
      summary: "The subject needs review.",
      issues:
        verdict === "revise"
          ? [{ summary: "Update the subject.", entityIds: ["subject"] }]
          : [],
      corrections: reviewCorrections.map((command) =>
        modelCommandSchemaForCapabilities(false, true).parse(command),
      ),
    },
  };
}

function setup(initial: SceneReviewExecutionResult, remainingCalls = 2) {
  let available = remainingCalls;
  const complete = vi
    .fn<AuthoringReviewAdmission["complete"]>()
    .mockResolvedValue(undefined);
  const fail = vi
    .fn<AuthoringReviewAdmission["fail"]>()
    .mockResolvedValue(undefined);
  const leaseActive = vi
    .fn<NonNullable<AuthoringReviewAdmission["extendedLeaseActive"]>>()
    .mockResolvedValue(true);
  const admit = vi
    .fn<DetachedReviewInput["admit"]>()
    .mockImplementation(async (_project, phase) => ({
      runId: "detached-review",
      reviewPhase: phase,
      remainingReviewSlots: --available,
      extendedLeaseActive: leaseActive,
      complete,
      fail,
    }));
  const execute = vi.fn<DetachedReviewInput["execute"]>();
  const controller = new AbortController();
  const input: DetachedReviewInput = {
    initial,
    remainingCalls,
    signal: controller.signal,
    remainingTimeMs: () => 60_000,
    admit,
    execute,
  };
  return { input, controller, admit, execute, complete, fail, leaseActive };
}

describe("continueDetachedAuthoringReview", () => {
  it("ends the run without spending another slot when the proposed correction leaves the scene unchanged", async () => {
    const initial = await reviewResult(savedProject());
    const repeated = await reviewResult(initial.project);
    const { input, admit, execute, complete } = setup(initial, 3);
    execute.mockResolvedValueOnce(repeated);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "repeated-candidate",
      completedPasses: 1,
    });
    expect(admit).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(complete.mock.calls[0]?.[0]).toEqual(initial.binding);
    expect(complete.mock.calls[0]?.[3]).toMatchObject({
      stopReason: "repeated-candidate",
      remainingCalls: 0,
      corrections: [],
      review: { verdict: "revise", corrections: [] },
    });
  });

  it("reviews the exact baked candidate and then the exact archived ordinary correction in the final slot", async () => {
    const initial = await reviewResult(savedProject(), changeGeometry);
    const baked = {
      ...initial.project,
      entities: [{ ...initial.project.entities[0], geometry: bakedGeometry }],
    };
    initial.geometryCheck = {
      status: "baked",
      project: baked,
      assets: new Map(),
      measurements: new Map(),
    };
    const { input, admit, execute, complete, fail, leaseActive } =
      setup(initial);
    const revised = await reviewResult(baked);
    const final = await reviewResult(revised.project, null);
    execute
      .mockImplementationOnce(async () => {
        expect(leaseActive).toHaveBeenCalledTimes(1);
        return revised;
      })
      .mockImplementationOnce(async () => {
        expect(complete).toHaveBeenCalledTimes(1);
        return final;
      });

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "final-review",
      completedPasses: 2,
    });
    expect(admit).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(admit.mock.calls[0][0]).toBe(baked);
    expect(admit.mock.calls[1][0]).toBe(revised.project);
    expect(execute.mock.calls[0]).toEqual([
      baked,
      "review",
      expect.any(AbortSignal),
      initial,
    ]);
    expect(execute.mock.calls[1]).toEqual([
      revised.project,
      "final-review",
      expect.any(AbortSignal),
      revised,
    ]);
    expect(complete).toHaveBeenNthCalledWith(
      1,
      revised.binding,
      false,
      expect.any(AbortSignal),
      {
        review: revised.review,
        corrections: revised.corrections,
        binding: {
          revision: revised.binding.revision,
          digest: revised.binding.digest,
        },
        revision: revised.binding.revision,
        digest: revised.binding.digest,
        scope: "structural-only",
        remainingCalls: 1,
      },
      undefined,
      { before: expect.any(String), after: expect.any(String) },
    );
    expect(complete).toHaveBeenNthCalledWith(
      2,
      final.binding,
      false,
      expect.any(AbortSignal),
      expect.objectContaining({
        review: final.review,
        remainingCalls: 0,
        corrections: [],
      }),
    );
    expect(fail).not.toHaveBeenCalled();
  });

  it("archives acceptance and stops with unspent slots", async () => {
    const initial = await reviewResult(savedProject());
    const { input, admit, execute, complete } = setup(initial, 4);
    const accepted = await reviewResult(initial.project, null, "accept");
    execute.mockResolvedValue(accepted);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "accepted",
      completedPasses: 1,
    });
    expect(admit).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    const response = buildAuthoringReviewResponse(accepted, "review", 3);
    expect(response.remainingCalls).toBe(0);
    expect(complete).toHaveBeenCalledWith(
      accepted.binding,
      true,
      expect.any(AbortSignal),
      response,
    );
  });

  it("uses failed gameplay evidence for correction and tests the next revision before acceptance", async () => {
    const initial = await reviewResult(playableProject(false));
    const revised = await reviewResult(initial.project, {
      type: "set_game",
      game: playableProject().game!,
    });
    const accepted = await reviewResult(revised.project, null, "accept");
    const geometryDigest = await createGameplayGeometryDigest(revised.project);
    const { input, admit, execute, complete, fail } = setup(initial);
    input.verifyGameplay = vi.fn<
      NonNullable<DetachedReviewInput["verifyGameplay"]>
    >(async (project, signal) => {
      expect(admit).toHaveBeenCalledTimes(project === initial.project ? 0 : 1);
      return testGameplay(project, signal);
    });
    execute
      .mockImplementationOnce(
        async (_project, _phase, _signal, _prior, evidence) => {
          expect(evidence?.passed).toBe(false);
          expect(simulationData(evidence!.feedback)).toMatchObject({
            projectId: initial.project.id,
            revision: initial.binding.revision,
            digest: initial.binding.digest,
            seed: initial.project.seed,
            status: "failed",
            missingCoverage: [],
            suites: [
              {
                cases: [
                  {
                    id: "play-and-restart",
                    checks: [
                      { type: "input-response", observed: "passed" },
                      { type: "score", observed: "failed" },
                      { type: "outcome", observed: "failed" },
                      { type: "restart", observed: "passed" },
                    ],
                  },
                ],
              },
            ],
          });
          return revised;
        },
      )
      .mockImplementationOnce(
        async (_project, _phase, _signal, _prior, evidence) => {
          expect(evidence?.passed).toBe(true);
          expect(simulationData(evidence!.feedback)).toMatchObject({
            projectId: revised.project.id,
            revision: revised.binding.revision,
            digest: revised.binding.digest,
            geometryDigest,
            seed: revised.project.seed,
            status: "passed",
            missingCoverage: [],
          });
          return accepted;
        },
      );

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "accepted",
      completedPasses: 2,
    });
    expect(input.verifyGameplay).toHaveBeenNthCalledWith(
      1,
      initial.project,
      input.signal,
    );
    expect(input.verifyGameplay).toHaveBeenNthCalledWith(
      2,
      revised.project,
      input.signal,
    );
    expect(complete.mock.calls[0][3]).not.toHaveProperty(
      "gameplayVerificationDigest",
    );
    expect(complete.mock.calls[1][3]).toHaveProperty(
      "gameplayVerificationDigest",
      geometryDigest,
    );
    expect(fail).not.toHaveBeenCalled();
  });

  it.each(["failed", "inconclusive", "stale", "different generated bounds"])(
    "fails acceptance with %s gameplay evidence before archival",
    async (testCase) => {
      const project = playableProject(testCase !== "failed");
      if (testCase === "different generated bounds")
        project.entities[0].geometry = bakedGeometry;
      const initial = await reviewResult(project);
      const accepted = await reviewResult(initial.project, null, "accept");
      if (testCase === "stale") accepted.binding.digest = "0".repeat(64);
      if (testCase === "different generated bounds") {
        accepted.project = structuredClone(accepted.project);
        const geometry = accepted.project.entities[0].geometry;
        if (geometry?.kind !== "generated" || !geometry.model)
          throw Error("Expected baked geometry.");
        geometry.model.bounds.max[0] += 1;
        expect((await createSceneBinding(accepted.project)).digest).toBe(
          initial.binding.digest,
        );
      }
      const { input, execute, complete, fail } = setup(initial);
      input.verifyGameplay = async (project, signal) => {
        const plan =
          testCase === "inconclusive"
            ? {
                ...gameplayPlan,
                cases: gameplayPlan.cases.map((scenario) => ({
                  ...scenario,
                  checks: scenario.checks.filter(
                    ({ type }) => type !== "score",
                  ),
                })),
              }
            : gameplayPlan;
        const evidence = await verifyDetachedGameplay(
          project,
          [plan],
          gameplayPrompt,
          signal,
        );
        if (testCase === "inconclusive") {
          expect(evidence?.passed).toBe(false);
          expect(simulationData(evidence!.feedback)).toMatchObject({
            status: "inconclusive",
            missingCoverage: ["score"],
            suites: [{ status: "passed" }],
          });
        }
        return evidence;
      };
      execute.mockResolvedValue(accepted);

      await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
        reason: "failed",
        completedPasses: 0,
      });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(complete).not.toHaveBeenCalled();
      expect(fail).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["missing", "aborted", "expired"])(
    "keeps the review slot unspent when gameplay verification is %s",
    async (testCase) => {
      const { input, controller, admit, execute } = setup(
        await reviewResult(playableProject()),
      );
      let remainingTime = 60_000;
      input.remainingTimeMs = () => remainingTime;
      const verifyGameplay = vi.fn<
        NonNullable<DetachedReviewInput["verifyGameplay"]>
      >(async (project, signal) => {
        const pending = verifyDetachedGameplay(
          project,
          testCase === "missing" ? [] : [gameplayPlan],
          gameplayPrompt,
          signal,
        );
        if (testCase === "aborted") controller.abort();
        const evidence = await pending;
        if (testCase === "expired") remainingTime = 19_999;
        return evidence;
      });
      input.verifyGameplay = verifyGameplay;

      await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
        reason: {
          missing: "unverified-candidate",
          aborted: "cancelled",
          expired: "time-budget",
        }[testCase],
        completedPasses: 0,
      });
      expect(verifyGameplay).toHaveBeenCalledOnce();
      const evidence = await verifyGameplay.mock.results[0].value;
      expect(evidence?.passed).toBe(testCase === "expired" ? true : undefined);
      expect(admit).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("preserves the last candidate if a correction removes the game program", async () => {
    const initial = await reviewResult(playableProject());
    const revised = await reviewResult(initial.project, {
      type: "set_game",
      game: null,
    });
    const { input, admit, execute, complete, fail } = setup(initial);
    input.verifyGameplay = testGameplay;
    execute.mockResolvedValue(revised);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "failed",
      completedPasses: 0,
    });
    expect(admit).toHaveBeenCalledTimes(1);
    expect(complete).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it("does not claim a slot after an accepted pass or with no slots left", async () => {
    const saved = savedProject();
    const accepted = setup(await reviewResult(saved, null, "accept"), 4);
    const exhausted = setup(await reviewResult(saved), 0);

    await expect(
      continueDetachedAuthoringReview(accepted.input),
    ).resolves.toEqual({
      reason: "accepted",
      completedPasses: 0,
    });
    await expect(
      continueDetachedAuthoringReview(exhausted.input),
    ).resolves.toEqual({
      reason: "no-remaining-calls",
      completedPasses: 0,
    });
    expect(accepted.admit).not.toHaveBeenCalled();
    expect(exhausted.admit).not.toHaveBeenCalled();
  });

  it.each([
    "game",
    "unfinished entity",
    "missing entity geometry",
    "unavailable worker",
    "unbaked correction",
    "uncached generated model",
    "mismatched binding",
  ])("does not claim a slot for a candidate with %s", async (reason) => {
    const project = savedProject();
    if (reason === "game") project.game = { variables: [], rules: [] };
    if (reason === "unfinished entity") project.entities[0].stage = "coarse";
    if (reason === "missing entity geometry")
      delete project.entities[0].geometry;
    if (reason === "uncached generated model")
      project.entities[0].geometry = generatedGeometry;
    const initial = await reviewResult(
      project,
      reason === "unavailable worker" || reason === "unbaked correction"
        ? changeGeometry
        : changeColor,
    );
    if (reason === "unavailable worker")
      initial.geometryCheck = { status: "unavailable" };
    if (reason === "unbaked correction") {
      // Even a matching digest with model metadata needs the actual worker replay.
      initial.project.entities[0].geometry = bakedGeometry;
    }
    if (reason === "mismatched binding")
      initial.binding.digest = "0".repeat(64);
    const { input, admit, execute } = setup(initial);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "unverified-candidate",
      completedPasses: 0,
    });
    expect(admit).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("archives an unavailable correction for the editor and yields before another admission", async () => {
    const initial = await reviewResult(savedProject());
    const revised = await reviewResult(initial.project, changeGeometry);
    revised.geometryCheck = { status: "unavailable" };
    const { input, admit, execute, complete } = setup(initial);
    execute.mockResolvedValue(revised);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "unverified-candidate",
      completedPasses: 1,
    });
    expect(admit).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      revised.binding,
      false,
      expect.any(AbortSignal),
      expect.objectContaining({
        remainingCalls: 1,
        corrections: revised.corrections,
      }),
      undefined,
      { before: expect.any(String), after: expect.any(String) },
    );
  });

  it("checks the invocation budget immediately before claiming the pass", async () => {
    const { input, admit, execute } = setup(await reviewResult(savedProject()));
    input.remainingTimeMs = vi
      .fn()
      .mockReturnValueOnce(20_000)
      .mockReturnValue(19_999);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "time-budget",
      completedPasses: 0,
    });
    expect(admit).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails a mismatched slot claim without using the provider", async () => {
    const { input, admit, execute, complete, fail, leaseActive } = setup(
      await reviewResult(savedProject()),
    );
    admit.mockResolvedValueOnce({
      runId: "detached-review",
      reviewPhase: "review",
      remainingReviewSlots: 2,
      extendedLeaseActive: leaseActive,
      complete,
      fail,
    });

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "failed",
      completedPasses: 0,
    });
    expect(execute).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it("fails a revoked lease during execution and fences a late result", async () => {
    vi.useFakeTimers();
    try {
      const initial = await reviewResult(savedProject());
      const final = await reviewResult(initial.project, null);
      const { input, admit, execute, complete, fail, leaseActive } = setup(
        initial,
        1,
      );
      const started = Promise.withResolvers<AbortSignal>();
      const late = Promise.withResolvers<SceneReviewExecutionResult>();
      leaseActive
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(Error("Temporary read failure"))
        .mockResolvedValue(false);
      execute.mockImplementation(async (_project, _phase, signal) => {
        started.resolve(signal);
        return late.promise;
      });

      const continuation = continueDetachedAuthoringReview(input);
      const passSignal = await started.promise;
      await vi.advanceTimersByTimeAsync(3000);
      expect(passSignal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(3000);
      expect(passSignal.aborted).toBe(true);
      late.resolve(final);
      await expect(continuation).resolves.toEqual({
        reason: "cancelled",
        completedPasses: 0,
      });
      expect(admit).toHaveBeenCalledTimes(1);
      expect(complete).not.toHaveBeenCalled();
      expect(fail).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never starts the provider after a preflight cancellation or revoked lease", async () => {
    const initial = await reviewResult(savedProject());
    const cancelled = setup(initial);
    cancelled.controller.abort();
    const revoked = setup(initial);
    revoked.leaseActive.mockResolvedValue(false);

    for (const { input, execute, complete } of [cancelled, revoked]) {
      await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
        reason: "cancelled",
        completedPasses: 0,
      });
      expect(execute).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    }
    expect(cancelled.admit).not.toHaveBeenCalled();
    expect(cancelled.fail).not.toHaveBeenCalled();
    expect(revoked.fail).toHaveBeenCalledTimes(1);
  });

  it("preserves the completed pass count and never retries a failed final call", async () => {
    const initial = await reviewResult(savedProject());
    const revised = await reviewResult(initial.project, {
      type: "set_material",
      id: "subject",
      color: "#112233",
    });
    const { input, admit, execute, complete, fail } = setup(initial);
    const failure = Error("Private provider failure");
    execute.mockResolvedValueOnce(revised).mockRejectedValueOnce(failure);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "failed",
      completedPasses: 1,
    });
    expect(admit).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(fail).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("fails an oversized result before advancing the completed binding", async () => {
    const initial = await reviewResult(savedProject());
    const revised = await reviewResult(initial.project);
    revised.review.summary = "é".repeat(MAX_EXTENDED_REVIEW_RESULT_BYTES / 2);
    const { input, execute, complete, fail } = setup(initial);
    execute.mockResolvedValue(revised);

    await expect(continueDetachedAuthoringReview(input)).resolves.toEqual({
      reason: "failed",
      completedPasses: 0,
    });
    expect(complete).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it("does not claim another pass when admission or archival fails", async () => {
    const initial = await reviewResult(savedProject());
    const admissionRejected = setup(initial);
    admissionRejected.admit.mockRejectedValueOnce(
      Error("Conflicting admission"),
    );
    await expect(
      continueDetachedAuthoringReview(admissionRejected.input),
    ).resolves.toEqual({
      reason: "admission-rejected",
      completedPasses: 0,
    });
    expect(admissionRejected.admit).toHaveBeenCalledTimes(1);
    expect(admissionRejected.execute).not.toHaveBeenCalled();
    expect(admissionRejected.fail).not.toHaveBeenCalled();

    const archiveFailure = setup(initial);
    const error = Error("Archive write failed");
    archiveFailure.complete.mockRejectedValueOnce(error);
    archiveFailure.execute.mockResolvedValueOnce(
      await reviewResult(initial.project),
    );
    await expect(
      continueDetachedAuthoringReview(archiveFailure.input),
    ).resolves.toEqual({
      reason: "failed",
      completedPasses: 0,
    });
    expect(archiveFailure.admit).toHaveBeenCalledTimes(1);
    expect(archiveFailure.fail).toHaveBeenCalledExactlyOnceWith(error);
  });
});
