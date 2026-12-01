import { describe, expect, it } from "vitest";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import {
  GAME_PROGRAM_LIMITS,
  PLAYER_GROUND_CENTER_Y,
  gameProgramSchema,
} from "../src/lib/game-program";
import {
  resolveGridSpawn,
  setGridSpawnCommandSchema,
} from "../src/lib/grid-spawn";
import { SceneApplicationError } from "../src/lib/scene-application-error";
import { entitySchema, groupSchema, type Project } from "../src/lib/protocol";

const controller = {
  type: "grid" as const,
  cellSize: 1.5,
  stepSeconds: 0.2,
  repeat: "hold" as const,
};

function project(
  groups: ReturnType<typeof groupSchema.parse>[],
  game:
    | ReturnType<typeof gameProgramSchema.parse>
    | undefined = gameProgramSchema.parse({ controller }),
): Pick<Project, "entities" | "groups" | "game"> {
  return {
    entities: [
      entitySchema.parse({
        id: "entity",
        label: "Entity",
        position: [0, 0, 0],
      }),
    ],
    groups,
    game,
  };
}

function group(
  id: string,
  position: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1],
  rotation?: [number, number, number],
  parentId?: string,
) {
  return groupSchema.parse({
    id,
    label: id,
    position,
    scale,
    ...(rotation === undefined ? {} : { rotation }),
    ...(parentId === undefined ? {} : { parentId }),
  });
}

function command(
  patch: Partial<{
    groupId: string;
    row: number;
    column: number;
    elevation: number;
  }> = {},
) {
  return setGridSpawnCommandSchema.parse({
    type: "set_grid_spawn",
    groupId: "grid",
    row: 2,
    column: 3,
    ...patch,
  });
}

function expectApplicationReason(run: () => unknown, reason: string) {
  try {
    run();
    throw new Error("Expected the operation to fail.");
  } catch (error) {
    expect(error).toBeInstanceOf(SceneApplicationError);
    expect((error as SceneApplicationError).detail.reason).toBe(reason);
  }
}

describe("grid spawn resolution", () => {
  it("resolves zero-based local cell offsets and defaults elevation to zero", () => {
    const resolved = resolveGridSpawn(project([group("grid")]), command());

    expect(resolved).toEqual([
      3 * controller.cellSize,
      PLAYER_GROUND_CENTER_Y,
      2 * controller.cellSize,
    ]);
  });

  it("applies nested group translation, rotation, and scale before world-Y standing height", () => {
    const outerPosition = [10, 1, -2] as [number, number, number];
    const outerScale = [2, 2, 2] as [number, number, number];
    const outerRotation = [0, Math.PI / 2, 0] as [number, number, number];
    const innerPosition = [1, 0, -1] as [number, number, number];
    const innerScale = [1, 3, 1] as [number, number, number];
    const innerRotation = [0, Math.PI / 4, 0] as [number, number, number];
    const groups = [
      group("outer", outerPosition, outerScale, outerRotation),
      group("grid", innerPosition, innerScale, innerRotation, "outer"),
    ];
    const expectedOuter = new Matrix4().compose(
      new Vector3(...outerPosition),
      new Quaternion().setFromEuler(new Euler(...outerRotation, "XYZ")),
      new Vector3(...outerScale),
    );
    const expectedInner = new Matrix4().compose(
      new Vector3(...innerPosition),
      new Quaternion().setFromEuler(new Euler(...innerRotation, "XYZ")),
      new Vector3(...innerScale),
    );
    const expected = new Vector3(
      3 * controller.cellSize,
      2,
      2 * controller.cellSize,
    )
      .applyMatrix4(expectedInner)
      .applyMatrix4(expectedOuter);
    expected.y += PLAYER_GROUND_CENTER_Y;

    const actual = resolveGridSpawn(project(groups), command({ elevation: 2 }));

    expect(actual[0]).toBeCloseTo(expected.x, 10);
    expect(actual[1]).toBeCloseTo(expected.y, 10);
    expect(actual[2]).toBeCloseTo(expected.z, 10);
  });

  it("requires a grid controller and an existing group", () => {
    expectApplicationReason(
      () =>
        resolveGridSpawn(
          project([group("grid")], gameProgramSchema.parse({})),
          command(),
        ),
      "grid-spawn-controller-required",
    );
    expectApplicationReason(
      () => resolveGridSpawn(project([group("other")]), command()),
      "missing-grid-spawn-group",
    );
  });

  it("rejects a resolved world point outside the game numeric range", () => {
    const groups = [group("grid", [GAME_PROGRAM_LIMITS.maxNumericValue, 0, 0])];
    expectApplicationReason(
      () => resolveGridSpawn(project(groups), command({ row: 0, column: 1 })),
      "grid-spawn-out-of-range",
    );
  });

  it("accepts only bounded integer coordinates and the strict command shape", () => {
    const valid = {
      type: "set_grid_spawn",
      groupId: "grid-1",
      row: 23,
      column: 0,
      elevation: -16,
    };
    expect(setGridSpawnCommandSchema.safeParse(valid).success).toBe(true);
    for (const invalid of [
      { ...valid, extra: true },
      { ...valid, groupId: "bad id" },
      { ...valid, row: 24 },
      { ...valid, column: 0.5 },
      { ...valid, elevation: Infinity },
      { ...valid, elevation: 16.01 },
    ]) {
      expect(setGridSpawnCommandSchema.safeParse(invalid).success).toBe(false);
    }
  });
});
