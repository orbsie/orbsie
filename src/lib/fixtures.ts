import type {
  Command,
  Entity,
  Project,
  ProceduralGeometryRecipe,
} from "./protocol";
type FixtureEntity = Entity & { geometry: ProceduralGeometryRecipe };
const e = (
  id: string,
  label: string,
  kind: ProceduralGeometryRecipe["kind"],
  position: Entity["position"],
  color: string,
  scale: Entity["scale"] = [1, 1, 1],
  behavior: Entity["behavior"] = { type: "static" },
): FixtureEntity => ({
  id,
  label,
  position,
  color,
  scale,
  geometry: { kind, detail: "refined" },
  behavior,
  stage: "ready",
});
export function fixtureEntities(garden = false): FixtureEntity[] {
  if (garden)
    return [
      e("pond", "Lily pond", "pond", [0, 0.06, 0], "#72cdd0", [1.8, 1, 1.4]),
      ...Array.from({ length: 12 }, (_, i) =>
        e(
          `flower-${i}`,
          `Flower ${i + 1}`,
          "flower",
          [
            Math.cos(i * 2.4) * (3 + (i % 3)),
            0,
            Math.sin(i * 2.4) * (3 + (i % 3)),
          ],
          ["#f29aba", "#ffd588", "#bbafe8"][i % 3],
          [1, 1 + (i % 3) * 0.3, 1],
          { type: "bloom" },
        ),
      ),
      e("tree-0", "Willow", "tree", [-5, 0, -3], "#75a96c", [1.4, 1.5, 1.4]),
      e("arch", "Garden arch", "arch", [0, 0, -5], "#f4dbaa", [1.5, 1.5, 1]),
    ];
  return [
    e(
      "tree-0",
      "Friendly tree",
      "tree",
      [-4.5, 0, 1],
      "#6d9d58",
      [1.25, 1.35, 1.25],
    ),
    e("tree-1", "Little tree", "tree", [4, 0, 3], "#8fb866"),
    e("pond", "Quiet pond", "pond", [-3, 0.04, -3], "#7bced0", [1.6, 1, 1.25]),
    e(
      "platform-0",
      "First platform",
      "platform",
      [0, 0.3, 1],
      "#eedda5",
      [1.5, 0.6, 1.5],
      { type: "move", speed: 0.7, amplitude: 0.6, axis: "y" },
    ),
    e(
      "platform-1",
      "Middle platform",
      "platform",
      [1, 0.6, -1.5],
      "#efc79c",
      [1.5, 0.7, 1.5],
      { type: "move", speed: 1, amplitude: 0.8, axis: "x" },
    ),
    e(
      "platform-2",
      "Last platform",
      "platform",
      [0, 0.7, -4],
      "#ddc4e9",
      [1.6, 0.7, 1.6],
      { type: "move", speed: 0.6, amplitude: 0.5, axis: "y" },
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      e(
        `crystal-${i}`,
        `Crystal ${i + 1}`,
        "crystal",
        [[-2, 2, 3, -1, 2][i], 0.8, [3, 2, -1, -3, -5][i]],
        "#a1f0d7",
        [0.6, 0.6, 0.6],
        { type: "collect" },
      ),
    ),
    e(
      "portal",
      "Sunlight portal",
      "arch",
      [0, 0, -6.5],
      "#eddbb7",
      [1.2, 1.2, 1.2],
      { type: "portal" },
    ),
    e("tree-2", "Tall tree", "tree", [5, 0, -4], "#77a664", [1.15, 1.6, 1.15]),
    e("rock", "Pebbles", "rock", [-5, 0, 4], "#bed0bc", [1.3, 0.7, 1]),
  ];
}
export function* fixtureCommands(garden = false): Generator<Command> {
  const entities = fixtureEntities(garden);
  for (const entity of entities) {
    yield {
      type: "reserve_entity",
      entity: { ...entity, geometry: undefined, stage: "seed" },
    };
    yield {
      type: "set_geometry",
      id: entity.id,
      geometry: { ...entity.geometry!, detail: "coarse" },
    };
    yield { type: "set_geometry", id: entity.id, geometry: entity.geometry! };
  }
  yield {
    type: "commit_revision",
    message: garden
      ? "Your little garden is ready. Click a flower to help it bloom. Select an object in Edit to change it."
      : "Your island is alive! Collect five crystals, explore the moving platforms, and find the portal. You can play now or change any object.",
  };
}
/** Deterministic test streams; "legacy" is the original untyped stream. */
export type FixtureVariant = "legacy" | "modern" | "late-rejection";

