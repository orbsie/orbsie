// Read-only acceptance calculations for the saved moving-bounce route.
// Gameplay contact stays bound to the source catalog proxy and the runtime
// Formation matrix. This module contains no renderer, store, or input code.
import {
  GRAVITY,
  JUMP_SPEED,
  PLAYER_MOVE_SPEED,
  sourceLandingEvidence,
} from "./flagship-platforms-verifier.mjs";

export const BOUNCE_ASCENT_DELTA = 0.015;
export const BOUNCE_ASCENT_RISE = 0.08;
export const BOUNCE_CONTACT_SETTLE_DELTA = 0.012;
export const BOUNCE_CONTACT_MAX_DEPTH = 0.18;
export const GROUND_CENTER_Y = 0.5;
export const PLATFORM_INTERCEPT_MARGIN = 0.01;
// src/lib/gameplay.ts launches a bounce at JUMP_SPEED * 1.18.
export const BOUNCE_LAUNCH_SPEED = JUMP_SPEED * 1.18;
// Keyboard steering has eight directions and acts a sample late, so a
// handoff counts on only part of the ideal straight-line air reach.
export const HANDOFF_REACH_EFFICIENCY = 0.85;
export const HANDOFF_FOOTPRINT_INSET = 0.18;
export const HANDOFF_MIN_REMAINING_SECONDS = 0.2;
// src/components/world.tsx steps gameplay by Math.min(delta, 0.04) for each
// rendered frame (src/lib/gameplay.ts clamps the same), so below 25 fps the
// game runs slower than the wall clock.
export const RUNTIME_MAX_FRAME_MS = 40;

/**
 * Give each rendered frame `gameMs`: the gameplay time the runtime has
 * simulated since the first frame. `frames` are consecutive and follow
 * `previous`, the last frame already timed (if any). Wall-clock deltas come
 * from performance.now(), which is what the runtime's clock reads.
 * @template {{ atPerformanceMs?: number }} T
 * @param {T[]} frames
 * @param {{ gameMs?: number, atPerformanceMs?: number }} [previous]
 * @returns {(T & { gameMs: number })[]}
 */
export function withGameTime(frames, previous) {
  let gameMs = Number.isFinite(previous?.gameMs) ? previous.gameMs : 0;
  let lastAt = previous?.atPerformanceMs;
  return (frames ?? []).map((frame) => {
    const at = frame?.atPerformanceMs;
    if (Number.isFinite(lastAt) && Number.isFinite(at))
      gameMs += Math.min(Math.max(at - lastAt, 0), RUNTIME_MAX_FRAME_MS);
    if (Number.isFinite(at)) lastAt = at;
    return { ...frame, gameMs };
  });
}

/**
 * Seconds until a player at height `y`, moving vertically at `velocityY`,
 * falls back through `targetY`; null when it never gets there.
 */
export function secondsUntilDescendingTo(y, velocityY, targetY) {
  if (![y, velocityY, targetY].every(Number.isFinite)) return null;
  const discriminant = velocityY ** 2 + 2 * GRAVITY * (y - targetY);
  if (discriminant < 0) return null;
  return Math.max(0, (velocityY + Math.sqrt(discriminant)) / GRAVITY);
}

/**
 * How a looping two-point path returns to its start, from rendered path
 * fractions in time order: "wrap" after a jump back (older exported
 * runtimes), "pingpong" after a reversal (current runtime), else null.
 */
export function observedLoopMode(fractions) {
  let previousStep = 0;
  for (let index = 1; index < (fractions?.length ?? 0); index++) {
    const step = fractions[index] - fractions[index - 1];
    if (!Number.isFinite(step)) continue;
    if (Math.abs(step) > 0.5) return "wrap";
    if (step === 0) continue;
    if (previousStep && Math.sign(step) !== Math.sign(previousStep))
      return "pingpong";
    previousStep = step;
  }
  return null;
}

/**
 * Predict a looping two-point path's rendered center `seconds` ahead. The
 * fraction along start→end advances at the observed velocity and then wraps
 * or reflects at the ends; with an unknown mode it stops at the end.
 */
