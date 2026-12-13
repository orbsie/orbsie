import { z } from "zod";
import { gameModuleIdSchema } from "./game-modules";
import type { GameProgramState } from "./game-program";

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

export type GameProgramFeedbackUpdate =
  | { type: "clear"; projectId: string }
  | {
      type: "transition";
      projectId: string;
      previous: GameProgramState;
      current: GameProgramState;
    };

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
