// Read-only source-contact calculations for the flagship platform verifier.
// These mirror src/lib/gameplay.ts platformTop/isInsidePlatform for catalog
// assets without importing renderer, store, or gameplay state.
import { Matrix4, Vector3 } from "three";

export const PLAYER_HALF_HEIGHT = 0.42;
export const LANDING_CROSSING_TOLERANCE = 0.08;
// A rendered frame lower than the one before by more than this is falling.
export const LANDING_DESCENT_DELTA = 0.005;
// The runtime clamps a successful landing to this source contact height. A
// sampled frame materially below it is a late pass-through, not proof of a
// landing, even when the crossing tolerance was satisfied previously. The
// runtime clamps to this value without an additional gameplay tolerance.
export const LANDING_CONTACT_HEIGHT_TOLERANCE = 1e-5;
// Keep these in sync with src/lib/gameplay.ts. They are used only to decide
// whether a moving-platform handoff is currently feasible for this verifier.
export const PLAYER_MOVE_SPEED = 4;
export const JUMP_SPEED = 6;
export const GRAVITY = 15;
export const CONTACT_HORIZONTAL_TOLERANCE = 0.22;

export const DEFAULT_JUMP_REACH_MARGIN = 0.2;
export const DEFAULT_DIMENSION_RELATIVE_TOLERANCE = 0.08;
export const DEFAULT_DIMENSION_ABSOLUTE_TOLERANCE = 0.015;
const MATRIX_EPSILON = 1e-9;

export function selectCatalogManifest(snapshotManifest, repositoryManifest) {
  const manifest = snapshotManifest ?? repositoryManifest;
  if (!Array.isArray(manifest?.assets))
    throw new Error("Catalog manifest must contain an assets array.");
  return {
    manifest,
    source: snapshotManifest
      ? "saved ZIP assets/catalog/manifest.json"
      : "repository assets/catalog/manifest.json fallback",
  };
}

export function touchControlLabel(key) {
  return { w: "Forward", a: "Left", s: "Back", d: "Right", " ": "Jump" }[key];
}

export function touchLaunchKeys(directionKeys) {
  return [" ", ...directionKeys.filter((key) => key !== " ")];
}

export function movingTargetMotionBound(entity, flightTime) {
  const behavior = entity?.behavior;
  if (
    behavior?.type !== "move" ||
    !Number.isFinite(flightTime) ||
    flightTime < 0
  )
    return 0;
  const amplitude = Math.abs(behavior.amplitude ?? 0.5);
  const speed = Math.abs(behavior.speed ?? 1);
  // Bound a sinusoid over the flight by both its full excursion and its
  // maximum local speed. This is conservative and avoids assuming a phase.
  return Math.min(amplitude * 2, amplitude * speed * flightTime);
}

export function transformedAssetDimensions(entity, asset) {
  if (!entity?.scale || !asset?.bounds?.min || !asset?.bounds?.max) return null;
  return [0, 1, 2].map(
    (axis) =>
      Math.abs(asset.bounds.max[axis] - asset.bounds.min[axis]) *
      Math.abs(entity.scale[axis]),
  );
}

export function renderedDimensionsMatchSource(
  renderedPlatform,
  entity,
  asset,
  {
    relativeTolerance = DEFAULT_DIMENSION_RELATIVE_TOLERANCE,
    absoluteTolerance = DEFAULT_DIMENSION_ABSOLUTE_TOLERANCE,
  } = {},
) {
  const expected = transformedAssetDimensions(entity, asset);
  const actual = renderedPlatform?.size;
  if (
    !expected ||
    !actual ||
    expected.length !== 3 ||
    actual.length !== 3 ||
    !expected.every(Number.isFinite) ||
    !actual.every(Number.isFinite)
  )
    return false;
  return expected.every(
    (value, axis) =>
      Math.abs(actual[axis] - value) <=
      Math.max(absoluteTolerance, value * relativeTolerance),
  );
}

