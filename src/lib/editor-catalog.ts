import {
  addEditorPlaybackAssets,
  CATALOG_PLAYBACK_RECORD,
  parsePlaybackAsset,
  CATALOG_ASSET_ID_PATTERN,
  isAssetId,
  MAX_CATALOG_ASSET_ID_LENGTH,
  MAX_WORLD_PLAYBACK_ASSETS,
} from "./asset-playback-catalog";
import { readCatalogPlayback } from "./catalog-playback-client";

declare const ORBSIE_SCOPED_PLAYBACK: boolean | undefined;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function collectId(geometry: unknown, ids: Set<string>) {
  const asset = record(geometry);
  const id = asset?.assetId;
  if (
    asset?.kind === "asset" &&
    typeof id === "string" &&
    id.length <= MAX_CATALOG_ASSET_ID_LENGTH &&
    CATALOG_ASSET_ID_PATTERN.test(id) &&
    !isAssetId(id)
  )
    ids.add(id);
}

export class EditorCatalogLookupError extends Error {
  constructor(cause: unknown) {
    super("A catalog model could not be loaded. Please try again.", { cause });
  }
}

/** Generation can carry trusted playback metadata before the first use. */
export function applyGenerationCatalogRecord(value: unknown): boolean {
  const input = record(value);
  if (input?.type !== CATALOG_PLAYBACK_RECORD) return false;
  try {
    if (input.version !== 1) throw Error("Unsupported catalog record.");
    const asset = parsePlaybackAsset(input.asset);
    addEditorPlaybackAssets(
      { schemaVersion: "orbsie.asset-catalog/v1", assets: [asset] },
      [asset.id],
    );
  } catch (error) {
    throw new EditorCatalogLookupError(error);
  }
  return true;
}

async function resolve(ids: Set<string>, signal?: AbortSignal) {
  const pending = [...ids];
  for (
    let offset = 0;
    offset < pending.length;
    offset += MAX_WORLD_PLAYBACK_ASSETS
  ) {
    const batch = pending
      .slice(offset, offset + MAX_WORLD_PLAYBACK_ASSETS)
      .filter((id) => !isAssetId(id));
    if (!batch.length) continue;
    try {
      const manifest = await readCatalogPlayback(batch, signal);
      signal?.throwIfAborted();
      addEditorPlaybackAssets(manifest, batch);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new EditorCatalogLookupError(error);
    }
  }
}

/** Collect exact model references before the strict project schema runs. */
export function resolveEditorCatalogForProjects(
  projects: readonly unknown[],
  signal?: AbortSignal,
) {
  if (typeof ORBSIE_SCOPED_PLAYBACK !== "undefined" && ORBSIE_SCOPED_PLAYBACK)
    return;
  const ids = new Set<string>();
  function collectScene(scene: unknown) {
    const entities = record(scene)?.entities;
    if (!Array.isArray(entities) || entities.length > MAX_WORLD_PLAYBACK_ASSETS)
      return;
    for (const entity of entities) collectId(record(entity)?.geometry, ids);
  }
  for (const project of projects) {
    collectScene(project);
    const levels = record(record(project)?.campaign)?.levels;
    if (Array.isArray(levels) && levels.length <= 5)
      for (const level of levels) collectScene(record(level)?.scene);
  }
  if (ids.size) return resolve(ids, signal);
}

/** The only model command that can introduce a catalog asset is set_geometry. */
export function resolveEditorCatalogForCommands(
  commands: unknown,
  signal?: AbortSignal,
) {
  if (typeof ORBSIE_SCOPED_PLAYBACK !== "undefined" && ORBSIE_SCOPED_PLAYBACK)
    return;
  if (!Array.isArray(commands) || commands.length > MAX_WORLD_PLAYBACK_ASSETS)
    return;
  const ids = new Set<string>();
  for (const value of commands) {
    const command = record(value);
    if (command?.type === "set_geometry") collectId(command.geometry, ids);
  }
  if (ids.size) return resolve(ids, signal);
}
