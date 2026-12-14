import { z } from "zod";
import { entityLightSchema } from "./entity-light";
import {
  gameProgramSchema,
  type GameProgramAction,
  type GameProgramRule,
} from "./game-program";
import {
  gameVerificationPlanSchema,
  type GameVerificationPlan,
} from "./game-verification-plan";
import type { ModelCommand, Project } from "./protocol";

const entityId = z.string().regex(/^[\w-]{1,80}$/);
const vec = z.tuple([
  z.number().finite().min(-5000).max(5000),
  z.number().finite().min(-5000).max(5000),
  z.number().finite().min(-5000).max(5000),
]);
const fields = {
  version: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9]{0,11}$/),
  targetId: entityId,
};
const switchFields = { ...fields, triggerId: entityId };
export const interactionPrefabSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...switchFields,
    kind: z.literal("lamp"),
    light: entityLightSchema,
    initialOn: z.boolean().default(false),
    offColor: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .default("#514f48"),
  }),
  z.strictObject({
    ...switchFields,
    kind: z.literal("sliding-door"),
    openPosition: vec,
  }),
  z.strictObject({
    ...switchFields,
    kind: z.literal("hinged-door"),
    openRotation: vec,
  }),
  z.strictObject({
    ...fields,
    kind: z.literal("collectible"),
    score: z.number().int().min(0).max(1000).default(1),
  }),
  z.strictObject({
    ...fields,
    kind: z.literal("patrol"),
    points: z.array(vec).min(2).max(16),
    duration: z.number().finite().min(0.1).max(60),
  }),
]);
export type InteractionPrefab = z.input<typeof interactionPrefabSchema>;