export function jumpReachModel({
  margin = DEFAULT_JUMP_REACH_MARGIN,
  targetMotionMargin = 0,
} = {}) {
  const flightTime = (2 * JUMP_SPEED) / GRAVITY;
  return {
    moveSpeed: PLAYER_MOVE_SPEED,
    jumpSpeed: JUMP_SPEED,
    gravity: GRAVITY,
    flightTime,
    margin,
    targetMotionMargin,
    // Reserve base margin for driver sampling; target motion is passed as a
    // separate bound and the target footprint/contact tolerance are handled by
    // horizontalGapToPlatform.
    maxTravel: Math.max(
      0,
      PLAYER_MOVE_SPEED * flightTime - margin - targetMotionMargin,
    ),
  };
}

export function horizontalGapToPlatform(
  playerCenter,
  renderedPlatform,
  entity,
  asset,
  { margin = DEFAULT_JUMP_REACH_MARGIN, targetMotionMargin = 0 } = {},
) {
  const source = sourcePlatformContact(
    entity,
    renderedPlatform,
    asset,
    playerCenter,
  );
  if (!source || !playerCenter) return null;
  const reach = jumpReachModel({ margin, targetMotionMargin });
  const expandedHalfX = source.halfX + CONTACT_HORIZONTAL_TOLERANCE;
  const expandedHalfZ = source.halfZ + CONTACT_HORIZONTAL_TOLERANCE;
  const dx = Math.max(
    Math.abs(playerCenter[0] - source.center[0]) - expandedHalfX,
    0,
  );
  const dz = Math.max(
    Math.abs(playerCenter[2] - source.center[2]) - expandedHalfZ,
    0,
  );
  const gap = Math.hypot(dx, dz);
  return {
    gap,
    reachable: gap <= reach.maxTravel,
    maxTravel: reach.maxTravel,
    margin: reach.margin,
    flightTime: reach.flightTime,
    source,
  };
}

function scaledBounds(entity, asset) {
  const low = asset.bounds.min.map((value, axis) =>
    Math.min(
      value * entity.scale[axis],
      asset.bounds.max[axis] * entity.scale[axis],
    ),
  );
  const high = asset.bounds.max.map((value, axis) =>
    Math.max(
      value * entity.scale[axis],
      asset.bounds.min[axis] * entity.scale[axis],
    ),
  );
  return { low, high };
}

function affineMatrix(value) {
  if (
    !Array.isArray(value) ||
    value.length !== 16 ||
    !value.every(Number.isFinite) ||
    value[3] !== 0 ||
    value[7] !== 0 ||
    value[11] !== 0 ||
    value[15] !== 1
  )
    return null;
  const matrix = new Matrix4().fromArray(value);
  return Number.isFinite(matrix.determinant()) && matrix.determinant() !== 0
    ? matrix
    : null;
}

function transformedBounds(matrix, bounds) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const x of [bounds.min[0], bounds.max[0]])
    for (const y of [bounds.min[1], bounds.max[1]])
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const point = new Vector3(x, y, z).applyMatrix4(matrix);
        for (const axis of [0, 1, 2]) {
          min[axis] = Math.min(min[axis], point.getComponent(axis));
          max[axis] = Math.max(max[axis], point.getComponent(axis));
        }
      }
  return { min, max };
}

// Keep the ray/box calculation aligned with src/lib/scene-support.ts. The
// browser exposes the Formation group's local runtime matrix. This is the
// same matrix gameplay passes to platformTop; matrixWorld can additionally
// include the visual island wrapper used during scene presentation.
function supportSurfaceHeight(matrix, bounds, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return undefined;
  const inverse = matrix.clone().invert();
  const origin = new Vector3(x, 0, z).applyMatrix4(inverse);
  const direction = new Vector3(
    inverse.elements[4],
    inverse.elements[5],
    inverse.elements[6],
  );
  let enter = -Infinity;
  let leave = Infinity;
  for (const axis of [0, 1, 2]) {
    const start = origin.getComponent(axis);
    const delta = direction.getComponent(axis);
    if (delta === 0) {
      if (
        start < bounds.min[axis] - MATRIX_EPSILON ||
        start > bounds.max[axis] + MATRIX_EPSILON
      )
        return undefined;
      continue;
    }
    const a = (bounds.min[axis] - start) / delta;
    const b = (bounds.max[axis] - start) / delta;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave + MATRIX_EPSILON) return undefined;
  }
  return Number.isFinite(leave) ? leave : undefined;
}

