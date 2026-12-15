import { requirePlaybackAsset } from "./asset-playback-catalog";
import { catalogAnimationSample } from "./catalog-animation-playback";
import { resolvedEntityLightIntensity } from "./entity-light";
import {
  authoringPlaytestInputSchema,
  type AuthoringPlaytestInput,
} from "./authoring-playtest-input";
import type {
  GameVerificationCheck,
  GameVerificationPlan,
} from "./game-verification-plan";
import {
  gameVerificationPlanSchema,
  MAX_GRID_ROUTE_FRAMES,
  MAX_VERIFICATION_FRAMES,
} from "./game-verification-plan";
import {
  createGridRoutePlayback,
  type GridRouteIssue,
} from "./grid-route-playtest";
import { GameTraversalWitness } from "./game-traversal-witness";
import { measureGridBlocker } from "./grid-blocker-check";
import { GameSession, type GameSessionInput } from "./game-session";
import { createVerificationRigidBodySession } from "./game-rigid-body-loader";
import {
  gameObjectPairKey,
  PLAYER_GROUND_CENTER_Y,
  stepGameProgram,
  type GameProgramEntry,
  type GameProgramState,
} from "./game-program";
import {
  gameModuleConditionIssue,
  gameModuleConditionPasses,
} from "./game-modules";
import { playerGameplayInput } from "./player-input";
import {
  blockedGridStep,
  isGameplayPlatform,
  playerSpawnForProject,
  solidCollisionBounds,
  stepGameplay,
  type GameplayStep,
  type PlayerInput,
  type PlayerState,
} from "./gameplay";
import type { Entity, Project } from "./protocol";
import { createSceneBinding } from "./scene-binding";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  usesRuntimeSceneMatrices,
} from "./scene-runtime";

const STEP_SECONDS = 1 / 60;
const RUNTIME_BUDGET_MS = 1500;
const VERIFICATION_BUDGET_MS = 2500;
const BLOCKER_MEASUREMENT_BUDGET_MS = 240;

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

type RuntimeWorld = {
  session: GameSession;
  player: PlayerState;
  collections: string[];
  heldInputs?: readonly GameSessionInput[];
};

type TraversalObserver = {
  contacts?: ReadonlySet<string>;
  observe(previous: PlayerState, step: GameplayStep, input: PlayerInput): void;
};

type VerificationCheckResult = {
  type: GameVerificationCheck["type"];
  status: "passed" | "failed" | "inconclusive";
  traversal?: { completed: number; total: number };
  neutralCollected?: boolean;
  neutralWin?: { frames: number; wonAt?: number };
  blocker?: ReturnType<typeof measureGridBlocker> & {
    reachedAfterChange: boolean;
  };
};

type BlockerTrack = {
  check: Extract<GameVerificationCheck, { type: "grid-blocker" }>;
  measurement?: ReturnType<typeof measureGridBlocker>;
  closedBounds?: ReturnType<typeof solidCollisionBounds>;
  crossedClosedBlocker: boolean;
  reachedAfterChange: boolean;
};

type VerificationRouteResult = {
  status: "passed" | GridRouteIssue;
  completed: number;
  total: number;
  blockingEntityId?: string;
};

type VerificationCaseResult = {
  id: string;
  frames: number;
  checks: VerificationCheckResult[];
  route?: VerificationRouteResult;
};

function startPlayer(project: Project): PlayerState {
  return {
    position: playerSpawnForProject(project),
    velocityY: 0,
  };
}

function reconcilePlayerSpawn(project: Project, world: RuntimeWorld) {
  const checkpoint = world.session.checkpointSpawn;
  world.player = checkpoint
    ? { position: checkpoint, velocityY: 0 }
    : startPlayer(project);
  world.collections = checkpoint ? world.session.acceptedCollections : [];
  return Boolean(checkpoint);
}

/** Advance one world through the same fixed-step rules and player physics. */
function advanceRuntimeWorld(
  project: Project,
  scene: ReturnType<typeof resolveRuntimeScene> | undefined,
  world: RuntimeWorld,
  held: readonly GameSessionInput[],
  frame: number,
  beforePhysics?: () => boolean,
  allowQueuedClick?: (entityId: string) => boolean,
  traversal?: TraversalObserver,
): boolean {
  const { session } = world;
  const generation = session.resetGeneration;
  const controller = project.game?.controller;
  const pressed = controller
    ? held.filter((action) => !world.heldInputs?.includes(action))
    : [];
  world.heldInputs = held;
  session.advance(STEP_SECONDS, held, allowQueuedClick);
  const respawned =
    generation !== session.resetGeneration &&
    reconcilePlayerSpawn(project, world);
  if (session.error) return false;
  if (beforePhysics && !beforePhysics()) return false;
  if (respawned || session.state?.status !== "playing") return true;

  const time = frame * STEP_SECONDS;
  const beforeWorld = session.resetGeneration;
  const continuePhysics = session.advanceWorld(
    project,
    world.player.position,
    STEP_SECONDS,
    time,
    world.collections,
  );
  if (beforeWorld !== session.resetGeneration) {
    reconcilePlayerSpawn(project, world);
    return !session.error;
  }
  if (!continuePhysics) return !session.error;
  const matrices =
    scene &&
    new Map(
      project.entities.map((entity) => [
        entity.id,
        runtimeEntityMatrix(
          scene,
          entity,
          time,
          session.entityOverride(entity.id),
        ),
      ]),
    );
  const activeEntities = project.entities
    .map((entity) => session.effectiveEntity(entity))
    .filter((entity): entity is Entity => entity !== null);
  const input = playerGameplayInput(
    (action) => held.includes(action),
    pressed,
    controller,
  );
  const step = stepGameplay(
    world.player,
    input,
    activeEntities,
    world.collections,
    time,
    STEP_SECONDS,
    traversal?.contacts ?? session.collisionTargets,
    matrices,
    controller,
  );
  traversal?.observe(world.player, step, input);
  world.player = step;
  world.collections = step.collected;
  const beforeContacts = session.resetGeneration;
  session.emitContacts(
    traversal?.contacts
      ? step.contacts.filter((id) => session.collisionTargets.has(id))
      : step.contacts,
  );
  if (session.resetGeneration === beforeContacts)
    session.emitCollections(world.collections);
  if (session.resetGeneration !== beforeContacts) {
    reconcilePlayerSpawn(project, world);
  }
  return !session.error;
}

