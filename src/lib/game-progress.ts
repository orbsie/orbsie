import { createStore } from "zustand/vanilla";
import { createGameCountdownHud } from "./game-countdown-hud";
import { compareGameValues, gameModuleConditionPasses } from "./game-modules";
import type { GameModuleCondition, GameModuleState } from "./game-modules";
import type {
  GameProgramCondition,
  GameProgramRule,
  GameProgramState,
} from "./game-program";
import { collectibleNoun } from "./player-controls";
import type { Entity, Project } from "./protocol";

/**
 * Display-only progress toward a game's goal ("2 / 5 Crystals").
 *
 * Nothing here changes how a world plays or what it saves: the goal is read
 * from the program's own win rule, so saved and exported worlds are
 * unaffected, and a world without a recognisable goal falls back to its
 * score.
 */

/** Goals above this are counters, not "collect them all" targets. */
export const GAME_PROGRESS_MAX_TARGET = 999;

type ProgressProject = Pick<Project, "game" | "entities">;
type ProgressEntity = Pick<Entity, "id" | "label" | "stage" | "behavior">;
type ProgressComparison = "eq" | "gt" | "gte";

export type GameProgressGoal = Readonly<{
  operand:
    | { type: "variable"; name: string; initial: number }
    | { type: "score" }
    | { type: "collect"; ids: readonly string[] };
  comparison: ProgressComparison;
  /** The literal the win condition compares against. */
  value: number;
  /** The count that satisfies the win condition. */
  target: number;
  /** Plural, sentence case ("Crystals"). */
  noun: string;
  /** Every gain comes from collecting objects. */
  collects: boolean;
}>;

export type GameProgress = Readonly<{
  current: number;
  target: number;
  remaining: number;
  noun: string;
  complete: boolean;
  collects: boolean;
}>;

export type GameProgressSnapshot = Readonly<{
  variables?: Readonly<Record<string, number>>;
  /** The program's score. */
  score?: number;
  /** Collected entity IDs (legacy collect worlds). */
  collected?: readonly string[];
}>;

const capitalize = (text: string) =>
  text ? `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}` : text;

/** `crystalsCollected` and `crystals_collected` read "Crystals collected". */
export function humanizeVariableName(name: string) {
  return capitalize(
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/_+/g, " ")
      .trim()
      .toLocaleLowerCase(),
  );
}

/** Names that count something without saying what. */
const GENERIC_COUNTER =
  /^(count|counter|collected|found|items?|progress|total|tally|amount|number|num|n|value|points?|score)$/;

function conditionTarget(condition: GameProgramCondition) {
  if ("moduleId" in condition.operand) return;
  const { comparison, value } = condition as {
    comparison: string;
    value: unknown;
  };
  if (typeof value !== "number" || !Number.isInteger(value)) return;
  const target =
    comparison === "gte" || comparison === "eq"
      ? value
      : comparison === "gt"
        ? value + 1
        : undefined;
  if (target === undefined || target < 1 || target > GAME_PROGRESS_MAX_TARGET)
    return;
  return { comparison: comparison as ProgressComparison, value, target };
}

function collectGoal(
  entities: readonly ProgressEntity[],
): GameProgressGoal | undefined {
  const ids = entities
    .filter(
      (entity) =>
        entity.stage === "ready" && entity.behavior?.type === "collect",
    )
    .map(({ id }) => id);
  if (!ids.length) return;
  return {
    operand: { type: "collect", ids },
    comparison: "gte",
    value: ids.length,
    target: ids.length,
    noun: capitalize(collectibleNoun(entities).many),
    collects: true,
  };
}

/** Results cached per immutable entities array and program snapshot. */
function projectCache<T>() {
  const NO_GAME = {};
  const byEntities = new WeakMap<object, WeakMap<object, T>>();
  return {
    get(project: ProgressProject) {
      return byEntities.get(project.entities)?.get(project.game ?? NO_GAME);
    },
    set(project: ProgressProject, value: T) {
      let byGame = byEntities.get(project.entities);
      if (!byGame) byEntities.set(project.entities, (byGame = new WeakMap()));
      byGame.set(project.game ?? NO_GAME, value);
    },
  };
}

