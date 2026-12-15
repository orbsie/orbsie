import { z } from "zod";
import { gameModuleIdSchema } from "./game-modules";
import type { GameProgramEvent, GameProgramState } from "./game-program";
import type { Project } from "./protocol";

const cueColor = z.string().regex(/^#[\da-f]{6}$/i);
const cueTone = z.enum(["chime", "success", "warning", "pulse"]);

const entityId = z.string().regex(/^[\w-]{1,80}$/);
const cueAppearance = { color: cueColor.optional(), tone: cueTone.optional() };
const hasAppearance = ({ color, tone }: GameplayFeedbackCue) =>
  color !== undefined || tone !== undefined;
const needsAppearance = { message: "A gameplay cue needs a color or tone." };
const gameplayFeedbackCueSchema = z
  .strictObject(cueAppearance)
  .refine(hasAppearance, needsAppearance);

export const gameplayFeedbackSchema = z.strictObject({
  score: gameplayFeedbackCueSchema.optional(),
  win: gameplayFeedbackCueSchema.optional(),
  loss: gameplayFeedbackCueSchema.optional(),
  gateOpen: z
    .strictObject({
      ...cueAppearance,
      binding: z.strictObject({ kind: z.literal("hidden"), entityId }),
    })
    .refine(hasAppearance, needsAppearance)
    .optional(),
  damage: z
    .strictObject({
      ...cueAppearance,
      binding: z.strictObject({
        kind: z.literal("health"),
        moduleId: gameModuleIdSchema,
      }),
    })
    .refine(hasAppearance, needsAppearance)
    .optional(),
  pursuit: z
    .strictObject({
      ...cueAppearance,
      binding: z.strictObject({ kind: z.literal("steering"), entityId }),
    })
    .refine(hasAppearance, needsAppearance)
    .optional(),
});

export const gameplayFeedbackPatchSchema = z.strictObject({
  score: gameplayFeedbackCueSchema.nullish(),
  win: gameplayFeedbackCueSchema.nullish(),
  loss: gameplayFeedbackCueSchema.nullish(),
  gateOpen: gameplayFeedbackSchema.shape.gateOpen.nullish(),
  damage: gameplayFeedbackSchema.shape.damage.nullish(),
  pursuit: gameplayFeedbackSchema.shape.pursuit.nullish(),
});

export type GameplayFeedbackSettings = z.infer<typeof gameplayFeedbackSchema>;
export type GameplayFeedbackTone = z.infer<typeof cueTone>;
export type GameplayFeedbackCue = {
  color?: string;
  tone?: GameplayFeedbackTone;
};

const DEFAULT_GAMEPLAY_FEEDBACK: GameplayFeedbackSettings = Object.freeze({
  score: Object.freeze({ tone: "chime" as const }),
  win: Object.freeze({ tone: "success" as const }),
});

/**
 * Quiet built-in cues for worlds without authored feedback: a chime when the
 * player scores and a success tone on a win, with no screen flash. Authored
 * feedback always replaces them as a whole. The value is shared and frozen.
 */
export function defaultGameplayFeedback(): GameplayFeedbackSettings {
  return DEFAULT_GAMEPLAY_FEEDBACK;
}

const gameplayOutcomes = new WeakMap<object, boolean>();

/**
 * Whether a world can score or end a round: it has a game program, or legacy
 * collectibles or a portal. Only these get the built-in sounds and their mute
 * button; a world to explore stays silent. Cached per project value.
 */
export function hasGameplayOutcomes(
  project: Pick<Project, "game" | "entities">,
): boolean {
  let outcomes = gameplayOutcomes.get(project);
  if (outcomes === undefined) {
    outcomes =
      project.game !== undefined ||
      project.entities.some(
        ({ behavior }) =>
          behavior?.type === "collect" || behavior?.type === "portal",
      );
    gameplayOutcomes.set(project, outcomes);
  }
  return outcomes;
}

/** The player's sound choice, kept across games on this device. */
export const GAMEPLAY_SOUNDS_MUTED_KEY = "orbsie.gameplay-sounds-muted";

type GameplaySoundStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readGameplaySoundsMuted(
  storage: GameplaySoundStorage | undefined,
): boolean {
  try {
    return storage?.getItem(GAMEPLAY_SOUNDS_MUTED_KEY) === "1";
  } catch {
    // Storage can be blocked, for example in a sandboxed frame.
    return false;
  }
}

export function writeGameplaySoundsMuted(
  storage: GameplaySoundStorage | undefined,
  muted: boolean,
): void {
  try {
    if (muted) storage?.setItem(GAMEPLAY_SOUNDS_MUTED_KEY, "1");
    else storage?.removeItem(GAMEPLAY_SOUNDS_MUTED_KEY);
  } catch {
    // The choice still applies to this session.
  }
}
type GameplayFeedbackEvent = "score" | "win" | "loss";

type GameplayFeedbackSnapshot = Readonly<{
  project: { id: string };
  playing: boolean;
  reset: number;
  gameScore: number;
  score: readonly string[];
  won: boolean;
  lost: boolean;
}>;

/** Surface new outcomes and gains from a single active game session. */
export function gameplayFeedbackEvent(
  previous: GameplayFeedbackSnapshot,
  current: GameplayFeedbackSnapshot,
): GameplayFeedbackEvent | undefined {
  if (
    !previous.playing ||
    !current.playing ||
    previous.project.id !== current.project.id ||
    previous.reset !== current.reset ||
    previous.won ||
    previous.lost
  )
    return;
  if (current.won) return "win";
  if (current.lost) return "loss";
  if (
    current.gameScore > previous.gameScore ||
    current.score.length > previous.score.length
  )
    return "score";
}

/**
 * The built-in cue for a store change. Outcomes are as for authored cues, but
 * the score chime is only for a pickup: other score gains come from rule
 * steps, where builtInScoreFromStep tells a player's doing from a timer.
 */
export function builtInGameplayFeedbackEvent(
  previous: GameplayFeedbackSnapshot,
  current: GameplayFeedbackSnapshot,
): GameplayFeedbackEvent | undefined {
  const event = gameplayFeedbackEvent(previous, current);
  return event === "score" && current.score.length <= previous.score.length
    ? undefined
    : event;
}

export type GameProgramFeedbackUpdate =
  | { type: "clear"; projectId: string }
  | {
      type: "transition";
      projectId: string;
      /** The event whose rule step made this change. */
      event?: GameProgramEvent["type"];
      previous: GameProgramState;
      current: GameProgramState;
    };

/**
 * Rule steps the player causes. Pickups ("collect") chime from the store, as
 * they do in worlds without a program; timers, countdowns and the start never
 * chime, so a survival or timer score stays quiet.
 */
const PLAYER_STEP_EVENTS: ReadonlySet<GameProgramEvent["type"]> = new Set([
  "click",
  "collision",
  "input",
  "object-contact",
]);

/** Whether a rule step raised the score because of something the player did. */
export function builtInScoreFromStep(
  update: GameProgramFeedbackUpdate,
): boolean {
  return (
    update.type === "transition" &&
    update.event !== undefined &&
    PLAYER_STEP_EVENTS.has(update.event) &&
    update.previous.status === "playing" &&
    update.previous.resetCount === update.current.resetCount &&
    update.current.score > update.previous.score
  );
}

export type GameProgramFeedbackListener = (
  update: GameProgramFeedbackUpdate,
) => void;

export function createGameProgramFeedbackSource() {
  const listeners = new Set<GameProgramFeedbackListener>();
  return {
    publish(update: GameProgramFeedbackUpdate) {
      for (const listener of listeners) listener(update);
    },
    subscribe(listener: GameProgramFeedbackListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type GameProgramFeedbackSource = ReturnType<
  typeof createGameProgramFeedbackSource
>;

type SemanticFeedbackEvent =
  "gateOpen" | "damage" | "pursuitStarted" | "pursuitEnded";
type SemanticFeedback = {
  event: SemanticFeedbackEvent;
  cue: GameplayFeedbackCue;
};

function followsPlayer(state: GameProgramState, id: string) {
  const policy = state.steering?.[id];
  return policy?.mode === "follow" && policy.target.type === "player";
}

/** Compare committed rule steps for the IDs explicitly bound by the author. */
export function semanticGameplayFeedback(
  settings: GameplayFeedbackSettings,
  previous: GameProgramState,
  current: GameProgramState,
): SemanticFeedback[] {
  if (
    previous.status !== "playing" ||
    previous.resetCount !== current.resetCount
  )
    return [];

  const events: SemanticFeedback[] = [];
  if (settings.damage) {
    const id = settings.damage.binding.moduleId;
    const before = previous.modules?.[id];
    const after = current.modules?.[id];
    if (
      before?.type === "health" &&
      after?.type === "health" &&
      after.value < before.value
    )
      events.push({ event: "damage", cue: settings.damage });
  }
  if (settings.gateOpen) {
    const id = settings.gateOpen.binding.entityId;
    if (
      previous.entityOverrides[id]?.visible !== false &&
      current.entityOverrides[id]?.visible === false
    )
      events.push({ event: "gateOpen", cue: settings.gateOpen });
  }
  if (settings.pursuit) {
    const id = settings.pursuit.binding.entityId;
    const wasPursuing = followsPlayer(previous, id);
    const isPursuing = followsPlayer(current, id);
    if (wasPursuing !== isPursuing)
      events.push({
        event: isPursuing ? "pursuitStarted" : "pursuitEnded",
        cue: settings.pursuit,
      });
  }
  return events;
}
