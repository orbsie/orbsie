import type { GameSession } from "./game-session";
import type { PlayerState } from "./gameplay";
import { createGridNavigationGeometry } from "./grid-navigation-geometry";
import { findGridRoute } from "./grid-route-search";
import type { Project } from "./protocol";

export type GridBlockerCheckResult = {
  status: "passed" | "failed" | "inconclusive";
  reason:
    | "blocks-target"
    | "bypass"
    | "unreachable-when-open"
    | "blocker-unavailable"
    | "target-unavailable"
    | "unsupported-controller"
    | "search-budget";
};

const SEARCH_BUDGET_MS = 100;
const MAX_SEARCH_STEPS = 4_095;

function result(
  status: GridBlockerCheckResult["status"],
  reason: GridBlockerCheckResult["reason"],
): GridBlockerCheckResult {
  return { status, reason };
}

/** Check whether one ready solid is required to reach a visible target. */
export function measureGridBlocker({
  project,
  session,
  player,
  time,
  blockerId,
  targetId,
  shouldContinue,
}: {
  project: Project;
  session: GameSession;
  player: PlayerState;
  time: number;
  blockerId: string;
  targetId: string;
  shouldContinue: () => boolean;
}): GridBlockerCheckResult {
  const navigation = createGridNavigationGeometry(
    project,
    session,
    player,
    time,
  );
  if (!navigation) return result("inconclusive", "unsupported-controller");

  const reachesTarget = navigation.touchesTarget(targetId);
  if (!reachesTarget) return result("inconclusive", "target-unavailable");
  if (!navigation.hasSolid(blockerId))
    return result("failed", "blocker-unavailable");

  const deadline = performance.now() + SEARCH_BUDGET_MS;

  const search = (ignoredBlockerId?: string) => {
    if (performance.now() >= deadline || !shouldContinue())
      return { status: "budget" as const };
    return findGridRoute({
      maxSteps: MAX_SEARCH_STEPS,
      shouldContinue: () => performance.now() < deadline && shouldContinue(),
      canStep: navigation.canStep(ignoredBlockerId),
      reachesTarget,
    });
  };

  const closed = search();
  if (closed.status === "budget")
    return result("inconclusive", "search-budget");
  if (closed.status === "found") return result("failed", "bypass");

  const opened = search(blockerId);
  if (opened.status === "budget")
    return result("inconclusive", "search-budget");
  if (opened.status === "found") return result("passed", "blocks-target");
  return result("failed", "unreachable-when-open");
}
