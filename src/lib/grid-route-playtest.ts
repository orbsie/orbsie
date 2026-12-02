import type { AuthoringPlaytestInput } from "./authoring-playtest-input";
import type {
  GameProgram,
  GameProgramAction,
  GameProgramState,
} from "./game-program";
import type { GameSession } from "./game-session";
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

type RouteSegment = AuthoringPlaytestInput["segments"][number];
const SEARCH_BUDGET_MS = 160;

function routePoseChanged(
  before: GameProgramState | undefined,
  after: GameProgramState | undefined,
  entityIds: ReadonlySet<string>,
): boolean {
  if (before?.entityOverrides === after?.entityOverrides) return false;
  for (const id of entityIds) {
    const left = before?.entityOverrides[id];
    const right = after?.entityOverrides[id];
    if (left?.visible === false && right?.visible === false) continue;
    if (
      (left?.visible === false) !== (right?.visible === false) ||
      left?.position !== right?.position ||
      left?.rotation !== right?.rotation ||
      left?.scale !== right?.scale
    )
      return true;
  }
  return false;
}

function routeClocks(
  rules: GameProgram["rules"],
  changesRoute: (action: GameProgramAction) => boolean,
) {
  const clocks = rules.filter(
    ({ trigger }) => trigger.type === "timer" || trigger.type === "countdown",
  );
  const relevant = new Set(
    clocks.filter(({ actions }) => actions.some(changesRoute)),
  );
  // Include clocks that can arm a relevant countdown, including chains.
  for (const { trigger } of relevant) {
    if (trigger.type !== "countdown") continue;
    const { name } = trigger;
    for (const clock of clocks) {
      if (
        clock.actions.some(
          (action) => action.type === "start_countdown" && action.name === name,
        )
      )
        relevant.add(clock);
    }
  }
  return [...relevant];
}

function hasPendingRouteChange(
  state: GameProgramState,
  clocks: ReturnType<typeof routeClocks>,
  entityIds?: ReadonlySet<string>,
): boolean {
  if (entityIds) {
    for (const id of entityIds) {
      if (state.pathStates[id] || state.steering?.[id]) return true;
    }
    if (
      Object.values(state.animations ?? {}).some(({ action }) =>
        entityIds.has(action.entityId),
      )
    )
      return true;
  }
  return clocks.some(({ id, trigger }) =>
    trigger.type === "timer"
      ? trigger.repeat || !state.firedRuleIds.includes(id)
      : trigger.type === "countdown" &&
        Object.hasOwn(state.countdowns ?? {}, trigger.name),
  );
}