const reserveFixture = (entity: FixtureEntity): Command => ({
  type: "reserve_entity",
  entity: { ...entity, geometry: undefined, stage: "seed" },
});

/** Default movement basis of verification and exported players (radians). */
const FIXTURE_ROUTE_HEADING = 0.5;
const routePoint = (meters: number, y: number): Entity["position"] => [
  Number((-Math.sin(FIXTURE_ROUTE_HEADING) * meters).toFixed(3)),
  y,
  Number((5 - Math.cos(FIXTURE_ROUTE_HEADING) * meters).toFixed(3)),
];

/**
 * The flagship island laid out along one walkable route from the default
 * spawn: holding forward collects the five crystals in order and reaches
 * the portal, so a held-input verification can collect, win and restart.
 * Moving platforms sit beside the route.
 */
export function modernFixtureEntities(garden = false): FixtureEntity[] {
  if (garden) return fixtureEntities(true);
  const route: Record<string, Entity["position"]> = {
    "platform-0": [3, 0.3, 1],
    "platform-1": [3.5, 0.4, -1.5],
    "platform-2": [3, 0.4, -4],
    "crystal-0": routePoint(2, 0.8),
    "crystal-1": routePoint(3.5, 0.8),
    "crystal-2": routePoint(5, 0.8),
    "crystal-3": routePoint(6.5, 0.8),
    "crystal-4": routePoint(8, 0.8),
    portal: routePoint(11.5, 0),
    pond: [1.5, 0.04, -5],
  };
  return fixtureEntities().map((entity) =>
    route[entity.id] ? { ...entity, position: route[entity.id] } : entity,
  );
}

function modernFixtureGame(garden: boolean): Command {
  const entities = modernFixtureEntities(garden);
  if (garden) {
    const flowers = entities.filter(
      ({ behavior }) => behavior?.type === "bloom",
    );
    return {
      type: "set_game",
      game: {
        instructions: "Click a flower to help it bloom.",
        variables: [{ name: "bloomed", initial: 0 }],
        rules: flowers.map(({ id }) => ({
          id: `bloom-${id}`,
          trigger: { type: "click", entityId: id },
          conditions: [],
          actions: [
            { type: "add_variable", name: "bloomed", amount: 1 },
            { type: "add_score", amount: 1 },
          ],
        })),
      },
    } as Command;
  }
  const crystals = entities.filter(
    ({ behavior }) => behavior?.type === "collect",
  );
  const platforms = entities.filter(({ id }) => id.startsWith("platform-"));
  return {
    type: "set_game",
    game: {
      instructions:
        "Walk forward to collect all five crystals, then enter the portal to win.",
      variables: [{ name: "crystals", initial: 0 }],
      rules: [
        {
          id: "platform-paths",
          trigger: { type: "start" },
          conditions: [],
          actions: platforms.map(({ id, position }) => ({
            type: "move_path",
            entityId: id,
            points: [position, [position[0], position[1] + 0.6, position[2]]],
            duration: 2,
            loop: true,
          })),
        },
        ...crystals.map(({ id }) => ({
          id: `collect-${id}`,
          trigger: { type: "collect", entityId: id },
          conditions: [],
          actions: [
            { type: "add_variable", name: "crystals", amount: 1 },
            { type: "add_score", amount: 1 },
          ],
        })),
        {
          id: "portal-win",
          trigger: { type: "collision", entityId: "portal" },
          conditions: [
            {
              operand: { type: "variable", name: "crystals" },
              comparison: "gte",
              value: crystals.length,
            },
          ],
          actions: [{ type: "win" }],
        },
      ],
    },
  } as Command;
}

