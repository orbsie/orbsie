import { MAX_ARTICULATION_TRIANGLE_VERTICES } from "./catalog-runtime-profile.mjs";

const MAX_POSES_PER_FRAME = 8;
const MAX_POSE_VERTICES_PER_FRAME = MAX_ARTICULATION_TRIANGLE_VERTICES;
const SAMPLES_PER_SECOND = 30;

interface CatalogSceneFrame {
  projectId: string;
  playing: boolean;
  reset: number;
  generation: number;
  active: boolean;
  delta: number;
}

interface PoseRequest {
  vertices: number;
  lastSeenFrame: number;
}

interface CatalogSceneClock {
  projectId: string;
  playing: boolean;
  reset: number;
  generation: number;
  seconds: number;
  frame: number;
  requests: Map<string, PoseRequest>;
  granted: Set<string>;
}

const clocks = new WeakMap<object, CatalogSceneClock>();

/** Advance once per rendered world frame, even when an individual model is unloaded. */
export function advanceCatalogSceneClock(
  world: object,
  frame: CatalogSceneFrame,
): void {
  let clock = clocks.get(world);
  if (!clock || clock.projectId !== frame.projectId) {
    clock = {
      projectId: frame.projectId,
      playing: frame.playing,
      reset: frame.reset,
      generation: frame.generation,
      seconds: 0,
      frame: 0,
      requests: new Map(),
      granted: new Set(),
    };
    clocks.set(world, clock);
  } else if (
    clock.playing !== frame.playing ||
    clock.reset !== frame.reset ||
    clock.generation !== frame.generation
  ) {
    clock.playing = frame.playing;
    clock.reset = frame.reset;
    clock.generation = frame.generation;
    clock.seconds = 0;
  } else if (frame.active && Number.isFinite(frame.delta)) {
    clock.seconds += Math.min(0.04, Math.max(0, frame.delta));
  }

  clock.frame += 1;
  clock.granted.clear();
  let remainingVertices = MAX_POSE_VERTICES_PER_FRAME;
  // Serve visible requests in round-robin order. Large rigs that do not fit
  // this frame stay at the front for the next frame.
  const serviced: [string, PoseRequest][] = [];
  for (const [id, request] of clock.requests) {
    if (request.lastSeenFrame < clock.frame - 1) {
      clock.requests.delete(id);
    } else if (
      clock.granted.size < MAX_POSES_PER_FRAME &&
      request.vertices <= remainingVertices
    ) {
      clock.granted.add(id);
      remainingVertices -= request.vertices;
      serviced.push([id, request]);
      clock.requests.delete(id);
    }
  }
  for (const [id, request] of serviced) clock.requests.set(id, request);
}

export function catalogSceneSeconds(world: object): number {
  return clocks.get(world)?.seconds ?? 0;
}

/** Register a visible rig and consume its pre-allocated pose budget, if any. */
export function catalogPoseSampleTime(
  world: object,
  id: string,
  vertices: number,
): number | undefined {
  const clock = clocks.get(world);
  if (!clock || vertices > MAX_POSE_VERTICES_PER_FRAME) return undefined;
  const request = clock.requests.get(id);
  if (!request || request.vertices !== vertices) {
    clock.requests.set(id, { vertices, lastSeenFrame: clock.frame });
    clock.granted.delete(id);
    return undefined;
  }
  request.lastSeenFrame = clock.frame;
  if (!clock.granted.delete(id)) return undefined;
  return Math.floor(clock.seconds * SAMPLES_PER_SECOND) / SAMPLES_PER_SECOND;
}
