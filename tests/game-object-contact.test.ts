import { describe, expect, it } from "vitest";
import {
  objectContactTransitions,
  type ObjectContactBounds,
} from "../src/lib/game-object-contact";

function box(
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): ObjectContactBounds {
  return { min, max };
}

function pair(
  first: ObjectContactBounds,
  second: ObjectContactBounds,
): readonly [ObjectContactBounds, ObjectContactBounds] {
  return [first, second];
}

const unitBox = box([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);

describe("objectContactTransitions", () => {
  it("enters on an initial overlap, including touching bounds", () => {
    const touching = pair(box([0, 0, 0], [1, 1, 1]), box([1, 0, 0], [2, 1, 1]));

    expect(objectContactTransitions(undefined, touching, true)).toEqual([
      "enter",
    ]);
  });

  it("emits nothing while the pair remains overlapped", () => {
    const previous = pair(unitBox, box([0.25, 0, 0], [1.25, 1, 1]));
    const current = pair(unitBox, box([0.3, 0, 0], [1.3, 1, 1]));

    expect(objectContactTransitions(previous, current, true)).toEqual([]);
  });

  it("exits once when an overlapping pair separates", () => {
    const previous = pair(unitBox, box([0.25, 0, 0], [1.25, 1, 1]));
    const current = pair(unitBox, box([2, 0, 0], [3, 1, 1]));

    expect(objectContactTransitions(previous, current, true)).toEqual(["exit"]);
    expect(
      objectContactTransitions(
        current,
        pair(unitBox, box([3, 0, 0], [4, 1, 1])),
        true,
      ),
    ).toEqual([]);
  });

  it("detects a fast thin pass-through between separated samples", () => {
    const thinTarget = box([-0.025, -0.5, -0.5], [0.025, 0.5, 0.5]);
    const previous = pair(
      thinTarget,
      box([-10.1, -0.1, -0.1], [-9.9, 0.1, 0.1]),
    );
    const current = pair(thinTarget, box([9.9, -0.1, -0.1], [10.1, 0.1, 0.1]));

    expect(objectContactTransitions(previous, current, true)).toEqual([
      "enter",
      "exit",
    ]);
    expect(objectContactTransitions(previous, current, false)).toEqual([]);
  });

  it("sweeps both moving objects in relative space", () => {
    const previous = pair(
      box([0, -0.5, -0.5], [1, 0.5, 0.5]),
      box([5, -0.5, -0.5], [6, 0.5, 0.5]),
    );
    const current = pair(
      box([9, -0.5, -0.5], [10, 0.5, 0.5]),
      box([-5, -0.5, -0.5], [-4, 0.5, 0.5]),
    );

    expect(objectContactTransitions(previous, current, true)).toEqual([
      "enter",
      "exit",
    ]);
  });

  it("does not combine overlap intervals from different axes", () => {
    const target = box([-0.1, -0.1, -0.1], [0.1, 0.1, 0.1]);
    const previous = pair(target, box([-1.1, 3.9, -0.1], [-0.9, 4.1, 0.1]));
    const current = pair(target, box([3.9, -1.1, -0.1], [4.1, -0.9, 0.1]));

    expect(objectContactTransitions(previous, current, true)).toEqual([]);
  });

  it("does not report a sweep across a persistent height gap", () => {
    const floorTarget = box([-1, 0, -1], [1, 1, 1]);
    const previous = pair(floorTarget, box([-0.5, 2, -0.5], [0.5, 3, 0.5]));
    const current = pair(floorTarget, box([0.5, 2, -0.5], [1.5, 3, 0.5]));

    expect(objectContactTransitions(previous, current, true)).toEqual([]);
  });

  it("uses endpoint transitions only for teleports", () => {
    const previous = pair(
      box([-0.025, -0.5, -0.5], [0.025, 0.5, 0.5]),
      box([-10.1, -0.1, -0.1], [-9.9, 0.1, 0.1]),
    );
    const current = pair(
      box([-0.025, -0.5, -0.5], [0.025, 0.5, 0.5]),
      box([9.9, -0.1, -0.1], [10.1, 0.1, 0.1]),
    );

    expect(objectContactTransitions(previous, current, false)).toEqual([]);

    const teleportedIntoContact = pair(
      current[0],
      box([0, -0.1, -0.1], [0.2, 0.1, 0.1]),
    );
    expect(
      objectContactTransitions(previous, teleportedIntoContact, false),
    ).toEqual(["enter"]);
  });

  it("disarms on missing current bounds without emitting an exit", () => {
    const previous = pair(unitBox, box([0.25, 0, 0], [1.25, 1, 1]));

    expect(objectContactTransitions(previous, undefined, true)).toEqual([]);
  });

  it("fails closed for invalid current or previous extents", () => {
    const overlapping = pair(unitBox, box([0, 0, 0], [1, 1, 1]));
    const invalid = box([2, 0, 0], [1, 1, 1]);
    const nonFinite = box([0, 0, 0], [Number.POSITIVE_INFINITY, 1, 1]);

    expect(
      objectContactTransitions(overlapping, pair(unitBox, invalid), true),
    ).toEqual([]);
    expect(
      objectContactTransitions(
        pair(unitBox, nonFinite),
        pair(unitBox, box([10, 0, 0], [11, 1, 1])),
        true,
      ),
    ).toEqual([]);
    expect(
      objectContactTransitions(undefined, pair(unitBox, nonFinite), true),
    ).toEqual([]);
  });
});