export function predictTwoPointLoopCenter({
  start,
  end,
  center,
  velocity,
  mode,
  seconds,
}) {
  const axis = end.map((value, index) => value - start[index]);
  const lengthSquared = axis.reduce((sum, value) => sum + value * value, 0);
  if (!(lengthSquared > 0) || !(seconds > 0)) return [...center];
  const fraction =
    axis.reduce(
      (sum, value, index) => sum + value * (center[index] - start[index]),
      0,
    ) / lengthSquared;
  const rate =
    axis.reduce((sum, value, index) => sum + value * velocity[index], 0) /
    lengthSquared;
  let next = fraction + rate * seconds;
  if (mode === "wrap") next = ((next % 1) + 1) % 1;
  else if (mode === "pingpong")
    for (let bounce = 0; bounce < 8 && (next > 1 || next < 0); bounce++)
      next = next > 1 ? 2 - next : -next;
  else next = Math.max(0, Math.min(1, next));
  return center.map((value, index) => value + axis[index] * (next - fraction));
}

/**
 * Decide whether a bounce that launched from `launchContactY` can still reach
 * a moving target platform. `predictTargetCenter(seconds)` places the target
 * when the falling player crosses its contact height; the player must be able
 * to walk to the inset footprint around that point in the remaining airtime.
 * Before this holds, the route keeps bouncing on its current platform instead
 * of jumping toward a platform that is out of reach.
 */
export function bounceHandoffReady({
  playerCenter,
  launchContactY,
  targetContactY,
  secondsSinceLaunch,
  predictTargetCenter,
  halfX,
  halfZ,
} = {}) {
  const values = [
    ...(playerCenter ?? []),
    launchContactY,
    targetContactY,
    secondsSinceLaunch,
    halfX,
    halfZ,
  ];
  if (
    playerCenter?.length !== 3 ||
    typeof predictTargetCenter !== "function" ||
    !values.every(Number.isFinite)
  )
    return { ready: false, reason: "incomplete" };
  const rise = targetContactY - launchContactY;
  const discriminant = BOUNCE_LAUNCH_SPEED ** 2 - 2 * GRAVITY * rise;
  if (discriminant < 0) return { ready: false, reason: "too-high" };
  const airtime = (BOUNCE_LAUNCH_SPEED + Math.sqrt(discriminant)) / GRAVITY;
  const remaining = airtime - secondsSinceLaunch;
  if (remaining < HANDOFF_MIN_REMAINING_SECONDS)
    return { ready: false, reason: "late", airtime, remaining };
  const predicted = predictTargetCenter(remaining);
  if (predicted?.length !== 3 || !predicted.every(Number.isFinite))
    return { ready: false, reason: "incomplete", airtime, remaining };
  const clampAxis = (axis, half) => {
    const limit = Math.max(0, half - HANDOFF_FOOTPRINT_INSET);
    const offset = playerCenter[axis] - predicted[axis];
    return predicted[axis] + Math.max(-limit, Math.min(limit, offset));
  };
  const landing = [clampAxis(0, halfX), targetContactY, clampAxis(2, halfZ)];
  const distance = Math.hypot(
    landing[0] - playerCenter[0],
    landing[2] - playerCenter[2],
  );
  const reach = PLAYER_MOVE_SPEED * remaining * HANDOFF_REACH_EFFICIENCY;
  return {
    ready: distance <= reach,
    reason: distance <= reach ? "reachable" : "out-of-reach",
    airtime,
    remaining,
    predictedCenter: predicted,
    landing,
    distance,
    reach,
  };
}

export function runtimePlayerCenter(sample) {
  return sample?.player?.runtimeCenter ?? sample?.player?.center ?? null;
}

function sampleTime(sample) {
  return sample?.atPerformanceMs;
}

function finiteVec3(value) {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((component) => Number.isFinite(component))
  );
}

/**
 * Keep the player inside an inward margin of the strict source footprint.
 * @param {{playerCenter?: number[], target?: number[], halfX?: number, halfZ?: number, margin?: number}} options
 */
export function platformFootprintSteeringNeeded({
  playerCenter,
  target,
  halfX,
  halfZ,
  margin = PLATFORM_INTERCEPT_MARGIN,
} = {}) {
  if (
    !finiteVec3(playerCenter) ||
    !finiteVec3(target) ||
    ![halfX, halfZ, margin].every(Number.isFinite) ||
    halfX < 0 ||
    halfZ < 0 ||
    margin < 0
  )
    return true;
  return (
    Math.abs(playerCenter[0] - target[0]) > Math.max(0, halfX - margin) ||
    Math.abs(playerCenter[2] - target[2]) > Math.max(0, halfZ - margin)
  );
}

