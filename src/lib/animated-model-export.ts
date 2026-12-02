import {
  AnimationClip,
  Euler,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type KeyframeTrack,
  type Matrix4,
  type Mesh,
} from "three";
import type { GameProgram, GameProgramAction } from "./game-program";
import type { ResolvedScene } from "./scene-transform";

type TransformAction = Extract<
  GameProgramAction,
  { type: "animate_transform" }
>;
type Keyframe = TransformAction["keyframes"][number];
type ClipTracks = {
  mode: TransformAction["mode"];
  duration: number;
  tracks: Map<string, KeyframeTrack>;
};

// At most 6.4 MB of Float32 time and value data before GLB serialization.
// Long segments cost no more than short ones with the same curve and angles.
const MAX_ANIMATION_SAMPLES = 320_000;
const EASE_SUBDIVISIONS = 32;
const MAX_ROTATION_STEP = Math.PI / 16;

function segmentSubdivisions(
  from: Keyframe,
  to: Keyframe,
  channel: TransformAction["channel"],
): number {
  const eased = from.easing === "ease-in-out";
  const easingSteps = eased ? EASE_SUBDIVISIONS : 1;
  if (channel !== "rotation") return easingSteps;

  // Limit total XYZ angular travel per sample so quaternion interpolation
  // follows unwrapped Euler turns and approximates the same multi-axis path.
  const angle = to.value.reduce(
    (sum, value, axis) => sum + Math.abs(value - from.value[axis]),
    0,
  );
  const peakRate = eased ? 1.5 : 1; // max derivative of smoothstep
  return Math.max(
    easingSteps,
    Math.ceil((angle * peakRate) / MAX_ROTATION_STEP),
  );
}

function getParentInverse(
  entityId: string,
  resolved: ResolvedScene,
): Matrix4 | undefined {
  const parentId = resolved.entities.get(entityId)?.parentId;
  if (!parentId) return undefined;
  const parentWorld = resolved.groups.get(parentId)!.worldMatrix;
  const determinant = parentWorld.determinant();
  if (!Number.isFinite(determinant) || determinant === 0)
    throw new Error(
      "An animated position has a parent transform that cannot be inverted.",
    );
  return parentWorld.clone().invert();
}

function sampleTrack(
  action: TransformAction,
  mesh: Mesh,
  duration: number,
  resolved: ResolvedScene,
  remainingSamples: number,
  signal?: AbortSignal,
): KeyframeTrack {
  const { channel, keyframes } = action;
  const reversed = action.mode === "ping-pong";
  const segments = keyframes
    .slice(1)
    .map((to, index) => segmentSubdivisions(keyframes[index], to, channel));
  const forwardCount = segments.reduce((sum, steps) => sum + steps, 1);
  const count = reversed ? 2 * forwardCount - 1 : forwardCount;
  if (count > remainingSamples)
    throw new Error("The authored animations exceed the GLB sample limit.");

  const isRotation = channel === "rotation";
  const size = isRotation ? 4 : 3;
  const times = new Float32Array(count);
  const values = new Float32Array(count * size);
  const parentInverse =
    channel === "position"
      ? getParentInverse(action.entityId, resolved)
      : undefined;
  const vector = new Vector3();
  const euler = new Euler();
  const quaternion = new Quaternion();
  let sample = 0;

  function writeFrame(seconds: number, value: readonly number[]) {
    times[sample] = seconds;
    vector.fromArray(value);
    if (parentInverse) vector.applyMatrix4(parentInverse);
    const offset = sample * size;
    if (isRotation) {
      euler.set(vector.x, vector.y, vector.z, "XYZ");
      quaternion.setFromEuler(euler).toArray(values, offset);
    } else {
      vector.toArray(values, offset);
    }
    if (reversed && sample < forwardCount - 1) {
      // Use the original double-precision time for both legs and share the
      // turnaround sample.
      const mirror = count - 1 - sample;
      times[mirror] = 2 * duration - seconds;
      values.copyWithin(mirror * size, offset, offset + size);
    }
    sample++;
  }

  writeFrame(0, keyframes[0].value);
  for (const [index, steps] of segments.entries()) {
    signal?.throwIfAborted();
    const from = keyframes[index];
    const to = keyframes[index + 1];
    const span = to.seconds - from.seconds;
    for (let step = 1; step < steps; step++) {
      const t = step / steps;
      const mix = from.easing === "ease-in-out" ? t * t * (3 - 2 * t) : t;
      writeFrame(
        from.seconds + span * t,
        from.value.map((value, axis) => value + (to.value[axis] - value) * mix),
      );
    }
    writeFrame(to.seconds, to.value);
  }

  if (times.some((time, index) => index > 0 && time <= times[index - 1]))
    throw new Error(
      "The animated GLB cannot represent these keyframe times at Float32 precision.",
    );
  if (!values.every(Number.isFinite))
    throw new Error("An animated transform is outside the GLB value range.");

  // Three resolves track UUIDs to the exact Object3D and writes its glTF node
  // index. Authored labels can be duplicated or contain binding punctuation.
  if (isRotation)
    return new QuaternionKeyframeTrack(
      `${mesh.uuid}.quaternion`,
      times,
      values,
    );
  return new VectorKeyframeTrack(`${mesh.uuid}.${channel}`, times, values);
}

export function createTransformAnimationClips(
  program: GameProgram,
  meshes: ReadonlyMap<string, Mesh>,
  resolved: ResolvedScene,
  signal?: AbortSignal,
): AnimationClip[] {
  let remainingSamples = MAX_ANIMATION_SAMPLES;
  const clips: AnimationClip[] = [];
  for (const rule of program.rules) {
    const groups: ClipTracks[] = [];
    for (const action of rule.actions) {
      signal?.throwIfAborted();
      if (action.type !== "animate_transform") continue;
      const mesh = meshes.get(action.entityId);
      if (!mesh) continue;

      const duration = action.keyframes.at(-1)!.seconds;
      const target = `${action.entityId}:${action.channel}`;
      // Shorter once tracks hold their final values. Repeating tracks need
      // the same period, and glTF permits only one channel per node and path.
      let group = groups.find(
        (candidate) =>
          candidate.mode === action.mode &&
          (action.mode === "once" || candidate.duration === duration) &&
          !candidate.tracks.has(target),
      );
      if (!group) {
        group = { mode: action.mode, duration, tracks: new Map() };
        groups.push(group);
      }
      const track = sampleTrack(
        action,
        mesh,
        duration,
        resolved,
        remainingSamples,
        signal,
      );
      group.tracks.set(target, track);
      remainingSamples -= track.times.length;
    }

    for (const [index, group] of groups.entries()) {
      const name = groups.length === 1 ? rule.id : `${rule.id} (${index + 1})`;
      const clip = new AnimationClip(name, -1, [...group.tracks.values()]);
      // glTF leaves looping up to the player. Ping-pong clips already include
      // both legs, so they can be played as an ordinary repeating clip.
      clip.userData = {
        orbsie: { playback: group.mode === "once" ? "once" : "repeat" },
      };
      clips.push(clip);
    }
  }
  if (!clips.length)
    throw new Error("There are no authored transform clips to export.");
  return clips;
}