/**
 * Reconstruct the source collision proxy from the same source catalog bounds
 * and runtime pose used by gameplay. The Formation group's local runtime
 * matrix is authoritative when present: set_position actions and scene
 * hierarchy transforms can change the effective pose after the authored entity
 * snapshot was captured. The authored transform remains a compatibility
 * fallback for old retained samples that predate runtime matrix telemetry.
 */
export function sourcePlatformContact(
  entity,
  renderedPlatform,
  asset,
  playerCenter,
) {
  if (!entity?.position || !entity?.scale || !renderedPlatform?.center)
    return null;
  const matrixValue = renderedPlatform.runtimeMatrix;
  if (matrixValue !== undefined) {
    const matrix = affineMatrix(matrixValue);
    if (!matrix) return null;
    const bounds = transformedBounds(matrix, asset.bounds);
    const center = bounds.min.map(
      (value, axis) => (value + bounds.max[axis]) / 2,
    );
    const query = playerCenter ?? [center[0], 0, center[2]];
    const surfaceY = supportSurfaceHeight(
      matrix,
      asset.bounds,
      query[0],
      query[2],
    );
    return {
      bounds,
      center,
      contactY:
        surfaceY === undefined ? -Infinity : surfaceY + PLAYER_HALF_HEIGHT,
      halfX: (bounds.max[0] - bounds.min[0]) / 2,
      halfZ: (bounds.max[2] - bounds.min[2]) / 2,
      playerHalfHeight: PLAYER_HALF_HEIGHT,
      catalogBounds: asset.bounds,
      entityPosition: entity.position,
      entityScale: entity.scale,
      runtimeMatrix: matrix.toArray(),
      runtimeSurfaceY: surfaceY,
      contactModel: "runtime-matrix-support-surface",
    };
  }
  const { low, high } = scaledBounds(entity, asset);
  const localCenter = low.map((value, axis) => (value + high[axis]) / 2);
  const origin = [
    renderedPlatform.center[0] - localCenter[0],
    entity.position[1],
    renderedPlatform.center[2] - localCenter[2],
  ];
  const bounds = {
    min: low.map((value, axis) => origin[axis] + value),
    max: high.map((value, axis) => origin[axis] + value),
  };
  return {
    bounds,
    center: bounds.min.map((value, axis) => (value + bounds.max[axis]) / 2),
    contactY: origin[1] + high[1] + PLAYER_HALF_HEIGHT,
    halfX: (high[0] - low[0]) / 2,
    halfZ: (high[2] - low[2]) / 2,
    playerHalfHeight: PLAYER_HALF_HEIGHT,
    catalogBounds: asset.bounds,
    entityPosition: entity.position,
    entityScale: entity.scale,
    contactModel: "authored-entity-transform-fallback",
  };
}

/**
 * Match the gameplay landing gate: descending, crossing the source contact
 * height, and the player center inside the source X/Z footprint. New samples
 * provide runtimeCenter from the Player group's local frame so the query and
 * contact matrix stay in the same coordinates; center is a legacy fallback.
 *
 * With `earlierSample`, the rendered frame before `previousSample`, a fall
 * also counts when it shows on that earlier step: the runtime clamps a
 * landing to the contact height, so when the previous frame happened to end
 * just above the surface, the contact frame's own drop is cut to less than
 * the descent threshold although the player was falling at full speed.
 */