/**
 * Find a real source contact followed by a measured bounce launch.
 *
 * A rendered frame may repeat while the browser compositor is catching up.
 * Repeated frames are allowed around the contact minimum, but launch proof
 * requires two later samples at distinct indices with positive Y movement and
 * a minimum total rise. A pass-through fall or a flat frame at the surface
 * therefore cannot satisfy this contract.
 */
export function bounceStageTransition(
  samples,
  entity,
  asset,
  { startAt = -Infinity, candidateStart = 1 } = {},
) {
  if (!Array.isArray(samples) || !entity || !asset) return null;
  for (
    let index = Math.max(1, candidateStart);
    index < samples.length;
    index++
  ) {
    const previous = samples[index - 1];
    const current = samples[index];
    if (sampleTime(current) < startAt) continue;
    const evidence = sourceLandingEvidence(
      previous,
      current,
      entity,
      asset,
      samples[index - 2],
    );
    if (!evidence.accepted) continue;

    let minimumIndex = index;
    let minimumY = runtimePlayerCenter(current)?.[1];
    if (!Number.isFinite(minimumY)) continue;
    const contactY = evidence.source?.contactY;
    if (!Number.isFinite(contactY)) continue;
    // Include a short contact hold in the measured minimum. This handles a
    // repeated rendered frame without treating a later fall as a launch.
    let departedAfterContact = false;
    for (
      let next = index + 1;
      next < Math.min(samples.length, index + 7);
      next++
    ) {
      const previousY = runtimePlayerCenter(samples[next - 1])?.[1];
      const currentY = runtimePlayerCenter(samples[next])?.[1];
      if (!Number.isFinite(previousY) || !Number.isFinite(currentY)) break;
      if (
        currentY < contactY - BOUNCE_CONTACT_MAX_DEPTH ||
        currentY < previousY - BOUNCE_CONTACT_SETTLE_DELTA
      ) {
        departedAfterContact = true;
        break;
      }
      if (Math.abs(currentY - previousY) <= BOUNCE_CONTACT_SETTLE_DELTA) {
        minimumIndex = next;
        minimumY = Math.min(minimumY, currentY);
      } else break;
    }
    if (departedAfterContact) continue;

    let upwardSteps = 0;
    const ascentDeltas = [];
    for (
      let next = minimumIndex + 1;
      next < Math.min(samples.length, minimumIndex + 14);
      next++
    ) {
      const previousSample = samples[next - 1];
      const currentSample = samples[next];
      const previousY = runtimePlayerCenter(previousSample)?.[1];
      const currentY = runtimePlayerCenter(currentSample)?.[1];
      const previousTime = sampleTime(previousSample);
      const currentTime = sampleTime(currentSample);
      if (
        !Number.isFinite(previousY) ||
        !Number.isFinite(currentY) ||
        !Number.isFinite(previousTime) ||
        !Number.isFinite(currentTime) ||
        currentTime <= previousTime
      ) {
        upwardSteps = 0;
        ascentDeltas.length = 0;
        continue;
      }
      const delta = currentY - previousY;
      if (delta >= BOUNCE_ASCENT_DELTA) {
        upwardSteps += 1;
        ascentDeltas.push(delta);
        if (upwardSteps >= 2 && currentY - minimumY >= BOUNCE_ASCENT_RISE)
          return {
            contactIndex: index,
            minimumIndex,
            ascentIndex: next,
            contact: evidence,
            contactAtPerformanceMs: sampleTime(current),
            ascentAtPerformanceMs: currentTime,
            ascentDeltas: ascentDeltas.slice(-2),
            minimumY,
            ascentRise: currentY - minimumY,
            velocityDirectionReversal:
              evidence.descending &&
              ascentDeltas.slice(-2).every((value) => value > 0),
          };
      } else if (delta !== 0) {
        // Preserve ascent across exact duplicate frames, while requiring a
        // fresh two-sample rise after any measured reversal or flat drift.
        upwardSteps = 0;
        ascentDeltas.length = 0;
      }
    }
  }
  return null;
}

