import {
  authoringPlaytestInputSchema,
  type AuthoringPlaytestInput,
} from "./authoring-playtest-input";
import { GameSession } from "./game-session";
import {
  playerSpawnForProject,
  stepGameplay,
  type PlayerState,
} from "./gameplay";
import type { Entity, Project } from "./protocol";
import { createSceneBinding } from "./scene-binding";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  usesSceneHierarchy,
} from "./scene-runtime";

const STEP_SECONDS = 1 / 60;
const RUNTIME_BUDGET_MS = 1500;
const KEYBOARD_YAW = 0.5;

function isReadyRenderable(entity: Entity | null): entity is Entity {
  return Boolean(
    entity?.stage === "ready" &&
    entity.geometry &&
    (entity.geometry.kind !== "generated" || entity.geometry.model),
  );
}

function sameState(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Execute a fixed-time trace through the shared game rules and player physics. */
export async function runAuthoringPlaytest(
  project: Project,
  input: AuthoringPlaytestInput,
  signal: AbortSignal,
) {
  const trace = authoringPlaytestInputSchema.parse(input);
  signal.throwIfAborted();
  const binding = await createSceneBinding(project);
  signal.throwIfAborted();
  const session = new GameSession();
  session.sync(project.id, project.game);
  const start = (): PlayerState => ({
    position: playerSpawnForProject(project),
    velocityY: 0,
  });
  let player = start();
  let collections: string[] = [];
  let witnessedOutcome: "won" | "lost" | null = null;
  let witnessedCollections: string[] | undefined;
  let restartVerified = false;
  const clickEvidence: Array<{
    entityId: string;
    delivery: "shared-game-session-queue";
  }> = [];
  let frames = 0;
  const scene = usesSceneHierarchy(project)
    ? resolveRuntimeScene(project)
    : undefined;
  const begin = performance.now();
  const result = (status: "passed" | "not-reached" | "inconclusive") => ({
    version: 1 as const,
    scope: clickEvidence.length
      ? ("fixed-60hz-keyboard-and-targeted-game-session-input-simulation" as const)
      : ("fixed-60hz-keyboard-simulation" as const),
    projectId: binding.projectId,
    revision: binding.revision,
    digest: binding.digest,
    seed: project.seed,
    generatedMeshes: project.entities.flatMap((entity) => {
      const geometry = entity.geometry;
      return geometry?.kind === "generated" && geometry.model
        ? [
            {
              entityId: entity.id,
              hash: geometry.model.sha256,
              bounds: geometry.model.bounds,
            },
          ]
        : [];
    }),
    trace,
    frames,
    status,
    outcome: witnessedOutcome ?? session.state?.status ?? null,
    collected: witnessedCollections ?? collections,
    clickEvidence,
    restartVerified,
  });
  if (
    !session.state ||
    session.error ||
    project.entities.some(
      ({ stage, geometry }) =>
        stage !== "ready" ||
        (geometry?.kind === "generated" && !geometry.model),
    ) ||
    trace.collect?.some(
      (id) =>
        !project.entities.some(
          (entity) => entity.id === id && entity.behavior?.type === "collect",
        ),
    )
  )
    return result("inconclusive");

  const initialGameState = session.state;

  for (const { held, frames: count, click } of trace.segments) {
    let pendingClick: Entity | undefined;
    if (click) {
      const target = project.entities.find((entity) => entity.id === click);
      if (
        !target ||
        !isReadyRenderable(target) ||
        !project.game?.rules.some(
          (rule) =>
            rule.trigger.type === "click" && rule.trigger.entityId === click,
        )
      )
        return result("inconclusive");
      const effective = session.effectiveEntity(target);
      if (!isReadyRenderable(effective)) return result("inconclusive");
      // This witnesses only a targeted input queued into GameSession. It does
      // not claim a screen-space hit test or renderer raycast.
      session.queueClick(click);
      pendingClick = target;
    }
    const rawX = Number(held.includes("right")) - Number(held.includes("left"));
    const rawZ = Number(held.includes("down")) - Number(held.includes("up"));
    const magnitude = Math.hypot(rawX, rawZ) || 1;
    const direction = {
      x:
        (rawX * Math.cos(KEYBOARD_YAW) + rawZ * Math.sin(KEYBOARD_YAW)) /
        magnitude,
      z:
        (rawZ * Math.cos(KEYBOARD_YAW) - rawX * Math.sin(KEYBOARD_YAW)) /
        magnitude,
      jump: held.includes("jump"),
    };
    for (let tick = 0; tick < count; tick++) {
      signal.throwIfAborted();
      if (performance.now() - begin > RUNTIME_BUDGET_MS)
        return result("inconclusive");
      const generation = session.resetGeneration;
      session.advance(STEP_SECONDS, held);
      if (generation !== session.resetGeneration) {
        player = start();
        collections = [];
      }
      frames++;
      if (session.error) return result("inconclusive");
      if (pendingClick) {
        if (!isReadyRenderable(session.effectiveEntity(pendingClick)))
          return result("inconclusive");
        clickEvidence.push({
          entityId: pendingClick.id,
          delivery: "shared-game-session-queue",
        });
        pendingClick = undefined;
      }
      if (session.state.status === "playing") {
        const time = frames * STEP_SECONDS;
        const matrices =
          scene &&
          new Map(
            project.entities.map((entity) => [
              entity.id,
              runtimeEntityMatrix(
                scene,
                entity,
                time,
                session.state!.entityOverrides[entity.id]?.position,
              ),
            ]),
          );
        const activeEntities = project.entities
          .map((entity) => session.effectiveEntity(entity))
          .filter((entity): entity is Entity => entity !== null);
        const step = stepGameplay(
          player,
          direction,
          activeEntities,
          collections,
          time,
          STEP_SECONDS,
          session.collisionTargets,
          matrices,
        );
        player = step;
        collections = step.collected;
        const beforeContacts = session.resetGeneration;
        session.emitContacts(step.contacts);
        if (session.resetGeneration === beforeContacts)
          session.emitCollections(collections);
        if (session.resetGeneration !== beforeContacts) {
          player = start();
          collections = [];
        }
      }
      if (session.error) return result("inconclusive");
      if (session.state.status !== "playing") {
        witnessedOutcome = session.state.status;
        witnessedCollections = [...collections];
        const passed =
          witnessedOutcome === trace.expected &&
          trace.collect?.every((id) => collections.includes(id)) !== false;
        if (!passed) return result("not-reached");

        const terminalPlayer = player;
        const terminalCollections = collections;
        const generation = session.resetGeneration;
        session.sync(project.id, project.game, 1);
        player = start();
        collections = [];
        restartVerified =
          session.resetGeneration === generation + 1 &&
          sameState(session.state, initialGameState) &&
          sameState(player, start()) &&
          collections.length === 0 &&
          terminalPlayer !== player &&
          terminalCollections !== collections;
        return result(restartVerified ? "passed" : "inconclusive");
      }
      if (frames % 12 === 0)
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return result("not-reached");
}
