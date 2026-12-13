import { describe, expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { GAME_PROGRAM_LIMITS } from "../src/lib/game-program";
import {
  compileGameSystemRecipe,
  type GameSystemRecipe,
} from "../src/lib/game-system-recipes";
import type { GameVerificationCheck } from "../src/lib/game-verification-plan";
import {
  buildGridLayout,
  buildGridLayoutCommandSchema,
  gridLayoutEntityId,
} from "../src/lib/grid-layout";
import { blankProject, projectSchema } from "../src/lib/protocol";

const simpleRecipe: GameSystemRecipe = {
  id: "maze",
  signals: [{ type: "collect", id: "pass", entityId: "pass" }],
  blockers: [{ id: "gate", entityId: "gate", requires: ["pass"] }],
  exit: { entityId: "exit", requires: ["pass"] },
};

function layout(id: string, rows: string[], [column, row]: [number, number]) {
  const { group, entities } = buildGridLayout(
    buildGridLayoutCommandSchema().parse({
      type: "build_grid_layout",
      id,
      label: id,
      rows,
      origin: [0, 0, 0],
      cellSize: 1,
      tiles: [
        { key: "#", behavior: "solid", height: 1.2, merge: true },
        { key: "G", behavior: "solid", height: 1.2 },
        { key: "K", behavior: "collect", height: 0.4, footprint: 0.45 },
        { key: "B", behavior: "collect", height: 0.4, footprint: 0.45 },
        { key: "E", behavior: "portal", height: 0.6, footprint: 0.55 },
        ...["R", "S", "C", "H", "P", "Q"].map((key) => ({
          key,
          behavior: "static",
          height: 0.6,
          footprint: 0.55,
        })),
      ].map((tile) => ({
        ...tile,
        label: tile.key,
        color: "#aabbcc",
        shape: "box",
      })),
    }),
  );
  const entity = (glyph: string) => {
    const row = rows.findIndex((value) => value.includes(glyph));
    if (row < 0) throw new Error(`Missing fixture cell ${glyph}.`);
    return gridLayoutEntityId(id, row, rows[row].indexOf(glyph));
  };
  return {
    entity,
    project: (recipe: Omit<GameSystemRecipe, "id" | "spawn" | "controller">) =>
      projectSchema.parse({
        ...blankProject(),
        groups: [group],
        entities,
        game: compileGameSystemRecipe(
          {
            id,
            spawn: [column, 0.42, row],
            controller: {
              type: "grid",
              cellSize: 1,
              stepSeconds: 0.15,
              repeat: "press",
            },
            ...recipe,
          },
          entities.map(({ id }) => id),
        ),
      }),
  };
}

function token(
  id: string,
  itemId: string,
  value: number,
): GameVerificationCheck {
  return {
    type: "module-state",
    condition: {
      operand: { type: "inventory", moduleId: `gs_${id}_inventory`, itemId },
      comparison: "eq",
      value,
    },
  };
}

describe("game system recipe compilation", () => {
  it("validates referenced entities and preserves IDs when independent content is added", () => {
    const program = compileGameSystemRecipe(simpleRecipe, [
      "pass",
      "gate",
      "exit",
    ]);
    expect(() =>
      compileGameSystemRecipe(simpleRecipe, ["pass", "exit"]),
    ).toThrow("Unknown game-program entity: gate");
    const withExtra = compileGameSystemRecipe({
      ...simpleRecipe,
      signals: [
        { type: "collect", id: "bonus", entityId: "bonus" },
        ...simpleRecipe.signals!,
      ],
    });
    expect(
      withExtra.rules.filter(({ id }) => id !== "gs_maze_grant_bonus"),
    ).toEqual(program.rules);
    expect(withExtra.modules?.[0].id).toBe(program.modules?.[0].id);
    expect(JSON.parse(JSON.stringify(program))).toMatchObject({
      variables: [],
      rules: [
        { id: "gs_maze_grant_pass" },
        { id: "gs_maze_open_gate_pass" },
        { id: "gs_maze_finish" },
      ],
    });
  });

  it.each([
    {
      edit: { exit: { entityId: "gate" } },
      error: /already has a recipe role/,
    },
    {
      edit: { exit: { entityId: "exit", requires: ["unknown"] } },
      error: /Unknown signal/,
    },
    {
      edit: { exit: { entityId: "exit", requires: ["pass", "pass"] } },
      error: /Duplicate required signal/,
    },
    {
      edit: {
        signals: [
          {
            type: "switch",
            via: "touch",
            id: "first",
            entityId: "a",
            requires: ["second"],
          },
          {
            type: "switch",
            via: "click",
            id: "second",
            entityId: "b",
            requires: ["first"],
          },
        ],
      },
      error: /contain a cycle/,
    },
    {
      edit: {
        blockers: [
          ...simpleRecipe.blockers!,
          { ...simpleRecipe.blockers![0], entityId: "another-gate" },
        ],
      },
      error: /Duplicate recipe ID/,
    },
    { edit: { code: "{}" }, error: /Unrecognized key/ },
    {
      edit: {
        checkpoints: {
          initial: "missing",
          points: [{ id: "initial", spawn: [0, 0.42, 0] }],
        },
      },
      error: /Unknown initial checkpoint/,
    },
    {
      edit: {
        opponents: [
          {
            type: "patrol",
            id: "actor",
            entityId: "actor",
            onContact: "respawn",
            patrol: {
              points: [
                [0, 0, 0],
                [1, 0, 0],
              ],
              duration: 1,
            },
          },
        ],
      },
      error: /Respawn requires checkpoints/,
    },
  ])("rejects malformed or ambiguous recipes ($error)", ({ edit, error }) => {
    expect(() => compileGameSystemRecipe({ ...simpleRecipe, ...edit })).toThrow(
      error,
    );
  });

  it("rejects expanded rule counts beyond the existing engine limit", () => {
    const signals = Array.from({ length: 8 }, (_, index) => ({
      type: "collect",
      id: `key${index}`,
      entityId: `key${index}`,
    }));
    const blockers = Array.from({ length: 8 }, (_, index) => ({
      id: `gate${index}`,
      entityId: `gate${index}`,
      requires: signals.map(({ id }) => id),
    }));
    const input = {
      ...simpleRecipe,
      signals,
      blockers,
      exit: { entityId: "exit" },
    };
    expect(() => compileGameSystemRecipe(input)).toThrow(/<=64 items/);
    const withinLimit = compileGameSystemRecipe({
      ...input,
      blockers: blockers.slice(0, 6),
    });
    expect(withinLimit.rules).toHaveLength(57);
    expect(
      withinLimit.rules.every(
        ({ actions }) =>
          actions.length <= GAME_PROGRAM_LIMITS.maxActionsPerRule,
      ),
    ).toBe(true);
  });
});

const designs: {
  id: string;
  rows: string[];
  spawn: [number, number];
  extraKey?: true;
  rescue?: true;
}[] = [
  {
    id: "east",
    rows: ["#########", "#..K#...#", "#...G..E#", "#.B.#...#", "#########"],
    spawn: [1, 2],
    extraKey: true,
  },
  {
    id: "south",
    rows: [
      "#########",
      "#.......#",
      "#K......#",
      "####G####",
      "#.......#",
      "#......E#",
      "#########",
    ],
    spawn: [6, 1],
  },
  {
    id: "rescue",
    rows: ["#########", "#KRS#...#", "#...G..E#", "#C.H#...#", "#########"],
    spawn: [1, 2],
    rescue: true,
  },
];

describe("game system recipes in the shared runtime", () => {
  it.each(designs)(
    "plays $id, rejects the shortcut, and wins again after restart",
    async ({ id, rows, spawn, extraKey, rescue }) => {
      const { entity, project } = layout(id, rows, spawn);
      const key = entity("K");
      const gate = entity("G");
      const exit = entity("E");
      const requirements = rescue
        ? ["curtain"]
        : ["pass", ...(extraKey ? ["badge"] : [])];
      const signals: NonNullable<GameSystemRecipe["signals"]> = [
        { type: "collect", id: "pass", entityId: key },
      ];
      if (extraKey)
        signals.push({ type: "collect", id: "badge", entityId: entity("B") });
      if (rescue)
        signals.push(
          {
            type: "switch",
            id: "drummer",
            entityId: entity("R"),
            via: "click",
            requires: ["pass"],
          },
          {
            type: "switch",
            id: "curtain",
            entityId: entity("S"),
            via: "touch",
            requires: ["drummer"],
            activeColor: "#30d0a0",
          },
        );
      const game = project({
        signals,
        blockers: [{ id: "gate", entityId: gate, requires: requirements }],
        exit: { entityId: exit, requires: requirements },
      });
      const checks: GameVerificationCheck[] = [
        { type: "grid-blocker", entityId: gate, targetId: exit },
        { type: "collect-after-input", entityId: key },
        { type: "outcome", outcome: "won" },
        { type: "input-dependent-win", neutralFrames: 120 },
        token(id, "pass", 1),
        ...(extraKey ? [token(id, "badge", 1)] : []),
        ...(rescue ? [token(id, "curtain", 1)] : []),
        { type: "restart-replay" },
      ];
      const targets = [
        ...(extraKey ? [entity("B")] : []),
        key,
        ...(rescue ? [entity("R"), entity("S")] : []),
        exit,
      ];
      const result = await runGameVerification(
        game,
        {
          version: 1,
          cases: [
            {
              id: "intended-route",
              gridRoute: {
                targets,
                ...(rescue && { clickTargets: [entity("R")] }),
              },
              checks,
            },
          ],
        },
        AbortSignal.timeout(4_000),
      );
      expect(result).toMatchObject({
        status: "passed",
        cases: [{ route: { status: "passed", completed: targets.length } }],
      });
      expect(result.cases[0].checks[0]).toMatchObject({
        status: "passed",
        blocker: { reason: "blocks-target", reachedAfterChange: true },
      });
      expect(result.cases[0].checks[1]).toMatchObject({
        neutralCollected: false,
      });
      expect(result.cases[0].checks[3].neutralWin?.wonAt).toBeUndefined();

      const shortcut = await runGameVerification(
        game,
        {
          version: 1,
          cases: [
            rescue
              ? {
                  id: "early-switch",
                  // Walk beneath the key and the drummer before approaching the switch from the south.
                  segments: (
                    ["right", "right", "up", "down", "right"] as const
                  ).flatMap((direction) => [
                    { frames: 1, held: [direction] },
                    { frames: 12, held: [] },
                  ]),
                  checks: [
                    {
                      type: "traverse",
                      waypoints: [{ type: "touch", entityId: entity("S") }],
                    },
                    { type: "outcome", outcome: "playing" },
                    token(id, "pass", 0),
                    token(id, "drummer", 0),
                    token(id, "curtain", 0),
                  ],
                }
              : {
                  id: "shortcut",
                  gridRoute: { targets: [...(extraKey ? [key] : []), exit] },
                  checks: [{ type: "outcome", outcome: "won" }],
                },
          ],
        },
        AbortSignal.timeout(4_000),
      );
      if (rescue)
        expect(shortcut.status, JSON.stringify(shortcut.cases)).toBe("passed");
      else
        expect(shortcut.cases[0].route).toMatchObject({
          status: "not-found",
          completed: extraKey ? 1 : 0,
        });
    },
  );

  it("preserves a collected pass when a real hazard contact returns the avatar to a checkpoint", async () => {
    const { entity, project } = layout("rescue", designs[2].rows, [1, 2]);
    const key = entity("K");
    const checkpoint = entity("C");
    const hazard = entity("H");
    const game = project({
      signals: [{ type: "collect", id: "pass", entityId: key }],
      checkpoints: {
        initial: "start",
        points: [
          { id: "start", spawn: [1, 0.42, 2] },
          { id: "wings", entityId: checkpoint, spawn: [1, 0.42, 3] },
        ],
        hazards: [{ id: "trap", entityId: hazard }],
      },
      exit: { entityId: entity("E"), requires: ["pass"] },
    });
    const result = await runGameVerification(
      game,
      {
        version: 1,
        cases: [
          {
            id: "trap-recovery",
            gridRoute: { targets: [key, checkpoint, hazard] },
            checks: [
              {
                type: "checkpoint-respawn",
                moduleId: "gs_rescue_checkpoints",
                checkpointId: "wings",
                count: 1,
              },
              { type: "score", comparison: "eq", value: 1 },
              token("rescue", "pass", 1),
              { type: "outcome", outcome: "playing" },
              { type: "restart" },
            ],
          },
        ],
      },
      AbortSignal.timeout(4_000),
    );
    expect(result).toMatchObject({
      status: "passed",
      cases: [{ route: { status: "passed", completed: 3 } }],
    });
  });

  it.each([
    {
      seconds: 1.5,
      speed: 6,
      outcome: "lost",
      phase: "pursuit",
      expirations: 0,
    },
    {
      seconds: 0.25,
      speed: 2,
      outcome: "playing",
      phase: "returned",
      expirations: 1,
    },
  ] as const)(
    "tracks real sentry motion and reaches $phase with a $seconds-second pursuit",
    async ({ seconds, speed, outcome, phase, expirations }) => {
      const { entity, project } = layout(
        "sentry",
        ["#########", "#.K...PE#", "#####...#", "#####Q..#", "#########"],
        [1, 1],
      );
      const sentry = entity("P");
      const game = project({
        signals: [{ type: "collect", id: "pass", entityId: entity("K") }],
        opponents: [
          {
            type: "pursuit",
            id: "guard",
            entityId: sentry,
            after: "pass",
            onContact: "lose",
            patrol: {
              points: [
                [6, 0.3, 1],
                [6.5, 0.3, 1],
              ],
              duration: 2,
            },
            pursuit: { speed, radius: 0.2, range: 8, seconds },
          },
          {
            type: "patrol",
            id: "watch",
            entityId: entity("Q"),
            onContact: "lose",
            patrol: {
              points: [
                [5, 0.3, 3],
                [6, 0.3, 3],
              ],
              duration: 2,
            },
          },
        ],
        exit: { entityId: entity("E"), requires: ["pass"] },
      });
      const phaseIs = (value: string): GameVerificationCheck => ({
        type: "module-state",
        condition: {
          operand: { type: "phase", moduleId: "gs_sentry_p_guard" },
          comparison: "eq",
          value,
        },
      });
      const result = await runGameVerification(
        game,
        {
          version: 1,
          cases: [
            {
              id: "neutral-patrol",
              segments: [{ held: [], frames: 90 }],
              checks: [
                { type: "outcome", outcome: "playing" },
                phaseIs("patrol"),
                { type: "entity-moved", entityId: sentry, minMeters: 0.2 },
              ],
            },
            {
              id: "pursuit-after-pass",
              segments: [
                { held: ["right"], frames: 1 },
                { held: [], frames: 90 },
              ],
              checks: [
                { type: "outcome", outcome },
                phaseIs(phase),
                {
                  type: "countdown-expirations",
                  name: "gs_sentry_t_guard",
                  count: expirations,
                },
                {
                  type: "entity-moved",
                  entityId: sentry,
                  minMeters: speed === 6 ? 2 : 0.2,
                },
                { type: "entity-moved", entityId: entity("Q"), minMeters: 0.2 },
                { type: "restart" },
              ],
            },
          ],
        },
        AbortSignal.timeout(4_000),
      );
      expect(result.status, JSON.stringify(result.cases)).toBe("passed");
    },
  );
});
