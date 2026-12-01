export type ObjectContactBounds = {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
};

export type ObjectContactPhase = "enter" | "exit";

type ObjectContactPair = readonly [ObjectContactBounds, ObjectContactBounds];

function isValidBounds(value: unknown): value is ObjectContactBounds {
  if (typeof value !== "object" || value === null) return false;
  const bounds = value as Partial<ObjectContactBounds>;
  if (!Array.isArray(bounds.min) || !Array.isArray(bounds.max)) return false;
  if (bounds.min.length !== 3 || bounds.max.length !== 3) return false;

  for (let axis = 0; axis < 3; axis += 1) {
    const min = bounds.min[axis];
    const max = bounds.max[axis];
    if (
      typeof min !== "number" ||
      typeof max !== "number" ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      min > max
    ) {
      return false;
    }
  }

  return true;
}

function isValidPair(value: unknown): value is ObjectContactPair {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    isValidBounds(value[0]) &&
    isValidBounds(value[1])
  );
}

function overlaps(a: ObjectContactPair): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    if (a[0].max[axis] < a[1].min[axis] || a[1].max[axis] < a[0].min[axis]) {
      return false;
    }
  }
  return true;
}

function crossingFraction(from: number, to: number): number {
  const fromMagnitude = Math.abs(from);
  const toMagnitude = Math.abs(to);
  if (fromMagnitude >= toMagnitude) {
    return 1 / (1 + toMagnitude / fromMagnitude);
  }
  const ratio = fromMagnitude / toMagnitude;
  return ratio / (1 + ratio);
}

function sweptOverlap(
  previous: ObjectContactPair,
  current: ObjectContactPair,
): boolean {
  let firstContact = 0;
  let lastContact = 1;

  for (let axis = 0; axis < 3; axis += 1) {
    // Each inequality describes one side of the interval overlap on this axis.
    // Bounds move linearly between the two ready samples, so both gaps are
    // linear too and their nonnegative time ranges can be intersected.
    const gaps = [
      [
        previous[0].max[axis] - previous[1].min[axis],
        current[0].max[axis] - current[1].min[axis],
      ],
      [
        previous[1].max[axis] - previous[0].min[axis],
        current[1].max[axis] - current[0].min[axis],
      ],
    ] as const;

    for (const [from, to] of gaps) {
      // Extreme but finite coordinates can overflow during subtraction. Such
      // a sweep is inconclusive and therefore cannot create a contact event.
      if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
      if (from < 0 && to < 0) return false;

      if (from < 0) {
        firstContact = Math.max(firstContact, crossingFraction(from, to));
      } else if (to < 0) {
        lastContact = Math.min(lastContact, crossingFraction(from, to));
      }

      if (firstContact > lastContact) return false;
    }
  }

  return firstContact <= lastContact;
}

/**
 * Reports contact phase changes for two authored object bounds across samples.
 * Missing or invalid samples disarm the pair without emitting an exit.
 */
export function objectContactTransitions(
  previous: readonly [ObjectContactBounds, ObjectContactBounds] | undefined,
  current: readonly [ObjectContactBounds, ObjectContactBounds] | undefined,
  continuous: boolean,
): readonly ObjectContactPhase[] {
  if (!isValidPair(current)) return [];

  const currentOverlaps = overlaps(current);
  if (!isValidPair(previous)) return currentOverlaps ? ["enter"] : [];

  const previousOverlaps = overlaps(previous);
  if (previousOverlaps) return currentOverlaps ? [] : ["exit"];
  if (currentOverlaps) return ["enter"];
  if (continuous && sweptOverlap(previous, current)) return ["enter", "exit"];
  return [];
}
