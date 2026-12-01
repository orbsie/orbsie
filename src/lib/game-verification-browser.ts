import { requirePlaybackAsset } from "./asset-playback-catalog";
import type { GameVerificationPlan } from "./game-verification-plan";
import type {
  GameVerificationWorkerRequest,
  GameVerificationWorkerResponse,
  GameplayWitness,
} from "./game-verification-worker";
import type { Project } from "./protocol";
import {
  makeSurfaceMaterialIndex,
  referencedSurfaceMaterials,
} from "./surface-materials";

const WORKER_TIMEOUT_MS = 6_000;

export async function verifyGameInBackground(
  project: Project,
  plan: GameVerificationPlan,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (typeof Worker === "undefined") {
    const { runGameVerification } = await import("./authoring-playtest");
    return runGameVerification(project, plan, signal);
  }

  const assetIds = [
    ...new Set(
      project.entities.flatMap(({ geometry }) =>
        geometry?.kind === "asset" ? [geometry.assetId] : [],
      ),
    ),
  ];
  const request: GameVerificationWorkerRequest = {
    project,
    plan,
    assetIds,
    assets: assetIds.map(requirePlaybackAsset),
    surfaceIndex: makeSurfaceMaterialIndex(
      referencedSurfaceMaterials(project.entities),
    ),
  };
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(WORKER_TIMEOUT_MS),
  ]);
  const worker = new Worker("/modeling/game-verification-worker.js", {
    type: "module",
  });
  const cleanup = new AbortController();

  try {
    return await new Promise<GameplayWitness>((resolve, reject) => {
      deadline.throwIfAborted();
      deadline.addEventListener("abort", () => reject(deadline.reason), {
        once: true,
        signal: cleanup.signal,
      });
      worker.onmessage = ({
        data,
      }: MessageEvent<GameVerificationWorkerResponse>) => {
        const result = data?.result;
        if (
          !result ||
          result.projectId !== project.id ||
          result.revision !== project.revision ||
          result.seed !== project.seed
        ) {
          reject(Error("Gameplay verification returned an invalid result."));
          return;
        }
        resolve(result);
      };
      worker.onerror = worker.onmessageerror = () => {
        reject(Error("Gameplay verification could not run."));
      };
      worker.postMessage(request);
    });
  } finally {
    cleanup.abort();
    worker.terminate();
  }
}
