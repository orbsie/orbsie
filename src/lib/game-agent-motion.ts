import {
  clearGameAgentSegment,
  findGameAgentPath,
  type NavigationObstacle,
  type NavigationPoint,
} from "./game-agent-navigation";
import type {
  GameProgramEntityOverride,
  GameProgramState,
  GameProgramSteering,
} from "./game-program";
import { solidCollisionBounds, type Vec3 } from "./gameplay";
import type { Project } from "./protocol";
import { resolveRuntimeScene, runtimeEntityMatrix } from "./scene-runtime";

const REPLAN_SECONDS = 0.25;
const GOAL_DRIFT_METERS = 0.5;
const MIN_STEP_METERS = 1e-7;
const MAX_REPLANS_PER_TICK = 2;

type AgentRoute = {
  policy: GameProgramSteering;
  project: Project;
  goal: NavigationPoint;
  points: readonly NavigationPoint[];
  nextWaypoint: number;
  plannedAt: number;
};

function distance(a: NavigationPoint, b: NavigationPoint) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function motionGoal(
  start: NavigationPoint,
  target: NavigationPoint,
  policy: GameProgramSteering,
): NavigationPoint | undefined {
  const dx = target[0] - start[0];
  const dz = target[1] - start[1];
  const separation = Math.hypot(dx, dz);
  if (separation > policy.range) return undefined;
  if (policy.mode === "follow") {
    if (separation <= policy.stopDistance + MIN_STEP_METERS) return undefined;
    const fraction = (separation - policy.stopDistance) / separation;
    return [start[0] + dx * fraction, start[1] + dz * fraction];
  }
  const distanceToBoundary = Math.min(8, policy.range - separation);
  return separation <= MIN_STEP_METERS
    ? [start[0] + distanceToBoundary, start[1]]
    : [
        start[0] - (dx / separation) * distanceToBoundary,
        start[1] - (dz / separation) * distanceToBoundary,
      ];
}

function clearFleeAlternative(
  start: NavigationPoint,
  goal: NavigationPoint,
  obstacles: readonly NavigationObstacle[],
): NavigationPoint | undefined {
  const dx = goal[0] - start[0];
  const dz = goal[1] - start[1];
  const diagonal = Math.SQRT1_2;
  const scaled = 0.5 * diagonal;
  const alternatives: NavigationPoint[] = [
    [start[0] + (dx - dz) * scaled, start[1] + (dx + dz) * scaled],
    [start[0] + (dx + dz) * scaled, start[1] + (dz - dx) * scaled],
  ];
  return alternatives.find((point) =>
    clearGameAgentSegment(start, point, obstacles),
  );
}

/** Runtime-only routes and poses are recomputed from the saved game and scene. */
export class GameAgentMotion {
  private readonly routes = new Map<string, AgentRoute>();

  clear() {
    this.routes.clear();
  }

