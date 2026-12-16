import { generators as architecture } from "./architecture";
import { generators as characters } from "./characters";
import { generators as creatures } from "./creatures";
import { generators as nature } from "./nature";
import { generators as props } from "./props";
import type { Generator } from "./types";

/** Every detail generator, in catalogue order. Server-only. */
export const detailGenerators: readonly Generator[] = [
  ...nature,
  ...characters,
  ...creatures,
  ...architecture,
  ...props,
];

const byId = new Map<string, Generator>();
for (const generator of detailGenerators) {
  if (byId.has(generator.id))
    throw Error(`Duplicate detail generator id ${generator.id}.`);
  byId.set(generator.id, generator);
}

export function detailGeneratorById(id: string): Generator | undefined {
  return byId.get(id);
}