export function sourceLandingEvidence(
  previousSample,
  currentSample,
  entity,
  asset,
  earlierSample,
) {
  const player = currentSample?.player;
  const previousPlayer = previousSample?.player;
  const renderedPlatform = currentSample?.platforms?.[entity.id];
  const playerCenter = player?.runtimeCenter ?? player?.center;
  const previousPlayerCenter =
    previousPlayer?.runtimeCenter ?? previousPlayer?.center;
  const earlierY = (earlierSample?.player?.runtimeCenter ??
    earlierSample?.player?.center)?.[1];
  const source = sourcePlatformContact(
    entity,
    renderedPlatform,
    asset,
    playerCenter,
  );
  if (!playerCenter || !previousPlayerCenter || !source)
    return {
      accepted: false,
      descending: false,
      descentObservedFrom: null,
      sourceOverlap: false,
      crossedContactHeight: false,
      atContactHeight: false,
      source: null,
    };
  const currentY = playerCenter[1];
  const previousY = previousPlayerCenter[1];
  const descendingIntoContact = currentY < previousY - LANDING_DESCENT_DELTA;
  const descendingBeforeClamp =
    !descendingIntoContact &&
    Number.isFinite(earlierY) &&
    currentY < previousY &&
    previousY < earlierY - LANDING_DESCENT_DELTA;
  const descending = descendingIntoContact || descendingBeforeClamp;
  // The runtime clamps to its own sum of the same terms, which can round a
  // hair above this matrix-derived height; allow the contact tolerance.
  const crossedContactHeight =
    previousY >= source.contactY - LANDING_CROSSING_TOLERANCE &&
    currentY <= source.contactY + LANDING_CONTACT_HEIGHT_TOLERANCE;
  const atContactHeight =
    Math.abs(currentY - source.contactY) <= LANDING_CONTACT_HEIGHT_TOLERANCE;
  const sourceOverlap =
    Math.abs(playerCenter[0] - source.center[0]) <= source.halfX &&
    Math.abs(playerCenter[2] - source.center[2]) <= source.halfZ;
  return {
    accepted:
      descending && crossedContactHeight && atContactHeight && sourceOverlap,
    descending,
    descentObservedFrom: descendingIntoContact
      ? "contact-frame"
      : descendingBeforeClamp
        ? "earlier-frame"
        : null,
    sourceOverlap,
    crossedContactHeight,
    atContactHeight,
    currentY,
    previousY,
    earlierY: Number.isFinite(earlierY) ? earlierY : null,
    source,
  };
}

/**
 * Validate one drained batch from the browser's bounded render-frame ring.
 * A frame is useful only when player and every mapped platform were captured
 * atomically by the same requestAnimationFrame callback. Missing frame IDs or
 * ring overflow invalidate evidence rather than allowing a gap to look like a
 * landing or a clean ground-contact interval.
 */
export function validateFrameTelemetryDrain(
  drain,
  previousFrameId = -1,
  platformIds = [],
) {
  const failure = (reason) => ({
    valid: false,
    reason,
    samples: [],
    lastFrameId: previousFrameId,
  });
  if (!Number.isSafeInteger(previousFrameId) || previousFrameId < -1)
    return failure("invalid-previous-frame-id");
  if (!drain || !Array.isArray(drain.samples)) return failure("invalid-drain");
  if (drain.issue) return failure(`browser-telemetry-${drain.issue}`);
  if (
    !Number.isSafeInteger(drain.droppedSinceLastDrain) ||
    drain.droppedSinceLastDrain < 0
  )
    return failure("invalid-dropped-frame-count");
  if (drain.droppedSinceLastDrain > 0) return failure("frame-ring-overflow");

  let expectedFrameId = previousFrameId + 1;
  let lastFrameId = previousFrameId;
  for (const sample of drain.samples) {
    if (
      !Number.isSafeInteger(sample?.frameId) ||
      sample.frameId !== expectedFrameId
    )
      return failure("nonconsecutive-frame-id");
    if (
      !Number.isFinite(sample.frameTimestampMs) ||
      !Number.isFinite(sample.atPerformanceMs)
    )
      return failure("invalid-frame-timestamp");
    if (!sample.player) return failure("missing-player-sample");
    if (sample.player.frameId !== sample.frameId)
      return failure("player-frame-id-mismatch");
    if (sample.player.visible !== true) return failure("player-not-visible");
    if (!sample.platforms) return failure("missing-platform-samples");
    for (const id of platformIds) {
      const platform = sample.platforms[id];
      if (!platform) return failure(`missing-platform-sample-${id}`);
      if (platform.frameId !== sample.frameId)
        return failure(`platform-frame-id-mismatch-${id}`);
      if (platform.visible !== true)
        return failure(`platform-not-visible-${id}`);
    }
    expectedFrameId++;
    lastFrameId = sample.frameId;
  }
  return {
    valid: true,
    reason: null,
    samples: drain.samples,
    lastFrameId,
  };
}

