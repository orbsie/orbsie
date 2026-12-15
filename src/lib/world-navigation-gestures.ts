import {
  WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS,
  WORLD_NAVIGATION_LIMITS,
  worldNavigationGrabPanDelta,
  worldNavigationHeadingDelta,
  type WorldNavigationCommand,
  type WorldNavigationVec2,
} from "./world-navigation";

export type NavigationPointerType = "mouse" | "touch";
export type NavigationPointerButton = "primary" | "secondary" | "other";

export type NavigationViewport = Readonly<{
  width: number;
  height: number;
  left?: number;
  top?: number;
  verticalFovRadians: number;
  distance: number;
  heading: number;
  /** Camera pitch above the ground; defaults to the shared 30 degrees. */
  elevation?: number;
  /**
   * World height of the navigation target. When present, drags and wheel
   * zoom hold the ground plane (y = 0) under the pointer; otherwise they hold
   * the plane through the target.
   */
  targetHeight?: number;
}>;

export type NavigationPointerDown = Readonly<{
  pointerId: number;
  pointerType: NavigationPointerType;
  x: number;
  y: number;
  /** Ignored for touch; only primary and secondary mouse buttons navigate. */
  button?: NavigationPointerButton;
  /** True when the adapter's hit test found a manipulable scene object. */
  objectHit?: boolean;
}>;

export type NavigationPointerPosition = Readonly<{
  pointerId: number;
  x: number;
  y: number;
}>;

export type NavigationWheelInput = Readonly<{
  /** Vertical wheel delta in CSS pixels. */
  deltaY: number;
  /** Pointer position in CSS pixels; zoom keeps this ground point fixed. */
  x?: number;
  y?: number;
  /** Trackpad pinch arrives as a ctrl-modified wheel with small deltas. */
  ctrlKey?: boolean;
}>;

export type NavigationGestureResult = Readonly<{
  commands: readonly WorldNavigationCommand[];
  /** The input belongs to a recognized navigation gesture. */
  handled: boolean;
  /** Keep true through pointer-up so the adapter can suppress its later click. */
  suppressClick: boolean;
}>;

type Point = { x: number; y: number };
type ActivePointer = {
  pointerId: number;
  pointerType: NavigationPointerType;
  button: NavigationPointerButton;
  blocked: boolean;
  start: Point;
  last: Point;
  current: Point;
  recognized: boolean;
  /** Heading after this pointer's latest rotation, for the north snap. */
  rotatedHeading?: number;
};
type TouchPairSample = {
  distance: number;
  angle: number;
  midpoint: Point;
};
type TouchPairGesture = {
  pointerIds: readonly [number, number];
  previous?: TouchPairSample;
  recognized: boolean;
  /** Signed finger twist since this pair began. */
  twist: number;
  /** Rotation is applied only after the twist leaves the dead zone. */
  rotating: boolean;
  /** Heading after this pair's latest applied rotation. */
  rotatedHeading?: number;
};

const DRAG_THRESHOLD_PX = 6;
const MIN_PAIR_DISTANCE_PX = 8;
const PINCH_THRESHOLD_PX = 3;
const TWIST_THRESHOLD_RADIANS = Math.PI / 45;
/**
 * Pinches wobble by several degrees. Rotate only after a deliberate twist,
 * then subtract the dead zone so the view does not jump.
 */
export const TWIST_ROTATION_DEAD_ZONE_RADIANS = Math.PI / 12;
/** Releasing a rotation this close to north settles exactly on north. */
export const NORTH_SNAP_RADIANS = (5 * Math.PI) / 180;
const WHEEL_EXPONENT_LIMIT = 3;
/** Chromium reports trackpad pinch as deltaY = -100·ln(scale). */
const PINCH_WHEEL_PIXELS_PER_E = 100;
/**
 * A pinch arrives as many small ctrl-wheel deltas. A larger one is a mouse
 * wheel notch with Ctrl held (about 100 px), which zooms like any notch.
 */
const PINCH_WHEEL_MAX_DELTA = 50;
const EMPTY_RESULT: NavigationGestureResult = {
  commands: [],
  handled: false,
  suppressClick: false,
};

