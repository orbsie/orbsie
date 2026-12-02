import { compareAssemblyBounds } from "./assembly-inspection";
import {
  assemblyFitSchema,
  MAX_ASSEMBLY_FIT_PAIRS,
  type AssemblyFit,
  type AssemblyFitPairIds,
} from "./assembly-fit";
import type { AssemblySolidInput } from "./assembly-solid-kernel";
import type {
  BrowserAssemblyFitRequest,
  BrowserAssemblyFitResponse,
} from "./browser-modeling-worker";
import { createGeneratedGeometryLoader } from "./generated-geometry";
import type { Project } from "./protocol";
import { resolveRuntimeScene } from "./scene-runtime";
import { transformBounds } from "./scene-transform";

const MAX_CORNERS = 48_000;
const ASSEMBLY_FIT_TIMEOUT_MS = 2_500;

function fitCandidates(
  project: Project,
  selected: string | undefined,
  trackedPairs?: readonly AssemblyFitPairIds[],
) {
  const scene = resolveRuntimeScene(project);
  const parents = new Map(
    (project.groups ?? []).map(({ id, parentId }) => [id, parentId]),
  );
  const parts = project.entities.flatMap((entity) => {
    const metadata =
      entity.stage === "ready" && entity.geometry?.kind === "generated"
        ? entity.geometry.model
        : undefined;
    const world = scene.entities.get(entity.id)?.worldMatrix;
    if (
      (!trackedPairs && !entity.parentId) ||
      metadata?.source !== "browser-manifold" ||
      !world
    )
      return [];
    const ancestry = new Set<string>();
    for (
      let id: string | null | undefined = entity.parentId;
      id && !ancestry.has(id);
      id = parents.get(id)
    )
      ancestry.add(id);
    return [
      {
        entityId: entity.id,
        sha256: metadata.sha256,
        matrix: world.toArray(),
        bounds: transformBounds(world, metadata.bounds),
        ancestry,
      },
    ];
  });
  if (trackedPairs) {
    const byId = new Map(parts.map((part) => [part.entityId, part]));
    return trackedPairs
      .slice(0, MAX_ASSEMBLY_FIT_PAIRS)
      .flatMap(([leftId, rightId]) => {
        const left = byId.get(leftId);
        const right = byId.get(rightId);
        return left && right ? [{ parts: [left, right] as const }] : [];
      });
  }
  const candidates = [];
  for (const [index, left] of parts.entries()) {
    for (let next = index + 1; next < parts.length; next++) {
      const right = parts[next];
      if (![...left.ancestry].some((group) => right.ancestry.has(group)))
        continue;
      const { gap } = compareAssemblyBounds(left.bounds, right.bounds);
      if (gap > 1) continue;
      candidates.push({
        parts: [left, right] as const,
        gap,
        selected: left.entityId === selected || right.entityId === selected,
      });
    }
  }
  candidates.sort(
    (a, b) => Number(b.selected) - Number(a.selected) || a.gap - b.gap,
  );
  return candidates;
}

function runFitWorker(
  pairs: BrowserAssemblyFitRequest["pairs"],
  signal: AbortSignal,
) {
  type Result = BrowserAssemblyFitResponse["result"];
  if (!pairs.length || signal.aborted) return Promise.resolve<Result[]>([]);
  return new Promise<Result[]>((resolve) => {
    const worker = new Worker("/modeling/worker.js", { type: "module" });
    const results: Result[] = [];
    let completed = 0;
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", finish);
      resolve(results);
    };
    signal.addEventListener("abort", finish, { once: true });
    worker.onerror = finish;
    worker.onmessageerror = finish;
    worker.onmessage = ({ data }: MessageEvent<BrowserAssemblyFitResponse>) => {
      if (data?.type !== "assembly-fit-result") return finish();
      results[data.index] = data.result;
      if (++completed === pairs.length) finish();
    };
    const buffers = new Set<Transferable>();
    for (const pair of pairs)
      for (const input of pair) {
        buffers.add(input.positions.buffer as ArrayBuffer);
        if (input.indices) buffers.add(input.indices.buffer as ArrayBuffer);
      }
    try {
      worker.postMessage(
        { type: "assembly-fit", pairs } satisfies BrowserAssemblyFitRequest,
        [...buffers],
      );
    } catch {
      finish();
    }
  });
}

