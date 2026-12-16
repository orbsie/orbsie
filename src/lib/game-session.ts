import type { Entity, Project } from "./protocol";
import type { GameCheckpointRespawn } from "./game-modules";
import type {
  GameProgramFeedbackListener,
  GameProgramFeedbackUpdate,
} from "./game-feedback";
import { GameAgentMotion } from "./game-agent-motion";
import {
  createGameBloomResponse,
  gameBloomProgramForClick,
  type GameBloomResponse,
} from "./game-bloom";
import {
  GameSessionRigidBody,
  loadGameRigidBody,
  type GameRigidBodyFactory,
} from "./game-session-rigid-body";

export type { GameRigidBodyFactory } from "./game-session-rigid-body";
import {
  objectContactTransitions,
  type ObjectContactBounds,
} from "./game-object-contact";
import { worldContactBoundsForEntity } from "./gameplay";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
  type CatalogAttachmentPoseResolver,
} from "./scene-runtime";
import type { CatalogArticulationInstance } from "./catalog-articulation";
import {
  createGameProgramState,
  gameProgramSchema,
  gameObjectPairKey,
  type GameObjectContactEvent,
  type GameProgram,
  type GameProgramAnimationState,
  type GameProgramFrameClock,
  type GameProgramCheckpoint,
  type GameProgramEntityOverride,
  type GameProgramEntry,
  type GameProgramEvent,
  type GameProgramImpulse,
  type GameProgramPathState,
  type GameProgramState,
  type GameProgramSteering,
} from "./game-program";
import { stepGameProgram } from "./game-program";

export type GameSessionCheckpoint = Pick<
  GameProgramState,
  | "score"
  | "modules"
  | "variables"
  | "firedRuleIds"
  | "entityOverrides"
  | "elapsed"
  | "timerElapsed"
  | "countdowns"
  | "countdownExpirations"
  | "animations"
  | "steering"
> & {
  pathStates?: GameProgramState["pathStates"];
  checkpoint: GameProgramCheckpoint;
  collected: readonly string[];
};

export type GameSessionCheckpointEntry = GameSessionCheckpoint & {
  spawn: GameCheckpointRespawn["spawn"];
};

/**
 * In-memory continuation of one running session, taken when the renderer that
 * owns it must be rebuilt (for example after a lost WebGL context). Program,
 * entry and checkpoint keep their store identities so the next frame's sync()
 * recognizes the same run. Engine states are immutable, so they are shared.
 */
export type GameSessionSnapshot = Readonly<{
  projectId: string;
  program: GameProgram | undefined;
  programSignature: string;
  restartToken: number | undefined;
  entry: GameProgramEntry | undefined;
  checkpoint: GameSessionCheckpointEntry | undefined;
  state: GameProgramState | undefined;
  started: boolean;
  stopped: boolean;
  error: Error | undefined;
  generation: number;
  collected: readonly string[];
  contacts: readonly string[];
  checkpointChanged: boolean;
  catalogTerminalSeconds: number | undefined;
  /** Active countdown time not yet delivered to the engine. */
  countdownSeconds: number;
  objectSamples: GameSessionObjectSamples | undefined;
}>;

export const GAME_SESSION_INPUTS = [
  "jump",
  "up",
  "down",
  "left",
  "right",
] as const;

export type GameSessionInput = (typeof GAME_SESSION_INPUTS)[number];

export type GameSessionOptions = Readonly<{
  /**
   * Step the built-in bloom click response (game-bloom.ts). On for play;
   * generation verification turns it off so that it judges only the authored
   * program, and a click rule with no effect is never passed by a bloom.
   */
  bloom?: boolean;
}>;

