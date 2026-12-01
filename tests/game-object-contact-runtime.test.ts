import { describe, expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { GameSession } from "../src/lib/game-session";
import {
  collectGameProgramEntityIds,
  gameProgramSchema,
} from "../src/lib/game-program";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";

const pair = {
  type: "object-contact",
  firstId: "cart",
  secondId: "sensor",
} as const;
const enter = { ...pair, phase: "enter" } as const;
const exit = {
  ...pair,
  firstId: "sensor",
  secondId: "cart",
  phase: "exit",
} as const;
const object = (id: string, position: number[], parentId?: string) => ({
  id,
  label: id,
  position,
  parentId,
  stage: "ready",
  geometry: {
    kind: "custom",
    parts: [
      {
        shape: "box",
        position: [0, 0, 0],
        scale: [0.1, 0.5, 0.18],
        color: "#aadbee",
      },
    ],
  },
});
const makeProject = () =>
  projectSchema.parse({
    ...blankProject(),
    revision: 9,
    groups: [{ id: "lane", label: "Lane", position: [0, 0, 2] }],
    entities: [
      object("cart", [-2, 0.5, 0], "lane"),
      object("sensor", [0, 0.5, 2]),
    ],
    game: {
      spawn: [0, 0.42, 15],
      rules: [
        {
          id: "drive",
          trigger: { type: "input", action: "jump" },
          actions: [
            {
              type: "move_path",
              entityId: "cart",
              points: [
                [-2, 0.5, 2],
                [2, 0.5, 2],
              ],
              duration: 0.08,
            },
          ],
        },
        {
          id: "teleport",
          trigger: { type: "input", action: "left" },
          actions: [
            { type: "set_position", entityId: "cart", position: [2, 0.5, 2] },
          ],
        },
        {
          id: "dock",
          trigger: { type: "input", action: "up" },
          actions: [
            { type: "set_position", entityId: "cart", position: [0, 0.5, 2] },
          ],
        },
        {
          id: "hide",
          trigger: { type: "input", action: "down" },
          actions: [
            { type: "set_visibility", entityId: "cart", visible: false },
          ],
        },
        {
          id: "enter",
          trigger: enter,
          actions: [{ type: "add_score", amount: 2 }],
        },
        {
          id: "exit",
          trigger: exit,
          actions: [{ type: "add_score", amount: 3 }],
        },
      ],
    },
  });

describe("object contact rules in the shared game session", () => {
  it("detects a full thin pass-through and skips intermediate teleport contacts", () => {
    const project = makeProject();
    const session = new GameSession();
    session.sync(project.id, project.game);
    let time = 0;
    const frame = (action?: "jump" | "left" | "up" | "down") => {
      session.advance(0.026, action ? [action] : []);
      time += 0.026;
      session.advanceWorld(project, [0, 0.42, 15], 0.026, time);
    };
    frame();
    frame("jump");
    expect(session.state?.score).toBe(0);
    frame();
    expect(session.recentObjectContacts.map(({ phase }) => phase)).toEqual([
      "enter",
      "exit",
    ]);
    expect(session.state?.score).toBe(5);
    frame();
    expect(session.recentObjectContacts).toHaveLength(0);
    expect(session.state?.score).toBe(5);

    session.sync(project.id, project.game, 1);
    frame();
    frame("left");
    expect(session.recentObjectContacts).toHaveLength(0);
    expect(session.state?.score).toBe(0);
    frame("up");
    expect(session.recentObjectContacts.map(({ phase }) => phase)).toEqual([
      "enter",
    ]);
    frame();
    expect(session.state?.score).toBe(2);
    frame("down");
    expect(session.recentObjectContacts).toHaveLength(0);
    expect(session.state?.score).toBe(2);
  });

  it("witnesses object contact in a revision without moving the player", async () => {
    const project = makeProject();
    const result = await runGameVerification(
      project,
      {
        version: 1,
        cases: [
          {
            id: "drive",
            segments: [{ frames: 16, held: ["jump"] }],
            checks: [
              enter,
              exit,
              { type: "score", comparison: "eq", value: 5 },
            ],
          },
          {
            id: "idle",
            segments: [{ frames: 16, held: [] }],
            checks: [enter],
          },
        ],
      },
      new AbortController().signal,
    );
    expect(result.revision).toBe(9);
    expect(result.cases[0].checks.map(({ status }) => status)).toEqual([
      "passed",
      "passed",
      "passed",
    ]);
    expect(result.cases[1].checks[0].status).toBe("failed");
  });

  it("ends the frame after a contact rule resets the round", () => {
    const original = makeProject();
    const project = projectSchema.parse({
      ...original,
      game: {
        ...original.game,
        rules: original.game!.rules.map((rule) =>
          rule.id === "enter"
            ? { ...rule, actions: [{ type: "reset" }] }
            : rule,
        ),
      },
    });
    const session = new GameSession();
    session.sync(project.id, project.game);
    session.advance(0.026);
    session.advanceWorld(project, [0, 0.42, 15], 0.026, 0.026);
    session.advance(0.026, ["jump"]);
    session.advanceWorld(project, [0, 0.42, 15], 0.026, 0.052);
    const generation = session.resetGeneration;
    session.advance(0.026);
    expect(session.advanceWorld(project, [0, 0.42, 15], 0.026, 0.078)).toBe(
      false,
    );
    expect(session.resetGeneration).toBe(generation + 1);
    expect(session.recentObjectContacts.map(({ phase }) => phase)).toEqual([
      "enter",
    ]);
    expect(session.state?.score).toBe(0);
    expect(session.state?.poseEpochs).toBeUndefined();
  });

  it("checks endpoints across a suspended render gap", () => {
    const project = makeProject();
    const session = new GameSession();
    session.sync(project.id, project.game);
    session.advance(0.026, ["jump"]);
    session.advanceWorld(project, [0, 0.42, 15], 0.026, 0.026);
    session.advance(0.026);
    session.advanceWorld(project, [0, 0.42, 15], 0.026, 10);
    expect(session.recentObjectContacts).toHaveLength(0);
    expect(session.state?.score).toBe(0);
  });

  it("validates both named endpoints and advertises the strict provider transport", () => {
    const project = makeProject();
    expect(collectGameProgramEntityIds(project.game!)).toEqual([
      "cart",
      "sensor",
    ]);
    expect(
      projectSchema.safeParse({
        ...project,
        entities: project.entities.filter(({ id }) => id === "cart"),
      }).success,
    ).toBe(false);
    const same = { ...enter, secondId: enter.firstId };
    expect(
      gameProgramSchema.safeParse({
        rules: [{ id: "enter", trigger: same, actions: [{ type: "win" }] }],
      }).success,
    ).toBe(false);
    expect(
      decodeStrictSceneCommand({
        type: "set_game",
        game: {
          spawn: { present: false },
          controller: { present: false },
          variables: [],
          rules: [
            {
              id: "enter",
              trigger: enter,
              conditions: [],
              actions: [{ type: "win" }],
            },
          ],
        },
      }),
    ).toMatchObject({ game: { rules: [{ trigger: enter }] } });
  });
});
