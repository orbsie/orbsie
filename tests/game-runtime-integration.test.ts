import { describe, expect, it } from "vitest";
import { GameSession } from "../src/lib/game-session";
import { gameProgramSchema } from "../src/lib/game-program";
import { entitySchema } from "../src/lib/protocol";
import { stepGameplay, touchesEntity } from "../src/lib/gameplay";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
} from "../src/lib/scene-runtime";
const platform = entitySchema.parse({
  id: "platform",
  label: "Platform",
  position: [0, 0, 0],
  stage: "ready",
  geometry: { kind: "platform" },
});
describe("program physics integration", () => {
  it("carries a standing player with a keyframed platform that rotates and grows", () => {
    const deck = entitySchema.parse({ ...platform, scale: [2, 1, 2] });
    const program = gameProgramSchema.parse({
      rules: [
        {
          id: "deck-motion",
          trigger: { type: "start" },
          actions: [
            {
              type: "animate_transform",
              entityId: deck.id,
              channel: "rotation",
              keyframes: [
                { seconds: 0, value: [0, 0, 0] },
                { seconds: 1, value: [0, Math.PI / 2, 0] },
              ],
            },
            {
              type: "animate_transform",
              entityId: deck.id,
              channel: "scale",
              keyframes: [
                { seconds: 0, value: [2, 1, 2] },
                { seconds: 1, value: [3, 1, 2] },
              ],
            },
          ],
        },
      ],
    });
    const session = new GameSession();
    session.sync("animated-deck", program);
    session.advance(0);
    const scene = resolveRuntimeScene({ entities: [deck] });
    const advancePhysics = (
      player: Parameters<typeof stepGameplay>[0],
      time: number,
    ) => {
      const pose = runtimeEntityMatrix(
        scene,
        deck,
        time,
        session.state?.entityOverrides[deck.id],
      );
      return stepGameplay(
        player,
        { x: 0, z: 0, jump: false },
        [session.effectiveEntity(deck)!],
        [],
        time,
        1 / 60,
        undefined,
        new Map([[deck.id, pose]]),
      );
    };
    let player = advancePhysics(
      { position: [0.65, 0.945, 0], velocityY: -1 },
      0,
    );
    expect(player.groundedOn).toBe(deck.id);
    for (let frame = 1; frame <= 60; frame++) {
      session.advance(1 / 60);
      player = advancePhysics(player, frame / 60);
      expect(player.groundedOn).toBe(deck.id);
    }
    expect(player.position[0]).toBeCloseTo(0);
    expect(player.position[1]).toBeCloseTo(0.94);
    expect(player.position[2]).toBeCloseTo(-0.975);
    expect(deck.scale).toEqual([2, 1, 2]);
  });

  it("composes a moving bounce path with downward contact launch", () => {
    const movingBounce = entitySchema.parse({
      id: "moving-bounce",
      label: "Moving bounce platform",
      position: [0, 1, 0],
      stage: "ready",
      geometry: { kind: "platform", detail: "refined" },
      behavior: { type: "bounce" },
    });
    const tree = entitySchema.parse({
      id: "unrelated-tree",
      label: "Unrelated tree",
      position: [-2, 0, 2],
      stage: "ready",
      geometry: { kind: "tree", detail: "refined" },
      behavior: { type: "static" },
    });
    const program = gameProgramSchema.parse({
      rules: [
        {
          id: "start-platform-path",
          trigger: { type: "start" },
          actions: [
            {
              type: "move_path",
              entityId: movingBounce.id,
              points: [
                [0, 1, 0],
                [2, 1, 0],
              ],
              duration: 2,
              loop: true,
            },
          ],
        },
      ],
    });
    const session = new GameSession();
    session.sync("moving-bounce-world", program);
    session.advance(0);

    const first = session.effectiveEntity(movingBounce)!;
    expect(first.behavior).toEqual({ type: "bounce" });
    expect(first.position).toEqual([0, 1, 0]);
    expect(session.effectiveEntity(tree)).toEqual(tree);
    expect(session.state?.pathStates).toHaveProperty("moving-bounce");
    expect(session.state?.pathStates).not.toHaveProperty("unrelated-tree");

    session.advance(0.04);
    const moved = session.effectiveEntity(movingBounce)!;
    expect(moved.position).toEqual([0.08, 1, 0]);
    expect(moved.behavior).toEqual({ type: "bounce" });
    const scene = resolveRuntimeScene({ entities: [movingBounce, tree] });
    const matrix = runtimeEntityMatrix(
      scene,
      moved,
      0.04,
      session.state?.entityOverrides[movingBounce.id],
    );
    const platformTop = 1 + 0.52 + 0.42;
    const landed = stepGameplay(
      {
        position: [0.04, platformTop + 0.01, 0],
        velocityY: -2,
      },
      { x: 0, z: 0, jump: false },
      [moved, tree],
      [],
      0.04,
      0.02,
      undefined,
      new Map([[moved.id, matrix]]),
    );
    expect(landed.groundedOn).toBeUndefined();
    expect(landed.velocityY).toBeCloseTo(6 * 1.18);

    session.advance(0.04);
    expect(session.effectiveEntity(movingBounce)?.position).toEqual([
      0.16, 1, 0,
    ]);
    expect(session.state?.pathStates).toHaveProperty("moving-bounce");
    expect(session.effectiveEntity(tree)).toEqual(tree);
  });

  it("applies program position to platform support and excludes hidden colliders", () => {
    const session = new GameSession();
    session.sync(
      "world",
      gameProgramSchema.parse({
        rules: [
          {
            id: "move",
            trigger: { type: "start" },
            actions: [
              {
                type: "set_position",
                entityId: "platform",
                position: [3, 2, 0],
              },
            ],
          },
          {
            id: "hide",
            trigger: { type: "input", action: "jump" },
            actions: [
              { type: "set_visibility", entityId: "platform", visible: false },
            ],
          },
        ],
      }),
    );
    session.advance(0);
    const moved = session.effectiveEntity(platform)!;
    const top = 2 + 0.52 + 0.42;
    const falling = {
      position: [3, top + 0.01, 0] as [number, number, number],
      velocityY: -2,
    };
    const result = stepGameplay(
      falling,
      { x: 0, z: 0, jump: false },
      [moved],
      [],
      0,
      0.02,
    );
    expect(result.groundedOn).toBe("platform");
    expect(result.contacts).toContain("platform");
    session.advance(0, ["jump"]);
    expect(session.effectiveEntity(platform)).toBeNull();
    expect(
      stepGameplay(falling, { x: 0, z: 0, jump: false }, [], [], 0, 0.02)
        .groundedOn,
    ).toBeUndefined();
  });
  it("uses multipart geometry and scaled bounds for contact events", () => {
    const entity = entitySchema.parse({
      id: "custom",
      label: "Offset model",
      position: [2, 0, 0],
      scale: [-2, 1, 1],
      stage: "ready",
      geometry: {
        kind: "custom",
        parts: [
          {
            shape: "box",
            position: [1, 1, 0],
            scale: [1, 1, 1],
            color: "#ffffff",
          },
        ],
      },
    });
    expect(touchesEntity(entity, [0, 1, 0], 0)).toBe(true);
    expect(touchesEntity(entity, [3, 1, 0], 0)).toBe(false);
    expect(touchesEntity({ ...entity, stage: "seed" }, [0, 1, 0], 0)).toBe(
      false,
    );
  });
});