function pointDistance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function touchPairSample(
  first: Point,
  second: Point,
): TouchPairSample | undefined {
  const distance = pointDistance(first, second);
  if (!Number.isFinite(distance) || distance < MIN_PAIR_DISTANCE_PX)
    return undefined;
  return {
    distance,
    angle: Math.atan2(second.y - first.y, second.x - first.x),
    midpoint: { x: first.x / 2 + second.x / 2, y: first.y / 2 + second.y / 2 },
  };
}

function normalizedMidpoint(
  point: Point,
  viewport: NavigationViewport,
): WorldNavigationVec2 {
  return [
    ((point.x - (viewport.left ?? 0)) / viewport.width) * 2 - 1,
    1 - ((point.y - (viewport.top ?? 0)) / viewport.height) * 2,
  ];
}

function validPointerId(pointerId: number) {
  return Number.isInteger(pointerId) && pointerId >= 0;
}

function validPoint(x: number, y: number) {
  return Number.isFinite(x) && Number.isFinite(y);
}

function validViewport(viewport: NavigationViewport) {
  return (
    Number.isFinite(viewport.width) &&
    viewport.width >= 1 &&
    Number.isFinite(viewport.height) &&
    viewport.height >= 1 &&
    Number.isFinite(viewport.left ?? 0) &&
    Number.isFinite(viewport.top ?? 0) &&
    Number.isFinite(viewport.verticalFovRadians) &&
    viewport.verticalFovRadians > 0 &&
    viewport.verticalFovRadians < Math.PI &&
    Number.isFinite(viewport.distance) &&
    viewport.distance > 0 &&
    Number.isFinite(viewport.heading)
  );
}

function normalizedHeading(heading: number) {
  const fullTurn = Math.PI * 2;
  const normalized = ((heading % fullTurn) + fullTurn) % fullTurn;
  return Object.is(normalized, -0) ? 0 : normalized;
}

function result(
  commands: readonly WorldNavigationCommand[],
  handled: boolean,
  suppressClick: boolean,
): NavigationGestureResult {
  return { commands, handled, suppressClick };
}

/**
 * Shared input recognizer for pointer coordinates in CSS pixels and viewport
 * projection values. Adapters own DOM events, hit tests, stores, and cameras.
 */
export class WorldNavigationGestureController {
  private readonly pointers = new Map<number, ActivePointer>();
  private readonly suppressedClicks = new Set<number>();
  private touchPair?: TouchPairGesture;

  pointerDown(input: NavigationPointerDown): NavigationGestureResult {
    if (
      !validPointerId(input.pointerId) ||
      !validPoint(input.x, input.y) ||
      (input.pointerType !== "mouse" && input.pointerType !== "touch")
    )
      return EMPTY_RESULT;

    this.suppressedClicks.delete(input.pointerId);
    const button = input.pointerType === "touch" ? "primary" : input.button;
    this.pointers.set(input.pointerId, {
      pointerId: input.pointerId,
      pointerType: input.pointerType,
      button: button ?? "other",
      blocked:
        input.objectHit === true ||
        (input.pointerType === "mouse" &&
          button !== "primary" &&
          button !== "secondary"),
      start: { x: input.x, y: input.y },
      last: { x: input.x, y: input.y },
      current: { x: input.x, y: input.y },
      recognized: false,
    });
    if (input.pointerType === "touch") this.resetTouchGesture();
    return EMPTY_RESULT;
  }

