import { describe, expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import {
  GAME_BLOOM_OPEN_SECONDS,
  GAME_BLOOM_PULSE_SCALE,
  GAME_BLOOM_PULSE_SECONDS,
  GAME_BLOOM_SCALE,
  createGameBloomResponse,
  gameBloomProgramForClick,
} from "../src/lib/game-bloom";
import {
  createGameProgramState,
  gameProgramSchema,
  type GameProgram,
} from "../src/lib/game-program";
import { GameSession } from "../src/lib/game-session";
import { usesRuntimeSceneMatrices } from "../src/lib/scene-runtime";
import {
  blankProject,
  projectSchema,
  type Entity,
  type Project,
} from "../src/lib/protocol";

function flower(id: string, scale: Entity["scale"] = [1, 1.3, 1]): Entity {
  return {
    id,
    label: id,
    position: [0, 0, 0],
    scale,
    color: "#f29aba",
    geometry: { kind: "flower", detail: "refined" },
    behavior: { type: "bloom" },
    stage: "ready",
  } as Entity;
}

const pond = {
  ...flower("pond", [1.8, 1, 1.4]),
  behavior: { type: "static" },
} as Entity;

/** The second acceptance demo: every flower click scores. */
function gardenProgram(ids: string[]): GameProgram {
  return gameProgramSchema.parse({
    instructions: "Click a flower to help it bloom.",
    variables: [{ name: "bloomed", initial: 0 }],
    rules: ids.map((id) => ({
      id: `bloom-${id}`,
      trigger: { type: "click", entityId: id },
      actions: [
        { type: "add_variable", name: "bloomed", amount: 1 },
        { type: "add_score", amount: 1 },
      ],
    })),
  });
}

function project(entities: Entity[], game?: GameProgram): Project {
  return {
    id: "garden",
    title: "Garden",
    revision: 1,
    entities,
    environment: { sky: "#cfe8ff", ground: "#9fcf87" },
    messages: [],
    ...(game ? { game } : {}),
  } as unknown as Project;
}

function playing(world: Project) {
  const session = new GameSession();
  session.sync(world.id, world.game);
  let nowMs = 0;
  let time = 0;
  const frame = (seconds = 1 / 60) => {
    nowMs += seconds * 1000;
    time += seconds;
    session.advanceFrame(seconds, nowMs);
    session.advanceWorld(world, [0, 0.42, 6], seconds, time);
  };
  frame();
  return { session, frame };
}

function scaleOf(session: GameSession, id: string) {
  return session.entityOverride(id)?.scale;
}

describe("built-in bloom click response", () => {
  it("eases a scoring flower open, pulses it later, and never edits the program", () => {
    const entities = [flower("flower-0"), flower("flower-1"), pond];
    const game = gardenProgram(["flower-0", "flower-1"]);
    const saved = structuredClone(game);
    const { session, frame } = playing(project(entities, game));

    session.queueClick("flower-0");
    frame();
    expect(session.state?.score).toBe(1);
    expect(session.state?.variables.bloomed).toBe(1);
    // Starts at its authored size, then eases toward the open size.
    expect(scaleOf(session, "flower-0")?.[1]).toBeCloseTo(1.3, 5);
    const sizes: number[] = [];
    for (let elapsed = 0; elapsed < GAME_BLOOM_OPEN_SECONDS + 0.05;) {
      frame(0.02);
      elapsed += 0.02;
      sizes.push(scaleOf(session, "flower-0")![1]);
    }
    expect(sizes.every((size, i) => i === 0 || size >= sizes[i - 1])).toBe(
      true,
    );
    // Ease-in-out: the first step is smaller than a linear share would be.
    expect(sizes[0] - 1.3).toBeLessThan(
      (1.3 * (GAME_BLOOM_SCALE - 1) * 0.02) / GAME_BLOOM_OPEN_SECONDS,
    );
    expect(scaleOf(session, "flower-0")).toEqual([
      GAME_BLOOM_SCALE,
      1.3 * GAME_BLOOM_SCALE,
      GAME_BLOOM_SCALE,
    ]);
    expect(scaleOf(session, "flower-1")).toBeUndefined();

    // A later click still scores and gives a short pulse back to open.
    session.queueClick("flower-0");
    frame();
    expect(session.state?.score).toBe(2);
    let peak = 0;
    for (let elapsed = 0; elapsed < GAME_BLOOM_PULSE_SECONDS + 0.05;) {
      frame(0.02);
      elapsed += 0.02;
      peak = Math.max(peak, scaleOf(session, "flower-0")![0]);
    }
    expect(peak).toBeGreaterThan(GAME_BLOOM_SCALE * 1.05);
    expect(peak).toBeLessThanOrEqual(
      GAME_BLOOM_SCALE * GAME_BLOOM_PULSE_SCALE + 1e-9,
    );
    expect(scaleOf(session, "flower-0")?.[0]).toBeCloseTo(GAME_BLOOM_SCALE, 9);

    expect(game).toEqual(saved);
    expect(session.state?.firedRuleIds).toEqual([]);
  });

  it("blooms a flower without a click rule and ignores clicks mid-animation", () => {
    const entities = [flower("flower-0"), flower("flower-1")];
    const game = gardenProgram(["flower-0"]);
    const { session, frame } = playing(project(entities, game));

    session.queueClick("flower-1");
    frame();
    frame(0.1);
    const opening = scaleOf(session, "flower-1")![0];
    expect(opening).toBeGreaterThan(1);
    expect(opening).toBeLessThan(GAME_BLOOM_SCALE);
    // Clicking again while it opens neither restarts nor pulses it.
    session.queueClick("flower-1");
    frame(0.02);
    expect(scaleOf(session, "flower-1")![0]).toBeGreaterThan(opening);
    expect(session.state?.score).toBe(0);
  });

  it("leaves authored click responses and scale tracks alone", () => {
    const entities = [
      flower("scaled"),
      flower("tinted"),
      flower("breathing"),
      flower("plain"),
      flower("rigid"),
    ];
    const game = gameProgramSchema.parse({
      physics: {
        version: 1,
        bodies: [
          {
            type: "fixed",
            id: "rigid",
            position: [0, 0, 0],
            collider: { shape: "sphere", radius: 0.5 },
          },
        ],
      },
      rules: [
        {
          id: "grow",
          trigger: { type: "click", entityId: "scaled" },
          actions: [
            {
              type: "animate_transform",
              entityId: "scaled",
              channel: "rotation",
              keyframes: [
                { seconds: 0, value: [0, 0, 0] },
                { seconds: 1, value: [0, 3, 0] },
              ],
            },
          ],
        },
        {
          id: "tint",
          trigger: { type: "click", entityId: "tinted" },
          actions: [
            { type: "set_color", entityId: "tinted", color: "#ff0000" },
          ],
        },
        {
          id: "breathe",
          trigger: { type: "start" },
          actions: [
            {
              type: "animate_transform",
              entityId: "breathing",
              channel: "scale",
              mode: "ping-pong",
              keyframes: [
                { seconds: 0, value: [1, 1, 1] },
                { seconds: 1, value: [1.1, 1.1, 1.1] },
              ],
            },
          ],
        },
        // Clicking one flower to recolor another still blooms the clicked one.
        {
          id: "plain-tints-scaled",
          trigger: { type: "click", entityId: "plain" },
          actions: [
            { type: "set_color", entityId: "scaled", color: "#00ff00" },
          ],
        },
      ],
    });
    const saved = structuredClone(game);
    const response = createGameBloomResponse(game, entities);
    expect([...(response?.targets ?? [])]).toEqual(["plain"]);
    expect(response?.open.rules).toHaveLength(1);
    expect(response?.open.rules[0].actions[0]).toMatchObject({
      type: "animate_transform",
      entityId: "plain",
      channel: "scale",
      mode: "once",
      keyframes: [
        { seconds: 0, value: [1, 1.3, 1], easing: "ease-in-out" },
        {
          seconds: GAME_BLOOM_OPEN_SECONDS,
          value: [GAME_BLOOM_SCALE, 1.3 * GAME_BLOOM_SCALE, GAME_BLOOM_SCALE],
        },
      ],
    });
    expect(game).toEqual(saved);
  });

  it("needs a bloom entity, stays within program limits and skips invalid sizes", () => {
    const game = gardenProgram([]);
    expect(createGameBloomResponse(game, [pond])).toBeUndefined();
    expect(
      createGameBloomResponse(game, [flower("giant", [60, 60, 60])]),
    ).toBeUndefined();
    const many = Array.from({ length: 40 }, (_, i) => flower(`flower-${i}`));
    const response = createGameBloomResponse(game, many)!;
    expect(response.targets.size).toBe(24);
    expect(gameProgramSchema.safeParse(response.open).success).toBe(true);
    expect(gameProgramSchema.safeParse(response.pulse).success).toBe(true);
  });

  it("chooses open, pulse or nothing from the running state", () => {
    const game = gardenProgram(["flower-0"]);
    const response = createGameBloomResponse(game, [flower("flower-0")]);
    const state = createGameProgramState(game);
    expect(gameBloomProgramForClick(response, state, "flower-0")).toBe(
      response?.open,
    );
    expect(gameBloomProgramForClick(response, state, "pond")).toBeUndefined();
    expect(
      gameBloomProgramForClick(
        response,
        { ...state, entityOverrides: { "flower-0": { scale: [2, 2, 2] } } },
        "flower-0",
      ),
    ).toBe(response?.pulse);
    expect(
      gameBloomProgramForClick(
        response,
        { ...state, status: "won" },
        "flower-0",
      ),
    ).toBeUndefined();
    expect(gameBloomProgramForClick(undefined, state, "flower-0")).toBe(
      undefined,
    );
  });

  it("closes again after a restart and does not bloom once the round is won", () => {
    const entities = [flower("flower-0")];
    const game = gameProgramSchema.parse({
      rules: [
        {
          id: "pick",
          trigger: { type: "click", entityId: "flower-0" },
          actions: [{ type: "add_score", amount: 1 }],
        },
        {
          id: "done",
          trigger: { type: "click", entityId: "flower-0" },
          conditions: [
            { operand: { type: "score" }, comparison: "gte", value: 2 },
          ],
          actions: [{ type: "win" }],
        },
      ],
    });
    const world = project(entities, game);
    const { session, frame } = playing(world);
    session.queueClick("flower-0");
    frame();
    for (let i = 0; i < 30; i += 1) frame();
    expect(scaleOf(session, "flower-0")?.[0]).toBeCloseTo(GAME_BLOOM_SCALE, 9);
    session.queueClick("flower-0");
    frame();
    expect(session.state?.status).toBe("won");
    expect(session.state?.animations).toBeUndefined();

    session.sync(world.id, world.game, 1);
    frame();
    expect(scaleOf(session, "flower-0")).toBeUndefined();
  });

  it("keeps legacy worlds without a program on their own bloom path", () => {
    const world = project([flower("flower-0")]);
    const session = new GameSession();
    session.sync(world.id, world.game);
    expect(() =>
      session.advanceWorld(world, [0, 0.42, 6], 1 / 60, 1 / 60),
    ).not.toThrow();
    session.queueClick("flower-0");
    session.advanceFrame(1 / 60, 16);
    expect(session.state).toBeUndefined();
    expect(scaleOf(session, "flower-0")).toBeUndefined();
  });

  it("builds the response for a newly installed program before its first click", () => {
    const entities = [flower("flower-0")];
    const world = project(entities, gardenProgram(["flower-0"]));
    const { session, frame } = playing(world);
    // The next program gives the flower its own visible click response.
    const recolor = gameProgramSchema.parse({
      rules: [
        {
          id: "tint",
          trigger: { type: "click", entityId: "flower-0" },
          actions: [
            { type: "set_color", entityId: "flower-0", color: "#ff0000" },
          ],
        },
      ],
    });
    expect(session.sync(world.id, recolor)).toBe("rules-changed");
    // Clicked before the world has advanced with the new program.
    session.queueClick("flower-0");
    session.advanceFrame(1 / 60, 10_000);
    expect(session.entityOverride("flower-0")).toEqual({ color: "#ff0000" });
    frame();
    frame(0.5);
    expect(scaleOf(session, "flower-0")).toBeUndefined();
  });

  it("is left out of generation verification, so a click with no effect still fails", async () => {
    const verify = async (petals: number, plan: { frames: number }[]) => {
      const world = projectSchema.parse({
        ...blankProject(),
        entities: [{ ...flower("flower-0"), position: [0, 0, -3] }],
        game: {
          variables: [{ name: "petals", initial: petals }],
          rules: [
            {
              id: "count",
              trigger: { type: "click", entityId: "flower-0" },
              conditions: [
                {
                  operand: { type: "variable", name: "petals" },
                  comparison: "gt",
                  value: 5,
                },
              ],
              actions: [{ type: "add_score", amount: 1 }],
            },
          ],
        },
      });
      const result = await runGameVerification(
        world,
        {
          version: 1,
          cases: [
            {
              id: "click",
              segments: plan.map(({ frames }, index) => ({
                frames,
                held: [],
                ...(index === plan.length - 1 ? { click: "flower-0" } : {}),
              })),
              checks: [{ type: "input-response" }],
            },
          ],
        },
        AbortSignal.timeout(5000),
      );
      return result.cases[0].checks[0].status;
    };
    // The click rule's condition never holds: the authored click does nothing,
    // even though play would open the flower. Clicked late or on frame one.
    expect(await verify(0, [{ frames: 5 }, { frames: 30 }])).toBe("failed");
    expect(await verify(0, [{ frames: 30 }])).toBe("failed");
    // When the authored rule scores, input-response still passes.
    expect(await verify(6, [{ frames: 5 }, { frames: 30 }])).toBe("passed");
  });

  it("renders bloom-capable program worlds through runtime matrices", () => {
    const entities = [flower("flower-0"), pond];
    expect(usesRuntimeSceneMatrices(project(entities))).toBe(false);
    expect(
      usesRuntimeSceneMatrices(project(entities, gardenProgram(["flower-0"]))),
    ).toBe(true);
    expect(usesRuntimeSceneMatrices(project([pond], gardenProgram([])))).toBe(
      false,
    );
  });
});
