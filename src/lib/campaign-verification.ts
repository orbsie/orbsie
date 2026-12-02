import { runGameVerification } from "./authoring-playtest";
import {
  advanceGameCampaignRun,
  createGameCampaignRun,
  getGameCampaignLevelSeed,
  restoreGameCampaignRun,
  snapshotGameCampaignRun,
  type GameCampaignManifest,
  type GameCampaignRun,
} from "./game-campaign";
import type { GameProgramState } from "./game-program";
import {
  missingGameVerificationCoverage,
  type GameVerificationPlan,
} from "./game-verification-plan";
import type { Project } from "./protocol";

export type CampaignPlayableStage = {
  levelId: string;
  project: Project;
  verification: GameVerificationPlan;
};

export async function verifyCampaignLevel(
  stage: CampaignPlayableStage,
  manifest: GameCampaignManifest,
  run: GameCampaignRun,
  signal: AbortSignal,
) {
  if (
    run.status !== "playing" ||
    run.levelId !== stage.levelId ||
    !stage.project.game
  )
    return {
      passed: false as const,
      witness: "Build a playable scene for the current level.",
    };
  const entry = getGameCampaignLevelSeed(
    manifest,
    run,
    stage.project.game.modules,
  );
  if (!entry)
    return {
      passed: false as const,
      witness: "The level's entry state is incompatible with the campaign.",
    };

  const missing = missingGameVerificationCoverage(
    stage.project.game,
    stage.verification,
    "",
  );
  if (missing.length)
    return {
      passed: false as const,
      witness: `Verify the following level mechanics: ${missing.join(", ")}.`,
    };

  let outcome: GameProgramState | undefined;
  const report = await runGameVerification(
    stage.project,
    stage.verification,
    signal,
    {
      entry,
      onWon: (_caseId, state) => {
        outcome ??= state;
      },
    },
  );
  if (report.status !== "passed" || !outcome) {
    const checks = report.cases.flatMap(({ checks }) =>
      checks
        .filter(({ status }) => status !== "passed")
        .map(({ type, status }) => `${type} (${status})`),
    );
    return {
      passed: false as const,
      witness: checks.length
        ? `Fix these checks for the existing route: ${[...new Set(checks)].join(", ")}.`
        : "Add a reachable objective and a positive trace that completes it.",
    };
  }
  return {
    passed: true as const,
    witness: "Controls, objective, and restart passed.",
    outcome,
  };
}

/** Follow the exact earned state through every level and reload the entry save. */
export async function verifyCampaignRoute(
  manifest: GameCampaignManifest,
  stages: readonly CampaignPlayableStage[],
  signal: AbortSignal,
) {
  let run = createGameCampaignRun(manifest, "verification-run");
  for (const stage of stages) {
    signal.throwIfAborted();
    const verified = await verifyCampaignLevel(stage, manifest, run, signal);
    if (!verified.passed) return { ...verified, levelId: stage.levelId };
    run = advanceGameCampaignRun(
      manifest,
      run,
      {
        runId: run.runId,
        levelId: run.levelId,
        attempt: run.attempt,
        result: verified.outcome,
      },
      (levelId) => stages.some((item) => item.levelId === levelId),
    );
    const restored = restoreGameCampaignRun(
      manifest,
      snapshotGameCampaignRun(run),
    );
    if (!restored)
      return {
        passed: false as const,
        levelId: stage.levelId,
        witness: "The next stage could not restore its entry save.",
      };
    run = restored;
  }
  return run.status === "completed"
    ? {
        passed: true as const,
        witness:
          "The campaign completed with its carried progress after reload.",
        run,
      }
    : {
        passed: false as const,
        witness: "The verified route has no playable campaign ending.",
        run,
      };
}