function hasMeaningfulInputEffect(
  candidate: RuntimeWorld,
  baseline: RuntimeWorld,
) {
  const candidateState = candidate.session.state;
  const baselineState = baseline.session.state;
  if (
    candidateState &&
    baselineState &&
    (!sameState(
      {
        status: candidateState.status,
        score: candidateState.score,
        variables: candidateState.variables,
        modules: candidateState.modules,
        countdowns: candidateState.countdowns,
        entityOverrides: candidateState.entityOverrides,
        resetCount: candidateState.resetCount,
      },
      {
        status: baselineState.status,
        score: baselineState.score,
        variables: baselineState.variables,
        modules: baselineState.modules,
        countdowns: baselineState.countdowns,
        entityOverrides: baselineState.entityOverrides,
        resetCount: baselineState.resetCount,
      },
    ) ||
      !sameState(candidate.collections, baseline.collections))
  )
    return true;

  const dx = candidate.player.position[0] - baseline.player.position[0];
  const dy = candidate.player.position[1] - baseline.player.position[1];
  const dz = candidate.player.position[2] - baseline.player.position[2];
  // Ignore sub-centimeter physics noise; yaw is deliberately not observed.
  return dx * dx + dy * dy + dz * dz > 0.0001;
}

function checkComparison(
  observed: number,
  comparison: "eq" | "gte" | "lte",
  value: number,
) {
  if (comparison === "eq") return observed === value;
  if (comparison === "gte") return observed >= value;
  return observed <= value;
}

/** Execute a fixed-time trace through the shared game rules and player physics. */
export async function runAuthoringPlaytest(
  project: Project,
  input: AuthoringPlaytestInput,
  signal: AbortSignal,
) {
  // Verification judges the authored rules alone, without built-in bloom.
  const session = new GameSession(
    createVerificationRigidBodySession,
    undefined,
    { bloom: false },
  );
  try {
    return await runAuthoringPlaytestSession(project, input, signal, session);
  } finally {
    session.dispose();
  }
}

