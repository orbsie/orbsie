export const RIGID_BODY_ENGINE_FILE = "rigid-body.js";
export const RIGID_BODY_LICENSE_FILE = "rigid-body-LICENSE.txt";
export const RIGID_BODY_FILES = [
  RIGID_BODY_ENGINE_FILE,
  RIGID_BODY_LICENSE_FILE,
] as const;

function sceneDeclaresRigidBodies(scene: unknown): boolean {
  if (!scene || typeof scene !== "object" || !("game" in scene)) return false;
  const { game } = scene;
  return Boolean(
    game &&
    typeof game === "object" &&
    "physics" in game &&
    game.physics !== undefined,
  );
}

/** Read physics declarations in both current snapshots and older publications. */
export function projectNeedsRigidBodies(project: unknown): boolean {
  if (sceneDeclaresRigidBodies(project)) return true;
  if (!project || typeof project !== "object" || !("campaign" in project))
    return false;
  const { campaign } = project;
  return Boolean(
    campaign &&
    typeof campaign === "object" &&
    "levels" in campaign &&
    Array.isArray(campaign.levels) &&
    campaign.levels.some(
      (level: unknown) =>
        level &&
        typeof level === "object" &&
        "scene" in level &&
        sceneDeclaresRigidBodies(level.scene),
    ),
  );
}
