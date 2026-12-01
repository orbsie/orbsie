import { describe, expect, it } from "vitest";
import {
  findGridRoute,
  type GridSearchCell,
} from "../src/lib/grid-route-search";

const alwaysContinue = () => true;

describe("bounded grid route search", () => {
  it("takes a deterministic detour when the direct step is blocked", () => {
    const allowed = new Set(["0,0>0,-1", "0,-1>1,-1", "1,-1>1,0"]);
    const result = findGridRoute({
      maxSteps: 10,
      shouldContinue: alwaysContinue,
      canStep: (from, to) => allowed.has(`${from}>${to}`),
      reachesTarget: (_from, to) => to[0] === 1 && to[1] === 0,
    });

    expect(result).toEqual({
      status: "found",
      directions: ["up", "right", "down"],
    });
  });

  it("checks legal swept edges into visited cells for thin targets", () => {
    const result = findGridRoute({
      maxSteps: 5,
      shouldContinue: alwaysContinue,
      canStep: (from, to) =>
        (from[0] === 0 && from[1] === 0 && to[0] === 1 && to[1] === 0) ||
        (from[0] === 1 && from[1] === 0 && to[0] === 0 && to[1] === 0),
      reachesTarget: (from, to) =>
        from[0] === 1 && from[1] === 0 && to[0] === 0 && to[1] === 0,
    });

    expect(result).toEqual({ status: "found", directions: ["right", "left"] });
  });

  it("uses up, right, down, left as deterministic tie order", () => {
    const result = findGridRoute({
      maxSteps: 4,
      shouldContinue: alwaysContinue,
      canStep: () => true,
      reachesTarget: (_from, to) => to[0] === 1 && to[1] === 1,
    });

    expect(result).toEqual({ status: "found", directions: ["right", "down"] });
  });

  it("reports not-found when a directed reachable component is isolated", () => {
    const result = findGridRoute({
      maxSteps: 10,
      shouldContinue: alwaysContinue,
      canStep: (from, to) =>
        from[0] === 0 && from[1] === 0 && to[0] === 0 && to[1] === -1,
      reachesTarget: () => false,
    });

    expect(result).toEqual({ status: "not-found" });
  });

  it("accepts a target touched at the start before searching", () => {
    const contactChecks: Array<[GridSearchCell, GridSearchCell]> = [];
    const result = findGridRoute({
      maxSteps: 0,
      shouldContinue: () => false,
      canStep: () => false,
      reachesTarget: (from, to) => {
        contactChecks.push([from, to]);
        return true;
      },
    });

    expect(result).toEqual({ status: "found", directions: [] });
    expect(contactChecks).toEqual([
      [
        [0, 0],
        [0, 0],
      ],
    ]);
  });

  it("does not treat a visited back-edge as a clipped step frontier", () => {
    const result = findGridRoute({
      maxSteps: 1,
      shouldContinue: alwaysContinue,
      canStep: (from, to) =>
        (from[0] === 0 && from[1] === 0 && to[0] === 1 && to[1] === 0) ||
        (from[0] === 1 && from[1] === 0 && to[0] === 0 && to[1] === 0),
      reachesTarget: () => false,
    });

    expect(result).toEqual({ status: "not-found" });
  });

  it("reports budget when a legal target sweep exceeds maxSteps", () => {
    let sawOverLimitTargetEdge = false;
    const result = findGridRoute({
      maxSteps: 1,
      shouldContinue: alwaysContinue,
      canStep: (_from, to) => to[1] === 0 && to[0] > 0,
      reachesTarget: (from, to) => {
        const reached = from[0] === 1 && from[1] === 0 && to[0] === 2;
        if (reached) sawOverLimitTargetEdge = true;
        return reached;
      },
    });

    expect(result).toEqual({ status: "budget" });
    expect(sawOverLimitTargetEdge).toBe(true);
  });

  it("returns budget when continuation is cancelled during a search", () => {
    let checks = 0;
    const result = findGridRoute({
      maxSteps: 20,
      shouldContinue: () => {
        checks += 1;
        return checks < 4;
      },
      canStep: () => true,
      reachesTarget: () => false,
    });

    expect(result).toEqual({ status: "budget" });
  });

  it("reports budget when the coordinate bound clips a corridor", () => {
    let outsideChecks = 0;
    const result = findGridRoute({
      maxSteps: 200,
      shouldContinue: alwaysContinue,
      canStep: (_from, to) => {
        if (Math.abs(to[0]) > 48 || Math.abs(to[1]) > 48) outsideChecks += 1;
        return to[1] === 0 && to[0] > 0;
      },
      reachesTarget: () => false,
    });

    expect(result).toEqual({ status: "budget" });
    expect(outsideChecks).toBe(0);
  });

  it("caps total expanded work", () => {
    const result = findGridRoute({
      maxSteps: 10_000,
      shouldContinue: alwaysContinue,
      canStep: () => true,
      reachesTarget: () => false,
    });

    expect(result).toEqual({ status: "budget" });
  });
});
