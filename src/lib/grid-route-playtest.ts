import type { GameSession, GameSessionInput } from "./game-session";
import type { GridVerificationRoute } from "./game-verification-plan";
import {
  blockedGridStep,
  solidCollisionBounds,
  touchesEntity,
  type PlayerState,
  type Vec3,
} from "./gameplay";
import { findGridRoute, type GridSearchCell } from "./grid-route-search";
import type { Project } from "./protocol";
import { resolveRuntimeScene, runtimeEntityMatrix } from "./scene-runtime";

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
    const scene = resolveRuntimeScene(project);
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
      const time = frames * stepSeconds;
      const active = project.entities.flatMap((entity) => {
        const effective = session.effectiveEntity(entity);
        if (!effective?.geometry || effective.stage !== "ready") return [];
        const matrix = runtimeEntityMatrix(
          scene,
          entity,
          time,
          session.state?.entityOverrides[entity.id]?.position,
        );
        return [{ effective, matrix }];
      });
      const target = active.find(
        ({ effective }) => effective.id === route.targets[completed],
      );
      if (!target) {
        issue = "target-unavailable";
        return;
      }
      const solids = active.flatMap(({ effective, matrix }) => {
        const solid = solidCollisionBounds(effective, matrix);
        return solid ? [solid] : [];
      });
      const gridOrigin = player.grid?.origin ?? player.position;
      const [column, row] = player.grid?.cell ?? [0, 0];
      const point = ([x, z]: GridSearchCell): Vec3 => [
        gridOrigin[0] + (column + x) * controller.cellSize,
        gridOrigin[1],
        gridOrigin[2] + (row + z) * controller.cellSize,
      ];
      const searchStart = performance.now();
      const result = findGridRoute({
        maxSteps,
        shouldContinue: () =>
          searchTime + performance.now() - searchStart < SEARCH_BUDGET_MS &&
          shouldContinue(),
        canStep(from, to) {
          const start = point(from);
          const end = point(to);
          return (
            blockedGridStep(
              start[0],
              start[2],
              end[0],
              end[2],
              start[1],
              solids,
            ).length === 0
          );
        },
        reachesTarget(from, to) {
          return touchesEntity(
            target.effective,
            point(to),
            time,
            target.matrix,
            point(from),
          );
        },
      });
      searchTime += performance.now() - searchStart;
      if (result.status !== "found") {
        if (frames === 1) {
          const [x, y, z] = player.position;
          [blockingEntityId] = blockedGridStep(x, z, x, z, y, solids);
        }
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
