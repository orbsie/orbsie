import {
  MAX_SCENE_GAMEPLAY_SUITES,
  sceneGameplayVerificationPlans,
} from "../interaction-prefabs";
import { runGameVerification } from "../authoring-playtest";
import {
  gameVerificationPlanSchema,
  missingGameVerificationCoverage,
  type GameVerificationPlan,
} from "../game-verification-plan";
import type { Project } from "../protocol";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
} from "../scene-binding";

const MAX_GAMEPLAY_FEEDBACK_BYTES = 24 * 1024;

export type DetachedGameplayEvidence = {
  feedback: string;
  passed: boolean;
  geometryDigest: string;
};

type GameplayWitness = Awaited<ReturnType<typeof runGameVerification>>;

function summarizeSuite(
  plan: GameVerificationPlan,
  witness: GameplayWitness,
  includeTrace: boolean,
) {
  return {
    status: witness.status,
    cases: plan.cases.map(({ id, checks, ...trace }, caseIndex) => {
      const { frames, route, checks: observed } = witness.cases[caseIndex];
      return {
        id,
        frames,
        route,
        ...(includeTrace
          ? trace
          : {
              nextTarget:
                route && "gridRoute" in trace
                  ? trace.gridRoute.targets[route.completed]
                  : undefined,
            }),
        checks: checks.map((check, index) => {
          const { status, traversal, neutralCollected, neutralWin, blocker } =
            observed[index];
          return {
            ...(includeTrace || check.type !== "traverse"
              ? check
              : {
                  type: check.type,
                  nextWaypoint: check.waypoints[traversal?.completed ?? 0],
                }),
            observed: status,
            traversal,
            neutralCollected,
            neutralWin,
            blocker,
          };
        }),
      };
    }),
  };
}

/** Run the declared suites against one saved candidate before claiming a review slot. */
export async function verifyDetachedGameplay(
  project: Project,
  plans: readonly GameVerificationPlan[],
  prompt: string,
  signal: AbortSignal,
): Promise<DetachedGameplayEvidence | undefined> {
  if (!project.game || plans.length > MAX_SCENE_GAMEPLAY_SUITES) return;
  try {
    signal.throwIfAborted();
    const suites = sceneGameplayVerificationPlans(
      project,
      plans.map((plan) => gameVerificationPlanSchema.parse(plan)),
    );
    if (!suites.length) return;
    const [{ projectId, revision, digest }, geometryDigest] = await Promise.all(
      [createSceneBinding(project), createGameplayGeometryDigest(project)],
    );
    const { seed } = project;
    const witnesses: GameplayWitness[] = [];
    for (const suite of suites) {
      const witness = await runGameVerification(project, suite, signal);
      if (
        witness.projectId !== projectId ||
        witness.revision !== revision ||
        witness.digest !== digest ||
        witness.seed !== seed
      )
        return;
      witnesses.push(witness);
    }
    signal.throwIfAborted();

    const missingCoverage = missingGameVerificationCoverage(
      project.game,
      { version: 1, cases: suites.flatMap(({ cases }) => cases) },
      prompt,
    );
    const status = witnesses.some((witness) => witness.status === "failed")
      ? "failed"
      : missingCoverage.length ||
          witnesses.some((witness) => witness.status === "inconclusive")
        ? "inconclusive"
        : "passed";
    const feedbackFor = (includeTrace: boolean) =>
      `GAMEPLAY SIMULATION: ${JSON.stringify({
        projectId,
        revision,
        digest,
        geometryDigest,
        seed,
        status,
        missingCoverage,
        suites: suites.map((suite, i) =>
          summarizeSuite(suite, witnesses[i], includeTrace),
        ),
      })}`;
    let feedback = feedbackFor(true);
    if (Buffer.byteLength(feedback) > MAX_GAMEPLAY_FEEDBACK_BYTES)
      feedback = feedbackFor(false);
    if (Buffer.byteLength(feedback) <= MAX_GAMEPLAY_FEEDBACK_BYTES)
      return { feedback, passed: status === "passed", geometryDigest };
  } catch {
    // A failed or cancelled runner cannot provide usable review evidence.
  }
}