export function groundSamplesAfter(
  samples,
  atPerformanceMs,
  threshold = GROUND_CENTER_Y,
) {
  return (samples ?? []).filter((sample) => {
    const at = sampleTime(sample);
    const y = runtimePlayerCenter(sample)?.[1];
    return (
      Number.isFinite(at) &&
      at >= atPerformanceMs &&
      Number.isFinite(y) &&
      y <= threshold
    );
  });
}

export function jumpDownEventsAfter(events, atPerformanceMs) {
  return (events ?? []).filter((event) => {
    const key = String(event?.key ?? "").toLowerCase();
    const isDown = event?.down === true || event?.type === "down";
    return (
      isDown &&
      Number.isFinite(event?.atPerformanceMs) &&
      event.atPerformanceMs >= atPerformanceMs &&
      (key === " " || key === "spacebar" || key === "jump")
    );
  });
}

export function sequentialRouteAnalysis(
  stages,
  samples,
  {
    firstTakeoffAt = -Infinity,
    groundObservationEndAt = Infinity,
    groundThreshold = GROUND_CENTER_Y,
    expectedStageIds = ["platform1", "platform2", "platform3"],
    jumpEvents = [],
  } = {},
) {
  const routeStages = stages ?? [];
  const contacts = routeStages
    .map((stage) => stage?.transition)
    .filter(Boolean);
  const stageIds = routeStages.map((stage) => stage?.id);
  const finalAscentAt = contacts.at(-1)?.ascentAtPerformanceMs;
  const groundObservationBoundCoversFinalAscent =
    Number.isFinite(finalAscentAt) &&
    (groundObservationEndAt === Infinity ||
      (Number.isFinite(groundObservationEndAt) &&
        groundObservationEndAt >= finalAscentAt));
  const ground = groundSamplesAfter(
    samples,
    firstTakeoffAt,
    groundThreshold,
  ).filter((sample) => sampleTime(sample) <= groundObservationEndAt);
  const expectedIds = [...expectedStageIds];
  const finiteSampleTimes = (samples ?? [])
    .map((sample) => sampleTime(sample))
    .filter(Number.isFinite);
  const finiteSampleInterval = finiteSampleTimes.some(
    (time, index) => index > 0 && time > finiteSampleTimes[index - 1],
  );
  const exactStageSet =
    expectedIds.length > 0 &&
    stageIds.length === expectedIds.length &&
    new Set(stageIds).size === expectedIds.length &&
    expectedIds.every((id, index) => stageIds[index] === id);
  const ordered = contacts.every((contact, index) =>
    index === 0 && Number.isFinite(contact.contactAtPerformanceMs)
      ? true
      : Number.isFinite(contact.contactAtPerformanceMs) &&
        contact.contactAtPerformanceMs >
          contacts[index - 1].contactAtPerformanceMs,
  );
  const releaseBeforeContact = routeStages.every(
    (stage) =>
      Number.isFinite(stage?.jumpInputReleasedAt) &&
      Number.isFinite(stage?.transition?.contactAtPerformanceMs) &&
      stage.jumpInputReleasedAt <= stage.transition.contactAtPerformanceMs,
  );
  const postReleaseJumpEvents = jumpDownEventsAfter(jumpEvents, firstTakeoffAt);
  return {
    stageCount: routeStages.length,
    stageIds,
    expectedStageIds: expectedIds,
    exactStageSet,
    finiteSampleInterval,
    contactCount: contacts.length,
    ordered,
    releaseBeforeContact,
    postReleaseJumpEvents,
    transitions: contacts,
    groundContactSamples: ground,
    noGroundResetObserved: ground.length === 0,
    groundObservationBoundCoversFinalAscent,
    limitation: Number.isFinite(groundObservationEndAt)
      ? "Sampled telemetry cannot prove absence of ground contact between rendered frames; the bounded no-ground interval ends at the final bounce ascent."
      : "Sampled telemetry cannot prove absence of ground contact between rendered frames.",
    passed:
      exactStageSet &&
      contacts.length === expectedIds.length &&
      ordered &&
      releaseBeforeContact &&
      postReleaseJumpEvents.length === 0 &&
      finiteSampleInterval &&
      groundObservationBoundCoversFinalAscent &&
      contacts.every((contact) => contact.velocityDirectionReversal) &&
      ground.length === 0,
  };
}
