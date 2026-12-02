import type { Project } from "./protocol";
import type { GameRigidBodySession } from "./game-rigid-body";

declare const ORBSIE_STANDALONE_PLAYER: boolean | undefined;
declare const ORBSIE_BROWSER_VERIFICATION_WORKER: boolean | undefined;

type RigidBodyModule = Pick<
  typeof import("./game-rigid-body"),
  "GameRigidBodySession"
>;

let pendingEngine: Promise<RigidBodyModule> | undefined;

function browserRigidBodyURL() {
  const standalone =
    typeof ORBSIE_STANDALONE_PLAYER !== "undefined" && ORBSIE_STANDALONE_PLAYER;
  return new URL(
    standalone ? "./rigid-body.js" : "/player/rigid-body.js",
    globalThis.location.href,
  ).href;
}

/** Keep WASM in its own portable module, outside ordinary player bundles. */
export async function createBrowserRigidBodySession(
  scene: unknown,
): Promise<GameRigidBodySession> {
  const url = browserRigidBodyURL();
  pendingEngine ??= (
    import(/* webpackIgnore: true */ url) as Promise<RigidBodyModule>
  ).catch((error) => {
    pendingEngine = undefined;
    throw error;
  });
  const { GameRigidBodySession } = await pendingEngine;
  return GameRigidBodySession.create(scene);
}

/** Use the same pinned engine for a browser worker or a trusted server replay. */
export async function createVerificationRigidBodySession(scene: unknown) {
  if (
    (typeof ORBSIE_BROWSER_VERIFICATION_WORKER !== "undefined" &&
      ORBSIE_BROWSER_VERIFICATION_WORKER) ||
    (typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
      ORBSIE_STANDALONE_PLAYER) ||
    typeof globalThis.location !== "undefined"
  )
    return createBrowserRigidBodySession(scene);
  const { GameRigidBodySession } = await import("./game-rigid-body");
  return GameRigidBodySession.create(scene);
}

type PhysicsGame = { physics?: unknown };
export function projectNeedsRigidBodies(project: Project): boolean {
  const usesEngine = (game: Project["game"]) =>
    Boolean(game && (game as PhysicsGame).physics);
  return (
    usesEngine(project.game) ||
    Boolean(
      project.campaign?.levels.some(({ scene }) => usesEngine(scene.game)),
    )
  );
}