/** Compute from the same content-addressed mesh decoded for the renderer. */
export async function measureAssemblyFit(
  project: Project,
  selected: string | undefined,
  parentSignal: AbortSignal,
  trackedPairs?: readonly AssemblyFitPairIds[],
): Promise<AssemblyFit | undefined> {
  if (
    parentSignal.aborted ||
    typeof Worker === "undefined" ||
    (!trackedPairs && !project.groups?.length)
  )
    return undefined;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, parentSignal]);
  const timeout = setTimeout(() => controller.abort(), ASSEMBLY_FIT_TIMEOUT_MS);
  const loader = createGeneratedGeometryLoader({
    maxVertices: MAX_CORNERS,
    maxGeometryBytes: 8 * 1024 * 1024,
    maxCacheEntries: 1,
  });
  try {
    const candidates = fitCandidates(project, selected, trackedPairs);
    if (!candidates.length) return undefined;
    const pending = new Map<
      string,
      Promise<Omit<AssemblySolidInput, "matrix"> | undefined>
    >();
    const loadMesh = (sha256: string) => {
      let mesh = pending.get(sha256);
      if (!mesh) {
        mesh = loader.load(sha256, { signal }).then(
          ({ geometry, release }) => {
            try {
              const positions = geometry.getAttribute("position");
              const indices = geometry.getIndex();
              if (
                positions.count > MAX_CORNERS ||
                (indices?.count ?? 0) > MAX_CORNERS
              )
                return undefined;
              return {
                positions: new Float32Array(positions.array),
                ...(indices ? { indices: new Uint32Array(indices.array) } : {}),
              };
            } finally {
              release();
            }
          },
          () => undefined,
        );
        pending.set(sha256, mesh);
      }
      return mesh;
    };
    const batch: BrowserAssemblyFitRequest["pairs"] = [];
    const entries = [];
    for (const { parts } of candidates.slice(0, MAX_ASSEMBLY_FIT_PAIRS)) {
      const [
        { entityId: leftId, sha256: leftHash, matrix: leftMatrix },
        { entityId: rightId, sha256: rightHash, matrix: rightMatrix },
      ] = parts;
      const [left, right] = await Promise.all([
        loadMesh(leftHash),
        loadMesh(rightHash),
      ]);
      const identity: AssemblyFit["pairs"][number]["parts"] = [
        { entityId: leftId, sha256: leftHash, worldMatrix: leftMatrix },
        { entityId: rightId, sha256: rightHash, worldMatrix: rightMatrix },
      ];
      if (!left || !right) {
        entries.push({ identity });
        continue;
      }
      const index =
        batch.push([
          { ...left, matrix: leftMatrix },
          { ...right, matrix: rightMatrix },
        ]) - 1;
      entries.push({ identity, index });
    }
    const results = await runFitWorker(batch, signal);
    if (parentSignal.aborted) return undefined;
    const parsed = assemblyFitSchema.safeParse({
      projectId: project.id,
      revision: project.revision,
      basis: "resting-baked-solids",
      candidatePairCount: trackedPairs?.length ?? candidates.length,
      pairs: entries.map(({ identity: parts, index }) => ({
        parts,
        result: (index === undefined ? undefined : results[index]) ?? {
          status: "inconclusive",
          reason: signal.aborted
            ? "measurement-timeout"
            : index === undefined
              ? "mesh-unavailable"
              : "kernel-error",
        },
      })),
    });
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Optional evidence cannot prevent generation on an unsupported device.
    return undefined;
  } finally {
    clearTimeout(timeout);
    loader.dispose();
  }
}