const goals = projectCache<GameProgressGoal | null>();

/**
 * The count a world asks the player to reach, if it has one.
 *
 * With a game program, the first win rule whose condition compares a
 * variable (or the score) with `gte`, `eq` or `gt` against a whole number
 * from 1 to 999 sets the goal, provided some rule raises that value. A
 * legacy world counts its ready collectibles. Anything else has no goal.
 */
export function gameProgressGoal(
  project: ProgressProject,
): GameProgressGoal | undefined {
  const cached = goals.get(project);
  if (cached !== undefined) return cached ?? undefined;
  const goal = project.game
    ? programGoal(project.game, project.entities)
    : collectGoal(project.entities);
  goals.set(project, goal ?? null);
  return goal;
}

function programGoal(
  program: NonNullable<Project["game"]>,
  entities: readonly ProgressEntity[],
): GameProgressGoal | undefined {
  for (const rule of program.rules ?? []) {
    if (!rule.actions.some(({ type }) => type === "win")) continue;
    for (const condition of rule.conditions ?? []) {
      const goal = conditionGoal(program, entities, condition);
      if (goal) return goal;
    }
  }
}

/** The count one condition asks for, if the program can raise it there. */
function conditionGoal(
  program: NonNullable<Project["game"]>,
  entities: readonly ProgressEntity[],
  condition: GameProgramCondition,
): GameProgressGoal | undefined {
  const rules: readonly GameProgramRule[] = program.rules ?? [];
  const target = conditionTarget(condition);
  if (!target) return;
  const operand = condition.operand;
  if (operand.type === "variable") {
    const variable = (program.variables ?? []).find(
      ({ name }) => name === operand.name,
    );
    if (!variable || variable.initial >= target.target) return;
    const gains = rules.filter((candidate) =>
      candidate.actions.some(
        (action) =>
          action.type === "add_variable" &&
          action.name === operand.name &&
          action.amount > 0,
      ),
    );
    if (!gains.length) return;
    const collects = gains.every(({ trigger }) => trigger.type === "collect");
    const named = humanizeVariableName(operand.name);
    const generic = GENERIC_COUNTER.test(named.toLocaleLowerCase());
    return {
      operand: {
        type: "variable",
        name: operand.name,
        initial: variable.initial,
      },
      ...target,
      noun:
        generic && collects
          ? capitalize(collectibleNoun(entities).many)
          : generic && /point|score/i.test(operand.name)
            ? "Points"
            : named,
      collects,
    };
  }
  if (operand.type === "score") {
    const gains = rules.filter((candidate) =>
      candidate.actions.some(
        (action) => action.type === "add_score" && action.amount > 0,
      ),
    );
    if (!gains.length) return;
    const collects = gains.every(({ trigger }) => trigger.type === "collect");
    return {
      operand: { type: "score" },
      ...target,
      noun: collects ? capitalize(collectibleNoun(entities).many) : "Points",
      collects,
    };
  }
}

/** Evaluate a goal against the current play state. */
export function evaluateGameProgress(
  goal: GameProgressGoal,
  snapshot: GameProgressSnapshot,
): GameProgress {
  const { operand } = goal;
  let current: number;
  if (operand.type === "collect") {
    const collected = new Set(snapshot.collected ?? []);
    current = operand.ids.filter((id) => collected.has(id)).length;
  } else if (operand.type === "score") {
    current = snapshot.score ?? 0;
  } else {
    const variables = snapshot.variables;
    current =
      variables && Object.hasOwn(variables, operand.name)
        ? variables[operand.name]
        : operand.initial;
  }
  if (!Number.isFinite(current)) current = 0;
  return {
    current,
    target: goal.target,
    remaining: Math.max(0, Math.ceil(goal.target - current)),
    noun: goal.noun,
    complete: compareGameValues(current, goal.comparison, goal.value),
    collects: goal.collects,
  };
}