/** Binds authored geometry to portable, editable rules; never replaces other rules. */
export function compileInteractionPrefab(
  input: unknown,
  project: Project,
): {
  commands: ModelCommand[];
  verification?: GameVerificationPlan;
} {
  const spec = interactionPrefabSchema.parse(input);
  const target = project.entities.find(({ id }) => id === spec.targetId);
  if (
    !target ||
    target.stage !== "ready" ||
    target.geometry?.detail !== "refined"
  )
    throw Error("An interaction needs a finished target model.");
  if (
    "triggerId" in spec &&
    !project.entities.some(
      ({ id, stage }) => id === spec.triggerId && stage === "ready",
    )
  )
    throw Error("An interaction needs a finished switch model.");
  if (project.game?.physics?.bodies.some(({ id }) => id === spec.targetId))
    throw Error("Scripted interaction prefabs cannot control a rigid body.");
  const prefix = `pf_${spec.id}_`;
  const name = `${prefix}state`;
  const prior = project.game ?? gameProgramSchema.parse({});
  if (
    prior.rules.some(({ id }) => id.startsWith(prefix)) ||
    prior.variables.some(({ name: key }) => key.startsWith(prefix))
  )
    throw Error(
      "This interaction ID already exists. Edit its existing rules instead of replacing them.",
    );
  const commands: ModelCommand[] = [];
  const rules: GameProgramRule[] = [];
  const initial = spec.kind === "lamp" && spec.initialOn ? 1 : 0;
  let verification: GameVerificationPlan | undefined;
  const rule = (
    suffix: string,
    trigger: GameProgramRule["trigger"],
    actions: GameProgramAction[],
    state?: number,
  ) =>
    rules.push({
      id: prefix + suffix,
      trigger,
      conditions:
        state === undefined
          ? []
          : [
              {
                operand: { type: "variable", name },
                comparison: "eq",
                value: state,
              },
            ],
      actions,
    });
  const setState = (value: number): GameProgramAction => ({
    type: "set_variable",
    name,
    value,
  });
  if (spec.kind === "patrol") {
    rule("start", { type: "start" }, [
      {
        type: "move_path",
        entityId: target.id,
        points: spec.points,
        duration: spec.duration,
        loop: true,
      },
    ]);
  } else if (spec.kind === "collectible") {
    commands.push({
      type: "set_behavior",
      id: target.id,
      behavior: { type: "collect" },
    });
    rule(
      "collect",
      { type: "collect", entityId: target.id },
      [setState(1), { type: "add_score", amount: spec.score }],
      0,
    );
  } else {
    const click = { type: "click" as const, entityId: spec.triggerId };
    let on: GameProgramAction[];
    let off: GameProgramAction[];
    if (spec.kind === "lamp") {
      if (spec.light.intensity === 0)
        throw Error("A switchable lamp needs a positive on intensity.");
      commands.push({
        type: "set_light",
        id: target.id,
        light: { ...spec.light, intensity: initial ? spec.light.intensity : 0 },
      });
      on = [
        {
          type: "set_light",
          entityId: target.id,
          intensity: spec.light.intensity,
        },
        { type: "set_color", entityId: target.id, color: spec.light.color },
      ];
      off = [
        { type: "set_light", entityId: target.id, intensity: 0 },
        { type: "set_color", entityId: target.id, color: spec.offColor },
      ];
      rule("initial", { type: "start" }, initial ? on : off);
      verification = gameVerificationPlanSchema.parse({
        version: 1,
        cases: [
          {
            id: "switch-light",
            segments: [{ frames: 1, held: [], click: spec.triggerId }],
            checks: [
              { type: "input-response" },
              {
                type: "light-intensity",
                entityId: target.id,
                comparison: "eq",
                value: initial ? 0 : spec.light.intensity,
              },
              { type: "outcome", outcome: "playing" },
            ],
          },
          {
            id: "switch-back",
            segments: [
              { frames: 1, held: [], click: spec.triggerId },
              { frames: 2, held: [] },
              { frames: 1, held: [], click: spec.triggerId },
            ],
            checks: [
              {
                type: "light-intensity",
                entityId: target.id,
                comparison: "eq",
                value: initial ? spec.light.intensity : 0,
              },
              { type: "restart" },
            ],
          },
        ],
      });
    } else if (spec.kind === "sliding-door") {
      if (target.parentId)
        throw Error(
          "Place sliding-door geometry at the scene root before binding its world-space positions.",
        );
      if (
        target.position.every(
          (v, i) => Math.abs(v - spec.openPosition[i]) < 0.05,
        )
      )
        throw Error(
          "The open door position must differ from its closed position.",
        );
      commands.push({
        type: "set_behavior",
        id: target.id,
        behavior: { type: "solid" },
      });
      on = [
        {
          type: "set_position",
          entityId: target.id,
          position: spec.openPosition,
        },
      ];
      off = [
        {
          type: "set_position",
          entityId: target.id,
          position: target.position,
        },
      ];
    } else {
      if (spec.openRotation.some((v) => Math.abs(v) > 64 * Math.PI))
        throw Error("Door rotation exceeds the transform budget.");
      const closed = target.rotation ?? [0, 0, 0];
      if (closed.every((v, i) => Math.abs(v - spec.openRotation[i]) < 0.05))
        throw Error(
          "The open door rotation must differ from its closed rotation.",
        );
      commands.push({
        type: "set_behavior",
        id: target.id,
        behavior: { type: "solid" },
      });
      const pose = (from: number[], to: number[]): GameProgramAction => ({
        type: "animate_transform",
        entityId: target.id,
        channel: "rotation",
        mode: "once",
        keyframes: [
          {
            seconds: 0,
            value: from as [number, number, number],
            easing: "ease-in-out",
          },
          {
            seconds: 0.4,
            value: to as [number, number, number],
            easing: "ease-in-out",
          },
        ],
      });
      on = [pose(closed, spec.openRotation)];
      off = [pose(spec.openRotation, closed)];
    }
    // Rules see earlier updates in the same event. Intermediate state prevents
    // the on branch from immediately executing the off branch on one click.
    rule("begin-off", click, [setState(2)], 1);
    rule("on", click, [...on, setState(1)], 0);
    rule("off", click, [...off, setState(0)], 2);
  }
  const game = gameProgramSchema.parse({
    ...prior,
    instructions:
      prior.instructions ??
      ("triggerId" in spec
        ? "Click or tap the switch to change its state. Restart to restore the scene."
        : spec.kind === "collectible"
          ? "Move to collect the objects. Restart to play again."
          : "Explore the scene. Restart to restore it."),
    variables: [...prior.variables, { name, initial }],
    rules: [...prior.rules, ...rules],
  });
  commands.push({ type: "set_game", game });
  return { commands, ...(verification ? { verification } : {}) };
}
