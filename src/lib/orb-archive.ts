import { Unzip, UnzipInflate, unzipSync } from "fflate";
import { z } from "zod";
import {
  generatedModelMetadataSchema,
  generatedModelPath,
  MAX_GENERATED_MODEL_BYTES,
  sameGeneratedProvenance,
  type GeneratedModel,
  validateGeneratedGLB,
} from "./generated-models";
import { projectSchema, type Project } from "./protocol";
import { projectPlaybackEntities } from "./campaign-world";
import { resolveEditorCatalogForProjects } from "./editor-catalog";

export const MAX_ORB_ARCHIVE_BYTES = 64 * 1024 * 1024;

const MAX_PROJECT_JSON_BYTES = 4 * 1024 * 1024;
const MAX_GENERATED_BUNDLE_BYTES = 6 * 1024 * 1024;
const MAX_GENERATED_MANIFEST_BYTES = 128 * 1024;
const MAX_ARCHIVE_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 512;
const MAX_ARCHIVE_PATH_LENGTH = 512;
const ZIP_INPUT_CHUNK_BYTES = 1024;
const PROJECT_FILE = "project.json";
const GENERATED_MANIFEST = "models/generated/manifest.json";

const generatedManifestSchema = z
  .object({
    version: z.literal(1),
    models: z.array(generatedModelMetadataSchema).max(160),
  })
  .strict();

type SelectedEntry = {
  maxBytes: number;
  budget?: "generated";
};

function validateArchivePath(name: string) {
  if (
    name.length === 0 ||
    name.length > MAX_ARCHIVE_PATH_LENGTH ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.includes(":") ||
    name.startsWith("/") ||
    name.split("/").some((part) => part === "" || part === "." || part === "..")
  )
    throw Error("The Orbsie archive contains an unsafe ZIP entry name.");
}

function assertJsonComplexity(value: unknown) {
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let visited = 0;
  while (pending.length) {
    const current = pending.pop()!;
    if (++visited > 200_000 || current.depth > 64)
      throw Error("The Orbsie archive contains overly complex JSON.");
    if (!current.value || typeof current.value !== "object") continue;
    const children = Array.isArray(current.value)
      ? current.value
      : Object.values(current.value);
    for (const child of children)
      pending.push({ value: child, depth: current.depth + 1 });
  }
}

function parseJson(
  bytes: Uint8Array,
  label: string,
  maxBytes: number,
): unknown {
  if (bytes.byteLength > maxBytes)
    throw Error(`The ${label} exceeds its size limit.`);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw Error(`The ${label} is not valid UTF-8 JSON.`);
  }
  assertJsonComplexity(value);
  return value;
}

