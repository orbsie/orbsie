import type { GameSession, GameSessionInput } from "./game-session";
import type { GridVerificationRoute } from "./game-verification-plan";
import type { PlayerState } from "./gameplay";
import { createGridNavigationGeometry } from "./grid-navigation-geometry";
import { findGridRoute } from "./grid-route-search";
import type { Project } from "./protocol";

export type GridRouteIssue =
  | "not-found"
  | "budget"
  | "spawn-blocked"
  | "target-unavailable"
  | "controller-unavailable"
  | "replay-incomplete";

type RouteSegment = { frames: number; held: GameSessionInput[]; click?: never };
const SEARCH_BUDGET_MS = 160;

/** Search from the actual player state again after each observed target. */
export function createGridRoutePlayback({
  project,
  route,
  session,
  progress,
  stepSeconds,
  frameBudget,
  shouldContinue,
}: {
  project: Project;
  route: GridVerificationRoute;
  session: GameSession;
  progress: () => { player: PlayerState; frames: number; completed: number };
  stepSeconds: number;
  frameBudget: number;
  shouldContinue: () => boolean;
}) {
  let issue: GridRouteIssue | undefined;
  let blockingEntityId: string | undefined;
  const segments = function* (): Generator<RouteSegment> {
    const controller = project.game?.controller;
    if (controller?.type !== "grid") {
      issue = "controller-unavailable";
      return;
    }
    const settleFrames = route.settleFrames ?? 0;
    const routeFrames = frameBudget - settleFrames;
    if (routeFrames < 1) {
      issue = "budget";
      return;
    }
    // Run the same start rules and spawn contacts as an ordinary playtest.
    yield { frames: 1, held: [] };
    const releaseFrames = Math.ceil(controller.stepSeconds / stepSeconds);
    let searchTime = 0;
    while (progress().completed < route.targets.length) {
      const { player, frames, completed } = progress();
      const remaining = routeFrames - frames;
      const maxSteps = Math.floor(remaining / (releaseFrames + 1));
      if (remaining < 1 || maxSteps < 1 || !shouldContinue()) {
        issue = "budget";
        return;
      }
      const geometry = createGridNavigationGeometry(
        project,
        session,
        player,
        frames * stepSeconds,
      );
      if (!geometry) {
        issue = "controller-unavailable";
        return;
      }
      const reachesTarget = geometry.touchesTarget(route.targets[completed]);
      if (!reachesTarget) {
        issue = "target-unavailable";
        return;
      }
      const searchStart = performance.now();
      const result = findGridRoute({
        maxSteps,
        shouldContinue: () =>
          searchTime + performance.now() - searchStart < SEARCH_BUDGET_MS &&
          shouldContinue(),
        canStep: geometry.canStep(),
        reachesTarget,
      });
      searchTime += performance.now() - searchStart;
      if (result.status !== "found") {
        if (frames === 1) [blockingEntityId] = geometry.blockersAtPlayer();
        issue = blockingEntityId ? "spawn-blocked" : result.status;
        return;
      }
      for (const direction of result.directions) {
        yield { frames: 1, held: [direction] };
        yield { frames: releaseFrames, held: [] };
        if (progress().completed !== completed) break;
      }
      if (progress().completed <= completed) {
        issue = "replay-incomplete";
        return;
      }
    }
    if (settleFrames) yield { frames: settleFrames, held: [] };
  };
  return {
    segments: segments(),
    get issue() {
      return issue;
    },
    get blockingEntityId() {
      return blockingEntityId;
    },
  };
}