function modernFixtureCommit(garden: boolean, crystals = 5): Command {
  return garden
    ? {
        type: "commit_revision",
        message:
          "Your little garden is ready. Click a flower to help it bloom. Select an object in Edit to change it.",
        verification: {
          version: 1,
          cases: [
            {
              id: "bloom",
              segments: [
                { frames: 30, held: ["up"], click: "flower-0" },
                { frames: 30, held: [] },
              ],
              checks: [
                { type: "input-response" },
                { type: "score", comparison: "gte", value: 1 },
                {
                  type: "variable",
                  name: "bloomed",
                  comparison: "gte",
                  value: 1,
                },
              ],
            },
            {
              id: "restart",
              segments: [{ frames: 30, held: ["up"], click: "flower-0" }],
              checks: [{ type: "restart" }],
            },
          ],
        },
      }
    : {
        type: "commit_revision",
        message:
          "Your island is alive! Collect five crystals, ride the moving platforms, and reach the portal. You can play now or change any object.",
        verification: {
          version: 1,
          cases: [
            {
              id: "collect-and-win",
              // The route ends in the portal after about 163 frames.
              segments: [
                { frames: 180, held: ["up"] },
                { frames: 60, held: ["up"] },
              ],
              checks: [
                { type: "input-response" },
                { type: "score", comparison: "gte", value: crystals },
                {
                  type: "variable",
                  name: "crystals",
                  comparison: "eq",
                  value: crystals,
                },
                { type: "outcome", outcome: "won" },
              ],
            },
            {
              id: "restart",
              segments: [{ frames: 60, held: ["up"] }],
              checks: [{ type: "restart" }],
            },
          ],
        },
      };
}

/**
 * Variant streams for browser checks. "modern" adds a typed game program and
 * a verification suite; "late-rejection" streams ten ready objects, then a
 * set_game the server rejects (it names a missing object), then the commit.
 */
export function* fixtureVariantCommands(
  variant: FixtureVariant,
  garden = false,
): Generator<Command> {
  if (variant === "legacy") {
    yield* fixtureCommands(garden);
    return;
  }
  if (variant === "late-rejection") {
    for (const entity of fixtureEntities().slice(0, 10)) {
      yield reserveFixture(entity);
      yield { type: "set_geometry", id: entity.id, geometry: entity.geometry };
    }
    yield {
      type: "set_game",
      game: {
        variables: [],
        rules: [
          {
            id: "reach-beacon",
            trigger: { type: "collision", entityId: "missing-beacon" },
            conditions: [],
            actions: [{ type: "win" }],
          },
        ],
      },
    } as Command;
    yield {
      type: "commit_revision",
      message: "Your island is ready, but the beacon goal could not be added.",
    };
    return;
  }
  for (const entity of modernFixtureEntities(garden)) {
    yield reserveFixture(entity);
    yield {
      type: "set_geometry",
      id: entity.id,
      geometry: { ...entity.geometry, detail: "coarse" },
    };
    yield { type: "set_geometry", id: entity.id, geometry: entity.geometry };
  }
  yield modernFixtureGame(garden);
  yield modernFixtureCommit(garden);
}
export function* fixtureEdit(
  project: Project,
  prompt: string,
  selected?: string,
): Generator<Command> {
  const p = prompt.toLowerCase();
  const target =
    (p.includes("middle platform")
      ? project.entities.find((e) => e.id === "platform-1")
      : project.entities.find((e) => e.id === selected)) ??
    project.entities.find((e) =>
      p.includes("platform")
        ? e.id === "platform-1"
        : e.geometry?.kind === "tree",
    );
  let changed = false;
  // A typed game program changes with the edit and is sent once, after any
  // new objects it names exist.
  let game = project.game;
  if (target) {
    if (p.includes("mushroom")) {
      yield {
        type: "set_geometry",
        id: target.id,
        geometry: { kind: "mushroom", detail: "refined" },
      };
      yield { type: "set_material", id: target.id, color: "#ed99b5" };
      changed = true;
    }
    if (p.includes("tall") || p.includes("giant") || p.includes("bigger")) {
      yield {
        type: "set_transform",
        id: target.id,
        scale: [
          target.scale[0] * 1.3,
          target.scale[1] * 1.5,
          target.scale[2] * 1.3,
        ],
      };
      changed = true;
    }
    if (p.includes("pink") && !p.includes("mushroom")) {
      yield { type: "set_material", id: target.id, color: "#ed99b5" };
      changed = true;
    }
    if (p.includes("slow")) {
      yield {
        type: "set_behavior",
        id: target.id,
        behavior: { type: "move", speed: 0.3, amplitude: 0.8, axis: "x" },
      };
      // A typed game program moves the platform along its own path too.
      if (game)
        game = {
          ...game,
          rules: game.rules.map((rule) => ({
            ...rule,
            actions: rule.actions.map((action) =>
              action.type === "move_path" && action.entityId === target.id
                ? { ...action, duration: action.duration * 2 }
                : action,
            ),
          })),
        };
      changed = true;
    }
    if (p.includes("move") || p.includes("moving")) {
      yield {
        type: "set_behavior",
        id: target.id,
        behavior: { type: "move", speed: 0.6, amplitude: 1, axis: "y" },
      };
      changed = true;
    }
  }
  if (p.includes("crystal") && (p.includes("add") || p.includes("more"))) {
    const added: string[] = [];
    for (let i = 0; i < 2; i++) {
      const entity = e(
        `crystal-${project.revision}-${i}`,
        "New crystal",
        "crystal",
        // A typed island's crystals sit on its walkable route, which its
        // verification walks; the new ones go between the last and the portal.
        game ? routePoint(9 + i, 0.8) : [i * 3 - 2, 0.8, 0],
        "#a1f0d7",
        [0.6, 0.6, 0.6],
        { type: "collect" },
      );
      yield {
        type: "reserve_entity",
        entity: { ...entity, geometry: undefined, stage: "seed" },
      };
      yield { type: "set_geometry", id: entity.id, geometry: entity.geometry! };
      added.push(entity.id);
    }
    if (game) game = countedCrystals(game, added);
    changed = true;
  }
  if (game && game !== project.game) yield { type: "set_game", game };
  // A changed game program is checked again with the island's own suite.
  const islandCommit = modernFixtureCommit(
    false,
    (game?.rules ?? []).filter(({ trigger }) => trigger.type === "collect")
      .length,
  );
  yield {
    type: "commit_revision",
    message: changed
      ? "Done. I kept the rest of your world in place. This is a scripted demo edit; connect an AI provider for open-ended changes."
      : "This demo supports making a tree a giant pink mushroom, moving or slowing a platform, and adding two crystals. Connect an AI provider for other ideas.",
    ...(game !== project.game && islandCommit.type === "commit_revision"
      ? { verification: islandCommit.verification }
      : {}),
  };
}

