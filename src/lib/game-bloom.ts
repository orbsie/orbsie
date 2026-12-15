import {
  GAME_PROGRAM_LIMITS,
  gameProgramSchema,
  transformAnimationIssue,
  type GameProgram,
  type GameProgramAction,
  type GameProgramRule,
  type GameProgramState,
  type GameProgramVec3,
} from "./game-program";
import type { Entity } from "./protocol";

/**
 * The built-in click response of `behavior: "bloom"` entities while a game
 * program runs.
 *
 * Without a program, renderers toggle a 1.35x bloom themselves. Once a world
 * has a program every click goes to its rules instead, so a flower that also
 * scores would never open. The session therefore steps one of these small
 * runtime-only programs after the authored click rules: the first click eases
 * the flower open, later clicks give it a short pulse. They are never merged
 * into, saved with or exported in the authored program, and they are skipped
 * for an entity whose authored rules already give it a visible response, so
 * two animations never fight over one flower.
 */

export const GAME_BLOOM_SCALE = 1.35;
export const GAME_BLOOM_OPEN_SECONDS = 0.4;
export const GAME_BLOOM_PULSE_SECONDS = 0.25;
/** Peak of a later click's pulse, relative to the open size. */
export const GAME_BLOOM_PULSE_SCALE = 1.1;

export type GameBloomResponse = Readonly<{
  /** Entities that receive the built-in response, in project order. */
  targets: ReadonlySet<string>;
  /** Click rules that ease each target open. */
  open: GameProgram;
  /** Click rules that pulse an already open target. */
  pulse: GameProgram;
}>;

/** Authored click actions that already show a response on the clicked entity. */
const VISIBLE_CLICK_ACTIONS = new Set<GameProgramAction["type"]>([
  "animate_transform",
  "move_path",
  "set_animation",
  "set_color",
  "set_position",
  "set_visibility",
  "steer_entity",
]);

function actionEntityId(action: GameProgramAction): string | undefined {
  return "entityId" in action && typeof action.entityId === "string"
    ? action.entityId
    : undefined;
}

/** Entities the authored program already animates or recolors on click. */
function authoredResponders(program: GameProgram): Set<string> {
  const responders = new Set<string>();
  for (const { id } of program.physics?.bodies ?? []) responders.add(id);
  for (const rule of program.rules) {
    const clicked =
      rule.trigger.type === "click" ? rule.trigger.entityId : undefined;
    for (const action of rule.actions) {
      const target = actionEntityId(action);
      if (!target) continue;
      // Any authored scale track owns that channel; a bloom would replace it.
      if (action.type === "animate_transform" && action.channel === "scale")
        responders.add(target);
      if (target === clicked && VISIBLE_CLICK_ACTIONS.has(action.type))
        responders.add(target);
    }
  }
  return responders;
}

function scaled(scale: readonly number[], factor: number): GameProgramVec3 {
  return [scale[0] * factor, scale[1] * factor, scale[2] * factor];
}

function scaleRule(
  id: string,
  entityId: string,
  frames: readonly { seconds: number; value: GameProgramVec3 }[],
): GameProgramRule | undefined {
  const action = {
    type: "animate_transform" as const,
    entityId,
    channel: "scale" as const,
    mode: "once" as const,
    keyframes: frames.map(({ seconds, value }) => ({
      seconds,
      value,
      easing: "ease-in-out" as const,
    })),
  };
  if (transformAnimationIssue(action)) return undefined;
  return {
    id,
    trigger: { type: "click", entityId },
    conditions: [],
    actions: [action],
  };
}

/**
 * Build the runtime bloom responses for a parsed program and its rendered
 * entities, or none when no entity qualifies. Neither input is modified.
 */
export function createGameBloomResponse(
  program: GameProgram,
  entities: readonly Entity[],
): GameBloomResponse | undefined {
  const responders = authoredResponders(program);
  const open: GameProgramRule[] = [];
  const pulse: GameProgramRule[] = [];
  const targets = new Set<string>();
  for (const entity of entities) {
    if (targets.size >= GAME_PROGRAM_LIMITS.maxAnimatedEntities) break;
    if (
      entity.behavior?.type !== "bloom" ||
      entity.geometry?.kind === "decal" ||
      responders.has(entity.id) ||
      targets.has(entity.id)
    )
      continue;
    const base = scaled(entity.scale, 1);
    const opened = scaled(entity.scale, GAME_BLOOM_SCALE);
    const index = targets.size;
    const opening = scaleRule(`bloom-open-${index}`, entity.id, [
      { seconds: 0, value: base },
      { seconds: GAME_BLOOM_OPEN_SECONDS, value: opened },
    ]);
    const pulsing = scaleRule(`bloom-pulse-${index}`, entity.id, [
      { seconds: 0, value: opened },
      {
        seconds: GAME_BLOOM_PULSE_SECONDS * 0.4,
        value: scaled(entity.scale, GAME_BLOOM_SCALE * GAME_BLOOM_PULSE_SCALE),
      },
      { seconds: GAME_BLOOM_PULSE_SECONDS, value: opened },
    ]);
    if (!opening || !pulsing) continue;
    targets.add(entity.id);
    open.push(opening);
    pulse.push(pulsing);
  }
  if (!targets.size) return undefined;
  const parsedOpen = gameProgramSchema.safeParse({
    variables: [],
    rules: open,
  });
  const parsedPulse = gameProgramSchema.safeParse({
    variables: [],
    rules: pulse,
  });
  if (!parsedOpen.success || !parsedPulse.success) return undefined;
  return { targets, open: parsedOpen.data, pulse: parsedPulse.data };
}

/**
 * The response program for one delivered click: open a closed target, pulse
 * an open one, nothing while its previous response still plays or once the
 * round has ended.
 */
export function gameBloomProgramForClick(
  response: GameBloomResponse | undefined,
  state: GameProgramState | undefined,
  entityId: string,
): GameProgram | undefined {
  if (!response?.targets.has(entityId) || state?.status !== "playing") return;
  if (state.animations && Object.hasOwn(state.animations, `${entityId}:scale`))
    return;
  // Authored scale tracks exclude a target, so its scale is bloom's own.
  const opened =
    Object.hasOwn(state.entityOverrides, entityId) &&
    state.entityOverrides[entityId].scale !== undefined;
  return opened ? response.pulse : response.open;
}