const MAX_QUEUED_CLICKS = 64;
const MAX_CONTACTS = 256;
const MAX_COLLECTIONS = 256;
const MAX_TICK_DELTA = 0.04;
const MAX_CONTACT_SAMPLE_GAP = 0.25;
export const GAME_RULES_RESTART_NOTICE =
  "Rules changed. Play restarted from the beginning.";

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((item) => stableJson(item)).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`;
}

function copyVec3(value: readonly number[]): [number, number, number] {
  return [value[0], value[1], value[2]];
}

function clonePathStates(
  source: Readonly<Record<string, GameProgramPathState>> | undefined,
): Record<string, GameProgramPathState> {
  const copy = Object.create(null) as Record<string, GameProgramPathState>;
  if (!source) return copy;
  for (const [entityId, path] of Object.entries(source)) {
    copy[entityId] = {
      points: path.points.map(copyVec3),
      duration: path.duration,
      loop: path.loop,
      elapsed: path.elapsed,
    };
  }
  return copy;
}

function cloneAnimations(
  source: Readonly<Record<string, GameProgramAnimationState>> | undefined,
): Record<string, GameProgramAnimationState> | undefined {
  if (!source) return undefined;
  const entries = Object.entries(source);
  if (!entries.length) return undefined;
  const copy = Object.create(null) as Record<string, GameProgramAnimationState>;
  for (const [key, animation] of entries) {
    copy[key] = {
      action: {
        ...animation.action,
        keyframes: animation.action.keyframes.map(
          ({ seconds, value, easing }) => ({
            seconds,
            value: copyVec3(value),
            easing,
          }),
        ),
      },
      elapsed: animation.elapsed,
    };
  }
  return copy;
}

function cloneSteering(
  source: Readonly<Record<string, GameProgramSteering>> | undefined,
): Record<string, GameProgramSteering> | undefined {
  if (!source) return undefined;
  const entries = Object.entries(source);
  if (!entries.length) return undefined;
  const copy = Object.create(null) as Record<string, GameProgramSteering>;
  for (const [entityId, policy] of entries) {
    copy[entityId] = {
      ...policy,
      target:
        policy.target.type === "player"
          ? { type: "player" }
          : { type: "entity", entityId: policy.target.entityId },
    };
  }
  return copy;
}

function sanitizeInputs(actions: readonly GameSessionInput[]) {
  const allowed = new Set<string>(GAME_SESSION_INPUTS);
  const next = new Set<GameSessionInput>();
  for (const action of actions) {
    if (allowed.has(action)) next.add(action);
  }
  return next;
}

type ObjectSample = { bounds: ObjectContactBounds; epoch: number };
type GameSessionObjectSamples = Readonly<{
  project: Project;
  time: number;
  objects: ReadonlyMap<string, ObjectSample>;
}>;
type ObjectPair = Pick<GameObjectContactEvent, "firstId" | "secondId">;
const NO_OBJECT_CONTACTS: readonly GameObjectContactEvent[] = Object.freeze([]);

/**
 * Owns one in-memory game-program run for a rendered scene.
 *
 * The store remains the source of project data. This bridge only owns the
 * short-lived event edges and deterministic engine state needed between
 * renders, so a project revision with an equivalent game program does not
 * reset a running scene.
 */
export class GameSession {
  private projectId: string | undefined;
  private sourceProgram: GameProgram | undefined;
  private program: GameProgram | undefined;
  private programSignature: string | undefined;
  private restartToken: number | undefined;
  private hasSynced = false;
  private currentState: GameProgramState | undefined;
  private catalogTerminalSeconds: number | undefined;
  private entry: GameProgramEntry | undefined;
  private checkpointEntry: GameSessionCheckpointEntry | undefined;
  private checkpointChanged = false;
  private currentError: Error | undefined;
  private stopped = false;
  private started = false;
  private heldInputs = new Set<GameSessionInput>();
  private contactIds = new Set<string>();
  private collectionIds = new Set<string>();
  private queuedClicks: string[] = [];
  private queuedInputs: GameSessionInput[] = [];
  private countdownActiveAtMs?: number;
  private pendingCountdownSeconds = 0;
  private generation = 0;
  private collisionTargetIds: ReadonlySet<string> = new Set();
  private readonly agentMotion = new GameAgentMotion();
  private readonly catalogRigs = new Map<
    string,
    {
      assetId: string;
      rig: CatalogArticulationInstance;
    }
  >();
  private objectPairs: readonly ObjectPair[] = [];
  private readonly physicsContactPairs = new Map<string, ObjectPair>();
  private physics?: GameSessionRigidBody;
  private physicsPreparation?: Promise<boolean>;
  private objectContactIds = new Set<string>();
  private objectSamples?: {
    project: Project;
    time: number;
    objects: ReadonlyMap<string, ObjectSample>;
  };
  private objectEvents = NO_OBJECT_CONTACTS;
  private bloom?: Readonly<{
    program: GameProgram | undefined;
    entities: readonly Entity[];
    response: GameBloomResponse | undefined;
  }>;

  constructor(
    private readonly loadPhysics: GameRigidBodyFactory = loadGameRigidBody,
    private readonly onFeedback?: GameProgramFeedbackListener,
    private readonly options: GameSessionOptions = {},
  ) {}

  get physicsLoading(): boolean {
    return !!this.physics && !this.physics.ready && !this.stopped;
  }

  /** Resolve only the current project's opted-in physics scene. */
  preparePhysics(): Promise<boolean> {
    const pending = this.physics;
    if (!pending) return Promise.resolve(true);
    this.physicsPreparation ??= pending.prepare().then(
      () => pending === this.physics && pending.ready,
      (error) => {
        if (pending === this.physics) {
          this.currentError = asError(error);
          this.stopped = true;
        }
        return false;
      },
    );
    return this.physicsPreparation;
  }

  dispose(): void {
    this.catalogRigs.clear();
    this.clearFeedback();
    this.physics?.dispose();
    this.physics = undefined;
    this.physicsPreparation = undefined;
    this.hasSynced = false;
    this.currentState = undefined;
    this.catalogTerminalSeconds = undefined;
    this.stopped = true;
  }

  registerCatalogRig(
    entityId: string,
    assetId: string,
    rig: CatalogArticulationInstance,
  ): () => void {
    const candidate = { assetId, rig };
    this.catalogRigs.set(entityId, candidate);
    return () => {
      if (this.catalogRigs.get(entityId) === candidate)
        this.catalogRigs.delete(entityId);
    };
  }

  readonly catalogAttachmentPose: CatalogAttachmentPoseResolver = (
    attachment,
    target,
  ) => {
    const active = this.catalogRigs.get(attachment.parent.id);
    return (
      active?.assetId === attachment.assetId &&
      active.rig.readNodeMatrix(attachment.nodeIndex, target)
    );
  };

  get collisionTargets(): ReadonlySet<string> {
    return this.collisionTargetIds;
  }

  get catalogActiveSeconds(): number | undefined {
    return this.catalogTerminalSeconds ?? this.currentState?.elapsed;
  }

  get state(): GameProgramState | undefined {
    return this.currentState;
  }

  get recentObjectContacts(): readonly GameObjectContactEvent[] {
    return this.objectEvents;
  }

  get error(): Error | undefined {
    return this.currentError;
  }

  get resetGeneration(): number {
    return this.generation;
  }

  /** Present only when this generation began with a checkpoint respawn. */
  get checkpointSpawn(): [number, number, number] | undefined {
    const spawn = this.currentState?.checkpointRespawn?.spawn;
    return spawn ? copyVec3(spawn) : undefined;
  }

  get acceptedCollections(): string[] {
    return [...this.collectionIds];
  }

  /** Deliver a named checkpoint or full reset once after the current frame. */
  takeCheckpointUpdate(): GameSessionCheckpoint | null | undefined {
    if (!this.checkpointChanged) return;
    this.checkpointChanged = false;
    const state = this.currentState;
    if (!state || state.status !== "playing") return;
    if (!state.checkpointReached) return null;
    const pathStates = Object.keys(state.pathStates).length
      ? clonePathStates(state.pathStates)
      : undefined;
    const animations = cloneAnimations(state.animations);
    const steering = cloneSteering(state.steering);
    return {
      checkpoint: state.checkpointReached,
      collected: this.acceptedCollections,
      score: state.score,
      variables: state.variables,
      modules: state.modules,
      firedRuleIds: state.firedRuleIds,
      entityOverrides: state.entityOverrides,
      elapsed: state.elapsed,
      timerElapsed: state.timerElapsed,
      countdowns: state.countdowns,
      countdownExpirations: state.countdownExpirations,
      ...(pathStates ? { pathStates } : {}),
      ...(animations ? { animations } : {}),
      ...(steering ? { steering } : {}),
    };
  }

  /**
   * Capture this run so a replacement session can continue it in place.
   * Countdown time that was active until `nowMs` is carried as pending time;
   * the gap until the replacement's first frame is not counted. Rigid-body
   * physics is not captured: a restored physics scene restarts from its
   * initial poses.
   */
  snapshot(nowMs: number): GameSessionSnapshot | undefined {
    if (!this.hasSynced || this.projectId === undefined) return;
    const active =
      this.countdownActiveAtMs === undefined || !Number.isFinite(nowMs)
        ? 0
        : Math.max(0, nowMs - this.countdownActiveAtMs) / 1000;
    return {
      projectId: this.projectId,
      program: this.sourceProgram,
      programSignature: this.programSignature ?? "",
      restartToken: this.restartToken,
      entry: this.entry,
      checkpoint: this.checkpointEntry,
      state: this.currentState,
      started: this.started,
      stopped: this.stopped,
      error: this.currentError,
      generation: this.generation,
      collected: [...this.collectionIds],
      contacts: [...this.contactIds],
      checkpointChanged: this.checkpointChanged,
      catalogTerminalSeconds: this.catalogTerminalSeconds,
      countdownSeconds: this.pendingCountdownSeconds + active,
      objectSamples: this.objectSamples,
    };
  }

  /**
   * Continue a captured run in this fresh session. Returns false, leaving a
   * normal first sync in place, when the snapshot's program no longer parses
   * to the same rules.
   */
  restore(snapshot: GameSessionSnapshot): boolean {
    this.sync(
      snapshot.projectId,
      snapshot.program,
      snapshot.restartToken ?? 0,
      snapshot.entry,
      snapshot.checkpoint,
    );
    if (
      !this.hasSynced ||
      this.projectId !== snapshot.projectId ||
      this.programSignature !== snapshot.programSignature
    )
      return false;
    this.currentState = snapshot.state;
    this.started = snapshot.started;
    this.stopped = snapshot.stopped;
    this.currentError = snapshot.error;
    this.generation = snapshot.generation;
    this.collectionIds = new Set(snapshot.collected);
    this.contactIds = new Set(snapshot.contacts);
    this.checkpointChanged = snapshot.checkpointChanged;
    this.catalogTerminalSeconds = snapshot.catalogTerminalSeconds;
    this.countdownActiveAtMs = undefined;
    this.pendingCountdownSeconds = Math.max(0, snapshot.countdownSeconds);
    this.objectSamples = snapshot.objectSamples;
    this.objectEvents = NO_OBJECT_CONTACTS;
    return true;
  }

  /** Connect the session to the current project snapshot. */
  sync(
    projectId: string,
    program: GameProgram | undefined,
    reset = 0,
    entry?: GameProgramEntry,
    checkpoint?: GameSessionCheckpointEntry,
  ): "rules-changed" | undefined {
    const restartChanged =
      this.restartToken !== reset ||
      this.entry !== entry ||
      this.checkpointEntry !== checkpoint;
    const projectChanged = this.projectId !== projectId;
    if (
      this.hasSynced &&
      this.sourceProgram === program &&
      !restartChanged &&
      !projectChanged
    )
      return;

    let parsedProgram: GameProgram | undefined;
    let signature: string;
    try {
      parsedProgram = program ? gameProgramSchema.parse(program) : undefined;
      parsedProgram?.physics?.bodies.sort((first, second) =>
        first.id === second.id ? 0 : first.id < second.id ? -1 : 1,
      );
      signature = parsedProgram === undefined ? "" : stableJson(parsedProgram);
    } catch (error) {
      this.currentError = asError(error);
      this.stopped = true;
      return;
    }

    const programChanged = this.programSignature !== signature;
    const firstSync = !this.hasSynced;

    if (!firstSync && (restartChanged || projectChanged || programChanged))
      this.clearFeedback();
    this.projectId = projectId;
    this.sourceProgram = program;
    this.restartToken = reset;
    this.entry = entry;
    this.checkpointEntry = checkpoint;
    this.program = parsedProgram;
    if (programChanged) {
      this.collisionTargetIds = new Set(
        parsedProgram?.rules.flatMap((rule) =>
          rule.trigger.type === "collision" ? [rule.trigger.entityId] : [],
        ) ?? [],
      );
      const pairs = new Map<string, ObjectPair>();
      const rigidIds = new Set(
        parsedProgram?.physics?.bodies.map(({ id }) => id),
      );
      this.physicsContactPairs.clear();
      this.objectContactIds = new Set();
      for (const { trigger } of parsedProgram?.rules ?? []) {
        if (trigger.type !== "object-contact") continue;
        const { firstId, secondId } = trigger;
        const key = gameObjectPairKey(firstId, secondId);
        if (rigidIds.has(firstId) || rigidIds.has(secondId)) {
          if (!this.physicsContactPairs.has(key))
            this.physicsContactPairs.set(key, { firstId, secondId });
        } else {
          this.objectContactIds.add(firstId);
          this.objectContactIds.add(secondId);
          if (!pairs.has(key)) pairs.set(key, { firstId, secondId });
        }
      }
      this.objectPairs = [...pairs.values()];
    }
    this.programSignature = signature;
    this.hasSynced = true;
    if (!firstSync && !restartChanged && !projectChanged && !programChanged)
      return;

    if (!firstSync) this.generation += 1;
    const physicsScene = parsedProgram?.physics;
    const physicsKey = physicsScene ? stableJson(physicsScene) : undefined;
    if (
      physicsScene &&
      this.physics &&
      this.physics.sceneKey === physicsKey &&
      !projectChanged &&
      !this.stopped
    ) {
      this.physics.reset();
    } else {
      this.physics?.dispose();
      this.physicsPreparation = undefined;
      this.physics =
        physicsScene && physicsKey
          ? new GameSessionRigidBody(physicsScene, physicsKey, this.loadPhysics)
          : undefined;
    }
    this.currentError = undefined;
    this.stopped = false;
    this.started = false;
    this.heldInputs.clear();
    this.contactIds.clear();
    this.collectionIds = new Set(checkpoint?.collected);
    this.checkpointChanged = false;
    this.queuedClicks = [];
    this.queuedInputs = [];
    this.resetCountdownTime();
    this.agentMotion.clear();
    this.objectSamples = undefined;
    this.objectEvents = NO_OBJECT_CONTACTS;
    this.catalogTerminalSeconds = undefined;
    this.currentState = parsedProgram
      ? createGameProgramState(parsedProgram, this.entry)
      : undefined;
    if (this.currentState && checkpoint) {
      const {
        checkpoint: reached,
        collected: _collected,
        spawn,
        pathStates,
        animations,
        steering,
        ...state
      } = checkpoint;
      const restoredAnimations = cloneAnimations(animations);
      const restoredSteering = cloneSteering(steering);
      this.currentState = {
        ...this.currentState,
        ...state,
        pathStates: clonePathStates(pathStates),
        ...(restoredAnimations ? { animations: restoredAnimations } : {}),
        ...(restoredSteering ? { steering: restoredSteering } : {}),
        checkpointReached: reached,
        checkpointRespawn: { ...reached, spawn },
      };
    }
    if (!firstSync && !restartChanged && !projectChanged && programChanged)
      return "rules-changed";
  }

  /** Queue a bounded click edge for the next advance. */
  queueClick(entityId: string): void {
    if (this.queuedClicks.length >= MAX_QUEUED_CLICKS) return;
    this.queuedClicks.push(entityId);
  }

  /** Preserve discrete DOM input edges even when press/release occur between frames. */
  queueInput(action: GameSessionInput): void {
    if (this.queuedInputs.length < 64 && GAME_SESSION_INPUTS.includes(action))
      this.queuedInputs.push(action);
  }

  /** Record a play or visibility transition even if no render frame runs. */
  setCountdownActive(active: boolean, nowMs: number): void {
    if (active) this.countdownActiveAtMs ??= nowMs;
    else if (this.countdownActiveAtMs !== undefined) {
      this.pendingCountdownSeconds +=
        Math.max(0, nowMs - this.countdownActiveAtMs) / 1000;
      this.countdownActiveAtMs = undefined;
    }
  }

  /**
   * Advance a foreground frame with a shared active clock for countdowns and
   * keyframes. `heldMs` is the part of this frame's wall time that play did
   * not simulate (a slow frame past the physics step's cap): countdowns and
   * keyframes skip it, so they keep pace with the moving world.
   */
  advanceFrame(
    delta: number,
    nowMs: number,
    heldMs = 0,
  ): GameProgramState | undefined {
    if (this.deferForPhysics()) {
      this.resetCountdownTime();
      return this.currentState;
    }
    const countdownSeconds =
      this.pendingCountdownSeconds +
      Math.max(
        0,
        nowMs - (this.countdownActiveAtMs ?? nowMs) - Math.max(0, heldMs),
      ) /
        1000;
    this.pendingCountdownSeconds = 0;
    this.countdownActiveAtMs = nowMs;
    return this.advanceEvents(delta, [], undefined, {
      seconds: countdownSeconds,
    });
  }

  /**
   * Advance a deterministic simulation tick. Input is treated as a held set; only newly
   * pressed actions become engine events. Clicks are flushed after the tick.
   * Simulated targets can be checked against the world at delivery time.
   */
  advance(
    delta: number,
    actions: readonly GameSessionInput[] = [],
    allowQueuedClick?: (entityId: string) => boolean,
  ): GameProgramState | undefined {
    return this.advanceEvents(delta, actions, allowQueuedClick);
  }

  private advanceEvents(
    delta: number,
    actions: readonly GameSessionInput[],
    allowQueuedClick?: (entityId: string) => boolean,
    frameClock?: GameProgramFrameClock,
  ): GameProgramState | undefined {
    if (!this.program || !this.currentState || this.stopped)
      return this.currentState;

    const nextInputs = sanitizeInputs(actions);
    const pressed = [...nextInputs].filter(
      (action) => !this.heldInputs.has(action),
    );
    if (this.deferForPhysics()) {
      this.heldInputs = nextInputs;
      for (const action of pressed) this.queueInput(action);
      return this.currentState;
    }
    const generationBeforeStart = this.generation;
    if (!this.started) {
      this.started = true;
      this.applyEvent({ type: "start" }, frameClock);
      if (this.stopped || this.generation !== generationBeforeStart)
        return this.currentState;
    }

    this.heldInputs = nextInputs;
    for (const action of [...this.queuedInputs.splice(0, 64), ...pressed]) {
      this.applyEvent({ type: "input", action }, frameClock);
      if (this.stopped || this.generation !== generationBeforeStart)
        return this.currentState;
    }
    if (this.stopped) return this.currentState;

    const boundedDelta = Number.isFinite(delta)
      ? Math.min(MAX_TICK_DELTA, Math.max(0, delta))
      : 0;
    const generationBeforeTick = this.generation;
    this.applyEvent({ type: "tick", delta: boundedDelta }, frameClock);
    if (this.stopped || this.generation !== generationBeforeTick)
      return this.currentState;

    const clicks = this.queuedClicks.splice(0, MAX_QUEUED_CLICKS);
    for (const entityId of clicks) {
      if (allowQueuedClick?.(entityId) === false) continue;
      this.applyEvent({ type: "click", entityId });
      if (this.stopped || this.generation !== generationBeforeTick) break;
      // Authored rules run first; a bloom target then opens or pulses.
      const bloom = gameBloomProgramForClick(
        this.bloomResponse(),
        this.currentState,
        entityId,
      );
      if (bloom) this.applyEvent({ type: "click", entityId }, undefined, bloom);
      if (this.stopped || this.generation !== generationBeforeTick) break;
    }
    return this.currentState;
  }

  /**
   * Install the runtime bloom responses for the rendered entities. They follow
   * the parsed program and entity list, and never change the authored program.
   */
  private syncBloom(entities: readonly Entity[]): void {
    if (
      this.options.bloom === false ||
      (this.bloom &&
        this.bloom.program === this.program &&
        this.bloom.entities === entities)
    )
      return;
    this.bloom = {
      program: this.program,
      entities,
      response: this.program
        ? createGameBloomResponse(this.program, entities)
        : undefined,
    };
  }

  /**
   * The bloom response for the installed program. A program installed since
   * the world last advanced gets its own response from the last seen
   * entities, so a click never meets rules built for a replaced program.
   */
  private bloomResponse(): GameBloomResponse | undefined {
    if (this.bloom && this.bloom.program !== this.program)
      this.syncBloom(this.bloom.entities);
    return this.bloom?.response;
  }

  /** Advance the scene. A terminal outcome or reset ends this frame. */
  advanceWorld(
    project: Project,
    player: [number, number, number],
    delta: number,
    time: number,
    collected: readonly string[] = [],
  ): boolean {
    this.syncBloom(project.entities);
    this.objectEvents = NO_OBJECT_CONTACTS;
    if (this.physicsLoading) return false;
    if (!this.currentState || !this.started)
      return !this.stopped || !this.physics;
    if (this.stopped) return false;
    const dt = Math.min(MAX_TICK_DELTA, Math.max(0, delta));
    if (
      !Number.isFinite(dt) ||
      dt <= 0 ||
      !Number.isFinite(time) ||
      this.currentState.status !== "playing"
    )
      return true;
    const generation = this.generation;
    const contacts: GameObjectContactEvent[] = [];
    try {
      this.currentState = this.agentMotion.advance(
        this.currentState,
        project,
        player,
        dt,
        time,
      );
      this.physics?.advance(dt, (event) => {
        const pair = this.physicsContactPairs.get(
          gameObjectPairKey(event.firstId, event.secondId),
        );
        if (!pair) return true;
        const contact: GameObjectContactEvent = {
          type: "object-contact",
          ...pair,
          phase: event.transition === "begin" ? "enter" : "exit",
        };
        contacts.push(contact);
        this.applyEvent(contact);
        return this.canAdvanceWorld(generation);
      });
      if (this.canAdvanceWorld(generation) && this.objectPairs.length)
        this.advanceObjectContacts(project, time, collected, contacts);
    } catch (error) {
      this.currentError = asError(error);
      this.stopped = true;
      this.agentMotion.clear();
      this.objectSamples = undefined;
    }
    if (contacts.length) this.objectEvents = contacts;
    return this.canAdvanceWorld(generation);
  }

  private deferForPhysics(): boolean {
    if (!this.physicsLoading) return false;
    void this.preparePhysics();
    return true;
  }

  private canAdvanceWorld(generation: number): boolean {
    return (
      !this.stopped &&
      this.generation === generation &&
      this.currentState?.status === "playing"
    );
  }

  private advanceObjectContacts(
    project: Project,
    time: number,
    collected: readonly string[],
    events: GameObjectContactEvent[],
  ) {
    const state = this.currentState!;
    const scene = resolveRuntimeScene(project);
    const objects = new Map<string, ObjectSample>();
    for (const entity of project.entities) {
      if (
        !this.objectContactIds.has(entity.id) ||
        collected.includes(entity.id) ||
        entity.stage !== "ready" ||
        !entity.geometry ||
        entity.geometry.detail === "coarse"
      )
        continue;
      const override = state.entityOverrides[entity.id];
      if (override?.visible === false) continue;
      const matrix = runtimeEntityMatrix(
        scene,
        entity,
        time,
        override,
        this.entityOverride,
        this.catalogAttachmentPose,
      );
      const bounds = worldContactBoundsForEntity(entity, matrix);
      if (bounds)
        objects.set(entity.id, {
          bounds,
          epoch: state.poseEpochs?.[entity.id] ?? 0,
        });
    }
    const previous = this.objectSamples;
    this.objectSamples = { project, time, objects };
    const generation = this.generation;
    for (const pair of this.objectPairs) {
      const left = objects.get(pair.firstId);
      const right = objects.get(pair.secondId);
      const previousLeft = previous?.objects.get(pair.firstId);
      const previousRight = previous?.objects.get(pair.secondId);
      const phases = objectContactTransitions(
        previousLeft && previousRight
          ? [previousLeft.bounds, previousRight.bounds]
          : undefined,
        left && right ? [left.bounds, right.bounds] : undefined,
        previous?.project === project &&
          time >= previous.time &&
          time - previous.time <= MAX_CONTACT_SAMPLE_GAP &&
          previousLeft?.epoch === left?.epoch &&
          previousRight?.epoch === right?.epoch,
      );
      for (const phase of phases) {
        const event = { type: "object-contact" as const, ...pair, phase };
        events.push(event);
        this.applyEvent(event);
        if (!this.canAdvanceWorld(generation)) return;
      }
    }
  }

  /** Emit only collision edges for IDs that were not present last frame. */
  emitContacts(ids: Iterable<string>): GameProgramState | undefined {
    if (this.stopped || !this.program || !this.currentState)
      return this.currentState;
    const next = new Set<string>();
    for (const id of ids) {
      if (next.size >= MAX_CONTACTS) break;
      next.add(id);
    }
    for (const id of next) {
      if (!this.contactIds.has(id)) {
        const generationBefore = this.generation;
        this.applyEvent({ type: "collision", entityId: id });
        if (this.stopped) return this.currentState;
        if (this.generation !== generationBefore) return this.currentState;
      }
    }
    this.contactIds = next;
    return this.currentState;
  }

  /** Emit each collection ID at most once during this session. */
  emitCollections(ids: Iterable<string>): GameProgramState | undefined {
    if (this.stopped) return this.currentState;
    let emitted = 0;
    for (const id of ids) {
      if (emitted >= MAX_COLLECTIONS) break;
      if (this.collectionIds.has(id)) continue;
      const generationBefore = this.generation;
      this.applyEvent({ type: "collect", entityId: id });
      if (this.stopped) return this.currentState;
      if (
        this.generation === generationBefore ||
        this.currentState?.checkpointRespawn
      )
        this.collectionIds.add(id);
      if (this.generation !== generationBefore) return this.currentState;
      emitted += 1;
    }
    return this.currentState;
  }

  /** Runtime transform and appearance used by presentation and player contacts. */
  entityOverride = (
    entityId: string,
  ): GameProgramEntityOverride | undefined => {
    const ruleOverride = this.currentState?.entityOverrides[entityId];
    const physicsOverride = this.physics?.override(entityId);
    return physicsOverride
      ? { ...ruleOverride, ...physicsOverride }
      : ruleOverride;
  };

  /** Apply program overrides for rendering and suppress legacy move motion. */
  effectiveEntity(entity: Entity): Entity | null {
    const override = this.entityOverride(entity.id);
    if (override?.visible === false) return null;
    if (
      entity.geometry?.kind === "decal" &&
      (this.currentState?.entityOverrides[entity.geometry.targetId]?.visible ===
        false ||
        this.collectionIds.has(entity.geometry.targetId))
    )
      return null;
    const attachmentParentId = entity.attachment?.parentEntityId;
    if (
      attachmentParentId &&
      (this.entityOverride(attachmentParentId)?.visible === false ||
        this.collectionIds.has(attachmentParentId))
    )
      return null;
    if (!override) return entity;
    const hasPositionOverride = override.position !== undefined;
    return {
      ...entity,
      color: override.color ?? entity.color,
      position: override.position
        ? copyVec3(override.position)
        : entity.position,
      ...(override.rotation ? { rotation: copyVec3(override.rotation) } : {}),
      scale: override.scale ? copyVec3(override.scale) : entity.scale,
      behavior:
        hasPositionOverride && entity.behavior?.type === "move"
          ? undefined
          : entity.behavior,
    };
  }

  private applyEvent(
    event: GameProgramEvent,
    frameClock?: GameProgramFrameClock,
    program = this.program,
  ): void {
    if (this.stopped || !program || !this.currentState) return;
    const previous = this.currentState;
    const impulses: GameProgramImpulse[] | undefined = this.physics
      ? []
      : undefined;
    try {
      const next = stepGameProgram(
        program,
        previous,
        event,
        frameClock,
        this.entry,
        impulses,
      );
      this.currentState = next;
      if (next.status === "playing") this.catalogTerminalSeconds = undefined;
      else this.catalogTerminalSeconds ??= next.elapsed;
      this.checkpointChanged ||=
        next.checkpointReached !== previous.checkpointReached;
      if (next.resetCount !== previous.resetCount) {
        this.handleEngineReset();
        this.clearFeedback();
        return;
      }
      for (const impulse of impulses ?? []) this.physics?.queue(impulse);
      if (next.checkpointRespawn !== previous.checkpointRespawn) {
        this.generation += 1;
        this.contactIds.clear();
        this.queuedClicks = [];
        this.queuedInputs = [];
        this.clearFeedback();
      }
      if (
        this.onFeedback &&
        this.projectId !== undefined &&
        (previous.entityOverrides !== next.entityOverrides ||
          previous.modules !== next.modules ||
          previous.steering !== next.steering ||
          previous.score !== next.score)
      )
        this.notifyFeedback({
          type: "transition",
          projectId: this.projectId,
          event: event.type,
          previous,
          current: next,
        });
    } catch (error) {
      this.currentError = asError(error);
      this.stopped = true;
      this.currentState = previous;
    }
  }

  private clearFeedback(): void {
    if (this.onFeedback && this.projectId !== undefined)
      this.notifyFeedback({ type: "clear", projectId: this.projectId });
  }

  private notifyFeedback(update: GameProgramFeedbackUpdate): void {
    try {
      this.onFeedback?.(update);
    } catch {
      // Presentation failures must not interrupt an already committed rule step.
    }
  }

  private resetCountdownTime(): void {
    this.countdownActiveAtMs = undefined;
    this.pendingCountdownSeconds = 0;
  }

  private handleEngineReset(): void {
    this.generation += 1;
    this.started = false;
    this.heldInputs.clear();
    this.contactIds.clear();
    this.collectionIds.clear();
    this.queuedClicks = [];
    this.queuedInputs = [];
    this.resetCountdownTime();
    this.agentMotion.clear();
    this.objectSamples = undefined;
    this.objectEvents = NO_OBJECT_CONTACTS;
    this.physics?.reset();
  }
}
