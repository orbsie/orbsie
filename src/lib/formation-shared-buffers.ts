/**
 * The formation resources that draw one shape's buffers. A prepared shape's
 * resource holds its buffers alone. A recolor in place hands them to a
 * successor resource, which holds them too until it is released: the
 * predecessor is released once the successor commits, and a successor that
 * never commits (superseded, or its formation unmounted first) is released
 * by the effect that made it. Either may go first; the last release frees
 * the buffers, exactly once, and never while a live resource draws them.
 */
export type FormationSharedBuffers = { holders: number };

/** A new resource's hold: on new buffers, or on its predecessor's. */
export function holdFormationBuffers(
  shared?: FormationSharedBuffers,
): FormationSharedBuffers {
  if (!shared) return { holders: 1 };
  shared.holders += 1;
  return shared;
}

/** Releases one resource's hold; true when the buffers are now to be freed. */
export function releaseFormationBuffers(
  shared: FormationSharedBuffers,
): boolean {
  if (shared.holders <= 0) return false;
  shared.holders -= 1;
  return shared.holders === 0;
}