  pointerMove(
    input: NavigationPointerPosition,
    viewport: NavigationViewport,
  ): NavigationGestureResult {
    if (!validPointerId(input.pointerId) || !validPoint(input.x, input.y))
      return EMPTY_RESULT;
    const pointer = this.pointers.get(input.pointerId);
    if (!pointer || !validViewport(viewport)) return EMPTY_RESULT;

    const next = { x: input.x, y: input.y };
    const movement = [
      next.x - pointer.last.x,
      next.y - pointer.last.y,
      next.x - pointer.start.x,
      next.y - pointer.start.y,
    ];
    if (!movement.every(Number.isFinite)) return EMPTY_RESULT;
    pointer.current = next;
    if (pointer.pointerType === "touch")
      return this.moveTouch(pointer, viewport);
    if (pointer.blocked) return EMPTY_RESULT;

    const dx = pointer.current.x - pointer.last.x;
    const dy = pointer.current.y - pointer.last.y;
    const totalX = pointer.current.x - pointer.start.x;
    const totalY = pointer.current.y - pointer.start.y;
    const isRotation = pointer.button === "secondary";
    const crossedThreshold = isRotation
      ? Math.abs(totalX) >= DRAG_THRESHOLD_PX
      : Math.hypot(totalX, totalY) >= DRAG_THRESHOLD_PX;
    if (!pointer.recognized && !crossedThreshold) return EMPTY_RESULT;
    pointer.last = pointer.current;
    if (!pointer.recognized) pointer.recognized = true;
    this.suppressedClicks.add(pointer.pointerId);

    if (pointer.button === "primary") {
      const delta = worldPanDelta(
        { x: pointer.current.x - dx, y: pointer.current.y - dy },
        pointer.current,
        viewport,
      );
      if (!delta) return result([], true, true);
      return result([{ type: "pan", delta }], true, true);
    }
    if (pointer.button === "secondary") {
      const heading = viewport.heading + (dx / viewport.width) * Math.PI * 2;
      if (!Number.isFinite(heading)) return result([], true, true);
      pointer.rotatedHeading = normalizedHeading(heading);
      return result(
        [{ type: "rotate_to_heading", heading: pointer.rotatedHeading }],
        true,
        true,
      );
    }
    return EMPTY_RESULT;
  }

  pointerUp(pointerId: number): NavigationGestureResult {
    const pointer = this.pointers.get(pointerId);
    if (!pointer)
      return result([], false, this.suppressedClicks.has(pointerId));
    const suppressClick = this.suppressedClicks.has(pointerId);
    const pair =
      this.touchPair?.pointerIds.includes(pointerId) === true
        ? this.touchPair
        : undefined;
    const handled =
      pointer.recognized || suppressClick || pair?.recognized === true;
    // Settle a rotation that ends within a few degrees of north exactly on it.
    const rotatedHeading = pair?.rotating
      ? pair.rotatedHeading
      : pointer.rotatedHeading;
    const snapNorth =
      rotatedHeading !== undefined &&
      rotatedHeading !== 0 &&
      Math.abs(worldNavigationHeadingDelta(rotatedHeading, 0)) <=
        NORTH_SNAP_RADIANS;
    this.pointers.delete(pointerId);
    if (pointer.pointerType === "touch") this.resetTouchGesture();
    return result(
      snapNorth ? [{ type: "north_reset" }] : [],
      handled,
      suppressClick,
    );
  }

  /** A cancelled gesture and its pending click suppression are discarded. */
  pointerCancel(pointerId: number): NavigationGestureResult {
    const pointer = this.pointers.get(pointerId);
    if (!pointer) return EMPTY_RESULT;
    const hadGesture =
      pointer.recognized ||
      this.suppressedClicks.has(pointerId) ||
      (this.touchPair?.pointerIds.includes(pointerId) === true &&
        this.touchPair.recognized);
    this.pointers.delete(pointerId);
    this.suppressedClicks.delete(pointerId);
    if (pointer.pointerType === "touch") this.resetTouchGesture();
    return result([], hadGesture, false);
  }

  wheel(
    input: NavigationWheelInput,
    viewport: NavigationViewport,
  ): NavigationGestureResult {
    if (!Number.isFinite(input.deltaY) || !validViewport(viewport))
      return EMPTY_RESULT;
    // A trackpad pinch follows the fingers; a wheel notch is a fixed step.
    const exponent =
      input.ctrlKey && Math.abs(input.deltaY) < PINCH_WHEEL_MAX_DELTA
      ? input.deltaY / PINCH_WHEEL_PIXELS_PER_E
      : (input.deltaY / viewport.height) * 0.9;
    const factor = Math.exp(
      Math.max(-WHEEL_EXPONENT_LIMIT, Math.min(WHEEL_EXPONENT_LIMIT, exponent)),
    );
    if (!Number.isFinite(factor) || factor <= 0) return EMPTY_RESULT;
    if (
      input.x === undefined ||
      input.y === undefined ||
      !validPoint(input.x, input.y)
    )
      return result([{ type: "zoom", factor }], true, false);
    const cursor = normalizedMidpoint({ x: input.x, y: input.y }, viewport);
    if (!cursor.every(Number.isFinite))
      return result([{ type: "zoom", factor }], true, false);
    return result(
      [
        {
          type: "transform_view",
          factor,
          rotation: 0,
          from: cursor,
          to: cursor,
          viewportAspect: viewport.width / viewport.height,
          verticalFovRadians: viewport.verticalFovRadians,
          ...heldPlane(viewport),
        },
      ],
      true,
      false,
    );
  }

