import { describe, expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { GameSession } from "../src/lib/game-session";
import {
  collectGameProgramEntityIds,
  gameProgramSchema,
  type GameProgramSteering,
} from "../src/lib/game-program";
import { decodeStrictSceneCommand } from "../src/lib/server/strict-scene-schema";
import { blankProject, projectSchema } from "../src/lib/protocol";

const steer: GameProgramSteering = {
  type: "steer_entity",
  entityId: "guide",
  target: { type: "entity", entityId: "beacon" },
  mode: "follow",
  radius: 0.2,
  speed: 2,
  range: 10,
  stopDistance: 0.5,
};
const entity = (
  id: string,
  position: [number, number, number],
  parentId?: string,
) => ({
  id,
  label: id,
  position,
  parentId,
  stage: "ready",
  geometry: { kind: "crystal", detail: "refined" },
});
const build = () =>
  projectSchema.parse({
    ...blankProject(),
    revision: 8,
    groups: [{ id: "mount", label: "Mount", position: [5, 0.4, 1] }],
    entities: [
      entity("guide", [0, 0.6, 0], "mount"),
      entity("beacon", [7.5, 1, 1]),
    ],
    game: {
      spawn: [5, 0.42, 2],
      rules: [
        { id: "start", trigger: { type: "start" }, actions: [steer] },
        {
          id: "reposition",
          trigger: { type: "input", action: "right" },
          actions: [
            { type: "set_position", entityId: "guide", position: [3, 1, 1] },
          ],
        },
        {
          id: "patrol",
          trigger: { type: "input", action: "up" },
          actions: [
            {
              type: "move_path",
              entityId: "guide",
              points: [
                [3, 1, 1],
                [6, 1, 1],
              ],
              duration: 1,
            },
          ],
        },
        {
          id: "stop",
          trigger: { type: "input", action: "left" },
          actions: [{ type: "stop_motion", entityId: "guide" }],
        },
      ],
    },
  });

describe("rule-driven character motion", () => {
  it("uses grouped world coordinates, follows a visible entity and stops at its requested distance", () => {
    const project = build();
    const session = new GameSession();
    session.sync(project.id, project.game);
    for (let frame = 1; frame <= 90; frame++) {
      session.advance(1 / 60);
      session.advanceAgents(project, [5, 0.42, 2], 1 / 60, frame / 60);
    }
    const position = session.state?.entityOverrides.guide.position;
    expect(position?.[0]).toBeCloseTo(7, 8);
    expect(position?.slice(1)).toEqual([1, 1]);
    session.sync(project.id, project.game, 1);
    expect(session.state?.entityOverrides.guide).toBeUndefined();
    expect(session.state?.steering).toBeUndefined();
  });

  it("switches between steering, explicit placement, paths and stop rules", () => {
    const project = build();
    const session = new GameSession();
    session.sync(project.id, project.game);
    session.advance(0.04);
    session.advanceAgents(project, [5, 0.42, 2], 0.04, 0.04);
    expect(session.state?.entityOverrides.guide.position?.[0]).toBeGreaterThan(
      5,
    );
    session.advance(0.04, ["right"]);
    session.advanceAgents(project, [5, 0.42, 2], 0.04, 0.08);
    expect(session.state?.steering).toBeUndefined();
    expect(session.state?.entityOverrides.guide.position).toEqual([3, 1, 1]);
    session.advance(0.04, ["up"]);
    const patrol = session.state?.entityOverrides.guide.position;
    expect(patrol?.[0]).toBeGreaterThan(3);
    session.advance(0.04, ["left"]);
    session.advance(0.04, []);
    expect(session.state?.pathStates.guide).toBeUndefined();
    expect(session.state?.entityOverrides.guide.position).toEqual(patrol);
  });

  it("binds observed character movement to its revision and rejects a static target", async () => {
    const project = build();
    const result = await runGameVerification(
      project,
      {
        version: 1,
        cases: [
          {
            id: "guide",
            segments: [{ frames: 65, held: [] }],
            checks: [
              { type: "entity-moved", entityId: "guide", minMeters: 1 },
              { type: "entity-moved", entityId: "beacon", minMeters: 0.1 },
            ],
          },
        ],
      },
      new AbortController().signal,
    );
    expect(result.revision).toBe(8);
    expect(result.cases[0].checks.map(({ status }) => status)).toEqual([
      "passed",
      "failed",
    ]);
  });

  it("checks both actor and target references and decodes the strict command", () => {
    const project = build();
    expect(collectGameProgramEntityIds(project.game!)).toEqual([
      "guide",
      "beacon",
    ]);
    expect(
      projectSchema.safeParse({
        ...project,
        entities: project.entities.filter(({ id }) => id !== "beacon"),
      }).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        rules: [
          {
            id: "start",
            trigger: { type: "start" },
            actions: [
              { ...steer, target: { type: "entity", entityId: "guide" } },
            ],
          },
        ],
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
              id: "start",
              trigger: { type: "start" },
              conditions: [],
              actions: [steer],
            },
          ],
        },
      }),
    ).toMatchObject({ game: { rules: [{ actions: [steer] }] } });
  });
});