/** Search and replay from the live player state and effective scene geometry. */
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
  progress: () => {
    player: PlayerState;
    frames: number;
    completed: number;
    pendingClick?: string;
  };
  stepSeconds: number;
  frameBudget: number;
  shouldContinue: () => boolean;
}) {
  let issue: GridRouteIssue | undefined;
  let blockingEntityId: string | undefined;
  const segments = function* (): Generator<RouteSegment> {
    const game = project.game;
    const controller = game?.controller;
    if (!game || controller?.type !== "grid") {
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
    const stepFrames = releaseFrames + 1;
    const clickTargets = new Set(route.clickTargets);
    let clickGeneration: number | undefined;
    const solidIds = project.entities
      .filter(({ behavior }) => behavior?.type === "solid")
      .map(({ id }) => id);
    let searchTime = 0;
    const withinBudget = (frames: number) =>
      routeFrames - frames >= stepFrames &&
      searchTime < SEARCH_BUDGET_MS &&
      shouldContinue();
    // Only the real verifier advances clocks, physics, and route witnesses.
    function* waitForRouteChange(
      routeChanged: () => boolean,
      pendingChange: (state: GameProgramState) => boolean,
    ): Generator<RouteSegment, boolean> {
      while (!routeChanged()) {
        const state = session.state;
        if (state?.status !== "playing" || !pendingChange(state)) return false;
        if (!withinBudget(progress().frames)) {
          issue = "budget";
          return false;
        }
        yield { frames: 1, held: [] };
      }
      return true;
    }
    while (progress().completed < route.targets.length) {
      const { player, frames, completed } = progress();
      // A reset invalidates the route after any click has already been sent.
      if (
        clickGeneration !== undefined &&
        clickGeneration !== session.resetGeneration &&
        !session.state?.checkpointRespawn
      ) {
        issue = "replay-incomplete";
        return;
      }
      if (!withinBudget(frames)) {
        issue = "budget";
        return;
      }
      issue = undefined;
      const targetId = route.targets[completed];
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
      const touchesTarget = geometry.touchesTarget(targetId);
      const searchState = session.state;
      const generation = session.resetGeneration;
      const entityIds = new Set(
        touchesTarget ? [...solidIds, targetId] : [targetId],
      );
      const target = project.entities.find(({ id }) => id === targetId);
      const behavior = target?.behavior;
      const legacyMotion = (state: GameProgramState | undefined) =>
        behavior?.type === "move" &&
        (behavior.speed ?? 1) > 0 &&
        (behavior.amplitude ?? 0.5) > 0 &&
        state?.entityOverrides[targetId]?.visible !== false &&
        !state?.entityOverrides[targetId]?.position;
      const routeChanged = () => {
        const current = progress();
        return (
          session.resetGeneration !== generation ||
          current.completed !== completed ||
          routePoseChanged(searchState, session.state, entityIds) ||
          (current.frames !== frames && legacyMotion(session.state))
        );
      };
      if (!touchesTarget) {
        issue = "target-unavailable";
        if (
          !target?.geometry ||
          target.stage !== "ready" ||
          (target.geometry.kind === "generated" && !target.geometry.model) ||
          searchState?.entityOverrides[targetId]?.visible !== false
        )
          return;
        const revealClocks = routeClocks(
          game.rules,
          (action) =>
            action.type === "set_visibility" &&
            action.entityId === targetId &&
            action.visible,
        );
        if (
          yield* waitForRouteChange(routeChanged, (state) =>
            hasPendingRouteChange(state, revealClocks),
          )
        )
          continue;
        return;
      }
      const searchStart = performance.now();
      const result = findGridRoute({
        maxSteps: Math.floor((routeFrames - frames) / stepFrames),
        shouldContinue: () =>
          searchTime + performance.now() - searchStart < SEARCH_BUDGET_MS &&
          shouldContinue(),
        canStep: geometry.canStep(),
        reachesTarget: clickTargets.has(targetId)
          ? (from, to) =>
              (from[0] !== to[0] || from[1] !== to[1]) &&
              touchesTarget(from, to)
          : touchesTarget,
      });
      searchTime += performance.now() - searchStart;
      let changedDuringReplay = false;
      if (result.status !== "found") {
        if (frames === 1) [blockingEntityId] = geometry.blockersAtPlayer();
        issue = blockingEntityId ? "spawn-blocked" : result.status;
        if (issue === "spawn-blocked") return;
      } else {
        if (!result.directions.length) yield { frames: 1, held: [] };
        for (const direction of result.directions) {
          const [x, , z] = progress().player.position;
          yield { frames: 1, held: [direction] };
          const [nextX, , nextZ] = progress().player.position;
          changedDuringReplay ||= routeChanged();
          const reachedOnPress = progress().pendingClick === targetId;
          if (!reachedOnPress) yield { frames: releaseFrames, held: [] };
          if (
            session.resetGeneration === generation &&
            session.state?.status === "playing" &&
            progress().pendingClick === targetId
          ) {
            if (progress().frames >= routeFrames || !shouldContinue()) {
              issue = "budget";
              return;
            }
            clickGeneration = generation;
            // Use a neutral release frame when the press reached the target.
            yield { frames: 1, held: [], click: targetId };
            if (
              session.resetGeneration !== generation &&
              !session.state?.checkpointRespawn
            ) {
              issue = "replay-incomplete";
              return;
            }
            if (reachedOnPress && releaseFrames > 1)
              yield { frames: releaseFrames - 1, held: [] };
          }
          if (
            (x === nextX && z === nextZ) ||
            session.resetGeneration !== generation ||
            progress().completed !== completed
          )
            break;
        }
        if (progress().completed > completed) continue;
        issue = "replay-incomplete";
      }

      if (changedDuringReplay || routeChanged()) continue;
      // A clipped search can miss a route that opens later. Waiting still
      // requires a pending route change and enough time for another step.
      const clocks = routeClocks(
        game.rules,
        (action) =>
          action.type === "reset" ||
          action.type === "respawn_checkpoint" ||
          ("entityId" in action &&
            action.type !== "set_color" &&
            action.type !== "stop_motion" &&
            entityIds.has(action.entityId)),
      );
      if (
        !(yield* waitForRouteChange(
          routeChanged,
          (state) =>
            legacyMotion(state) ||
            hasPendingRouteChange(state, clocks, entityIds),
        ))
      )
        return;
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