  /** Consume a matching click suppression after the adapter observes click. */
  consumeClickSuppression(pointerId: number): boolean {
    return this.suppressedClicks.delete(pointerId);
  }

  blur(): void {
    this.clear();
  }

  reset(): void {
    this.clear();
  }

  private moveTouch(
    pointer: ActivePointer,
    viewport: NavigationViewport,
  ): NavigationGestureResult {
    if (this.touchPair) return this.moveTouchPair(this.touchPair, viewport);
    const touchPointers = [...this.pointers.values()].filter(
      (candidate) => candidate.pointerType === "touch",
    );
    if (touchPointers.length !== 1 || pointer.blocked) return EMPTY_RESULT;

    const dx = pointer.current.x - pointer.last.x;
    const dy = pointer.current.y - pointer.last.y;
    const totalX = pointer.current.x - pointer.start.x;
    const totalY = pointer.current.y - pointer.start.y;
    if (!pointer.recognized && Math.hypot(totalX, totalY) < DRAG_THRESHOLD_PX)
      return EMPTY_RESULT;
    pointer.last = pointer.current;
    pointer.recognized = true;
    this.suppressedClicks.add(pointer.pointerId);
    const delta = worldPanDelta(
      { x: pointer.current.x - dx, y: pointer.current.y - dy },
      pointer.current,
      viewport,
    );
    if (!delta) return result([], true, true);
    return result([{ type: "pan", delta }], true, true);
  }

  private moveTouchPair(
    pair: TouchPairGesture,
    viewport: NavigationViewport,
  ): NavigationGestureResult {
    const [firstId, secondId] = pair.pointerIds;
    const first = this.pointers.get(firstId);
    const second = this.pointers.get(secondId);
    if (!first || !second) return EMPTY_RESULT;
    const next = touchPairSample(first.current, second.current);
    const previous = pair.previous;
    if (!next || !previous) {
      pair.previous = next;
      return pair.recognized ? result([], true, true) : EMPTY_RESULT;
    }

    const separationChange = next.distance - previous.distance;
    const angleChange = next.angle - previous.angle;
    const rotation = Math.atan2(Math.sin(angleChange), Math.cos(angleChange));
    const midpointTravel = pointDistance(next.midpoint, previous.midpoint);
    if (
      !pair.recognized &&
      Math.abs(separationChange) < PINCH_THRESHOLD_PX &&
      Math.abs(rotation) < TWIST_THRESHOLD_RADIANS &&
      midpointTravel < DRAG_THRESHOLD_PX
    )
      return EMPTY_RESULT;
    const factor = previous.distance / next.distance;
    const from = normalizedMidpoint(previous.midpoint, viewport);
    const to = normalizedMidpoint(next.midpoint, viewport);
    if (
      !Number.isFinite(factor) ||
      factor <= 0 ||
      ![...from, ...to].every(Number.isFinite)
    )
      return EMPTY_RESULT;
    pair.previous = next;
    pair.recognized = true;
    for (const id of pair.pointerIds) this.suppressedClicks.add(id);
    const appliedRotation = this.pairRotation(pair, rotation);
    if (appliedRotation !== 0)
      pair.rotatedHeading = normalizedHeading(
        viewport.heading + appliedRotation,
      );
    if (separationChange === 0 && appliedRotation === 0 && midpointTravel === 0)
      return result([], true, true);
    return result(
      [
        {
          type: "transform_view",
          factor,
          rotation: appliedRotation,
          from,
          to,
          viewportAspect: viewport.width / viewport.height,
          verticalFovRadians: viewport.verticalFovRadians,
          ...heldPlane(viewport),
        },
      ],
      true,
      true,
    );
  }

