import { z } from "zod";
import { GAME_SESSION_INPUTS } from "./game-session";

const MAX_FRAMES = 1500;
const entityId = z.string().regex(/^[\w-]{1,80}$/);

export const authoringPlaytestSegmentsSchema = z
  .array(
    z.strictObject({
      frames: z.number().int().min(1).max(180),
      held: z
        .array(z.enum(GAME_SESSION_INPUTS))
        .max(GAME_SESSION_INPUTS.length),
      click: entityId.optional(),
    }),
  )
  .min(1)
  .max(36)
  .refine(
    (segments) =>
      segments.reduce((total, segment) => total + segment.frames, 0) <=
        MAX_FRAMES &&
      segments.every(({ held }) => new Set(held).size === held.length),
    "The playtest input is too long or contains duplicate keys.",
  );

/** A proposal can describe controls and expected outcomes, never send game events. */
export const authoringPlaytestInputSchema = z.strictObject({
  expected: z.enum(["won", "lost"]),
  collect: z.array(entityId).max(20).optional(),
  segments: authoringPlaytestSegmentsSchema,
});

export type AuthoringPlaytestInput = z.infer<
  typeof authoringPlaytestInputSchema
>;
