import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import { evaluateBrowserProceduralSource } from "../src/lib/browser-procedural-evaluator";
import { hashBrowserProceduralSource } from "../src/lib/browser-procedural";
import { validateGeneratedGLB } from "../src/lib/generated-glb";
import { blankProject } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
import { executeSceneReview } from "../src/lib/server/scene-review-execution";
import { generateCommands } from "../src/lib/server/generation";
import { createManifoldPreflight } from "../src/lib/server/manifold-preflight";

function tableRecipe(topHeight: number, join: "compose" | "union" = "compose") {
  return parseBrowserModelRecipe({
    version: 1,
    revision: 0,
    output: "assembly",
    nodes: [
      { id: "base", kind: "box", size: [1, 1, 1] },
      { id: "top", kind: "box", size: [2, 0.2, 2] },
      {
        id: "raised-top",
        kind: "transform",
        input: "top",
        position: [0, topHeight, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      join === "compose"
        ? { id: "assembly", kind: "compose", inputs: ["base", "raised-top"] }
        : {
            id: "assembly",
            kind: "boolean",
            operation: "union",
            operands: ["base", "raised-top"],
          },
    ],
  });
}

/** A wall whose new build reaches 150 m, beyond the ±100 m model space. */
function oversizedWallRecipe() {
  return parseBrowserModelRecipe({
    version: 1,
    revision: 0,
    output: "wall",
    nodes: [
      { id: "slab", kind: "box", size: [100, 1, 1] },
      {
        id: "wall",
        kind: "transform",
        input: "slab",
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [3, 1, 1],
      },
    ],
  });
}

const OVERSIZED_WALL_REJECTION =
  "[browser-modeling-kernel] node wall: output reaches 150 m > ±100 m model space; lower its scale or move it closer to the origin.";

describe("Node Manifold preflight", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["scripts/build-modeling-worker.mjs"]);
  });

  it("evaluates the packaged WASM and reports the browser kernel's exact rejection", async () => {
    const worker = createManifoldPreflight(new AbortController().signal);
    try {
      await expect(worker.validate(tableRecipe(0.7))).resolves.toEqual({
        status: "valid",
      });
      // A touching compose now merges with a warning instead of failing.
      await expect(worker.validate(tableRecipe(0.6))).resolves.toEqual({
        status: "valid",
      });
      await expect(worker.validate(oversizedWallRecipe())).resolves.toEqual({
        status: "rejected",
        message: OVERSIZED_WALL_REJECTION,
      });
      await expect(
        worker.validate(tableRecipe(0.58, "union")),
      ).resolves.toEqual({
        status: "valid",
      });
    } finally {
      await worker.close();
    }
  });

  it("preserves geometry errors raised while creating profiles", async () => {
    const recipe = parseBrowserModelRecipe({
      version: 1,
      revision: 0,
      output: "beveled",
      nodes: [
        {
          id: "beveled",
          kind: "bevel",
          profile: [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ],
          depth: 1,
          radius: 1,
        },
      ],
    });
    const worker = createManifoldPreflight(new AbortController().signal);
    try {
      await expect(worker.validate(recipe)).resolves.toEqual({
        status: "rejected",
        message:
          "[browser-modeling-kernel] node beveled (bevel): Bevel radius must be less than half the extrusion depth.",
      });
    } finally {
      await worker.close();
    }
  });

  it("repairs rejected initial geometry from the accepted draft using one allotted Extended call", async () => {
    const entity = {
      id: "fixture",
      label: "Fixture",
      stage: "seed",
      color: "#557755",
      position: [0, 0, 0],
      scale: [1, 1, 1],
    };
    const setGeometry = (
      recipe: ReturnType<typeof parseBrowserModelRecipe>,
    ) => ({
      type: "set_geometry",
      id: entity.id,
      geometry: {
        kind: "generated",
        detail: "refined",
        collision: "none",
        job: { backend: "browser-manifold", recipe },
      },
    });
    const broken = setGeometry(oversizedWallRecipe());
    const fixed = setGeometry(tableRecipe(0.58, "union"));
    const commit = { type: "commit_revision", message: "Built the fixture." };
    const reply = (commands: unknown[]) =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: commands.map((command) => JSON.stringify(command)).join("\n") + "\n" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    const upstream = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        reply([{ type: "reserve_entity", entity }, broken, commit]),
      )
      .mockResolvedValueOnce(reply([fixed, commit]));
    const claim = vi.fn(async () => ({ remainingReviewCalls: 8 }));
    try {
      const stream = await generateCommands({
        provider: "gateway",
        model: "deepseek/deepseek-v4.1-flash-1017",
        key: "synthetic-gateway-key",
        prompt: "Build a connected display stand.",
        project: blankProject(),
        browserModeling: true,
        maxTokens: 4096,
        signal: new AbortController().signal,
        claimGenerationContinuation: claim,
      });
      const commands = (await new Response(stream).text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(commands).toMatchObject([
        { type: "reserve_entity" },
        { type: "authoring_repair", version: 1, remainingReviewCalls: 8 },
        fixed,
        commit,
      ]);
      expect(claim).toHaveBeenCalledOnce();
      expect(upstream).toHaveBeenCalledTimes(2);
      const body = JSON.parse(String(upstream.mock.calls[1][1]?.body));
      expect(body.max_tokens).toBe(4096);
      expect(JSON.parse(body.messages.at(-1).content)).toMatchObject({
        modelBuildError: expect.stringContaining("model space"),
        rejectedCommand: broken,
        project: {
          entities: [expect.objectContaining({ id: entity.id, stage: "seed" })],
        },
      });
    } finally {
      upstream.mockRestore();
    }
  });

  it("bakes the same mesh from a procedural source and its editor recipe", async () => {
    const source = {
      version: 1,
      language: "quickjs",
      seed: 13,
      code: "({version:1, revision:0, output:'box', nodes:[{id:'box', kind:'box', size:[2,3,4]}]})",
    } as const;
    const worker = createManifoldPreflight(new AbortController().signal);
    try {
      const recipe = await evaluateBrowserProceduralSource(source);
      const fromRecipe = await worker.bake(
        { backend: "browser-manifold", recipe },
        "#504030",
      );
      const fromSource = await worker.bake(
        { backend: "browser-procedural", source },
        "#504030",
      );
      if (fromRecipe.status !== "baked" || fromSource.status !== "baked")
        throw Error(
          `Expected both modeling jobs to bake, got ${fromRecipe.status} and ${fromSource.status}`,
        );
      expect(fromSource.recipe).toEqual(recipe);
      expect(fromSource.metadata.sha256).toEqual(fromRecipe.metadata.sha256);
      expect(fromSource.glb).toEqual(fromRecipe.glb);
      expect(fromSource.summary).toMatchObject({
        dimensionsMeters: [2, 3, 4],
        connectedComponents: 1,
        triangleCount: 12,
      });
      expect(() =>
        validateGeneratedGLB(fromSource.glb, fromSource.metadata.bounds),
      ).not.toThrow();
    } finally {
      await worker.close();
    }
  });

  it("binds a baked correction and rejects a separate invalid solid without replacing the original", async () => {
    const project = blankProject();
    project.entities = [
      {
        id: "body",
        label: "Body",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#406050",
        stage: "ready",
        geometry: { kind: "rock", detail: "refined" },
      },
    ];
    const source = {
      version: 1,
      language: "quickjs",
      seed: 17,
      code: "({version:1,revision:0,output:'body',nodes:[{id:'body',kind:'box',size:[2,1,1]}]})",
    } as const;
    const reply = (job: unknown) =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                version: 1,
                projectId: project.id,
                reviewedRevision: project.revision,
                scope: "structural-only",
                verdict: "revise",
                summary: "Widen the body.",
                issues: [
                  { summary: "The body is too narrow.", entityIds: ["body"] },
                ],
                corrections: [
                  {
                    type: "set_geometry",
                    id: "body",
                    geometry: {
                      kind: "generated",
                      detail: "refined",
                      collision: "none",
                      job,
                    },
                  },
                ],
              }),
            },
            finish_reason: "stop",
          },
        ],
      });
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(reply({ backend: "browser-procedural", source }))
      .mockResolvedValueOnce(
        reply({ backend: "browser-manifold", recipe: oversizedWallRecipe() }),
      );
    const input = {
      project,
      provider: "gateway",
      model: "deepseek/deepseek-v4.1-flash-1017",
      key: "synthetic-review-key",
      browserModeling: true,
      prompt: "Make the body wider.",
      phase: "review",
      signal: new AbortController().signal,
    } as const;
    try {
      const result = await executeSceneReview(input);
      const verified = result.geometryCheck;
      if (verified?.status !== "baked")
        throw Error("Expected a baked correction bound to the review.");
      expect((await createSceneBinding(verified.project)).digest).toBe(
        result.binding.digest,
      );
      const corrected = verified.project.entities[0].geometry;
      expect(corrected).toMatchObject({
        kind: "generated",
        job: {
          authoring: { sourceHash: await hashBrowserProceduralSource(source) },
        },
      });
      if (corrected?.kind !== "generated" || !corrected.model)
        throw Error("Expected generated model metadata.");
      expect(verified.assets.get(corrected.model.sha256)?.metadata).toEqual(
        corrected.model,
      );
      expect(verified.measurements.get("body")?.dimensionsMeters).toEqual([
        2, 1, 1,
      ]);
      expect(JSON.stringify(result.corrections)).not.toContain(
        corrected.model.sha256,
      );
      await expect(executeSceneReview(input)).rejects.toMatchObject({
        code: "correction-geometry",
      });
      expect(project.entities[0].geometry).toEqual({
        kind: "rock",
        detail: "refined",
      });
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      fetcher.mockRestore();
    }
  });

  it("terminates a worker on timeout or request cancellation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const terminate = vi.spyOn(Worker.prototype, "terminate");
    const controller = new AbortController();
    const worker = createManifoldPreflight(controller.signal);
    try {
      const timedOut = worker.validate(tableRecipe(0.7));
      vi.advanceTimersByTime(2_000);
      expect(terminate).toHaveBeenCalledTimes(1);
      await expect(timedOut).resolves.toEqual({ status: "unavailable" });

      const aborted = worker.validate(tableRecipe(0.7));
      controller.abort();
      expect(terminate).toHaveBeenCalledTimes(2);
      await expect(aborted).resolves.toEqual({ status: "unavailable" });
    } finally {
      await worker.close();
      terminate.mockRestore();
      vi.useRealTimers();
    }
  });

  it("reports a real geometry rejection after waiting for an occupied slot", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const signal = new AbortController().signal;
    const runs = Array.from({ length: 3 }, () =>
      createManifoldPreflight(signal),
    );
    const [first, second, waiting] = runs;
    try {
      const active = [
        first.validate(tableRecipe(0.7)),
        second.validate(tableRecipe(0.7)),
      ];
      const queued = waiting.validate(oversizedWallRecipe());
      vi.advanceTimersByTime(100);

      await expect(queued).resolves.toEqual({
        status: "rejected",
        message: OVERSIZED_WALL_REJECTION,
      });
      await expect(Promise.all(active)).resolves.toEqual([
        { status: "valid" },
        { status: "valid" },
      ]);
    } finally {
      await Promise.all(runs.map((run) => run.close()));
      vi.useRealTimers();
    }
  });
});
