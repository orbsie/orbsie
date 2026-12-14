import type { BufferGeometry } from "three";
import type {
  CatalogArticulationInstance,
  CatalogClipBlend,
} from "./catalog-articulation";
import { catalogPoseSampleTime } from "./catalog-scene-clock";
import type { GameProgramCatalogAnimation } from "./game-program";
import type { GameSession } from "./game-session";

export function catalogAnimationSample(
  initialClip: string | undefined,
  override: GameProgramCatalogAnimation | undefined,
  elapsed: number,
): { clip: string | undefined; seconds: number; blend?: CatalogClipBlend } {
  if (!override) return { clip: initialClip, seconds: elapsed };
  const seconds = Math.max(0, elapsed - override.startedAt);
  if (seconds >= override.blendSeconds)
    return { clip: override.clipId, seconds };
  return {
    clip: override.clipId,
    seconds,
    blend: {
      clipId: override.previous?.clipId ?? initialClip,
      seconds: Math.max(0, elapsed - (override.previous?.startedAt ?? 0)),
      weight: seconds / override.blendSeconds,
    },
  };
}

/** Sample one visible catalog model under the shared scene pose budget. */
export function sampleCatalogPresentation(
  session: GameSession,
  entityId: string,
  rig: CatalogArticulationInstance,
  target: BufferGeometry,
  initialClip: string | undefined,
  playing: boolean,
): void {
  const preview = catalogPoseSampleTime(session, entityId, rig.vertexCount);
  if (preview === undefined) return;
  const gameplay = playing ? session.state : undefined;
  const elapsed = gameplay
    ? Math.floor((session.catalogActiveSeconds ?? gameplay.elapsed) * 30) / 30
    : preview;
  const sample = catalogAnimationSample(
    initialClip ?? rig.defaultClip,
    gameplay?.entityOverrides[entityId]?.catalogAnimation,
    elapsed,
  );
  rig.sample(target, sample.clip, sample.seconds, sample.blend);
}
