import { RIGID_BODY_ENGINE_FILE } from "./game-rigid-body-files";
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
    standalone
      ? `./${RIGID_BODY_ENGINE_FILE}`
      : `/player/${RIGID_BODY_ENGINE_FILE}`,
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

/** Browser bundles resolve only the portable module branch at build time. */
export const createVerificationRigidBodySession =
  (typeof ORBSIE_STANDALONE_PLAYER !== "undefined" &&
    ORBSIE_STANDALONE_PLAYER) ||
  (typeof ORBSIE_BROWSER_VERIFICATION_WORKER !== "undefined" &&
    ORBSIE_BROWSER_VERIFICATION_WORKER)
    ? createBrowserRigidBodySession
    : async (scene: unknown) => {
        if (typeof globalThis.location !== "undefined")
          return createBrowserRigidBodySession(scene);
        const { GameRigidBodySession } = await import("./game-rigid-body");
        return GameRigidBodySession.create(scene);
      };
