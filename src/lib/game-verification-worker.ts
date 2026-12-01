import {
  installWorldPlaybackAssets,
  type PlaybackAsset,
} from "./asset-playback-catalog";
import { runGameVerification } from "./authoring-playtest";
import type { GameVerificationPlan } from "./game-verification-plan";
import type { Project } from "./protocol";
import {
  installWorldSurfaceMaterials,
  referencedSurfaceMaterialIds,
  type SurfaceMaterialIndex,
} from "./surface-materials";

export type GameplayWitness = Awaited<ReturnType<typeof runGameVerification>>;

export type GameVerificationWorkerRequest = {
  project: Project;
  plan: GameVerificationPlan;
  assetIds: readonly string[];
  assets: readonly PlaybackAsset[];
  surfaceIndex?: SurfaceMaterialIndex;
};

export type GameVerificationWorkerResponse = { result: GameplayWitness | null };

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<GameVerificationWorkerRequest>) => void;
  postMessage: (value: GameVerificationWorkerResponse) => void;
};

scope.onmessage = async ({ data }) => {
  try {
    installWorldPlaybackAssets(
      { schemaVersion: "orbsie.asset-catalog/v1", assets: data.assets },
      data.assetIds,
    );
    installWorldSurfaceMaterials(
      data.surfaceIndex,
      referencedSurfaceMaterialIds(data.project.entities),
    );
    const result = await runGameVerification(
      data.project,
      data.plan,
      new AbortController().signal,
    );
    scope.postMessage({ result });
  } catch {
    scope.postMessage({ result: null });
  }
};
