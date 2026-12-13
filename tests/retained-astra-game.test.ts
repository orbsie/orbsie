import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import Module from "manifold-3d";
import { expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { BROWSER_MANIFOLD_KERNEL_VERSION } from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import {
  canonicalBrowserProceduralSource,
  hashBrowserProceduralSource,
} from "../src/lib/browser-procedural";
import { evaluateBrowserProceduralSource } from "../src/lib/browser-procedural-evaluator";
import { describeGeneratedModel } from "../src/lib/generated-models";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import {
  applyOperation,
  blankProject,
  commandSchema,
  type Cursor,
  parseModelCommandForProcessing,
} from "../src/lib/protocol";

async function loadAstraArtifact() {
  const artifact = await readFile(
    "docs/evidence/oneshot-integration-20261213/live-astra/create-commands.json",
    "utf8",
  );
  const records = JSON.parse(artifact) as unknown[];
  const wasm = await Module();
  wasm.setup();
  let project = {
    ...blankProject(),
    id: "03302d55-86df-4558-ab00-36278098a723",
    seed: 319,
  };
  let cursor: Cursor = { runId: "astra-replay", sequence: 0, seen: new Set() };
  let verification: GameVerificationPlan | undefined;
  for (const record of records) {
    const raw = parseModelCommandForProcessing(record, false, true, project);
    let command;
    if (raw.type === "set_geometry" && raw.geometry.kind === "generated") {
      const { job } = raw.geometry;
      if (!("backend" in job))
        throw Error("Expected the original browser modeling job.");
      const source =
        job.backend === "browser-procedural"
          ? canonicalBrowserProceduralSource(job.source)
          : undefined;
      const recipe =
        job.backend === "browser-manifold"
          ? job.recipe
          : await evaluateBrowserProceduralSource(job.source);
      const color =
        project.entities.find(({ id }) => id === raw.id)?.color ?? "#6ead60";
      const evaluation = evaluateManifoldBrowserModelRecipe(recipe, wasm);
      const baked = bakeBrowserModelGLB(evaluation, { color });
      const model = await describeGeneratedModel(baked, {
        source: "browser-manifold",
        kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
        bounds: evaluation.bounds,
      });
      command = commandSchema.parse({
        ...raw,
        geometry: {
          ...raw.geometry,
          job: {
            backend: "browser-manifold",
            recipe,
            ...(source
              ? {
                  authoring: {
                    source,
                    sourceHash: await hashBrowserProceduralSource(source),
                  },
                }
              : {}),
          },
          model,
        },
      });
    } else command = commandSchema.parse(raw);
    ({ project, cursor } = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        sequence: cursor.sequence + 1,
        operationId: String(cursor.sequence + 1),
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
    if (command.type === "commit_revision") verification = command.verification;
  }
  if (!verification)
    throw Error("The retained response has no verification suite.");
  return {
    project,
    verification,
    sourceHash: createHash("sha256").update(artifact).digest("hex"),
    commands: records.length,
  };
}

it("replays the retained Astra Clockwork Courier commands and unchanged verification", async () => {
  const { project, verification, sourceHash, commands } =
    await loadAstraArtifact();
  expect(commands).toBe(19);
  expect(sourceHash).toBe(
    "e41567f3071a544c3e377df4e47080b25c88ce73a3e8d8eff41568a0a18b6b0e",
  );
  expect(project.revision).toBe(19);
  expect(project.game?.spawn).toEqual([0, 0.42, 0]);
  const proposed = await runGameVerification(
    project,
    verification,
    AbortSignal.timeout(6000),
  );
  const manual = await runGameVerification(
    project,
    {
      version: 1,
      cases: [
        {
          id: "browser-observed-input",
          segments: [
            { frames: 1, held: [] },
            ...(["up", "right", "right", "down"] as const).flatMap(
              (direction) => [
                { frames: 1, held: [direction] },
                { frames: 12, held: [] },
              ],
            ),
          ],
          checks: [
            { type: "input-response" },
            { type: "collect-after-input", entityId: "key" },
            { type: "score", comparison: "eq", value: 5 },
            { type: "variable", name: "hasKey", comparison: "eq", value: 1 },
            { type: "outcome", outcome: "won" },
            { type: "input-dependent-win", neutralFrames: 180 },
            { type: "restart-replay" },
            {
              type: "grid-blocker",
              entityId: "courier-r2-c2",
              targetId: "dock",
            },
          ],
        },
        {
          id: "required-dynamic-passage",
          gridRoute: { targets: ["key", "dock"] },
          checks: [
            { type: "grid-blocker", entityId: "gate", targetId: "dock" },
          ],
        },
      ],
    },
    AbortSignal.timeout(6000),
  );
  expect(proposed.status).toBe("inconclusive");
  expect(proposed.cases[0]).toMatchObject({
    frames: 14,
    route: { status: "target-unavailable", completed: 1, total: 3 },
  });
  const winningTrace = manual.cases[0];
  expect(winningTrace.frames).toBe(41);
  expect(winningTrace.checks.map(({ status }) => status)).toEqual([
    "passed",
    "passed",
    "passed",
    "passed",
    "passed",
    "passed",
    "passed",
    "failed",
  ]);
  expect(winningTrace.checks.at(-1)?.blocker).toEqual({
    status: "passed",
    reason: "blocks-target",
    reachedAfterChange: false,
  });
  expect(manual.cases[1]).toMatchObject({
    frames: 41,
    route: { status: "passed", completed: 2, total: 2 },
    checks: [
      {
        type: "grid-blocker",
        status: "passed",
        blocker: {
          status: "passed",
          reason: "blocks-target",
          reachedAfterChange: true,
        },
      },
    ],
  });
});
