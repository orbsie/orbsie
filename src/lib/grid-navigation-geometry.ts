import type { GameSession } from "./game-session";
import {
  blockedGridStep,
  solidCollisionBounds,
  touchesEntity,
  worldContactBoundsForEntity,
  type PlayerState,
  type Vec3,
} from "./gameplay";
import type { GridSearchCell } from "./grid-route-search";
import type { Project } from "./protocol";
import { resolveRuntimeScene, runtimeEntityMatrix } from "./scene-runtime";

/** Freeze the effective collision geometry for one search. */
export function createGridNavigationGeometry(
  project: Project,
  session: GameSession,
  player: PlayerState,
  time: number,
) {
  const controller = project.game?.controller;
  if (controller?.type !== "grid") return undefined;

  const scene = resolveRuntimeScene(project);
  const active = new Map(
    project.entities.flatMap((entity) => {
      const effective = session.effectiveEntity(entity);
      if (!effective?.geometry || effective.stage !== "ready") return [];
      const position = session.state?.entityOverrides[entity.id]?.position;
      const matrix = runtimeEntityMatrix(scene, entity, time, position);
      return [[entity.id, { entity: effective, matrix }] as const];
    }),
  );
  const solids = [...active.values()].flatMap(({ entity, matrix }) => {
    const solid = solidCollisionBounds(entity, matrix);
    return solid ? [solid] : [];
  });
  const gridOrigin = player.grid?.origin ?? player.position;
  const [column, row] = player.grid?.cell ?? [0, 0];
  const point = ([x, z]: GridSearchCell): Vec3 => [
    gridOrigin[0] + (column + x) * controller.cellSize,
    gridOrigin[1],
    gridOrigin[2] + (row + z) * controller.cellSize,
  ];

  return {
    hasSolid: (id: string) => solids.some((solid) => solid.id === id),
    canStep(ignoredId?: string) {
      const obstacles = ignoredId
        ? solids.filter(({ id }) => id !== ignoredId)
        : solids;
      return (from: GridSearchCell, to: GridSearchCell) => {
        const start = point(from);
        const end = point(to);
        return (
          blockedGridStep(
            start[0],
            start[2],
            end[0],
            end[2],
            start[1],
            obstacles,
          ).length === 0
        );
      };
    },
    touchesTarget(id: string) {
      const target = active.get(id);
      if (!target || !worldContactBoundsForEntity(target.entity, target.matrix))
        return undefined;
      return (from: GridSearchCell, to: GridSearchCell) =>
        touchesEntity(
          target.entity,
          point(to),
          time,
          target.matrix,
          point(from),
        );
    },
    blockersAtPlayer() {
      const [x, y, z] = player.position;
      return blockedGridStep(x, z, x, z, y, solids);
    },
  };
}