const fixtureCountWords = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
];

/**
 * New crystals count like the others, as a real model has to send them: a
 * collect rule copied from an existing crystal's, the collect goal raised
 * and the count in the instructions updated.
 */
function countedCrystals(
  game: NonNullable<Project["game"]>,
  added: string[],
): NonNullable<Project["game"]> {
  const template = game.rules.find(({ trigger }) => trigger.type === "collect");
  if (!template) return game;
  const collectIndexes = game.rules.flatMap(({ trigger }, index) =>
    trigger.type === "collect" ? [index] : [],
  );
  const before = collectIndexes.length;
  const after = before + added.length;
  // The new rules sit right after the existing collect rules.
  const last = collectIndexes[before - 1];
  const collect = added.map((entityId) => ({
    ...template,
    id: `collect-${entityId}`,
    trigger: { type: "collect" as const, entityId },
  }));
  const counter = template.actions.find(
    (action) => action.type === "add_variable",
  );
  const rules = [
    ...game.rules.slice(0, last + 1),
    ...collect,
    ...game.rules.slice(last + 1),
  ].map((rule) => ({
    ...rule,
    conditions: rule.conditions.map((condition) =>
      counter?.type === "add_variable" &&
      condition.operand.type === "variable" &&
      condition.operand.name === counter.name &&
      condition.value === before
        ? {
            operand: condition.operand,
            comparison: condition.comparison,
            value: after,
          }
        : condition,
    ),
  }));
  const word = new RegExp(`\\b${fixtureCountWords[before]}\\b`);
  return {
    ...game,
    rules,
    ...(game.instructions
      ? {
          instructions: game.instructions.replace(
            word,
            fixtureCountWords[after] ?? String(after),
          ),
        }
      : {}),
  };
}
