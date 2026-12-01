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

/** Execute a fixed-time keyboard trace through the same rules and physics as the player. */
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
  let frames = 0;
  const scene = usesSceneHierarchy(project)
    ? resolveRuntimeScene(project)
    : undefined;
  const begin = performance.now();
  const result = (status: "passed" | "not-reached" | "inconclusive") => ({
    version: 1 as const,
    scope: "fixed-60hz-keyboard-simulation" as const,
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
    outcome: session.state?.status ?? null,
    collected: collections,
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

  for (const { held, frames: count } of trace.segments) {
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
      if (session.state.status !== "playing")
        return result(
          session.state.status === trace.expected &&
            trace.collect?.every((id) => collections.includes(id)) !== false
            ? "passed"
            : "not-reached",
        );
      if (frames % 12 === 0)
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return result("not-reached");
}
