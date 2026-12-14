import { z } from "zod";
import { entityLightSchema } from "./entity-light";
import {
  gameProgramSchema,
  type GameProgram,
  type GameProgramAction,
  type GameProgramRule,
} from "./game-program";
import {
  gameVerificationPlanSchema,
  type GameVerificationPlan,
} from "./game-verification-plan";
import type { ModelCommand, Project } from "./protocol";

export const MAX_INTERACTION_PREFABS = 8;
const MAX_PROPOSED_GAMEPLAY_SUITES = 2;
export const MAX_SCENE_GAMEPLAY_SUITES =
  MAX_PROPOSED_GAMEPLAY_SUITES + MAX_INTERACTION_PREFABS;

const prefabRevision = z.number().int().min(0).max(2_147_483_647);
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

type PrefabSpec = z.output<typeof interactionPrefabSchema>;

export const authoredInteractionPrefabSchema = z.strictObject({
  revision: prefabRevision,
  spec: interactionPrefabSchema,
});
export type AuthoredInteractionPrefab = z.output<
  typeof authoredInteractionPrefabSchema
>;

export const bindInteractionPrefabSchema = z.strictObject({
  type: z.literal("bind_interaction_prefab"),
  expectedRevision: prefabRevision.nullable(),
  prefab: interactionPrefabSchema,
});

export const recordInteractionPrefabCommandSchema = z.strictObject({
  type: z.literal("record_interaction_prefab"),
  expectedRevision: prefabRevision.nullable(),
  prefab: authoredInteractionPrefabSchema,
});

export function interactionPrefabEntityIds(spec: PrefabSpec) {
  return "triggerId" in spec
    ? [spec.targetId, spec.triggerId]
    : [spec.targetId];
}

function prefixFor(id: string) {
  return `pf_${id}_`;
}

function ownedRules(spec: PrefabSpec) {
  const prefix = prefixFor(spec.id);
  switch (spec.kind) {
    case "patrol":
      return new Set([prefix + "start"]);
    case "collectible":
      return new Set([prefix + "collect"]);
    default:
      return new Set([
        prefix + "begin-off",
        prefix + "on",
        prefix + "off",
        ...(spec.kind === "lamp" ? [prefix + "initial"] : []),
      ]);
  }
}

export function withoutInteractionPrefabRules(
  game: GameProgram,
  spec: PrefabSpec,
) {
  const owned = ownedRules(spec);
  const variable = prefixFor(spec.id) + "state";
  return {
    ...game,
    rules: game.rules.filter(({ id }) => !owned.has(id)),
    variables: game.variables.filter(({ name }) => name !== variable),
  };
}

function lampVerification(spec: Extract<PrefabSpec, { kind: "lamp" }>) {
  const { triggerId, targetId, light, initialOn } = spec;
  return gameVerificationPlanSchema.parse({
    version: 1,
    cases: [
      {
        id: "switch-light",
        segments: [{ frames: 1, held: [], click: triggerId }],
        checks: [
          { type: "input-response" },
          {
            type: "light-intensity",
            inputDependent: true,
            entityId: targetId,
            comparison: "eq",
            value: initialOn ? 0 : light.intensity,
          },
          { type: "outcome", outcome: "playing" },
        ],
      },
      {
        id: "switch-back",
        segments: [
          { frames: 1, held: [], click: triggerId },
          { frames: 2, held: [] },
          { frames: 1, held: [], click: triggerId },
        ],
        checks: [
          {
            type: "light-intensity",
            inputDependent: true,
            entityId: targetId,
            comparison: "eq",
            value: initialOn ? light.intensity : 0,
          },
          { type: "restart" },
        ],
      },
    ],
  });
}

/** Saved switch proofs are rebuilt from their pinned inputs on every scene revision. */
export function sceneGameplayVerificationPlans(
  project: Pick<Project, "interactionPrefabs">,
  proposed: readonly (GameVerificationPlan | undefined)[] = [],
): GameVerificationPlan[] {
  const saved = (project.interactionPrefabs ?? []).flatMap(({ spec }) =>
    spec.kind === "lamp" ? [lampVerification(spec)] : [],
  );
  // A browser can return its copy of a saved suite. Use the authoritative
  // reconstruction and keep the existing limit on independent proposals.
  const savedKeys = new Set(saved.map((plan) => JSON.stringify(plan)));
  const independent = proposed.filter(
    (plan): plan is GameVerificationPlan =>
      plan !== undefined && !savedKeys.has(JSON.stringify(plan)),
  );
  if (
    independent.length > MAX_PROPOSED_GAMEPLAY_SUITES ||
    independent.length + saved.length > MAX_SCENE_GAMEPLAY_SUITES
  )
    throw Error("The scene exceeds its gameplay verification budget.");
  return [...independent, ...saved];
}