/** Progress for a project's goal, or undefined when it has none. */
export function deriveGameProgress(
  project: ProgressProject,
  snapshot: GameProgressSnapshot,
): GameProgress | undefined {
  const goal = gameProgressGoal(project);
  return goal && evaluateGameProgress(goal, snapshot);
}

/** "2.5" stays readable; whole counts stay whole. */
export function formatProgressCount(value: number) {
  return Number.isInteger(value)
    ? String(value)
    : String(Math.round(value * 100) / 100);
}

function singular(noun: string) {
  if (/ies$/.test(noun) && noun.length > 4) return `${noun.slice(0, -3)}y`;
  if (/(ch|sh|x|ss)es$/.test(noun)) return noun.slice(0, -2);
  if (/[^s]s$/.test(noun) && noun.length > 3) return noun.slice(0, -1);
  return noun;
}

/** The noun for a count, lower case: "1 crystal", "3 crystals". */
export function progressNoun(progress: Pick<GameProgress, "noun">, count = 2) {
  const noun = progress.noun.toLocaleLowerCase();
  return count === 1 ? singular(noun) : noun;
}

/** Polite screen-reader text: "2 of 5 crystals collected". */
export function progressAnnouncement(progress: GameProgress) {
  const count = formatProgressCount(progress.current);
  const noun = progressNoun(progress, progress.target);
  return progress.collects
    ? `${count} of ${progress.target} ${noun} collected`
    : `${noun}: ${count} of ${progress.target}`;
}

/** The result card's one line about the goal. */
export function progressResultDetail(progress: GameProgress, won: boolean) {
  const noun = progressNoun(progress, progress.target);
  const count = formatProgressCount(progress.current);
  if (progress.collects)
    return won && progress.complete
      ? `You collected all ${progress.target} ${noun}.`
      : `You collected ${count} of ${progress.target} ${noun}.`;
  return `${capitalize(noun)}: ${count} / ${progress.target}`;
}

const LOCKED_PORTAL_HINT =
  "The portal is still locked. Finish the goal to open it.";

/** "Collect 3 more crystals to open the portal." */
export function lockedPortalHint(progress: GameProgress | undefined) {
  // Past an exact target, collecting more cannot open it.
  if (!progress || progress.complete || progress.remaining <= 0)
    return LOCKED_PORTAL_HINT;
  const remaining = progress.remaining;
  return progress.collects
    ? `Collect ${remaining} more ${progressNoun(progress, remaining)} to open the portal.`
    : `Reach ${progress.target} ${progressNoun(progress, progress.target)} to open the portal (${formatProgressCount(progress.current)} / ${progress.target}).`;
}

/**
 * A one-line objective for the start card when the world has no written
 * instructions: "Collect all 5 crystals, then reach the portal."
 */
export function derivedObjective(project: ProgressProject) {
  const goal = gameProgressGoal(project);
  const portal = portalGates(project).length > 0;
  if (goal) {
    const noun = progressNoun(goal, goal.target);
    const verb = goal.collects ? "Collect all" : "Reach";
    return `${verb} ${goal.target} ${noun}${portal ? ", then reach the portal" : ""}.`;
  }
  if (portal) return "Find the portal.";
}

/** A portal whose entry wins the game, and the rule that decides it. */
export type PortalGate = Readonly<{
  entityId: string;
  /** Omitted for legacy worlds, where every collectible opens the portal. */
  rule?: GameProgramRule;
}>;

const gates = projectCache<readonly PortalGate[]>();

/**
 * Portals that win the game when the player walks in: legacy portal
 * objects, or, with a game program, portal objects whose collision rule
 * declares a win.
 */