function concatenate(parts: Uint8Array[], length: number) {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

function inspectDirectory(
  archive: Uint8Array,
  selected: ReadonlyMap<string, SelectedEntry>,
) {
  const entries: {
    name: string;
    size: number;
    originalSize: number;
    compression: number;
  }[] = [];
  const selectedNames = new Set<string>();
  unzipSync(archive, {
    filter: (entry) => {
      if (entries.length >= MAX_ARCHIVE_ENTRIES)
        throw Error("The Orbsie archive contains too many ZIP entries.");
      validateArchivePath(entry.name);
      if (
        !Number.isSafeInteger(entry.size) ||
        entry.size < 0 ||
        entry.size > MAX_ORB_ARCHIVE_BYTES ||
        !Number.isSafeInteger(entry.originalSize) ||
        entry.originalSize < 0 ||
        entry.originalSize > MAX_ARCHIVE_ENTRY_BYTES
      )
        throw Error("The Orbsie archive contains an oversized ZIP entry.");
      if (selected.has(entry.name)) {
        if (selectedNames.has(entry.name))
          throw Error(
            `The Orbsie archive contains duplicate ${entry.name} entries.`,
          );
        selectedNames.add(entry.name);
      }
      entries.push(entry);
      return false;
    },
  });
  return entries;
}

/** Extract only named files, enforcing actual streamed output as well as ZIP headers. */
function extractSelected(
  archive: Uint8Array,
  selected: ReadonlyMap<string, SelectedEntry>,
): Map<string, Uint8Array> {
  const directory = inspectDirectory(archive, selected);
  const files = new Map<string, Uint8Array>();
  const seen = new Set<string>();
  const localNames = new Map<string, number>();
  const generatedBytes = { value: 0 };
  let entryCount = 0;
  let failure: Error | undefined;

  const unzip = new Unzip((file) => {
    entryCount++;
    if (entryCount > MAX_ARCHIVE_ENTRIES)
      throw Error("The Orbsie archive contains too many ZIP entries.");
    validateArchivePath(file.name);
    localNames.set(file.name, (localNames.get(file.name) ?? 0) + 1);

    const central = directory.find((entry) => entry.name === file.name);
    if (
      !central ||
      central.size !== file.size ||
      central.originalSize !== file.originalSize ||
      central.compression !== file.compression
    ) {
      failure = Error(
        "The Orbsie archive has inconsistent ZIP entry metadata.",
      );
      return;
    }

    if (
      (file.size !== undefined &&
        (!Number.isSafeInteger(file.size) ||
          file.size < 0 ||
          file.size > MAX_ORB_ARCHIVE_BYTES)) ||
      (file.originalSize !== undefined &&
        (!Number.isSafeInteger(file.originalSize) ||
          file.originalSize < 0 ||
          file.originalSize > MAX_ARCHIVE_ENTRY_BYTES))
    )
      throw Error("The Orbsie archive contains an oversized ZIP entry.");

    const limit = selected.get(file.name);
    if (!limit) return;
    if (seen.has(file.name)) {
      failure = Error(
        `The Orbsie archive contains duplicate ${file.name} entries.`,
      );
      return;
    }
    seen.add(file.name);
    if (file.compression !== 0 && file.compression !== 8) {
      failure = Error(
        `The ${file.name} entry uses unsupported ZIP compression.`,
      );
      return;
    }
    if (
      file.size === undefined ||
      file.originalSize === undefined ||
      file.originalSize > limit.maxBytes
    ) {
      failure = Error(`The ${file.name} entry exceeds its size limit.`);
      return;
    }

    const parts: Uint8Array[] = [];
    let length = 0;
    file.ondata = (error, chunk, final) => {
      if (error) {
        failure ??= new Error(`The ${file.name} entry could not be read.`);
        return;
      }
      const nextLength = length + (chunk?.byteLength ?? 0);
      if (
        nextLength > limit.maxBytes ||
        (limit.budget === "generated" &&
          generatedBytes.value + (chunk?.byteLength ?? 0) >
            MAX_GENERATED_BUNDLE_BYTES)
      ) {
        // Throwing through fflate's synchronous inflate callback stops this
        // entry's current inflate operation before it can materialize more data.
        failure ??= Error(`The ${file.name} entry exceeds its size limit.`);
        throw failure;
      }
      if (chunk?.byteLength) {
        parts.push(chunk);
        length = nextLength;
        if (limit.budget === "generated")
          generatedBytes.value += chunk.byteLength;
      }
      if (final && !failure) {
        if (length !== file.originalSize) {
          failure = Error(
            `The ${file.name} entry has an invalid declared size.`,
          );
          return;
        }
        files.set(file.name, concatenate(parts, length));
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);

  try {
    for (
      let offset = 0;
      offset < archive.byteLength;
      offset += ZIP_INPUT_CHUNK_BYTES
    ) {
      const end = Math.min(offset + ZIP_INPUT_CHUNK_BYTES, archive.byteLength);
      unzip.push(archive.subarray(offset, end), end === archive.byteLength);
      if (failure) break;
    }
  } catch (error) {
    failure ??=
      error instanceof Error ? error : new Error("Invalid ZIP archive.");
  }
  const centralNames = new Map<string, number>();
  for (const entry of directory)
    centralNames.set(entry.name, (centralNames.get(entry.name) ?? 0) + 1);
  if (
    localNames.size !== centralNames.size ||
    [...localNames].some(([name, count]) => centralNames.get(name) !== count)
  )
    failure ??= Error("The Orbsie archive has inconsistent ZIP entries.");
  if (failure) throw failure;
  return files;
}

async function sha256(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest("SHA-256", copy.buffer),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function committedImport(project: Project): Project {
  const entities = projectPlaybackEntities(project);
  if (entities.some((entity) => entity.stage !== "ready"))
    throw Error(
      "The project contains unfinished entities and cannot be imported.",
    );
  if (entities.some((entity) => !entity.geometry))
    throw Error("The project contains entities with missing geometry.");
  if (
    entities.some(
      (entity) =>
        entity.geometry?.kind === "generated" && !entity.geometry.model,
    )
  )
    throw Error("The project contains an unfinished generated model.");
  return projectSchema.parse({ ...project, messages: [] });
}

/** Read a browser-side Orbsie export without extracting or executing its runtime. */
export async function readOrbArchive(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<{ project: Project; models: GeneratedModel[] }> {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength > MAX_ORB_ARCHIVE_BYTES
  )
    throw Error("The Orbsie archive is too large.");

  const projectEntry = extractSelected(
    bytes,
    new Map([[PROJECT_FILE, { maxBytes: MAX_PROJECT_JSON_BYTES }]]),
  ).get(PROJECT_FILE);
  if (!projectEntry) throw Error("The Orbsie archive is missing project.json.");

  const rawProject = parseJson(
    projectEntry,
    "project metadata",
    MAX_PROJECT_JSON_BYTES,
  );
  await resolveEditorCatalogForProjects([rawProject], signal);
  const project = committedImport(projectSchema.parse(rawProject));
  const references = new Map<
    string,
    ReturnType<typeof generatedModelMetadataSchema.parse>
  >();
  for (const entity of projectPlaybackEntities(project)) {
    const geometry = entity.geometry;
    if (geometry?.kind !== "generated" || !geometry.model) continue;
    const metadata = generatedModelMetadataSchema.parse(geometry.model);
    const previous = references.get(metadata.sha256);
    if (previous && !sameGeneratedProvenance(previous, metadata))
      throw Error("Generated model references contain conflicting provenance.");
    references.set(metadata.sha256, previous ?? metadata);
  }

  if (references.size === 0) return { project, models: [] };

  const selected = new Map<string, SelectedEntry>([
    [
      GENERATED_MANIFEST,
      { maxBytes: MAX_GENERATED_MANIFEST_BYTES, budget: "generated" },
    ],
  ]);
  for (const hash of references.keys())
    selected.set(generatedModelPath(hash), {
      maxBytes: MAX_GENERATED_MODEL_BYTES,
      budget: "generated",
    });

  const entries = extractSelected(bytes, selected);
  const manifestBytes = entries.get(GENERATED_MANIFEST);
  if (!manifestBytes) throw Error("The generated model manifest is missing.");
  const manifest = generatedManifestSchema.parse(
    parseJson(
      manifestBytes,
      "generated model manifest",
      MAX_GENERATED_MANIFEST_BYTES,
    ),
  );
  const manifestModels = new Map<string, (typeof manifest.models)[number]>();
  for (const metadata of manifest.models) {
    const previous = manifestModels.get(metadata.sha256);
    if (previous)
      throw Error("The generated model manifest contains duplicate models.");
    manifestModels.set(metadata.sha256, metadata);
  }
  if (manifestModels.size !== references.size)
    throw Error("The generated model manifest does not match this project.");

  const models: GeneratedModel[] = [];
  let generatedTotal = manifestBytes.byteLength;
  for (const [hash, expected] of references) {
    const manifested = manifestModels.get(hash);
    if (!manifested || !sameGeneratedProvenance(expected, manifested))
      throw Error(
        `The generated model manifest provenance for ${hash} is invalid.`,
      );
    const glb = entries.get(generatedModelPath(hash));
    if (!glb) throw Error(`The generated model ${hash} is missing.`);
    const metadata = generatedModelMetadataSchema.parse(manifested);
    if (
      metadata.sha256 !== hash ||
      metadata.bytes !== glb.byteLength ||
      (await sha256(glb)) !== hash
    )
      throw Error(`The generated model ${hash} failed its integrity check.`);
    validateGeneratedGLB(glb, metadata.bounds);
    generatedTotal += glb.byteLength;
    if (generatedTotal > MAX_GENERATED_BUNDLE_BYTES)
      throw Error("Generated models exceed the 6 MiB export budget.");
    models.push({ metadata, glb });
  }

  return { project, models };
}