/**
 * Mark takeoff only when adjacent correlated render frames show the player
 * rising from the ground band above its threshold. Input dispatch by itself
 * does not establish takeoff.
 */
export function observedUpwardTakeoff(
  previousFrame,
  currentFrame,
  groundCenterYThreshold = 0.5,
) {
  const playerCenterY = (sample) =>
    sample?.player?.runtimeCenter?.[1] ?? sample?.player?.center?.[1];
  const previousY = playerCenterY(previousFrame);
  const currentY = playerCenterY(currentFrame);
  if (
    !Number.isSafeInteger(previousFrame?.frameId) ||
    !Number.isSafeInteger(currentFrame?.frameId) ||
    currentFrame.frameId !== previousFrame.frameId + 1 ||
    previousFrame.player?.frameId !== previousFrame.frameId ||
    currentFrame.player?.frameId !== currentFrame.frameId ||
    !Number.isFinite(previousY) ||
    !Number.isFinite(currentY) ||
    previousY > groundCenterYThreshold ||
    currentY <= groundCenterYThreshold ||
    currentY <= previousY
  )
    return null;
  return {
    frameId: currentFrame.frameId,
    previousFrameId: previousFrame.frameId,
    previousCenterY: previousY,
    centerY: currentY,
    rise: currentY - previousY,
  };
}

/** Return correlated player ground samples strictly after observed takeoff. */
export function postTakeoffGroundContactFrames(
  frameSamples,
  takeoffFrameId,
  groundCenterYThreshold = 0.5,
) {
  return frameSamples.filter((sample) => {
    const centerY =
      sample?.player?.runtimeCenter?.[1] ?? sample?.player?.center?.[1];
    return (
      Number.isSafeInteger(sample?.frameId) &&
      sample.frameId > takeoffFrameId &&
      sample.player?.frameId === sample.frameId &&
      Number.isFinite(centerY) &&
      centerY <= groundCenterYThreshold
    );
  });
}

/**
 * Apply the unchanged source-contact landing gate to adjacent, correlated
 * render frames. A frame gap is never bridged, and the returned landing is the
 * exact frame whose runtime pose satisfied sourceLandingEvidence.
 */
export function findFrameLandingEvidence(
  previousFrameSample,
  frameSamples,
  entity,
  asset,
) {
  let previous = previousFrameSample;
  for (const current of frameSamples) {
    const frameAligned = (sample) =>
      Number.isSafeInteger(sample?.frameId) &&
      sample.player?.frameId === sample.frameId &&
      sample.platforms?.[entity.id]?.frameId === sample.frameId;
    if (
      previous &&
      frameAligned(previous) &&
      frameAligned(current) &&
      current.frameId === previous.frameId + 1
    ) {
      const evidence = sourceLandingEvidence(previous, current, entity, asset);
      if (evidence.accepted)
        return {
          landing: current,
          previous,
          evidence,
          nextPreviousFrameSample: current,
        };
    }
    previous = current;
  }
  return {
    landing: null,
    previous: null,
    evidence: null,
    nextPreviousFrameSample: previous,
  };
}
