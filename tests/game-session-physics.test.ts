import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  gameProgramSchema,
  type GameObjectContactEvent,
} from "../src/lib/game-program";
import { GameRigidBodySession } from "../src/lib/game-rigid-body";
import {
  GameSession,
  type GameRigidBodyFactory,
} from "../src/lib/game-session";
import {
  applyOperation,
  committed,
  projectSchema,
  type Project,
} from "../src/lib/protocol";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
} from "../src/lib/scene-runtime";
import {
  physicsDoorGame,
  physicsDoorProject,
} from "./fixtures/game-session-physics";

function installPhysics(project: Project) {
  return applyOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: "physics",
      operationId: "set-game",
      sequence: 1,
      baseRevision: project.revision,
      command: { type: "set_game", game: physicsDoorGame },
    },
    { runId: "physics", sequence: 0, seen: new Set() },
  ).project;
}

const dt = 1 / 60;
const player: [number, number, number] = [3.8, 0.42, -4];

describe("authored rigid-body gameplay", () => {
  it("persists rules and uses Rapier for a click, keyboard boost, door, sensor, win and restart", async () => {
    const saved = committed(installPhysics(physicsDoorProject()));
    const project = projectSchema.parse(JSON.parse(JSON.stringify(saved)));
    expect(project.game).toEqual(physicsDoorGame);
    expect(() => z.toJSONSchema(gameProgramSchema)).not.toThrow();
    const loadPhysics = vi.fn(
      GameRigidBodySession.create.bind(GameRigidBodySession),
    );
    const session = new GameSession(loadPhysics);
    const ball = project.entities.find(({ id }) => id === "ball")!;
    const door = project.entities.find(({ id }) => id === "door")!;
    let time = 0;
    function frame() {
      session.advance(dt);
      time += dt;
      session.advanceWorld(project, player, dt, time);
    }
    try {
      session.sync(project.id, project.game);
      expect(loadPhysics).not.toHaveBeenCalled();
      session.queueClick("launch-pad");
      frame();
      expect(session.physicsLoading).toBe(true);
      expect(session.effectiveEntity(ball)).toBe(ball);
      expect(await session.preparePhysics()).toBe(true);
      expect(loadPhysics).toHaveBeenCalledTimes(1);
      const originalPose = session.entityOverride("ball");

      frame();
      expect(session.effectiveEntity(ball)!.position[2]).toBeGreaterThan(
        ball.position[2] + 0.05,
      );
      session.queueInput("up");
      const transitions: GameObjectContactEvent[] = [];
      for (
        let index = 0;
        index < 72 && session.state?.status === "playing";
        index++
      ) {
        frame();
        transitions.push(...session.recentObjectContacts);
      }
      expect(transitions).toEqual([
        {
          type: "object-contact",
          firstId: "ball",
          secondId: "door",
          phase: "enter",
        },
        {
          type: "object-contact",
          firstId: "ball",
          secondId: "door",
          phase: "exit",
        },
        {
          type: "object-contact",
          firstId: "ball",
          secondId: "exit-sensor",
          phase: "enter",
        },
        {
          type: "object-contact",
          firstId: "ball",
          secondId: "exit-sensor",
          phase: "exit",
        },
      ]);
      expect(session.state).toMatchObject({ score: 8, status: "won" });
      expect(
        Math.abs(session.entityOverride("door")!.rotation![1]),
      ).toBeGreaterThan(0.75);
      expect(session.effectiveEntity(door)?.color).toBe("#89e382");

      session.queueInput("left");
      frame();
      expect(session.state).toMatchObject({
        score: 0,
        status: "playing",
        resetCount: 1,
      });
      expect(session.entityOverride("ball")).toEqual(originalPose);
      expect(session.effectiveEntity(door)?.color).toBe(door.color);
      session.sync(project.id, project.game, 1);
      expect(await session.preparePhysics()).toBe(true);
      expect(loadPhysics).toHaveBeenCalledTimes(1);
      expect(session.entityOverride("ball")).toEqual(originalPose);
    } finally {
      session.dispose();
    }
  });

  it("continues legacy object contacts without ever loading the physics runtime", async () => {
    const base = physicsDoorProject();
    const project = projectSchema.parse({
      ...base,
      game: {
        rules: [
          {
            id: "move",
            trigger: { type: "input", action: "up" },
            actions: [
              {
                type: "set_position",
                entityId: "ball",
                position: [0.65, 0.35, 1.9],
              },
            ],
          },
          {
            id: "legacy",
            trigger: {
              type: "object-contact",
              firstId: "ball",
              secondId: "exit-sensor",
              phase: "enter",
            },
            actions: [{ type: "add_score", amount: 2 }],
          },
        ],
      },
    });
    const loadPhysics = vi.fn<GameRigidBodyFactory>();
    const session = new GameSession(loadPhysics);
    session.sync(project.id, project.game);
    expect(await session.preparePhysics()).toBe(true);
    session.advance(dt);
    session.advanceWorld(project, player, dt, dt);
    session.advance(dt, ["up"]);
    session.advanceWorld(project, player, dt, dt * 2);
    expect(session.state?.score).toBe(2);
    expect(session.recentObjectContacts).toEqual([
      {
        type: "object-contact",
        firstId: "ball",
        secondId: "exit-sensor",
        phase: "enter",
      },
    ]);
    expect(loadPhysics).not.toHaveBeenCalled();
  });

  it("rejects unready, conflicting and mismatched game physics bindings", () => {
    const project = physicsDoorProject();
    const reviseBall = (patch: object) => ({
      ...project,
      entities: project.entities.map((entity) =>
        entity.id === "ball" ? { ...entity, ...patch } : entity,
      ),
    });

    expect(() => installPhysics(reviseBall({ stage: "coarse" }))).toThrow(
      /ball/,
    );
    expect(() => installPhysics(reviseBall({ geometry: undefined }))).toThrow(
      /ready scene object/,
    );
    expect(() =>
      installPhysics(reviseBall({ position: [0.55, 0.35, 5] })),
    ).toThrow(/matching position/);
    expect(() => installPhysics(reviseBall({ rotation: [0, 1, 0] }))).toThrow(
      /unrotated/,
    );
    expect(() =>
      installPhysics(reviseBall({ behavior: { type: "move" } })),
    ).toThrow(/incompatible object behavior/);

    const withAction = (action: unknown) =>
      gameProgramSchema.safeParse({
        ...physicsDoorGame,
        rules: [{ id: "test", trigger: { type: "start" }, actions: [action] }],
      });
    expect(
      withAction({
        type: "apply_impulse",
        entityId: "hinge-post",
        impulse: [0, 0, 1],
      }).success,
    ).toBe(false);
    expect(
      withAction({ type: "set_visibility", entityId: "door", visible: false })
        .success,
    ).toBe(false);
    expect(
      withAction({
        type: "set_position",
        entityId: "ball",
        position: [0, 0, 0],
      }).success,
    ).toBe(false);
    expect(
      withAction({
        type: "apply_impulse",
        entityId: "ball",
        impulse: [0, 0, 50],
      }).success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({ ...physicsDoorGame, physics: undefined })
        .success,
    ).toBe(false);
    expect(
      gameProgramSchema.safeParse({
        ...physicsDoorGame,
        rules: [
          {
            id: "mixed-pair",
            trigger: {
              type: "object-contact",
              firstId: "ball",
              secondId: "launch-pad",
              phase: "enter",
            },
            actions: [{ type: "win" }],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("disposes an obsolete asynchronous load and permits retry after a current failure", async () => {
    let complete:
      | ((runtime: Awaited<ReturnType<GameRigidBodyFactory>>) => void)
      | undefined;
    const load = vi
      .fn<GameRigidBodyFactory>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("Physics asset failed to load"))
      .mockImplementation(
        GameRigidBodySession.create.bind(GameRigidBodySession),
      );
    const session = new GameSession(load);
    const stale = await GameRigidBodySession.create(physicsDoorGame.physics);
    const disposeStale = vi.spyOn(stale, "dispose");

    session.sync("old", physicsDoorGame);
    const abandoned = session.preparePhysics();
    await Promise.resolve();
    session.sync("new", physicsDoorGame);
    complete!(stale);
    expect(await abandoned).toBe(false);
    expect(disposeStale).toHaveBeenCalledOnce();
    expect(session.error).toBeUndefined();

    expect(await session.preparePhysics()).toBe(false);
    expect(session.error?.message).toBe("Physics asset failed to load");
    expect(session.physicsLoading).toBe(false);
    session.sync("new", physicsDoorGame, 1);
    expect(await session.preparePhysics()).toBe(true);
    expect(load).toHaveBeenCalledTimes(3);
    expect(session.error).toBeUndefined();
    session.dispose();
  });
});

it("keeps a decal attached as Rapier moves and rotates its host", async () => {
  const initial = installPhysics(physicsDoorProject());
  const project = applyOperation(
    initial,
    {
      version: 1,
      projectId: initial.id,
      runId: "decals",
      operationId: "door-stamp",
      sequence: 1,
      baseRevision: initial.revision,
      command: {
        type: "set_surface_decal",
        id: "door-mark",
        label: "Door mark",
        targetId: "door",
        position: [0.38, 0.22, 0.12],
        normal: [0, 0, 1],
        width: 0.22,
        height: 0.18,
        shape: "ellipse",
        color: "#e6aa55",
      },
    },
    { runId: "decals", sequence: 0, seen: new Set() },
  ).project;
  const scene = resolveRuntimeScene(project);
  const mark = project.entities.find(({ id }) => id === "door-mark")!;
  const door = project.entities.find(({ id }) => id === "door")!;
  const session = new GameSession();
  try {
    session.sync(project.id, project.game);
    expect(await session.preparePhysics()).toBe(true);
    const initialPose = runtimeEntityMatrix(
      scene,
      mark,
      0,
      undefined,
      session.entityOverride,
    );
    session.queueClick("launch-pad");
    session.queueInput("up");
    for (let tick = 1; tick <= 26; tick++) {
      session.advance(dt);
      session.advanceWorld(project, player, dt, tick * dt);
    }
    const pose = runtimeEntityMatrix(
      scene,
      mark,
      dt * 26,
      undefined,
      session.entityOverride,
    );
    const expected = runtimeEntityMatrix(
      scene,
      door,
      dt * 26,
      session.entityOverride(door.id),
    ).multiply(scene.entities.get(mark.id)!.localMatrix);
    expect(pose.elements).toEqual(expected.elements);
    expect(
      Math.hypot(
        ...pose.elements
          .slice(12, 15)
          .map((value, index) => value - initialPose.elements[index + 12]),
      ),
    ).toBeGreaterThan(0.25);
  } finally {
    session.dispose();
  }
});