async function runAuthoringPlaytestSession(
  project: Project,
  input: AuthoringPlaytestInput,
  signal: AbortSignal,
  session: GameSession,
) {
  const trace = authoringPlaytestInputSchema.parse(input);
  signal.throwIfAborted();
  const binding = await createSceneBinding(project);
  signal.throwIfAborted();
  session.sync(project.id, project.game);
  const runtime: RuntimeWorld = {
    session,
    player: startPlayer(project),
    collections: [],
  };
  let witnessedOutcome: "won" | "lost" | null = null;
  let witnessedCollections: string[] | undefined;
  let restartVerified = false;
  const clickEvidence: Array<{
    entityId: string;
    delivery: "shared-game-session-queue";
  }> = [];
  let frames = 0;
  const scene = usesRuntimeSceneMatrices(project)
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
    collected: witnessedCollections ?? runtime.collections,
    clickEvidence,
    restartVerified,
  });
  if (
    (project.game?.physics && !(await session.preparePhysics())) ||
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
    for (let tick = 0; tick < count; tick++) {
      signal.throwIfAborted();
      if (performance.now() - begin > RUNTIME_BUDGET_MS)
        return result("inconclusive");
      frames++;
      const frameAdvanced = advanceRuntimeWorld(
        project,
        scene,
        runtime,
        held,
        frames,
        () => {
          if (!pendingClick) return true;
          if (!isReadyRenderable(session.effectiveEntity(pendingClick)))
            return false;
          clickEvidence.push({
            entityId: pendingClick.id,
            delivery: "shared-game-session-queue",
          });
          pendingClick = undefined;
          return true;
        },
      );
      if (session.error || !frameAdvanced) return result("inconclusive");
      if (session.state.status !== "playing") {
        witnessedOutcome = session.state.status;
        witnessedCollections = [...runtime.collections];
        const passed =
          witnessedOutcome === trace.expected &&
          trace.collect?.every((id) => runtime.collections.includes(id)) !==
            false;
        if (!passed) return result("not-reached");

        const terminalPlayer = runtime.player;
        const terminalCollections = runtime.collections;
        const generation = session.resetGeneration;
        session.sync(project.id, project.game, 1);
        if (project.game?.physics && !(await session.preparePhysics()))
          return result("inconclusive");
        runtime.player = startPlayer(project);
        runtime.collections = [];
        restartVerified =
          session.resetGeneration === generation + 1 &&
          sameState(session.state, initialGameState) &&
          sameState(runtime.player, startPlayer(project)) &&
          runtime.collections.length === 0 &&
          terminalPlayer !== runtime.player &&
          terminalCollections !== runtime.collections;
        return result(restartVerified ? "passed" : "inconclusive");
      }
      if (frames % 12 === 0)
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return result("not-reached");
}

type GameVerificationOptions = {
  entry?: GameProgramEntry;
  onWon?: (caseId: string, state: GameProgramState) => void;
};

/** Evaluate a bounded suite against one immutable, revision-bound project. */
export async function runGameVerification(
  project: Project,
  plan: GameVerificationPlan,
  signal: AbortSignal,
  options: GameVerificationOptions = {},
) {
  const sessions: GameSession[] = [];
  const clearSessions = () => {
    for (const session of sessions.splice(0)) session.dispose();
  };
  const createSession = () => {
    // Verification judges the authored rules alone, without built-in bloom.
    const session = new GameSession(
      createVerificationRigidBodySession,
      undefined,
      { bloom: false },
    );
    sessions.push(session);
    return session;
  };
  try {
    return await verifyGameScenarios(
      project,
      plan,
      signal,
      options,
      createSession,
      clearSessions,
    );
  } finally {
    clearSessions();
  }
}

async function verifyGameScenarios(
  project: Project,
  plan: GameVerificationPlan,
  signal: AbortSignal,
  options: GameVerificationOptions,
  createSession: () => GameSession,
  clearSessions: () => void,
) {
  const begin = performance.now();
  const parsedPlan = gameVerificationPlanSchema.parse(plan);
  signal.throwIfAborted();
  const binding = await createSceneBinding(project);
  signal.throwIfAborted();

  const unresolved = (
    scenario: GameVerificationPlan["cases"][number],
    frames = 0,
    route?: VerificationRouteResult,
  ): VerificationCaseResult => ({
    id: scenario.id,
    frames,
    ...(route && { route }),
    checks: scenario.checks.map((check) => ({
      type: check.type,
      status: "inconclusive" as const,
    })),
  });
  const cases: VerificationCaseResult[] = [];
  const modules = new Map(
    (project.game?.modules ?? []).map((module) => [module.id, module]),
  );
  let blockerMeasurementTime = 0;
  let remainingProbeFrames = MAX_VERIFICATION_FRAMES;
  const canAdvanceProbe = () => {
    signal.throwIfAborted();
    if (
      remainingProbeFrames <= 0 ||
      performance.now() - begin > VERIFICATION_BUDGET_MS
    )
      return false;
    remainingProbeFrames--;
    return true;
  };
  let availableRouteFrames =
    MAX_VERIFICATION_FRAMES -
    parsedPlan.cases.reduce(
      (total, test) =>
        total +
        ("segments" in test
          ? test.segments.reduce((count, { frames }) => count + frames, 0)
          : 0),
      0,
    );
  const projectReady = project.entities.every(
    ({ stage, geometry }) =>
      stage === "ready" &&
      (geometry?.kind !== "generated" || Boolean(geometry.model)),
  );
  const scene = usesRuntimeSceneMatrices(project)
    ? resolveRuntimeScene(project)
    : undefined;

  for (const scenario of parsedPlan.cases) {
    clearSessions();
    signal.throwIfAborted();
    if (!projectReady || performance.now() - begin > VERIFICATION_BUDGET_MS) {
      cases.push(unresolved(scenario));
      continue;
    }

    const candidateSession = createSession();
    candidateSession.sync(project.id, project.game, 0, options.entry);
    const lightClickEffects = new Map<string, boolean>();
    const lightTargets = scenario.checks.flatMap((check) =>
      check.type === "light-intensity" && check.inputDependent
        ? project.entities.filter(({ id }) => id === check.entityId)
        : [],
    );
    const needsInputResponse = scenario.checks.some(
      (check) => check.type === "input-response",
    );
    const needsMotionCounterfactual = scenario.checks.some(
      (check) =>
        check.type === "planet-walk" ||
        ((check.type === "entity-moved" || check.type === "catalog-clip") &&
          check.inputDependent),
    );
    const needsNeutralCollections = scenario.checks.some(
      ({ type }) => type === "collect-after-input",
    );
    const neutralWinFrames = scenario.checks.reduce(
      (max, check) =>
        check.type === "input-dependent-win"
          ? Math.max(max, check.neutralFrames)
          : max,
      0,
    );
    const needsReplay = scenario.checks.some(
      ({ type }) => type === "restart-replay",
    );
    const blockerChecks = new Map<number, BlockerTrack>();
    scenario.checks.forEach((check, index) => {
      if (check.type === "grid-blocker")
        blockerChecks.set(index, {
          check,
          crossedClosedBlocker: false,
          reachedAfterChange: false,
        });
    });
    const blockers = [...blockerChecks.values()];
    const needsNeutralBlockers = blockers.some(({ check }) => !check.fromId);
    const baselineSession =
      needsInputResponse ||
      needsMotionCounterfactual ||
      needsNeutralCollections ||
      needsNeutralBlockers ||
      neutralWinFrames > 0
        ? createSession()
        : undefined;
    baselineSession?.sync(project.id, project.game, 0, options.entry);
    if (project.game?.physics) {
      const prepared = await Promise.all([
        candidateSession.preparePhysics(),
        baselineSession?.preparePhysics() ?? true,
      ]);
      signal.throwIfAborted();
      if (prepared.includes(false)) {
        cases.push(unresolved(scenario));
        continue;
      }
    }
    const physicsPoses = () =>
      project.game?.physics?.bodies.map(({ id }) =>
        candidateSession.entityOverride(id),
      );
    const initialPhysicsPoses = physicsPoses();
    const candidate: RuntimeWorld = {
      session: candidateSession,
      player: startPlayer(project),
      collections: [],
    };
    const baseline: RuntimeWorld | undefined = baselineSession
      ? {
          session: baselineSession,
          player: startPlayer(project),
          collections: [],
        }
      : undefined;
    const initialState = candidateSession.state;
    const initialPlayer = candidate.player;
    const neutralCollections = new Set<string>();
    const measureBlocker = (
      track: BlockerTrack,
      session: GameSession,
      player: PlayerState,
      time: number,
    ) => {
      const started = performance.now();
      track.measurement = measureGridBlocker({
        project,
        session,
        player,
        time,
        blockerId: track.check.entityId,
        targetId: track.check.targetId,
        shouldContinue: () => {
          signal.throwIfAborted();
          const now = performance.now();
          return (
            now - begin < VERIFICATION_BUDGET_MS &&
            blockerMeasurementTime + now - started <
              BLOCKER_MEASUREMENT_BUDGET_MS
          );
        },
      });
      blockerMeasurementTime += performance.now() - started;
      if (track.measurement.status !== "passed") return;
      const entity = project.entities.find(
        ({ id }) => id === track.check.entityId,
      );
      const effective = entity && session.effectiveEntity(entity);
      if (entity && effective)
        track.closedBounds = solidCollisionBounds(
          effective,
          runtimeEntityMatrix(
            scene ?? resolveRuntimeScene(project),
            entity,
            time,
            session.state?.entityOverrides[entity.id],
          ),
        );
    };
    const routeInput = "gridRoute" in scenario ? scenario.gridRoute : undefined;
    const routeWitness = routeInput
      ? new GameTraversalWitness(
          routeInput.targets.map((entityId) => ({
            type: "touch",
            entityId,
          })),
        )
      : undefined;
    const routeClickTargets = new Set(routeInput?.clickTargets);
    let pendingRouteClick:
      { entityId: string; poseEpoch: number; generation: number } | undefined;
    const routeCompleted = () =>
      (routeWitness?.completed ?? 0) - Number(pendingRouteClick !== undefined);
    const traversalChecks = scenario.checks.map((check) =>
      check.type === "traverse" &&
      check.waypoints.every((waypoint) => {
        const entity = project.entities.find(
          ({ id }) => id === waypoint.entityId,
        );
        return Boolean(
          entity &&
          isReadyRenderable(entity) &&
          (waypoint.type === "touch" ||
            (!project.game?.controller &&
              isGameplayPlatform(entity) &&
              (waypoint.type !== "bounce" ||
                entity.behavior?.type === "bounce"))),
        );
      })
        ? { check, witness: new GameTraversalWitness(check.waypoints) }
        : undefined,
    );
    const traversals = traversalChecks.filter((entry) => entry !== undefined);
    const touchTargets = traversals
      .flatMap(({ check }) =>
        check.waypoints.flatMap((waypoint) =>
          waypoint.type === "touch" ? [waypoint.entityId] : [],
        ),
      )
      .concat(routeInput?.targets ?? [])
      .concat(
        blockers.flatMap(({ check }) =>
          check.fromId ? [check.fromId, check.targetId] : [check.targetId],
        ),
      );
    let previousTouches: ReadonlySet<string> | undefined;
    let traversalGeneration = candidateSession.resetGeneration;
    const resetTraversalIfNeeded = () => {
      const generation = candidateSession.resetGeneration;
      if (generation === traversalGeneration) return;
      traversalGeneration = generation;
      previousTouches = undefined;
      if (candidateSession.state?.checkpointRespawn) {
        for (const { witness } of traversals) witness.interruptRide();
        return;
      }
      for (const { witness } of traversals) witness.reset();
      routeWitness?.reset();
      pendingRouteClick = undefined;
      for (const track of blockers) {
        track.crossedClosedBlocker = false;
        track.reachedAfterChange = false;
        if (track.check.fromId) {
          track.measurement = undefined;
          track.closedBounds = undefined;
        }
      }
    };
    const needsJumpWitness = scenario.checks.some(
      ({ type }) => type === "jump",
    );
    let jumpWitnessed = false;
    const shouldObserveTraversal =
      traversals.length > 0 ||
      routeWitness !== undefined ||
      blockers.length > 0 ||
      needsJumpWitness;
    const traversal: TraversalObserver | undefined = shouldObserveTraversal
      ? {
          ...(touchTargets.length
            ? {
                contacts: new Set([
                  ...candidateSession.collisionTargets,
                  ...touchTargets,
                ]),
              }
            : {}),
          observe(previous, step, input) {
            resetTraversalIfNeeded();
            jumpWitnessed ||= step.jumped === true;
            const { groundedOn, platformContactId, bounceContactId } = step;
            const touches = touchTargets.length
              ? new Set(step.contacts)
              : undefined;
            const sample = {
              position: step.position,
              groundedOn,
              landedOn:
                groundedOn === platformContactId &&
                groundedOn !== previous.groundedOn
                  ? groundedOn
                  : undefined,
              bouncedOn: bounceContactId,
              touched:
                touches &&
                [...touches].filter((id) => !previousTouches?.has(id)),
              rideEligible: Boolean(
                groundedOn &&
                groundedOn === previous.groundedOn &&
                !input.x &&
                !input.z &&
                !input.jump,
              ),
              supportEpoch: groundedOn
                ? (candidateSession.state?.poseEpochs?.[groundedOn] ?? 0)
                : 0,
            };
            previousTouches = touches;
            for (const { witness } of traversals) witness.observe(sample);
            const [startX, height, startZ] = previous.position;
            const [endX, , endZ] = step.position;
            const moved = step.grid && (startX !== endX || startZ !== endZ);
            if (routeWitness && !pendingRouteClick && touches?.size) {
              const id = routeInput?.targets[routeWitness.completed];
              if (id && routeClickTargets.has(id)) {
                // A denied grid step can report a blocker contact, and a
                // neutral frame can report a spawn overlap. Clicks need a move.
                if (moved && touches.has(id)) {
                  routeWitness.observe({ ...sample, touched: step.contacts });
                  pendingRouteClick = {
                    entityId: id,
                    poseEpoch: candidateSession.state?.poseEpochs?.[id] ?? 0,
                    generation: candidateSession.resetGeneration,
                  };
                }
              } else {
                routeWitness.observe({ ...sample, touched: step.contacts });
              }
            }
            for (const track of blockers) {
              const { targetId, fromId } = track.check;
              if (!track.measurement && fromId && touches?.has(fromId)) {
                measureBlocker(
                  track,
                  candidateSession,
                  step,
                  frames * STEP_SECONDS,
                );
                continue;
              }
              if (!track.closedBounds || track.reachedAfterChange) continue;
              // Runtime accepted this move with the effective pose. Check
              // whether the same step would have hit the blocker when closed.
              if (moved && !track.crossedClosedBlocker)
                track.crossedClosedBlocker =
                  blockedGridStep(startX, startZ, endX, endZ, height, [
                    track.closedBounds,
                  ]).length > 0;
              if (track.crossedClosedBlocker && touches?.has(targetId))
                track.reachedAfterChange = true;
            }
          },
        }
      : undefined;
    const movingIds = new Set(
      scenario.checks.flatMap((check) =>
        check.type === "entity-moved" || check.type === "entity-position"
          ? [check.entityId]
          : [],
      ),
    );
    const motionScene = movingIds.size
      ? resolveRuntimeScene(project)
      : undefined;
    const motion = project.entities.flatMap((entity) => {
      const start = motionScene?.entities.get(entity.id)?.worldPosition;
      return movingIds.has(entity.id) && start && isReadyRenderable(entity)
        ? [{ entity, start, farthest: 0, inputFarthest: 0, seen: false }]
        : [];
    });
    let frames = 0;
    let baselineFrames = 0;
    let neutralWonAt: number | undefined;
    const replay: { held: readonly GameSessionInput[]; click?: string }[] = [];
    let inputResponded = false;
    const objectContacts = new Set<string>();
    let caseInconclusive = Boolean(
      !initialState ||
      candidateSession.error ||
      (baselineSession && (!baselineSession.state || baselineSession.error)),
    );
    const derivedRoute =
      routeInput && routeWitness
        ? createGridRoutePlayback({
            project,
            route: routeInput,
            session: candidateSession,
            progress: () => ({
              player: candidate.player,
              frames,
              completed: routeCompleted(),
              pendingClick: pendingRouteClick?.entityId,
            }),
            stepSeconds: STEP_SECONDS,
            frameBudget: Math.min(MAX_GRID_ROUTE_FRAMES, availableRouteFrames),
            shouldContinue: () => {
              signal.throwIfAborted();
              return performance.now() - begin < VERIFICATION_BUDGET_MS;
            },
          })
        : undefined;

    const segments =
      "segments" in scenario
        ? scenario.segments
        : (derivedRoute?.segments ?? []);
    for (const { held, frames: count, click } of segments) {
      if (caseInconclusive) break;
      const routeClick = derivedRoute && click ? pendingRouteClick : undefined;
      const routeClickIsCurrent = (id: string) =>
        !derivedRoute ||
        (routeClick?.entityId === id &&
          candidateSession.state?.status === "playing" &&
          routeClick.generation === candidateSession.resetGeneration &&
          routeClick.poseEpoch ===
            (candidateSession.state.poseEpochs?.[id] ?? 0));
      let pendingClick: Entity | undefined;
      // Compare around delivery, before world contacts can change the state.
      let stateAtClick: GameProgramState | undefined;
      if (click) {
        const target = project.entities.find((entity) => entity.id === click);
        if (
          !target ||
          !isReadyRenderable(target) ||
          !project.game?.rules.some(
            (rule) =>
              rule.trigger.type === "click" && rule.trigger.entityId === click,
          ) ||
          !isReadyRenderable(candidateSession.effectiveEntity(target)) ||
          !routeClickIsCurrent(click)
        ) {
          caseInconclusive = true;
          break;
        }
        // As in the legacy playtest, a click is an explicit queued GameSession
        // edge. Delivery is gated against the effective target at the queue
        // boundary; this does not claim a renderer hit test or raycast.
        candidateSession.queueClick(click);
        pendingClick = target;
      }
      const clickDelivery = { called: !click, delivered: !click };

      for (let tick = 0; tick < count; tick++) {
        signal.throwIfAborted();
        if (performance.now() - begin > VERIFICATION_BUDGET_MS) {
          caseInconclusive = true;
          break;
        }
        frames++;
        const takeNeutralBlockerSample =
          baseline && frames === 1 && needsNeutralBlockers
            ? () => {
                for (const track of blockers)
                  if (!track.check.fromId)
                    measureBlocker(
                      track,
                      baseline.session,
                      baseline.player,
                      STEP_SECONDS,
                    );
                return true;
              }
            : undefined;
        let baselineAdvanced = true;
        if (
          baseline &&
          (frames === 1 ||
            needsNeutralCollections ||
            needsMotionCounterfactual ||
            (needsInputResponse && !inputResponded))
        ) {
          baselineFrames = frames;
          baselineAdvanced = advanceRuntimeWorld(
            project,
            scene,
            baseline,
            [],
            frames,
            takeNeutralBlockerSample,
          );
        }
        if (baselineSession?.state?.status === "won")
          neutralWonAt ??= baselineFrames;
        if (baseline && baselineAdvanced && needsNeutralCollections)
          for (const id of baseline.collections) neutralCollections.add(id);
        const candidateAdvanced = advanceRuntimeWorld(
          project,
          scene,
          candidate,
          held,
          frames,
          routeClick && pendingClick
            ? () =>
                !clickDelivery.delivered ||
                candidateSession.state !== stateAtClick
            : undefined,
          pendingClick
            ? (entityId) => {
                const clickTarget = pendingClick;
                if (!clickTarget) return false;
                const delivered =
                  entityId === clickTarget.id &&
                  routeClickIsCurrent(entityId) &&
                  isReadyRenderable(
                    candidateSession.effectiveEntity(clickTarget),
                  );
                if (delivered) {
                  stateAtClick = candidateSession.state;
                  if (stateAtClick && project.game && lightTargets.length) {
                    // Compare the same pre-click state with and without this
                    // one input. Timers have already advanced in both states.
                    const clicked = stepGameProgram(
                      project.game,
                      stateAtClick,
                      { type: "click", entityId },
                    );
                    for (const target of lightTargets) {
                      lightClickEffects.set(
                        target.id,
                        resolvedEntityLightIntensity(
                          target,
                          stateAtClick.entityOverrides[target.id],
                        ) !==
                          resolvedEntityLightIntensity(
                            target,
                            clicked.entityOverrides[target.id],
                          ),
                      );
                    }
                  }
                }
                clickDelivery.called = true;
                clickDelivery.delivered = delivered;
                return delivered;
              }
            : undefined,
          traversal,
        );
        if (traversal) resetTraversalIfNeeded();
        if (
          !candidateAdvanced ||
          candidateSession.error ||
          (baseline && !baselineAdvanced && baseline.session.error)
        ) {
          caseInconclusive = true;
          break;
        }
        if (needsReplay) replay.push({ held, click: pendingClick?.id });
        if (pendingClick) {
          // The callback may reject a target hidden earlier in this tick, or
          // no callback may run if a reset cleared the queue first.
          if (!clickDelivery.called || !clickDelivery.delivered) {
            caseInconclusive = true;
            break;
          }
          pendingClick = undefined;
          if (routeClick) pendingRouteClick = undefined;
        }
        if (baseline && !inputResponded)
          inputResponded = hasMeaningfulInputEffect(candidate, baseline);
        for (const {
          firstId,
          secondId,
          phase,
        } of candidateSession.recentObjectContacts)
          objectContacts.add(
            `${gameObjectPairKey(firstId, secondId)}:${phase}`,
          );
        if (motionScene)
          for (const track of motion) {
            const override = candidateSession.entityOverride(track.entity.id);
            if (override?.visible === false) continue;
            const { elements } = runtimeEntityMatrix(
              motionScene,
              track.entity,
              frames * STEP_SECONDS,
              override,
              candidateSession.entityOverride,
              candidateSession.catalogAttachmentPose,
            );
            const traveled = Math.hypot(
              elements[12] - track.start[0],
              elements[13] - track.start[1],
              elements[14] - track.start[2],
            );
            track.seen = true;
            track.farthest = Math.max(track.farthest, traveled);
            if (baselineSession && needsMotionCounterfactual) {
              const neutral = runtimeEntityMatrix(
                motionScene,
                track.entity,
                frames * STEP_SECONDS,
                baselineSession.entityOverride(track.entity.id),
                baselineSession.entityOverride,
                baselineSession.catalogAttachmentPose,
              ).elements;
              const displacement = Math.hypot(
                elements[12] - neutral[12],
                elements[13] - neutral[13],
                elements[14] - neutral[14],
              );
              track.inputFarthest = Math.max(
                track.inputFarthest,
                Math.min(traveled, displacement),
              );
            }
          }
        if (performance.now() - begin > VERIFICATION_BUDGET_MS) {
          caseInconclusive = true;
          break;
        }
        if (frames % 12 === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          signal.throwIfAborted();
        }
        if (candidateSession.state?.status !== "playing") break;
      }
      if (caseInconclusive || candidateSession.state?.status !== "playing")
        break;
    }

    if (derivedRoute) availableRouteFrames -= frames;
    const route: VerificationRouteResult | undefined =
      routeWitness && routeInput
        ? {
            status:
              routeWitness.passed && !pendingRouteClick
                ? "passed"
                : (derivedRoute?.issue ?? "replay-incomplete"),
            completed: routeCompleted(),
            total: routeInput.targets.length,
            ...(derivedRoute?.blockingEntityId && {
              blockingEntityId: derivedRoute.blockingEntityId,
            }),
          }
        : undefined;
    if (caseInconclusive) {
      cases.push(unresolved(scenario, frames, route));
      continue;
    }

    let restartVerified = false;
    let replayStatus: VerificationCheckResult["status"] = "inconclusive";
    const observedState = candidateSession.state;
    const observedPlayer = candidate.player;
    const observedCollections = [...candidate.collections];
    if (baseline && neutralWinFrames) {
      const targetFrames = Math.max(neutralWinFrames, frames);
      while (
        baselineFrames < targetFrames &&
        baseline.session.state?.status === "playing" &&
        canAdvanceProbe()
      ) {
        if (
          !advanceRuntimeWorld(project, scene, baseline, [], ++baselineFrames)
        )
          break;
        if (baselineFrames % 12 === 0)
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      if (baseline.session.state?.status === "won")
        neutralWonAt ??= baselineFrames;
    }
    const incompleteRoute = route && route.status !== "passed";
    const needsRouteClick = routeInput?.targets
      .slice(route?.completed ?? 0)
      .some((id) => routeClickTargets.has(id));
    if (
      initialState &&
      observedState &&
      (needsReplay || scenario.checks.some(({ type }) => type === "restart"))
    ) {
      const generation = candidateSession.resetGeneration;
      const previousPlayer = candidate.player;
      const previousPhysics = needsReplay ? physicsPoses() : undefined;
      candidateSession.sync(project.id, project.game, 1, options.entry);
      const physicsReady =
        !project.game?.physics || (await candidateSession.preparePhysics());
      signal.throwIfAborted();
      candidate.player = startPlayer(project);
      candidate.collections = [];
      candidate.heldInputs = undefined;
      restartVerified =
        physicsReady &&
        !candidateSession.error &&
        candidateSession.resetGeneration === generation + 1 &&
        sameState(candidateSession.state, initialState) &&
        sameState(physicsPoses(), initialPhysicsPoses) &&
        candidate.player !== previousPlayer &&
        sameState(candidate.player, initialPlayer) &&
        candidate.collections.length === 0;
      if (needsReplay) {
        replayStatus =
          !restartVerified || observedState.status === "playing"
            ? "failed"
            : "passed";
        const replayTraversal = traversal && {
          contacts: traversal.contacts,
          observe() {},
        };
        for (
          let frame = 1;
          replayStatus === "passed" && frame <= replay.length;
          frame++
        ) {
          if (!canAdvanceProbe()) {
            replayStatus = "inconclusive";
            break;
          }
          const { held, click } = replay[frame - 1];
          let clickDelivered = !click;
          if (click) candidateSession.queueClick(click);
          const advanced = advanceRuntimeWorld(
            project,
            scene,
            candidate,
            held,
            frame,
            undefined,
            click
              ? (id) => {
                  const entity = project.entities.find(
                    ({ id: target }) => target === id,
                  );
                  clickDelivered =
                    id === click &&
                    Boolean(
                      entity &&
                      isReadyRenderable(
                        candidateSession.effectiveEntity(entity),
                      ),
                    );
                  return clickDelivered;
                }
              : undefined,
            replayTraversal,
          );
          if (
            !advanced ||
            !clickDelivered ||
            (frame < replay.length &&
              candidateSession.state?.status !== "playing")
          ) {
            replayStatus = "failed";
            break;
          }
          if (frame % 12 === 0)
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        if (
          replayStatus === "passed" &&
          (!sameState(candidateSession.state, observedState) ||
            !sameState(candidate.player, previousPlayer) ||
            !sameState(candidate.collections, observedCollections) ||
            !sameState(physicsPoses(), previousPhysics))
        )
          replayStatus = "failed";
      }
    }
    const checkStatuses = scenario.checks.map((check, index) => {
      const state = observedState;
      let status: "passed" | "failed" | "inconclusive";
      switch (check.type) {
        case "outcome":
          status =
            !state || needsRouteClick
              ? "inconclusive"
              : state.status === check.outcome
                ? "passed"
                : "failed";
          break;
        case "input-dependent-win": {
          const neutralTarget = Math.max(check.neutralFrames, frames);
          status =
            !state ||
            !baselineSession ||
            baselineSession.error ||
            needsRouteClick ||
            (incompleteRoute && state.status === "playing")
              ? "inconclusive"
              : state.status !== "won" ||
                  (neutralWonAt !== undefined && neutralWonAt <= neutralTarget)
                ? "failed"
                : baselineFrames >= neutralTarget ||
                    baselineSession.state?.status === "lost" ||
                    (neutralWonAt !== undefined && neutralWonAt > neutralTarget)
                  ? "passed"
                  : "inconclusive";
          return {
            type: check.type,
            status,
            neutralWin: {
              frames: baselineFrames,
              ...(neutralWonAt !== undefined && { wonAt: neutralWonAt }),
            },
          };
        }
        case "input-response":
          status = inputResponded ? "passed" : "failed";
          break;
        case "score":
          status = state
            ? checkComparison(state.score, check.comparison, check.value)
              ? "passed"
              : "failed"
            : "inconclusive";
          break;
        case "collect":
        case "collect-after-input": {
          const entity = project.entities.find(
            ({ id }) => id === check.entityId,
          );
          const neutralCollected = neutralCollections.has(check.entityId);
          status =
            !entity || entity.behavior?.type !== "collect" || !frames
              ? "inconclusive"
              : observedCollections.includes(check.entityId) &&
                  (check.type === "collect" || !neutralCollected)
                ? "passed"
                : "failed";
          if (check.type === "collect-after-input")
            return {
              type: check.type,
              status:
                incompleteRoute && !neutralCollected && status === "failed"
                  ? "inconclusive"
                  : status,
              neutralCollected,
            };
          break;
        }
        case "grid-blocker": {
          const track = blockerChecks.get(index);
          const measurement = track?.measurement;
          if (!measurement || !track)
            return { type: check.type, status: "inconclusive" as const };
          const reachedAfterChange = track.reachedAfterChange;
          return {
            type: check.type,
            status:
              measurement.status === "passed" && !reachedAfterChange
                ? incompleteRoute
                  ? "inconclusive"
                  : "failed"
                : measurement.status,
            blocker: { ...measurement, reachedAfterChange },
          };
        }
        case "entity-moved": {
          const track = motion.find(
            ({ entity }) => entity.id === check.entityId,
          );
          status = !track?.seen
            ? "inconclusive"
            : (check.inputDependent ? track.inputFarthest : track.farthest) >=
                check.minMeters
              ? "passed"
              : "failed";
          break;
        }
        case "entity-position": {
          const entity = motion.find(
            (track) => track.entity.id === check.entityId,
          )?.entity;
          if (!entity || !motionScene) {
            status = "inconclusive";
            break;
          }
          const elements = runtimeEntityMatrix(
            motionScene,
            entity,
            frames * STEP_SECONDS,
            state?.entityOverrides[entity.id],
            (id) => state?.entityOverrides[id],
            candidateSession.catalogAttachmentPose,
          ).elements;
          const positionMatches =
            Math.hypot(
              elements[12] - check.position[0],
              elements[13] - check.position[1],
              elements[14] - check.position[2],
            ) < 0.03;
          const length = Math.hypot(elements[4], elements[5], elements[6]);
          const upMatches =
            !check.up ||
            (length > 0 &&
              Math.hypot(
                elements[4] / length - check.up[0],
                elements[5] / length - check.up[1],
                elements[6] / length - check.up[2],
              ) < 0.02);
          status =
            state?.entityOverrides[entity.id]?.visible !== false &&
            positionMatches &&
            upMatches
              ? "passed"
              : "failed";
          break;
        }
        case "catalog-clip": {
          const entity = project.entities.find(
            ({ id }) => id === check.entityId,
          );
          const geometry = entity?.geometry;
          const profile =
            geometry?.kind === "asset"
              ? requirePlaybackAsset(geometry.assetId).runtimeProfile
              : undefined;
          const initialClip =
            (geometry?.kind === "asset" ? geometry.animationClip : undefined) ??
            profile?.defaultClip;
          if (!state || !profile?.clips.some(({ id }) => id === check.clipId)) {
            status = "failed";
            break;
          }
          const sample = catalogAnimationSample(
            initialClip,
            state.entityOverrides[check.entityId]?.catalogAnimation,
            state.elapsed,
          );
          const neutral = baselineSession?.state;
          const neutralClip =
            neutral &&
            catalogAnimationSample(
              initialClip,
              neutral.entityOverrides[check.entityId]?.catalogAnimation,
              neutral.elapsed,
            ).clip;
          status =
            state.entityOverrides[check.entityId]?.visible !== false &&
            sample.clip === check.clipId &&
            (!sample.blend || sample.blend.weight > 0) &&
            (!check.inputDependent || (neutral && neutralClip !== sample.clip))
              ? "passed"
              : "failed";
          break;
        }
        case "planet-walk": {
          const controller = project.game?.controller;
          if (
            !baseline ||
            controller?.type !== "planet" ||
            !observedPlayer.planet
          ) {
            status = "inconclusive";
            break;
          }
          const position = observedPlayer.position;
          const fromCenter = Math.hypot(
            position[0] - controller.center[0],
            position[1] - controller.center[1],
            position[2] - controller.center[2],
          );
          const displaced = Math.hypot(
            position[0] - baseline.player.position[0],
            position[1] - baseline.player.position[1],
            position[2] - baseline.player.position[2],
          );
          status =
            observedPlayer.planet.grounded &&
            displaced >= check.minMeters &&
            Math.abs(fromCenter - controller.radius - PLAYER_GROUND_CENTER_Y) <
              0.08
              ? "passed"
              : "failed";
          break;
        }
        case "object-contact": {
          const key = gameObjectPairKey(check.firstId, check.secondId);
          status = objectContacts.has(`${key}:${check.phase}`)
            ? "passed"
            : "failed";
          break;
        }
        case "countdown-expirations":
          status =
            !state ||
            !project.game?.rules.some(
              ({ trigger }) =>
                trigger.type === "countdown" && trigger.name === check.name,
            )
              ? "inconclusive"
              : (state.countdownExpirations?.[check.name] ?? 0) === check.count
                ? "passed"
                : "failed";
          break;
        case "light-intensity": {
          const target = project.entities.find(
            ({ id }) => id === check.entityId,
          );
          status =
            !target?.light || !state
              ? "inconclusive"
              : check.inputDependent &&
                  lightClickEffects.get(check.entityId) !== true
                ? "failed"
                : checkComparison(
                      resolvedEntityLightIntensity(
                        target,
                        state.entityOverrides[check.entityId],
                      ),
                      check.comparison,
                      check.value,
                    )
                  ? "passed"
                  : "failed";
          break;
        }
        case "variable":
          status =
            !state ||
            !project.game?.variables.some(({ name }) => name === check.name) ||
            !Object.prototype.hasOwnProperty.call(state.variables, check.name)
              ? "inconclusive"
              : checkComparison(
                    state.variables[check.name],
                    check.comparison,
                    check.value,
                  )
                ? "passed"
                : "failed";
          break;
        case "module-state":
          status =
            !state || gameModuleConditionIssue(check.condition, modules)
              ? "inconclusive"
              : gameModuleConditionPasses(check.condition, state.modules)
                ? "passed"
                : "failed";
          break;
        case "checkpoint-respawn": {
          const module = modules.get(check.moduleId);
          const observed = state?.modules?.[check.moduleId];
          status =
            module?.type !== "checkpoints" ||
            observed?.type !== "checkpoints" ||
            !module.checkpoints.some(({ id }) => id === check.checkpointId)
              ? "inconclusive"
              : (Object.hasOwn(observed.respawns, check.checkpointId)
                    ? observed.respawns[check.checkpointId]
                    : 0) === check.count
                ? "passed"
                : "failed";
          break;
        }
        case "restart":
          status = !initialState
            ? "inconclusive"
            : restartVerified
              ? "passed"
              : "failed";
          break;
        case "restart-replay":
          status = replayStatus;
          break;
        case "jump":
          status = jumpWitnessed ? "passed" : "failed";
          break;
        case "traverse": {
          const witness = traversalChecks[index]?.witness;
          if (!witness)
            return { type: check.type, status: "inconclusive" as const };
          status = witness.passed ? "passed" : "failed";
          return {
            type: check.type,
            status,
            traversal: {
              completed: witness.completed,
              total: check.waypoints.length,
            },
          };
        }
      }
      return {
        type: check.type,
        status:
          incompleteRoute && state?.status === "playing" && status === "failed"
            ? "inconclusive"
            : status,
      };
    });
    if (
      options.onWon &&
      observedState?.status === "won" &&
      scenario.checks.some(
        (check) =>
          (check.type === "outcome" && check.outcome === "won") ||
          check.type === "input-dependent-win",
      ) &&
      checkStatuses.every(({ status }) => status === "passed") &&
      (!route || route.status === "passed")
    )
      options.onWon(scenario.id, observedState);
    cases.push({
      id: scenario.id,
      frames,
      checks: checkStatuses,
      ...(route && { route }),
    });
  }

  signal.throwIfAborted();
  const statuses = cases.flatMap(({ checks, route }) => [
    ...checks.map(({ status }) => status),
    ...(route && route.status !== "passed" ? ["inconclusive" as const] : []),
  ]);
  const status = statuses.includes("failed")
    ? "failed"
    : statuses.includes("inconclusive")
      ? "inconclusive"
      : "passed";
  return {
    version: 1 as const,
    projectId: binding.projectId,
    revision: binding.revision,
    digest: binding.digest,
    seed: project.seed,
    status,
    cases,
  };
}
