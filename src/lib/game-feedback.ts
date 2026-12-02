import { z } from "zod";

const cueColor = z.string().regex(/^#[\da-f]{6}$/i);
const cueTone = z.enum(["chime", "success", "warning", "pulse"]);

const gameplayFeedbackCueSchema = z
  .strictObject({
    color: cueColor.optional(),
    tone: cueTone.optional(),
  })
  .refine(({ color, tone }) => color !== undefined || tone !== undefined, {
    message: "A gameplay cue needs a color or tone.",
  });

export const gameplayFeedbackSchema = z.strictObject({
  score: gameplayFeedbackCueSchema.optional(),
  win: gameplayFeedbackCueSchema.optional(),
  loss: gameplayFeedbackCueSchema.optional(),
});

export const gameplayFeedbackPatchSchema = z.strictObject({
  score: gameplayFeedbackCueSchema.nullish(),
  win: gameplayFeedbackCueSchema.nullish(),
  loss: gameplayFeedbackCueSchema.nullish(),
});

export type GameplayFeedbackSettings = z.infer<typeof gameplayFeedbackSchema>;
export type GameplayFeedbackTone = z.infer<typeof cueTone>;
type GameplayFeedbackEvent = keyof GameplayFeedbackSettings;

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