  /** Apply finger twist only beyond the pair's dead zone. */
  private pairRotation(pair: TouchPairGesture, rotation: number): number {
    if (!Number.isFinite(rotation) || rotation === 0) return 0;
    pair.twist += rotation;
    if (pair.rotating) return rotation;
    if (Math.abs(pair.twist) <= TWIST_ROTATION_DEAD_ZONE_RADIANS) return 0;
    pair.rotating = true;
    return (
      pair.twist - Math.sign(pair.twist) * TWIST_ROTATION_DEAD_ZONE_RADIANS
    );
  }

  private resetTouchGesture() {
    const touches = [...this.pointers.values()].filter(
      (pointer) => pointer.pointerType === "touch",
    );
    for (const pointer of touches) {
      pointer.start = { ...pointer.current };
      pointer.last = { ...pointer.current };
      pointer.recognized = false;
    }
    this.touchPair = undefined;
    if (touches.length !== 2) return;
    // Keep the order fixed for this pair, regardless of which finger moves.
    const [first, second] = touches;
    this.touchPair = {
      pointerIds: [first.pointerId, second.pointerId],
      previous: touchPairSample(first.current, second.current),
      recognized: false,
      twist: 0,
      rotating: false,
    };
  }

  private clear() {
    this.pointers.clear();
    this.suppressedClicks.clear();
    this.touchPair = undefined;
  }
}

function heldPlane(viewport: NavigationViewport): { planeHeight?: number } {
  return viewport.targetHeight !== undefined &&
    Number.isFinite(viewport.targetHeight)
    ? { planeHeight: 0 }
    : {};
}

/**
 * Target change for a pointer drag. The grabbed ground point stays under the
 * pointer (ray-plane), with a linear fallback for rows near the horizon.
 */
function worldPanDelta(
  previous: Point,
  current: Point,
  viewport: NavigationViewport,
): WorldNavigationVec2 | undefined {
  const elevation =
    viewport.elevation !== undefined && Number.isFinite(viewport.elevation)
      ? viewport.elevation
      : WORLD_NAVIGATION_CAMERA_ELEVATION_RADIANS;
  const limit = WORLD_NAVIGATION_LIMITS.maxTargetCoordinate;
  const bounded = (delta: readonly [number, number]) =>
    delta.every(Number.isFinite)
      ? ([
          Math.max(-limit, Math.min(limit, delta[0])),
          Math.max(-limit, Math.min(limit, delta[1])),
        ] as const)
      : undefined;
  const grabbed = worldNavigationGrabPanDelta(
    {
      target: [0, viewport.targetHeight ?? 0, 0],
      distance: viewport.distance,
      heading: viewport.heading,
      elevation,
    },
    normalizedMidpoint(previous, viewport),
    normalizedMidpoint(current, viewport),
    viewport.width / viewport.height,
    viewport.verticalFovRadians,
    heldPlane(viewport).planeHeight,
  );
  if (grabbed) return bounded(grabbed);
  const dx = current.x - previous.x;
  const dy = current.y - previous.y;
  const verticalWorldSpan =
    2 * viewport.distance * Math.tan(viewport.verticalFovRadians / 2);
  const horizontalWorldSpan =
    verticalWorldSpan * (viewport.width / viewport.height);
  const horizontalMetersPerPixel = horizontalWorldSpan / viewport.width;
  const verticalMetersPerPixel =
    verticalWorldSpan / viewport.height / Math.sin(elevation);
  const heading = normalizedHeading(viewport.heading);
  const rightX = Math.cos(heading);
  const rightZ = -Math.sin(heading);
  const upX = Math.sin(heading);
  const upZ = -Math.cos(heading);
  return bounded([
    -dx * horizontalMetersPerPixel * rightX + dy * verticalMetersPerPixel * upX,
    -dx * horizontalMetersPerPixel * rightZ + dy * verticalMetersPerPixel * upZ,
  ]);
}