export function portalGates(project: ProgressProject): readonly PortalGate[] {
  const cached = gates.get(project);
  if (cached) return cached;
  const portals = new Set(
    project.entities
      .filter(
        (entity) =>
          entity.stage === "ready" && entity.behavior?.type === "portal",
      )
      .map(({ id }) => id),
  );
  let found: PortalGate[];
  if (!project.game) {
    found = [...portals].map((entityId) => ({ entityId }));
  } else {
    const byEntity = new Map<string, GameProgramRule>();
    for (const rule of project.game.rules ?? []) {
      if (
        rule.trigger.type === "collision" &&
        portals.has(rule.trigger.entityId) &&
        !byEntity.has(rule.trigger.entityId) &&
        rule.actions.some(({ type }) => type === "win")
      )
        byEntity.set(rule.trigger.entityId, rule);
    }
    found = [...byEntity].map(([entityId, rule]) => ({ entityId, rule }));
  }
  gates.set(project, found);
  return found;
}

type PortalGateState = Readonly<{
  variables?: Readonly<Record<string, number>>;
  score?: number;
  modules?: Readonly<Record<string, GameModuleState>>;
  collected?: readonly string[];
}>;

function gateConditionPasses(
  condition: GameProgramCondition,
  state: PortalGateState,
) {
  if ("moduleId" in condition.operand)
    return gameModuleConditionPasses(
      condition as GameModuleCondition,
      state.modules,
    );
  const variables = state.variables;
  const left =
    condition.operand.type === "score"
      ? (state.score ?? 0)
      : variables && Object.hasOwn(variables, condition.operand.name)
        ? variables[condition.operand.name]
        : undefined;
  return compareGameValues(
    left,
    condition.comparison,
    condition.value as number,
  );
}

/** Whether walking into the portal now would pass its win conditions. */
export function portalGateOpen(
  gate: PortalGate,
  project: ProgressProject,
  state: PortalGateState,
) {
  if (!gate.rule) {
    const goal = collectGoal(project.entities);
    return !goal || evaluateGameProgress(goal, state).complete;
  }
  return (gate.rule.conditions ?? []).every((condition) =>
    gateConditionPasses(condition, state),
  );
}

/**
 * What a locked portal still needs, from its own first failing condition:
 * "Collect 1 more key to open the portal." A condition with no count to
 * reach (or one already overshot) gets the general locked hint.
 */
export function portalGateHint(
  gate: PortalGate,
  project: ProgressProject,
  state: PortalGateState,
) {
  if (!gate.rule || !project.game) {
    const goal = collectGoal(project.entities);
    return lockedPortalHint(goal && evaluateGameProgress(goal, state));
  }
  const failing = (gate.rule.conditions ?? []).find(
    (condition) => !gateConditionPasses(condition, state),
  );
  const goal =
    failing && conditionGoal(project.game, project.entities, failing);
  return lockedPortalHint(goal && evaluateGameProgress(goal, state));
}

/**
 * The play HUD's store: the countdown HUD plus the program variables the
 * progress counter reads. World updates it every frame with the session
 * state; only a changed variables object publishes.
 */
export function createPlayHud() {
  const countdown = createGameCountdownHud();
  const progress = createStore<GameProgressSnapshot>(() => ({}));
  return {
    ...countdown,
    progress,
    update(state?: GameProgramState) {
      countdown.update(state);
      // Paused, hidden and intermission frames pass no state: keep showing
      // the last values rather than flashing back to the start.
      if (!state || progress.getState().variables === state.variables) return;
      progress.setState({ variables: state.variables }, true);
    },
  };
}

export type PlayHud = ReturnType<typeof createPlayHud>;

/** The locked-portal hint, published by the portal gate in the world. */
export type PortalHint = Readonly<{ message: string; id: number }>;
export const portalHintStore = createStore<{ hint?: PortalHint }>(() => ({}));