  advance(
    state: GameProgramState,
    project: Project,
    player: Vec3,
    dt: number,
    time: number,
  ): GameProgramState {
    const steering = state.steering;
    if (!steering) {
      if (this.routes.size) this.clear();
      return state;
    }
    if (state.status !== "playing" || dt <= 0) return state;
    for (const id of this.routes.keys())
      if (!Object.hasOwn(steering, id)) this.routes.delete(id);
    const scene = resolveRuntimeScene(project);
    const byId = new Map(project.entities.map((entity) => [entity.id, entity]));
    const poses = new Map<string, Vec3>();
    const pose = (id: string): Vec3 | undefined => {
      const existing = poses.get(id);
      if (existing) return existing;
      const entity = byId.get(id);
      const override = state.entityOverrides[id];
      if (!entity || entity.stage !== "ready" || override?.visible === false)
        return undefined;
      const { elements } = runtimeEntityMatrix(
        scene,
        entity,
        time,
        override?.position,
      );
      const position: Vec3 = [elements[12], elements[13], elements[14]];
      poses.set(id, position);
      return position;
    };
    let solids:
      NonNullable<ReturnType<typeof solidCollisionBounds>>[] | undefined;
    let replans = MAX_REPLANS_PER_TICK;
    let overrides: Record<string, GameProgramEntityOverride> | undefined;
    // Each actor observes the same pre-move world in this tick.
    for (const [id, policy] of Object.entries(steering)) {
      const origin = pose(id);
      const target =
        policy.target.type === "player" ? player : pose(policy.target.entityId);
      if (!origin || !target) {
        this.routes.delete(id);
        continue;
      }
      const start: NavigationPoint = [origin[0], origin[2]];
      const goal = motionGoal(start, [target[0], target[2]], policy);
      if (!goal || distance(start, goal) <= MIN_STEP_METERS) {
        this.routes.delete(id);
        continue;
      }
      solids ??= project.entities.flatMap((entity) => {
        const override = state.entityOverrides[entity.id];
        if (entity.behavior?.type !== "solid" || override?.visible === false)
          return [];
        const matrix = override?.position
          ? runtimeEntityMatrix(scene, entity, time, override.position)
          : scene.entities.get(entity.id)?.worldMatrix;
        const bounds = solidCollisionBounds(entity, matrix);
        return bounds ? [bounds] : [];
      });
      const radius = policy.radius;
      const obstacles = solids.flatMap<NavigationObstacle>((solid) =>
        solid.id !== id &&
        solid.min[1] < origin[1] + radius &&
        solid.max[1] > origin[1] - radius
          ? [
              {
                min: [solid.min[0] - radius, solid.min[2] - radius],
                max: [solid.max[0] + radius, solid.max[2] + radius],
              },
            ]
          : [],
      );
      let next: NavigationPoint | undefined;
      if (clearGameAgentSegment(start, goal, obstacles)) {
        this.routes.delete(id);
        next = goal;
      } else {
        let route = this.routes.get(id);
        if (route && (route.policy !== policy || route.project !== project)) {
          this.routes.delete(id);
          route = undefined;
        }
        const elapsed = route ? state.elapsed - route.plannedAt : Infinity;
        if (
          replans > 0 &&
          (!route ||
            elapsed >= REPLAN_SECONDS ||
            (elapsed >= REPLAN_SECONDS / 2 &&
              distance(route.goal, goal) > GOAL_DRIFT_METERS))
        ) {
          replans--;
          const alternative =
            policy.mode === "flee"
              ? clearFleeAlternative(start, goal, obstacles)
              : undefined;
          route = {
            policy,
            project,
            goal,
            points: alternative
              ? [alternative]
              : (findGameAgentPath(start, goal, obstacles) ?? []),
            nextWaypoint: 0,
            plannedAt: state.elapsed,
          };
          this.routes.set(id, route);
        }
        if (route) {
          while (
            route.nextWaypoint < route.points.length &&
            distance(start, route.points[route.nextWaypoint]) <= MIN_STEP_METERS
          )
            route.nextWaypoint++;
          next = route.points[route.nextWaypoint];
          // A moved or newly visible wall can invalidate a previously clear leg.
          if (next && !clearGameAgentSegment(start, next, obstacles))
            next = undefined;
        }
      }
      if (!next) continue;
      const length = distance(start, next);
      if (length <= MIN_STEP_METERS) continue;
      const distanceThisTick = Math.min(length, dt * policy.speed);
      const fraction = distanceThisTick / length;
      const position: Vec3 = [
        start[0] + (next[0] - start[0]) * fraction,
        origin[1],
        start[1] + (next[1] - start[1]) * fraction,
      ];
      overrides ??= Object.assign(
        Object.create(null) as Record<string, GameProgramEntityOverride>,
        state.entityOverrides,
      );
      overrides[id] = { ...state.entityOverrides[id], position };
    }
    return overrides ? { ...state, entityOverrides: overrides } : state;
  }
}
