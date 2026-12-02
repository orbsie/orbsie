import { z } from "zod";
import {
  assemblyFitMatchesProject,
  assemblyFitPairIds,
  assemblyFitPairKey,
  type AssemblyFit,
  type AssemblyFitPair,
} from "./assembly-fit";
import { ASSEMBLY_CONTACT_TOLERANCE_METERS } from "./assembly-solid-kernel";
import type { Project } from "./protocol";

export const assemblyFitCheckSchema = z.union([
  z.strictObject({ kind: z.literal("contact") }),
  z.strictObject({
    kind: z.literal("minimum-clearance"),
    meters: z.number().gt(ASSEMBLY_CONTACT_TOLERANCE_METERS).max(1),
  }),
]);

export type AssemblyFitCheck = z.infer<typeof assemblyFitCheckSchema>;

export type AssemblyFitFinding = {
  summary: string;
  entityIds: readonly string[];
  assemblyFitCheck?: AssemblyFitCheck | null;
};

export function failedAssemblyFitCheck(
  finding: AssemblyFitFinding,
  fit: AssemblyFit | undefined,
): boolean | undefined {
  const check = finding.assemblyFitCheck;
  const [left, right] = finding.entityIds;
  if (
    !check ||
    !left ||
    !right ||
    left === right ||
    finding.entityIds.length !== 2
  )
    return undefined;
  const result = fit?.pairs.find(
    (pair) =>
      assemblyFitPairKey(assemblyFitPairIds(pair)) ===
      assemblyFitPairKey([left, right]),
  )?.result;
  if (!result || result.status === "inconclusive") return undefined;
  if (check.kind === "contact") return result.status !== "touching";
  if (result.status === "beyond-range")
    return result.minimumGapMeters < check.meters;
  return result.status !== "separated" || result.gapMeters < check.meters;
}

export function boundAssemblyFit(
  fit: AssemblyFit | undefined,
  project: Project,
) {
  return fit && assemblyFitMatchesProject(fit, project, true) ? fit : undefined;
}

export function compareAssemblyFit(
  before: AssemblyFit,
  after: AssemblyFit | undefined,
  afterRevision: number,
) {
  return {
    beforeRevision: before.revision,
    afterRevision,
    pairs: before.pairs.map((pair) => {
      const ids = assemblyFitPairIds(pair);
      return {
        entityIds: ids,
        before: pair,
        after:
          after?.pairs.find(
            (candidate) =>
              assemblyFitPairKey(assemblyFitPairIds(candidate)) ===
              assemblyFitPairKey(ids),
          ) ?? null,
      };
    }),
  };
}

export function describeAssemblyFit(
  result: AssemblyFitPair["result"] | undefined,
) {
  if (!result || result.status === "inconclusive") return "an unverified fit";
  const precision = (value: number) => Number(value.toPrecision(6)).toString();
  switch (result.status) {
    case "penetrating":
      return `${precision(result.overlapVolumeCubicMeters * 1e9)} mm³ overlap`;
    case "touching":
      return `contact with a measured gap of ${precision(result.gapMeters * 1_000)} mm`;
    case "separated":
      return `${precision(result.gapMeters * 1_000)} mm clearance`;
    case "beyond-range":
      return `at least ${result.minimumGapMeters} m clearance`;
  }
}
