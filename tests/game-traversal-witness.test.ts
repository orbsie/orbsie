import { expect, it } from "vitest";
import {
  gameVerificationCheckLabel,
  gameVerificationPlanSchema,
  missingGameVerificationCoverage,
} from "../src/lib/game-verification-plan";
import {
  GameTraversalWitness,
  type GameTraversalSample,
} from "../src/lib/game-traversal-witness";

function sample(
  overrides: Partial<GameTraversalSample> = {},
): GameTraversalSample {
  return {
    position: [0, 0, 0],
    rideEligible: false,
    supportEpoch: 0,
    ...overrides,
  };
}

function parseTraversalCheck(waypoints: unknown[]) {
  return gameVerificationPlanSchema.safeParse({
    version: 1,
    cases: [
      {
        id: "route",
        segments: [{ frames: 1, held: [] }],
        checks: [{ type: "traverse", waypoints }],
      },
    ],
  });
}

it("accepts bounded strict traversal waypoint variants", () => {
  const valid = parseTraversalCheck([
    { type: "land", entityId: "platform" },
    { type: "bounce", entityId: "spring" },
    { type: "touch", entityId: "flag" },
    { type: "ride", entityId: "cart", minMeters: 0.05 },
    { type: "ride", entityId: "lift", minMeters: 100 },
  ]);
  expect(valid.success).toBe(true);
  if (!valid.success) throw new Error("Expected a valid traversal check.");

  const check = valid.data.cases[0].checks[0];
  expect(check.type).toBe("traverse");
  expect(gameVerificationCheckLabel(check)).toBe("traversal");
  expect(
    missingGameVerificationCoverage(
      { variables: [], rules: [] },
      valid.data,
      "a traversal game",
    ),
  ).not.toContain("objective");

  expect(parseTraversalCheck([]).success).toBe(false);
  expect(
    parseTraversalCheck(
      Array.from({ length: 9 }, () => ({ type: "touch", entityId: "flag" })),
    ).success,
  ).toBe(false);
  expect(
    parseTraversalCheck([{ type: "ride", entityId: "cart", minMeters: 0.049 }])
      .success,
  ).toBe(false);
  expect(
    parseTraversalCheck([{ type: "ride", entityId: "cart", minMeters: 100.01 }])
      .success,
  ).toBe(false);
  expect(
    parseTraversalCheck([{ type: "touch", entityId: "bad id" }]).success,
  ).toBe(false);
  expect(
    parseTraversalCheck([{ type: "touch", entityId: "flag", extra: true }])
      .success,
  ).toBe(false);
  expect(
    parseTraversalCheck([{ type: "land", entityId: "platform", minMeters: 1 }])
      .success,
  ).toBe(false);
});

it("advances one matching waypoint at a time in strict order", () => {
  const witness = new GameTraversalWitness([
    { type: "land", entityId: "first" },
    { type: "bounce", entityId: "second" },
    { type: "touch", entityId: "third" },
  ]);

  witness.observe(
    sample({ landedOn: "first", bouncedOn: "second", touched: ["third"] }),
  );
  expect(witness.completed).toBe(1);
  witness.observe(sample({ touched: ["third"], bouncedOn: "wrong" }));
  expect(witness.completed).toBe(1);
  witness.observe(sample({ bouncedOn: "second" }));
  expect(witness.completed).toBe(2);
  witness.observe(sample({ touched: ["third"] }));
  expect(witness.passed).toBe(true);

  witness.observe(sample({ landedOn: "first" }));
  expect(witness.completed).toBe(3);
});

it("does not count duplicate observations twice in one sample", () => {
  const witness = new GameTraversalWitness([
    { type: "touch", entityId: "marker" },
    { type: "touch", entityId: "marker" },
  ]);

  witness.observe(sample({ touched: ["marker", "marker"] }));
  expect(witness.completed).toBe(1);
  expect(witness.passed).toBe(false);
  witness.observe(sample({ touched: ["marker"] }));
  expect(witness.passed).toBe(true);
});

it("requires eligible net movement for a ride waypoint", () => {
  const witness = new GameTraversalWitness([
    { type: "ride", entityId: "platform", minMeters: 0.05 },
  ]);

  witness.observe(
    sample({
      position: [0, 0, 0],
      groundedOn: "platform",
      rideEligible: false,
    }),
  );
  witness.observe(
    sample({
      position: [1, 0, 0],
      groundedOn: "platform",
      rideEligible: false,
    }),
  );
  expect(witness.passed).toBe(false);

  witness.observe(
    sample({ position: [2, 0, 0], groundedOn: "platform", rideEligible: true }),
  );
  witness.observe(
    sample({ position: [2, 0, 0], groundedOn: "platform", rideEligible: true }),
  );
  witness.observe(
    sample({
      position: [2.04, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
    }),
  );
  expect(witness.passed).toBe(false);
  witness.observe(
    sample({
      position: [2.051, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
    }),
  );
  expect(witness.passed).toBe(true);
});

it("restarts ride distance across interruptions, support changes, and epochs", () => {
  const witness = new GameTraversalWitness([
    { type: "land", entityId: "start" },
    { type: "ride", entityId: "platform", minMeters: 0.05 },
  ]);

  witness.observe(sample({ landedOn: "start" }));
  witness.observe(
    sample({ position: [0, 0, 0], groundedOn: "platform", rideEligible: true }),
  );
  witness.observe(
    sample({
      position: [0.03, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
    }),
  );
  witness.observe(
    sample({
      position: [0.04, 0, 0],
      groundedOn: "platform",
      rideEligible: false,
    }),
  );
  expect(witness.completed).toBe(1);
  witness.observe(
    sample({
      position: [0.045, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
    }),
  );
  witness.observe(
    sample({
      position: [0.07, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
    }),
  );
  expect(witness.completed).toBe(1);

  witness.observe(
    sample({
      position: [0.09, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
      supportEpoch: 1,
    }),
  );
  witness.observe(
    sample({
      position: [0.12, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
      supportEpoch: 1,
    }),
  );
  expect(witness.completed).toBe(1);
  witness.observe(
    sample({
      position: [0.13, 0, 0],
      groundedOn: "other-platform",
      rideEligible: true,
      supportEpoch: 1,
    }),
  );
  witness.observe(
    sample({
      position: [0.2, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
      supportEpoch: 1,
    }),
  );
  witness.observe(
    sample({
      position: [0.251, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
      supportEpoch: 1,
    }),
  );
  expect(witness.passed).toBe(true);
});

it("reset clears progress and in flight ride distance", () => {
  const witness = new GameTraversalWitness([
    { type: "touch", entityId: "start" },
    { type: "ride", entityId: "platform", minMeters: 0.05 },
  ]);
  witness.observe(sample({ touched: ["start"] }));
  witness.observe(
    sample({ position: [0, 0, 0], groundedOn: "platform", rideEligible: true }),
  );
  witness.reset();
  expect(witness.completed).toBe(0);
  expect(witness.passed).toBe(false);

  witness.observe(
    sample({ position: [1, 0, 0], groundedOn: "platform", rideEligible: true }),
  );
  expect(witness.completed).toBe(0);
  witness.observe(sample({ touched: ["start"] }));
  witness.observe(
    sample({ position: [1, 0, 0], groundedOn: "platform", rideEligible: true }),
  );
  witness.observe(
    sample({
      position: [1.05, 0, 0],
      groundedOn: "platform",
      rideEligible: true,
    }),
  );
  expect(witness.passed).toBe(true);
});