/** Binds authored geometry to portable, editable rules and preserves other mechanics. */
export function compileInteractionPrefab(
  input: unknown,
  project: Project,
  {
    expectedRevision = null,
    hasPendingGeometry,
  }: {
    expectedRevision?: number | null;
    hasPendingGeometry?: (id: string) => boolean;
  } = {},
): {
  commands: ModelCommand[];
  verification?: GameVerificationPlan;
} {
  const spec = interactionPrefabSchema.parse(input);
  const target = project.entities.find(({ id }) => id === spec.targetId);
  const isFinished = (entity: Project["entities"][number] | undefined) =>
    entity?.stage === "ready" &&
    ((entity.geometry?.detail === "refined" &&
      entity.geometry.kind !== "decal") ||
      (entity.geometry === undefined && hasPendingGeometry?.(entity.id)));
  if (!target || !isFinished(target))
    throw Error("An interaction needs a finished target model.");
  if (
    "triggerId" in spec &&
    !isFinished(project.entities.find(({ id }) => id === spec.triggerId))
  )
    throw Error("An interaction needs a finished switch model.");
  if (project.game?.physics?.bodies.some(({ id }) => id === spec.targetId))
    throw Error("Scripted interaction prefabs cannot control a rigid body.");

  const existing = project.interactionPrefabs ?? [];
  const previous = existing.find(({ spec: entry }) => entry.id === spec.id);
  if (previous && expectedRevision === null)
    throw Error(
      "This interaction ID already exists. Use its current revision to edit it.",
    );
  if (
    (previous?.revision ?? null) !== expectedRevision ||
    previous?.revision === 2_147_483_647
  )
    throw Error("The interaction revision has changed.");
  if (
    previous &&
    (previous.spec.kind !== spec.kind ||
      previous.spec.targetId !== spec.targetId)
  )
    throw Error("Rebinding preserves the interaction kind and target.");
  if (!previous && existing.length >= MAX_INTERACTION_PREFABS)
    throw Error("This world reached its interaction prefab limit.");
  if (
    existing.some(
      ({ spec: entry }) =>
        entry.id !== spec.id && entry.targetId === spec.targetId,
    )
  )
    throw Error("This target already belongs to an interaction prefab.");

  const prefix = prefixFor(spec.id);
  const name = `${prefix}state`;
  const program = project.game ?? gameProgramSchema.parse({});
  const prior = previous
    ? withoutInteractionPrefabRules(program, previous.spec)
    : program;
  if (
    prior.rules.some(({ id }) => id.startsWith(prefix)) ||
    prior.variables.some(({ name: key }) => key.startsWith(prefix))
  )
    throw Error("This interaction namespace is already in use.");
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
      ];
      off = [{ type: "set_light", entityId: target.id, intensity: 0 }];
      rule("initial", { type: "start" }, initial ? on : off);
      verification = lampVerification(spec);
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
    variables: mergePrefabItems(program.variables, prior.variables, [
      { name, initial },
    ]),
    rules: mergePrefabItems(program.rules, prior.rules, rules),
  });
  commands.push(
    { type: "set_game", game },
    {
      type: "record_interaction_prefab",
      expectedRevision,
      prefab: { revision: previous ? previous.revision + 1 : 0, spec },
    },
  );
  return { commands, ...(verification ? { verification } : {}) };
}

function mergePrefabItems<T>(
  previous: readonly T[],
  retained: readonly T[],
  replacements: readonly T[],
) {
  const ownedPosition = previous.findIndex((item) => !retained.includes(item));
  return ownedPosition < 0
    ? [...retained, ...replacements]
    : [
        ...retained.slice(0, ownedPosition),
        ...replacements,
        ...retained.slice(ownedPosition),
      ];
}
