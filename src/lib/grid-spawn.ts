import { Vector3 } from "three";
import { z } from "zod";
import { GAME_PROGRAM_LIMITS, PLAYER_GROUND_CENTER_Y } from "./game-program";
import { MAX_GRID_LAYOUT_CELLS_PER_AXIS } from "./grid-layout";
import { SceneApplicationError } from "./scene-application-error";
import { resolveSceneTransforms } from "./scene-transform";
import type { Project } from "./protocol";

const gridIndex = z
  .number()
  .int()
  .min(0)
  .max(MAX_GRID_LAYOUT_CELLS_PER_AXIS - 1);

export const setGridSpawnCommandSchema = z.strictObject({
  type: z.literal("set_grid_spawn"),
  groupId: z.string().regex(/^[\w-]{1,80}$/),
  row: gridIndex,
  column: gridIndex,
  elevation: z.number().finite().min(-16).max(16).optional(),
});

export function resolveGridSpawn(
  project: Pick<Project, "entities" | "groups" | "game">,
  command: z.infer<typeof setGridSpawnCommandSchema>,
): [number, number, number] {
  const controller = project.game?.controller;
  if (controller?.type !== "grid")
    throw new SceneApplicationError(
      "A grid movement controller is required to set a grid spawn.",
      { reason: "grid-spawn-controller-required" },
    );

  const scene = resolveSceneTransforms(project);
  const resolvedGroup = scene.groups.get(command.groupId);
  if (!resolvedGroup)
    throw new SceneApplicationError(
      "The selected grid spawn group does not exist.",
      { reason: "missing-grid-spawn-group" },
    );

  const localPoint = new Vector3(
    command.column * controller.cellSize,
    command.elevation ?? 0,
    command.row * controller.cellSize,
  );
  const worldPoint = localPoint.applyMatrix4(resolvedGroup.worldMatrix);
  worldPoint.y += PLAYER_GROUND_CENTER_Y;

  if (
    ![worldPoint.x, worldPoint.y, worldPoint.z].every(
      (value) =>
        Number.isFinite(value) &&
        Math.abs(value) <= GAME_PROGRAM_LIMITS.maxNumericValue,
    )
  )
    throw new SceneApplicationError(
      "The resolved grid spawn is outside the supported world range.",
      { reason: "grid-spawn-out-of-range" },
    );

  return [worldPoint.x, worldPoint.y, worldPoint.z];
}
