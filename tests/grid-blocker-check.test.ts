import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { GameSession } from "../src/lib/game-session";
import { gameProgramSchema } from "../src/lib/game-program";
import { buildGridLayout, gridLayoutEntityId } from "../src/lib/grid-layout";
import { measureGridBlocker } from "../src/lib/grid-blocker-check";
import { projectSchema, entitySchema } from "../src/lib/protocol";
import { resolveRuntimeScene } from "../src/lib/scene-runtime";

const gridController = {
  type: "grid" as const,
  cellSize: 1,
  stepSeconds: 0.2,
  repeat: "press" as const,
};

function makeWorld({
  bypass = false,
  secondaryBarrier = false,
}: { bypass?: boolean; secondaryBarrier?: boolean } = {}) {
  const hallId = "hall";
  const rows = bypass
    ? ["#.....###", "#...B...#", "#########"]
    : ["#########", secondaryBarrier ? "#...B.X.#" : "#...B...#", "#########"];
  const layout = buildGridLayout({
    type: "build_grid_layout",
    id: hallId,
    label: "Test corridor",
    origin: [0, 0, 0],
    cellSize: 1,
    rows,
    tiles: [
      {
        key: "#",
        label: "Boundary wall",
        color: "#777777",
        shape: "box",
        behavior: "solid",
        height: 2,
        merge: true,
      },
      {
        key: "B",
        label: "Named blocker",
        color: "#aa5555",
        shape: "box",
        behavior: "solid",
        height: 2,
      },
      {
        key: "X",
        label: "Other barrier",
        color: "#5555aa",
        shape: "box",
        behavior: "solid",
        height: 2,
      },
    ],
  });
  const blockerId = gridLayoutEntityId(hallId, 1, 4);
  const targetId = "corridor-target";
  const target = entitySchema.parse({
    id: targetId,
    label: "Target",
    parentId: hallId,
    position: [7, 0.5, 1],
    stage: "ready",
    behavior: { type: "collect" },
    geometry: {
      kind: "custom",
      detail: "refined",
      parts: [
        {
          shape: "box",
          position: [0, 0, 0],
          scale: [0.4, 1, 0.4],
          color: "#ffff00",
        },
      ],
    },
  });
  const groups = [
    {
      id: "world-root",
      label: "Rotated world",
      position: [30, 0, -40] as [number, number, number],
      rotation: [0, Math.PI / 2, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
    },
    { ...layout.group, parentId: "world-root" },
  ];
  const entities = [...layout.entities, target];
  const project = projectSchema.parse({
    version: 1,
    id: "grid-blocker-test",
    title: "Grid blocker test",
    seed: 1,
    revision: 0,
    entities,
    groups,
    environment: {
      sky: "#ffffff",
      ground: "#888888",
      water: "#4488aa",
    },
    game: { controller: gridController },
    messages: [],
  });
  const scene = resolveRuntimeScene(project);
  const start = new Vector3(1, 0.5, 1).applyMatrix4(
    scene.groups.get(hallId)!.worldMatrix,
  );
  const player = {
    position: start.toArray() as [number, number, number],
    velocityY: 0,
    grid: {
      origin: start.toArray() as [number, number, number],
      cell: [0, 0] as [number, number],
      cooldown: 0,
    },
  };
  const session = new GameSession();
  session.sync(project.id, project.game);
  session.advance(0);

  return { project, session, player, blockerId, targetId };
}

function measure(
  world: ReturnType<typeof makeWorld>,
  shouldContinue = () => true,
) {
  return measureGridBlocker({
    ...world,
    time: 0,
    shouldContinue,
  });
}

describe("grid blocker verification", () => {
  it("passes when opening the named wall is the only corridor to the target", () => {
    expect(measure(makeWorld())).toEqual({
      status: "passed",
      reason: "blocks-target",
    });
  });

  it("fails when the target remains reachable by going around the blocker", () => {
    expect(measure(makeWorld({ bypass: true }))).toEqual({
      status: "failed",
      reason: "bypass",
    });
  });

  it("fails when another wall still seals the corridor after opening this one", () => {
    expect(measure(makeWorld({ secondaryBarrier: true }))).toEqual({
      status: "failed",
      reason: "unreachable-when-open",
    });
  });

  it("does not claim proof when the shared search budget is unavailable", () => {
    expect(measure(makeWorld(), () => false)).toEqual({
      status: "inconclusive",
      reason: "search-budget",
    });
  });
});
