import { describe, expect, it } from "vitest";
import {
  clearGameAgentSegment,
  findGameAgentPath,
  type NavigationObstacle,
  type NavigationPoint,
} from "../src/lib/game-agent-navigation";

function isClearRoute(
  start: NavigationPoint,
  path: readonly NavigationPoint[],
  obstacles: readonly NavigationObstacle[],
): boolean {
  let previous = start;
  for (const waypoint of path) {
    if (!clearGameAgentSegment(previous, waypoint, obstacles)) return false;
    previous = waypoint;
  }
  return true;
}

describe("game agent navigation kernel", () => {
  it("returns the direct goal waypoint and an empty route when already there", () => {
    expect(findGameAgentPath([0, 0], [3, 4], [])).toEqual([[3, 4]]);
    expect(findGameAgentPath([3, 4], [3, 4], [])).toEqual([]);
  });

  it("uses continuous segment collision and treats touching as blocked", () => {
    const obstacle: NavigationObstacle = { min: [0, 0], max: [1, 1] };
    expect(clearGameAgentSegment([-2, 0.5], [2, 0.5], [obstacle])).toBe(false);
    expect(clearGameAgentSegment([-2, 1], [0, 1], [obstacle])).toBe(false);
    expect(clearGameAgentSegment([-2, -2], [-1, -1], [obstacle])).toBe(true);
    // The segment crosses the obstacle's corner, so a diagonal cannot leak through.
    expect(clearGameAgentSegment([-1, 1], [1, -1], [obstacle])).toBe(false);
  });

  it("routes around one wall with clear, padded corner waypoints", () => {
    const start: NavigationPoint = [-2, 0];
    const goal: NavigationPoint = [2, 0];
    const obstacles: NavigationObstacle[] = [
      { min: [-0.5, -1], max: [0.5, 1] },
    ];
    const path = findGameAgentPath(start, goal, obstacles);

    expect(path).toBeDefined();
    expect(path).toHaveLength(3);
    expect(path?.at(-1)).toEqual(goal);
    expect(isClearRoute(start, path ?? [], obstacles)).toBe(true);
    expect(path?.some((point) => Math.abs(point[1]) > 1)).toBe(true);
  });

  it("finds a route through multiple walls without tunneling", () => {
    const start: NavigationPoint = [-4, 0];
    const goal: NavigationPoint = [4, 0];
    const obstacles: NavigationObstacle[] = [
      { min: [-2, -0.5], max: [-1, 0.5] },
      { min: [1, -0.5], max: [2, 0.5] },
      // This box does not intersect the direct segment but must still be checked
      // against every candidate path edge.
      { min: [-0.2, -2], max: [0.2, -0.8] },
    ];
    const path = findGameAgentPath(start, goal, obstacles);

    expect(path).toBeDefined();
    expect(path!.length).toBeGreaterThan(1);
    expect(path?.at(-1)).toEqual(goal);
    expect(isClearRoute(start, path ?? [], obstacles)).toBe(true);
  });

  it("rejects blocked goals and a goal enclosed by touching walls", () => {
    expect(
      findGameAgentPath(
        [0, 0],
        [1, 0],
        [{ min: [0.5, -0.5], max: [1.5, 0.5] }],
      ),
    ).toBeUndefined();

    const enclosure: NavigationObstacle[] = [
      { min: [2.5, 2.5], max: [2.6, 3.5] },
      { min: [3.4, 2.5], max: [3.5, 3.5] },
      { min: [2.5, 2.5], max: [3.5, 2.6] },
      { min: [2.5, 3.4], max: [3.5, 3.5] },
    ];
    expect(findGameAgentPath([0, 3], [3, 3], enclosure)).toBeUndefined();
  });

  it("returns undefined while the start is inside a newly appeared obstacle", () => {
    expect(
      findGameAgentPath(
        [0, 0],
        [3, 0],
        [{ min: [-0.5, -0.5], max: [0.5, 0.5] }],
      ),
    ).toBeUndefined();
  });

  it("handles distant coordinates and returns the same route for equal-cost ties", () => {
    const offset = 1_000_000_000;
    const distantStart: NavigationPoint = [offset - 2, offset];
    const distantGoal: NavigationPoint = [offset + 2, offset];
    const distantObstacle: NavigationObstacle = {
      min: [offset - 0.5, offset - 1],
      max: [offset + 0.5, offset + 1],
    };
    const distantPath = findGameAgentPath(distantStart, distantGoal, [
      distantObstacle,
    ]);
    expect(distantPath).toBeDefined();
    expect(
      isClearRoute(distantStart, distantPath ?? [], [distantObstacle]),
    ).toBe(true);

    const tieObstacle: NavigationObstacle = {
      min: [-0.5, -1],
      max: [0.5, 1],
    };
    const first = findGameAgentPath([-2, 0], [2, 0], [tieObstacle]);
    const second = findGameAgentPath([-2, 0], [2, 0], [tieObstacle]);
    expect(first).toEqual(second);
    expect(first?.[0][1]).toBeLessThan(-1);
  });

  it("fails closed above the obstacle work limit", () => {
    const obstacles = Array.from({ length: 161 }, (_, index) => ({
      min: [index * 3, 5] as const,
      max: [index * 3 + 1, 6] as const,
    }));
    expect(clearGameAgentSegment([0, 0], [1, 0], obstacles)).toBe(false);
    expect(findGameAgentPath([0, 0], [1, 0], obstacles)).toBeUndefined();
  });
});
