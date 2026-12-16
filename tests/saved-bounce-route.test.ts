import { describe, expect, it } from "vitest";
import {
  bounceHandoffReady,
  bounceStageTransition,
  groundSamplesAfter,
  jumpDownEventsAfter,
  observedLoopMode,
  platformFootprintSteeringNeeded,
  predictTwoPointLoopCenter,
  RUNTIME_MAX_FRAME_MS,
  secondsUntilDescendingTo,
  sequentialRouteAnalysis,
  withGameTime,
} from "../scripts/lib/saved-bounce-route.mjs";
import { sourceLandingEvidence } from "../scripts/lib/flagship-platforms-verifier.mjs";

const asset = {
  bounds: {
    min: [-0.445000023, 0, -0.3539196],
    max: [0.4481971, 0.0824999958, 0.369999975],
  },
};
const entity = {
  id: "platform1",
  position: [-1, 0.65, 0],
  scale: [1.5, 1, 1],
  behavior: { type: "bounce" },
};

function matrixAt(x: number, y: number, z: number) {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

function sample(index: number, y: number) {
  return {
    atPerformanceMs: index * 40,
    player: {
      center: [-1, y, 0],
      runtimeCenter: [-1, y, 0],
    },
    platforms: {
      platform1: {
        center: [-1, 0.69125, 0],
        runtimeMatrix: matrixAt(-1, 0.65, 0),
      },
    },
  };
}

describe("saved moving-bounce route evidence", () => {
  it("accepts contact followed by two upward observations across duplicate frames", () => {
    const contactY = 0.65 + asset.bounds.max[1] + 0.42;
    const samples = [
      sample(0, contactY + 0.12),
      sample(1, contactY),
      sample(2, contactY),
      sample(3, contactY + 0.05),
      sample(4, contactY + 0.12),
    ];
    const transition = bounceStageTransition(samples, entity, asset);
    expect(transition?.velocityDirectionReversal).toBe(true);
    expect(transition?.contactIndex).toBe(1);
    expect(transition?.ascentIndex).toBe(4);
  });

  it("accepts a rendered contact that rounds just above the computed height", () => {
    // Saved platform2 frames from the pinned OpenRouter world: the runtime
    // clamps the player to 1.65 + 0.0824999958 + 0.42 = 2.1524999958, while
    // the matrix contact computes 2.1524999957999995, 4e-16 lower.
    const platform2 = { ...entity, id: "platform2", position: [2, 1.65, -1.5] };
    const at = (index: number, y: number) => ({
      atPerformanceMs: index * 30,
      player: {
        center: [1.3833, y, -0.2099],
        runtimeCenter: [1.3833, y, -0.2099],
      },
      platforms: {
        platform2: {
          center: [2.0016, 1.69125, -0.037],
          runtimeMatrix: [
            1.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 1.65, -0.037, 1,
          ],
        },
      },
    });
    const samples = [
      at(0, 2.2432),
      at(1, 2.1524999958),
      at(2, 2.329),
      at(3, 2.3757),
      at(4, 2.5651),
    ];
    const transition = bounceStageTransition(samples, platform2, asset);
    expect(transition?.contact.crossedContactHeight).toBe(true);
    expect(transition?.contactIndex).toBe(1);
    expect(transition?.velocityDirectionReversal).toBe(true);
  });

  it("rejects a continued fall and a flat surface hold", () => {
    const contactY = 0.65 + asset.bounds.max[1] + 0.42;
    const continuedFall = [
      sample(0, contactY + 0.12),
      sample(1, contactY),
      sample(2, contactY - 0.08),
      sample(3, contactY - 0.16),
    ];
    const flatHold = [
      sample(0, contactY + 0.12),
      sample(1, contactY),
      sample(2, contactY),
      sample(3, contactY),
      sample(4, contactY),
    ];
    expect(bounceStageTransition(continuedFall, entity, asset)).toBeNull();
    expect(bounceStageTransition(flatHold, entity, asset)).toBeNull();
  });

  it("keeps ground-reset and post-release jump evidence independent", () => {
    const samples = [
      sample(0, 0.42),
      sample(1, 1.2),
      sample(2, 1.35),
      sample(3, 0.48),
    ];
    expect(groundSamplesAfter(samples, 40)).toHaveLength(1);
    expect(
      jumpDownEventsAfter(
        [
          { key: " ", down: true, atPerformanceMs: 10 },
          { key: " ", down: false, atPerformanceMs: 50 },
          { type: "down", key: " ", atPerformanceMs: 70 },
        ],
        50,
      ),
    ).toHaveLength(1);
    const route = sequentialRouteAnalysis(
      [{ transition: { contactIndex: 2, velocityDirectionReversal: true } }],
      samples,
      {
        firstTakeoffAt: 40,
        expectedStageIds: ["platform1"],
        jumpEvents: [],
      },
    );
    expect(route.noGroundResetObserved).toBe(false);
    expect(route.finiteSampleInterval).toBe(true);
    expect(route.passed).toBe(false);
  });

  it("rejects falling through a contact and rising later elsewhere", () => {
    const contactY = 0.65 + asset.bounds.max[1] + 0.42;
    const samples = [
      sample(0, contactY + 0.12),
      sample(1, contactY),
      sample(2, contactY - 0.2),
      sample(3, contactY - 0.28),
      sample(4, contactY - 0.16),
      sample(5, contactY - 0.08),
    ];
    expect(bounceStageTransition(samples, entity, asset)).toBeNull();
  });

  it("requires all three named stages and release before each contact", () => {
    const stage = (id: string, contactAtPerformanceMs: number) => ({
      id,
      jumpInputReleasedAt: contactAtPerformanceMs + 1,
      transition: {
        contactIndex: contactAtPerformanceMs / 40,
        contactAtPerformanceMs,
        velocityDirectionReversal: true,
      },
    });
    const route = sequentialRouteAnalysis(
      [stage("platform1", 100), stage("platform2", 200)],
      [],
      { firstTakeoffAt: 0 },
    );
    expect(route.exactStageSet).toBe(false);
    expect(route.releaseBeforeContact).toBe(false);
    expect(route.passed).toBe(false);

    const emptyRoute = sequentialRouteAnalysis([], [], {
      expectedStageIds: [],
    });
    expect(emptyRoute.exactStageSet).toBe(false);
    expect(emptyRoute.finiteSampleInterval).toBe(false);
    expect(emptyRoute.passed).toBe(false);
  });

  it("bounds the no-ground interval at the final bounce ascent", () => {
    const route = sequentialRouteAnalysis(
      [
        {
          id: "platform1",
          jumpInputReleasedAt: 0,
          transition: {
            contactIndex: 1,
            contactAtPerformanceMs: 40,
            ascentAtPerformanceMs: 80,
            velocityDirectionReversal: true,
          },
        },
      ],
      [sample(0, 1.1), sample(1, 1.4), sample(2, 1.7), sample(3, 0.42)],
      {
        firstTakeoffAt: 0,
        groundObservationEndAt: 80,
        expectedStageIds: ["platform1"],
        jumpEvents: [],
      },
    );
    expect(route.noGroundResetObserved).toBe(true);
    expect(route.groundContactSamples).toHaveLength(0);
    expect(route.passed).toBe(true);
    expect(route.limitation).toContain("final bounce ascent");
    expect(route.groundObservationBoundCoversFinalAscent).toBe(true);
  });

  it.each([40, NaN, -Infinity])(
    "rejects invalid or premature no-ground bound %s",
    (groundObservationEndAt) => {
      const route = sequentialRouteAnalysis(
        [
          {
            id: "platform1",
            jumpInputReleasedAt: 0,
            transition: {
              contactIndex: 1,
              contactAtPerformanceMs: 40,
              ascentAtPerformanceMs: 80,
              velocityDirectionReversal: true,
            },
          },
        ],
        [sample(0, 1.1), sample(1, 1.4), sample(2, 1.7), sample(3, 0.42)],
        {
          firstTakeoffAt: 0,
          groundObservationEndAt,
          expectedStageIds: ["platform1"],
          jumpEvents: [],
        },
      );
      expect(route.noGroundResetObserved).toBe(true);
      expect(route.groundObservationBoundCoversFinalAscent).toBe(false);
      expect(route.passed).toBe(false);
    },
  );

  it.each([-0.686, 0.686])(
    "keeps steering when the player is just outside the strict footprint (%s)",
    (playerX) => {
      expect(
        platformFootprintSteeringNeeded({
          playerCenter: [playerX, 1, 0],
          target: [0, 1, 0],
          halfX: 0.67,
          halfZ: 0.4,
          margin: 0.01,
        }),
      ).toBe(true);
      expect(
        platformFootprintSteeringNeeded({
          playerCenter: [Math.sign(playerX) * 0.665, 1, 0],
          target: [0, 1, 0],
          halfX: 0.67,
          halfZ: 0.4,
          margin: 0.01,
        }),
      ).toBe(true);
      expect(
        platformFootprintSteeringNeeded({
          playerCenter: [Math.sign(playerX) * 0.65, 1, 0],
          target: [0, 1, 0],
          halfX: 0.67,
          halfZ: 0.4,
          margin: 0.01,
        }),
      ).toBe(false);
    },
  );

  it("accepts a landing whose last fall step the runtime clamped short", () => {
    // Recorded platform1 frames (cde248b3 on a loaded host): the frame before
    // contact ended 0.58 mm above the surface, so the contact frame drops less
    // than the descent threshold; the fall shows on the step before it.
    const contactY = 0.65 + asset.bounds.max[1] + 0.42;
    const samples = [
      sample(0, 1.5657598458737437),
      sample(1, 1.4130018458767306),
      sample(2, 1.1530818458838832),
      sample(3, 1.1524999958),
      sample(4, 1.4116999958),
      sample(5, 1.6468999958),
    ];
    const transition = bounceStageTransition(samples, entity, asset);
    expect(transition?.contactIndex).toBe(3);
    expect(transition?.contact.descending).toBe(true);
    expect(transition?.contact.descentObservedFrom).toBe("earlier-frame");
    expect(transition?.velocityDirectionReversal).toBe(true);
    // Without the earlier frame, the contact frame alone is no descent.
    expect(
      sourceLandingEvidence(samples[2], samples[3], entity, asset).descending,
    ).toBe(false);
    // A player hovering just above the surface was not falling into it.
    const hover = [
      sample(0, contactY + 0.003),
      sample(1, contactY + 0.003),
      sample(2, contactY),
      sample(3, contactY + 0.26),
      sample(4, contactY + 0.49),
    ];
    expect(bounceStageTransition(hover, entity, asset)).toBeNull();
  });

  it("times frames in the gameplay time the runtime simulates", () => {
    // The runtime steps at most 40 ms per rendered frame.
    const frames = [0, 16, 150, 170, 400].map((at) => ({
      atPerformanceMs: 1000 + at,
    }));
    expect(withGameTime(frames).map((frame) => frame.gameMs)).toEqual([
      0, 16, 56, 76, 116,
    ]);
    // A later drain continues from the last timed frame.
    const [first, second] = withGameTime(frames.slice(0, 2));
    expect(
      withGameTime(frames.slice(2), second).map((frame) => frame.gameMs),
    ).toEqual([56, 76, 116]);
    expect(first.gameMs).toBe(0);
    expect(RUNTIME_MAX_FRAME_MS).toBe(40);
  });

  it("times a fall back through a platform top", () => {
    // Launch from a 2.1525 contact at the bounce speed: back down after
    // 2 * 7.08 / 15 s, and through a top one metre higher after 0.771 s.
    expect(secondsUntilDescendingTo(2.1525, 7.08, 2.1525)).toBeCloseTo(
      0.944,
      3,
    );
    expect(secondsUntilDescendingTo(2.1525, 7.08, 3.1525)).toBeCloseTo(
      0.771,
      3,
    );
    // Standing on the ground never reaches a platform above it.
    expect(secondsUntilDescendingTo(0.42, 0, 1.1525)).toBeNull();
    expect(secondsUntilDescendingTo(1.5, -4, 1.1525)).toBeCloseTo(0.08, 2);
  });

  it("recognizes how a looping path returns to its start", () => {
    expect(observedLoopMode([0.2, 0.4, 0.4, 0.9, 0.05, 0.2])).toBe("wrap");
    expect(observedLoopMode([0.7, 0.9, 0.98, 0.98, 0.9, 0.7])).toBe("pingpong");
    expect(observedLoopMode([0.1, 0.2, 0.2, 0.3])).toBeNull();
  });

  it("predicts a two-point loop through its end in either runtime", () => {
    const path = { start: [2, 1.7, -1.5], end: [2, 1.7, 0.5] };
    // 2 m in 4.5 s, 0.2 m before the end, 0.9 s ahead: 0.2 m past the end.
    const moving = {
      ...path,
      center: [2, 1.7, 0.3],
      velocity: [0, 0, 2 / 4.5],
    };
    const wrap = predictTwoPointLoopCenter({
      ...moving,
      mode: "wrap",
      seconds: 0.9,
    });
    const pingpong = predictTwoPointLoopCenter({
      ...moving,
      mode: "pingpong",
      seconds: 0.9,
    });
    const unknown = predictTwoPointLoopCenter({
      ...moving,
      mode: null,
      seconds: 0.9,
    });
    expect(wrap[2]).toBeCloseTo(-1.3, 6);
    expect(pingpong[2]).toBeCloseTo(0.3, 6);
    expect(unknown[2]).toBeCloseTo(0.5, 6);
    expect(wrap[0]).toBe(2);
  });

  it("hands off only when the moving target is within air reach", () => {
    const common = {
      launchContactY: 2.1525,
      targetContactY: 3.1525,
      secondsSinceLaunch: 0.05,
      halfX: 0.67,
      halfZ: 0.36,
    };
    const near = bounceHandoffReady({
      ...common,
      playerCenter: [2.37, 2.3, -1.2],
      predictTargetCenter: () => [4.1, 2.7, -3],
    });
    expect(near.ready).toBe(true);
    expect(near.remaining).toBeCloseTo(0.721, 3);
    const far = bounceHandoffReady({
      ...common,
      playerCenter: [2, 2.3, 0.3],
      predictTargetCenter: () => [5.4, 2.7, -3],
    });
    expect(far.ready).toBe(false);
    expect(far.reason).toBe("out-of-reach");
    expect(
      bounceHandoffReady({
        ...common,
        secondsSinceLaunch: 0.7,
        playerCenter: [2.37, 2.3, -1.2],
        predictTargetCenter: () => [4.1, 2.7, -3],
      }).reason,
    ).toBe("late");
  });
});
