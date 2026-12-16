import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Module from "manifold-3d";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  append: vi.fn(),
  cancel: vi.fn(),
  begin: vi.fn(),
  failNextDbUpdate: false,
  db: new Map<string, unknown>(),
}));

vi.mock("../src/lib/scene-review-capture", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/scene-review-capture")>(
    "../src/lib/scene-review-capture",
  )),
  captureSceneReview: mocks.capture,
}));
vi.mock("../src/lib/cloud-generation-journal", () => ({
  appendCloudGenerationOperation: mocks.append,
  cancelCloudGenerationRun: mocks.cancel,
}));
vi.mock("../src/lib/cloud-generated-models", () => ({
  uploadCloudGeneratedModels: vi.fn().mockResolvedValue(true),
  downloadCloudGeneratedModels: vi.fn().mockResolvedValue(true),
}));
vi.mock("idb-keyval", () => ({
  clear: async () => mocks.db.clear(),
  del: async (key: string) => mocks.db.delete(key),
  get: async (key: string) => structuredClone(mocks.db.get(key)),
  set: async (key: string, value: unknown) =>
    mocks.db.set(key, structuredClone(value)),
  update: async (key: string, change: (value: unknown) => unknown) => {
    if (mocks.failNextDbUpdate) {
      mocks.failNextDbUpdate = false;
      throw Error("Local save failed.");
    }
    mocks.db.set(key, structuredClone(change(mocks.db.get(key))));
  },
}));

import { measureAssemblySolidPair } from "../src/lib/assembly-solid-kernel";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import type {
  BrowserAssemblyFitRequest,
  BrowserObjectInspectionRequest,
} from "../src/lib/browser-modeling-worker";
import { decodeGeneratedGeometry } from "../src/lib/generated-geometry-core";
import {
  readGeneratedModel,
  saveGeneratedModel,
} from "../src/lib/generated-models";
import { modelingBuildingBlocks } from "../src/lib/modeling-building-blocks";
import { inspectObjectMesh } from "../src/lib/object-mesh-inspection";
import {
  sceneReviewStructuralObservationsSchema,
  validateSceneReviewStructuralObservations,
} from "../src/lib/server/scene-review-observations";
import { runGameVerification } from "../src/lib/authoring-playtest";
import type {
  GameVerificationWorkerRequest,
  GameVerificationWorkerResponse,
} from "../src/lib/game-verification-worker";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
} from "../src/lib/scene-binding";
import {
  applyOperation,
  blankProject,
  projectSchema,
  type Command,
  type Envelope,
} from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";
import { SceneReviewCaptureError } from "../src/lib/scene-review-capture";
import { authoringReviewIssueSummary } from "../src/lib/authoring-activity";
import {
  assertCloudJournalBaseline,
  authoringReviewEligibleForConnection,
  useOrb,
  type GenerationJournalConnection,
} from "../src/lib/store";
import type { GenerationRun } from "../src/lib/generation-journal";
import {
  clearGenerationDiagnostics,
  readGenerationDiagnostics,
} from "../src/lib/generation-diagnostics-client";

const authoringRunId = "11111111-1111-4111-8111-111111111111";
const connection = {
  provider: "free" as const,
  model: "",
  key: "",
  renderer: "software" as const,
  authoringReview: true,
};
const correction: Command = {
  type: "set_environment",
  sky: "#aabbff",
};

function initialCommands(project: ReturnType<typeof blankProject>): string {
  const id = project.entities[0]!.id;
  return (
    [
      { type: "set_material", id, color: "#ff66aa" },
      { type: "commit_revision", message: "Initial scene." },
    ]
      .map((command) => JSON.stringify(command))
      .join("\n") + "\n"
  );
}

function capture(project: ReturnType<typeof blankProject>) {
  return {
    image:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    width: 1,
    height: 1,
    byteLength: 114,
    renderer: "software" as const,
    projectId: project.id,
    revision: project.revision,
    readiness: {
      renderedRevision: project.revision,
      transitionSettled: true,
      readyAssetIds: project.entities.map((entity) => entity.id),
      pendingAssetIds: [],
      failedAssetIds: [],
    },
    errors: [],
  };
}

async function reviewReply(
  project: ReturnType<typeof blankProject>,
  verdict: "accept" | "revise",
  scope: "visual+structural" | "structural-only",
  options: {
    correction?: Command;
    remainingCalls?: number;
    final?: boolean;
    issueSummary?: string;
  } = {},
) {
  const binding = await createSceneBinding(project);
  const corrections =
    verdict === "revise" && !options.final
      ? [
          options.correction ?? correction,
          {
            type: "commit_revision" as const,
            message: "Review correction applied.",
          },
        ]
      : [];
  return {
    review: {
      version: 1,
      projectId: project.id,
      reviewedRevision: project.revision,
      scope,
      verdict,
      summary:
        verdict === "accept"
          ? "The scene is ready."
          : "The sky needs correction.",
      issues:
        verdict === "accept"
          ? []
          : [
              {
                summary: options.issueSummary ?? "Sky mismatch.",
                entityIds: [],
              },
            ],
      corrections:
        verdict === "accept" || options.final
          ? []
          : [options.correction ?? correction],
    },
    corrections,
    binding: { revision: binding.revision, digest: binding.digest },
    revision: binding.revision,
    digest: binding.digest,
    scope,
    remainingCalls:
      options.remainingCalls ?? (verdict === "accept" || options.final ? 0 : 1),
  };
}

function streamResponse(project: ReturnType<typeof blankProject>) {
  return new Response(initialCommands(project), {
    headers: {
      "Content-Type": "application/x-ndjson",
      "X-Orbsie-Authoring-Run-Id": authoringRunId,
      "X-Orbsie-Review-Image-Supported": "1",
    },
  });
}

function selectedRemovalResponse(selected: string) {
  const commands: Command[] = [
    { type: "remove_entity", id: selected },
    { type: "commit_revision", message: "Removed selected object." },
  ];
  return new Response(
    commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
    {
      headers: {
        "Content-Type": "application/x-ndjson",
        "X-Orbsie-Authoring-Run-Id": authoringRunId,
        "X-Orbsie-Review-Image-Supported": "1",
      },
    },
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function applyReviewCorrections(
  project: ReturnType<typeof blankProject>,
  commands: readonly Command[],
) {
  let current = project;
  let cursor = {
    runId: crypto.randomUUID(),
    sequence: 0,
    seen: new Set<string>(),
  };
  for (const command of commands) {
    const envelope: Envelope = {
      version: 1,
      projectId: current.id,
      runId: cursor.runId,
      sequence: cursor.sequence + 1,
      operationId: crypto.randomUUID(),
      baseRevision: current.revision,
      command,
    };
    const applied = applyOperation(current, envelope, cursor);
    current = applied.project;
    cursor = applied.cursor;
  }
  return current;
}

function partialReviewFetcher(
  options: {
    firstRemainingCalls?: number;
    secondRemainingCalls?: number;
    secondVerdict?: "accept" | "revise";
    issueSummaries?: string[];
  } = {},
) {
  let reviewCall = 0;
  return vi.fn<typeof fetch>(async (url, init) => {
    if (url === "/api/generate")
      return streamResponse(JSON.parse(String(init?.body)).project);
    const body = JSON.parse(String(init?.body));
    const scope = body.reviewImage ? "visual+structural" : "structural-only";
    if (body.phase === "final-review") {
      const response = await reviewReply(body.project, "revise", scope, {
        final: true,
        issueSummary: options.issueSummaries?.[reviewCall],
      });
      return Response.json(response);
    }
    if (body.phase !== "review")
      throw Error("Unexpected authoring review phase.");

    const ordinal = reviewCall++;
    if (ordinal > 1 || (ordinal === 1 && options.firstRemainingCalls === 1))
      throw Error("The review loop exceeded its admitted calls.");
    const secondPass = ordinal === 1;
    const verdict = secondPass ? (options.secondVerdict ?? "revise") : "revise";
    const response = await reviewReply(body.project, verdict, scope, {
      correction: secondPass
        ? { type: "set_environment", sky: "#ccddaa" }
        : correction,
      issueSummary: options.issueSummaries?.[ordinal],
      remainingCalls:
        verdict === "accept"
          ? 0
          : secondPass
            ? (options.secondRemainingCalls ?? 1)
            : (options.firstRemainingCalls ?? 2),
    });
    if (response.review.verdict === "accept") return Response.json(response);
    const corrected = applyReviewCorrections(
      body.project,
      response.corrections,
    );
    const binding = await createSceneBinding(corrected);
    return Response.json({
      ...response,
      binding: { revision: binding.revision, digest: binding.digest },
      revision: binding.revision,
      digest: binding.digest,
    });
  });
}

function journal(): GenerationJournalConnection {
  const runs = new Map<string, GenerationRun>();
  return {
    isCurrent: () => true,
    begin: async (project, runId, prompt, selected) => {
      const run: GenerationRun = {
        id: runId,
        projectId: project.id,
        sequence: 0,
        state: "running",
        checkpoint: project,
        prompt,
        selected,
        baseRevision: project.revision,
        cloudBaselineCurrent: true,
      };
      runs.set(runId, run);
      mocks.begin(run);
      return run;
    },
  };
}

beforeEach(async () => {
  mocks.capture.mockReset();
  mocks.append.mockReset();
  mocks.cancel.mockReset().mockResolvedValue(undefined);
  mocks.begin.mockReset();
  mocks.failNextDbUpdate = false;
  mocks.db.clear();
  vi.stubGlobal("Worker", class {});
  const project = {
    ...blankProject(),
    entities: [fixtureEntities()[0]!],
  };
  await useOrb.getState().load(project);
  mocks.capture.mockImplementation(
    async (request: { projectId: string; revision: number }) =>
      capture({
        ...useOrb.getState().project,
        id: request.projectId,
        revision: request.revision,
      }),
  );
  mocks.append.mockImplementation(
    async (envelope: Envelope) =>
      ({
        id: envelope.runId,
        projectId: envelope.projectId,
        sequence: envelope.sequence,
        state:
          envelope.command.type === "commit_revision" ? "complete" : "running",
        checkpoint: applyOperation(useOrb.getState().project, envelope, {
          runId: envelope.runId,
          sequence: envelope.sequence - 1,
          seen: new Set(),
        }).project,
        prompt: "review",
        baseRevision: 0,
        cloudBaselineCurrent: true,
      }) satisfies GenerationRun,
  );
});

afterEach(() => {
  useOrb.getState().stop();
  vi.unstubAllGlobals();
});

describe("automatic assembly fit repair", () => {
  it.each([
    "passed",
    "failed",
    "unavailable",
    "stale",
    "intentional overlap",
    "beyond-range",
  ] as const)(
    "handles %s using real baked pin and sleeve triangles",
    async (outcome) => {
      const manifold = await Module();
      manifold.setup();
      const color = "#908871";
      const templates = modelingBuildingBlocks.assemblyConnections.parts;
      const initialX = 0.04;
      const entities = await Promise.all(
        (["sleeve", "pin"] as const).map(async (id) => {
          const template = templates[id];
          const mesh = evaluateManifoldBrowserModelRecipe(
            template.recipe,
            manifold,
          );
          const model = await saveGeneratedModel(
            bakeBrowserModelGLB(mesh, { color }),
            {
              source: "browser-manifold",
              kernelVersion: "3.3.2",
              bounds: mesh.bounds,
            },
          );
          return {
            id,
            label: id === "pin" ? "Pin" : "Sleeve",
            parentId: "fitting",
            stage: "ready",
            color,
            position: id === "pin" ? [initialX, 0.45, 0] : template.position,
            scale: [1, 1, 1],
            geometry: {
              kind: "generated",
              detail: "refined",
              job: { backend: "browser-manifold", recipe: template.recipe },
              model,
            },
          };
        }),
      );
      const initialProject = projectSchema.parse({
        ...blankProject(),
        entities,
        groups: [
          {
            id: "fitting",
            label: "Fitting",
            position: [0, 0, 0],
            scale: [1, 1, 1],
          },
        ],
      });
      await useOrb.getState().load(initialProject);
      const requests: Array<{
        project: typeof initialProject;
        structuralObservations: ReturnType<
          typeof sceneReviewStructuralObservationsSchema.parse
        >;
        feedback?: string;
      }> = [];
      class FixtureWorker {
        onmessage?: (event: { data: unknown }) => void;
        onerror?: () => void;
        constructor(private readonly url: string) {}
        terminate() {}
        postMessage(
          data:
            | BrowserAssemblyFitRequest
            | BrowserObjectInspectionRequest
            | {
                hash: string;
                maxVertices: number;
                maxGeometryBytes: number;
              },
        ) {
          void this.respond(data).catch(() => this.onerror?.());
        }
        private async respond(
          data:
            | BrowserAssemblyFitRequest
            | BrowserObjectInspectionRequest
            | {
                hash: string;
                maxVertices: number;
                maxGeometryBytes: number;
              },
        ) {
          if ("hash" in data) {
            expect(this.url).toBe("/player/generated-geometry-worker.js");
            const { glb } = await readGeneratedModel(data.hash);
            const geometry = await decodeGeneratedGeometry(
              glb,
              data.hash,
              data.maxVertices,
              data.maxGeometryBytes,
            );
            this.onmessage?.({
              data: {
                attributes: geometry.attributes,
                box: geometry.boundingBox,
                sphere: geometry.boundingSphere,
                userData: geometry.userData,
              },
            });
            geometry.dispose();
          } else if (data.type === "assembly-fit") {
            for (const [index, [left, right]] of data.pairs.entries()) {
              if (requests.length === 1 && outcome === "stale") {
                const staged = useOrb.getState().project;
                useOrb.setState({ project: { ...staged } });
              }
              const result =
                requests.length === 1 && outcome === "unavailable"
                  ? { status: "inconclusive", reason: "kernel-error" }
                  : measureAssemblySolidPair(manifold, left, right);
              this.onmessage?.({
                data: { type: "assembly-fit-result", index, result },
              });
            }
          } else {
            this.onmessage?.({
              data: {
                type: "object-mesh-summaries",
                summaries: data.meshes.map(({ positions, indices }) =>
                  inspectObjectMesh(positions, indices),
                ),
              },
            });
          }
        }
      }
      vi.stubGlobal("Worker", FixtureWorker);

      const correction: Command =
        outcome === "intentional overlap"
          ? { type: "set_label", id: "pin", label: "Marked Pin" }
          : {
              type: "set_transform",
              id: "pin",
              position: [
                outcome === "beyond-range"
                  ? 3
                  : outcome === "failed"
                    ? 0.03
                    : 0,
                0.45,
                0,
              ],
            };
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        const body = JSON.parse(String(init?.body));
        if (url === "/api/generate") return streamResponse(body.project);
        const project = projectSchema.parse(body.project);
        const structuralObservations =
          sceneReviewStructuralObservationsSchema.parse(
            body.structuralObservations,
          );
        validateSceneReviewStructuralObservations(
          project,
          structuralObservations,
        );
        requests.push({
          project,
          structuralObservations,
          feedback: body.feedback,
        });
        const scope = body.reviewImage
          ? "visual+structural"
          : "structural-only";
        if (body.phase === "final-review")
          return Response.json(await reviewReply(project, "accept", scope));
        const response = await reviewReply(project, "revise", scope, {
          correction,
          remainingCalls: 1,
        });
        const candidate = applyReviewCorrections(project, response.corrections);
        const { revision, digest } = await createSceneBinding(candidate);
        return Response.json({
          ...response,
          binding: { revision, digest },
          revision,
          digest,
          review: {
            ...response.review,
            issues: [
              {
                summary:
                  outcome === "intentional overlap"
                    ? "Label the pin."
                    : outcome === "beyond-range"
                      ? "The pin should make surface contact with the sleeve."
                      : "The pin needs at least 5 mm of clearance inside the sleeve.",
                entityIds:
                  outcome === "intentional overlap"
                    ? ["pin"]
                    : ["pin", "sleeve"],
                ...(outcome === "intentional overlap"
                  ? {}
                  : {
                      assemblyFitCheck:
                        outcome === "beyond-range"
                          ? { kind: "contact" }
                          : { kind: "minimum-clearance", meters: 0.005 },
                    }),
              },
            ],
          },
        });
      });
      vi.stubGlobal("fetch", fetcher);
      await useOrb
        .getState()
        .run(
          outcome === "intentional overlap"
            ? "Label the pin while keeping the deliberate interference fit."
            : outcome === "beyond-range"
              ? "Keep the pin in surface contact with the sleeve."
              : "Give the pin at least 5 mm of clearance inside the sleeve.",
          connection,
        );

      const before = requests[0];
      expect(before?.structuralObservations.stagedAssemblyFitRepair).toBe(true);
      const beforeFit = before.structuralObservations.assemblyFit!;
      expect(beforeFit.pairs).toHaveLength(1);
      expect(beforeFit.pairs[0].result).toMatchObject({
        status: "penetrating",
      });
      expect(beforeFit.pairs[0].parts.map(({ entityId }) => entityId)).toEqual([
        "sleeve",
        "pin",
      ]);
      expect(beforeFit.pairs[0].parts[1].worldMatrix?.[12]).toBe(initialX);
      if (outcome === "stale") {
        expect(requests).toHaveLength(1);
      } else {
        expect(requests).toHaveLength(2);
        const after = requests[1];
        const afterFit = after.structuralObservations.assemblyFit!;
        expect(afterFit.pairs[0].parts.map(({ sha256 }) => sha256)).toEqual(
          beforeFit.pairs[0].parts.map(({ sha256 }) => sha256),
        );
        const comparison = after.feedback
          ?.split("\n")
          .find((line) => line.startsWith("ASSEMBLY FIT BEFORE AND AFTER: "));
        expect(
          JSON.parse(
            comparison!.slice("ASSEMBLY FIT BEFORE AND AFTER: ".length),
          ),
        ).toEqual({
          beforeRevision: beforeFit.revision,
          afterRevision: afterFit.revision,
          pairs: [
            {
              entityIds: ["sleeve", "pin"],
              before: beforeFit.pairs[0],
              after: afterFit.pairs[0],
            },
          ],
        });
        if (outcome === "passed") {
          expect(afterFit.pairs[0].result).toMatchObject({
            status: "separated",
          });
          const result = afterFit.pairs[0].result;
          if (result.status === "separated")
            expect(result.gapMeters).toBeCloseTo(0.00995, 5);
          expect(
            useOrb.getState().authoringActivity.map(({ message }) => message),
          ).toEqual(
            expect.arrayContaining([
              expect.stringMatching(
                /^Measured fit for Sleeve and Pin changed from .* mm³ overlap to .* mm clearance\./,
              ),
            ]),
          );

          // Even with the newest revision and the same hashes, the old placement is stale.
          expect(() =>
            validateSceneReviewStructuralObservations(after.project, {
              ...after.structuralObservations,
              assemblyFit: { ...beforeFit, revision: afterFit.revision },
            }),
          ).toThrow("another scene revision");
        } else if (outcome === "beyond-range") {
          expect(afterFit.pairs[0].result).toEqual({
            status: "beyond-range",
            minimumGapMeters: 1,
          });
        } else {
          expect(afterFit.pairs[0].result).toMatchObject({
            status: outcome === "unavailable" ? "inconclusive" : "penetrating",
          });
        }
      }
      const saved = useOrb.getState().project;
      const library = mocks.db.get("orbsie-library") as Record<
        string,
        typeof initialProject
      >;
      expect(library[saved.id]).toEqual(saved);
      const expected =
        outcome === "passed" || outcome === "intentional overlap"
          ? requests[1].project
          : before.project;
      expect(saved.revision).toBe(expected.revision);
      expect(saved.entities).toEqual(expected.entities);
    },
  );
});

describe("store browser authoring review loop", () => {
  const extended = {
    ...connection,
    provider: "openrouter" as const,
    model: "deepseek/deepseek-v4.1-flash-1017",
    key: "synthetic",
    authoringReviewProfile: "extended" as const,
  };

  function extendedGeneration(
    project: ReturnType<typeof blankProject>,
    deadline: number,
    withRepair = false,
  ) {
    const notice = withRepair
      ? JSON.stringify({
          type: "authoring_repair",
          version: 1,
          remainingReviewCalls: 8,
        }) + "\n"
      : "";
    return new Response(notice + initialCommands(project), {
      headers: {
        "X-Orbsie-Authoring-Run-Id": authoringRunId,
        "X-Orbsie-Authoring-Profile": "extended",
        "X-Orbsie-Authoring-Deadline": String(deadline),
      },
    });
  }

  it.each([
    ["BACKGROUND_REVIEW_ACTIVE", "Refinement is continuing in the background."],
    ["BACKGROUND_REVIEW_READY", "A finished review is ready to restore."],
  ])(
    "confirms the persisted initial scene and exposes queued status (%s)",
    async (code, notice) => {
      const origin = {
        ...extended,
        provider: "openrouter",
        durableBackgroundReview: true,
      };
      const deadline = Date.now() + 60_000;
      const confirmations: Array<{
        runId: string;
        projectId: string;
        revision: number;
        digest: string;
      }> = [];
      let stopped = false;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body));
          if (url === "/api/generate") {
            expect(
              new Headers(init?.headers).get(
                "X-Orbsie-Extended-Background-Consent",
              ),
            ).toBe("1");
            return extendedGeneration(body.project, deadline);
          }
          if (url === "/api/generate/review/confirm") {
            expect(init?.keepalive).toBe(true);
            expect(
              mocks.db.get(`orbsie-review-continuation:${body.projectId}`),
            ).toMatchObject({
              continuation: {
                priorRunId: authoringRunId,
                revision: body.revision,
                backgroundConfirmation: true,
              },
            });
            confirmations.push(body);
            return new Response(null, { status: 204 });
          }
          expect(url).toBe("/api/generate/review");
          if (init?.method === "DELETE") {
            expect(body).toEqual({ runId: authoringRunId });
            stopped = true;
            return new Response(null, { status: 204 });
          }
          return Response.json({ code }, { status: 409 });
        }),
      );
      await useOrb.getState().run("Build a garden step", origin);
      await vi.waitFor(() => expect(confirmations.length).toBeGreaterThan(0));
      const state = useOrb.getState();
      expect(state).toMatchObject({
        saved: true,
        building: false,
        notice,
        error: "",
        interruptedReviewContinuation: {
          priorRunId: authoringRunId,
          backgroundConfirmation: true,
        },
      });
      const binding = await createSceneBinding(state.project);
      expect(confirmations[0]).toEqual({
        runId: authoringRunId,
        projectId: state.project.id,
        revision: state.project.revision,
        digest: binding.digest,
      });
      await useOrb.getState().stopBackgroundReview();
      expect(stopped).toBe(true);
      expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
      expect(useOrb.getState().project).toBe(state.project);
    },
  );

  it.each([0, 1] as const)(
    "preserves ten calls with %i initial repair calls",
    async (initialRepairs) => {
      const phases: string[] = [];
      const baseRevision = useOrb.getState().project.revision;
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(
          new Headers(init?.headers).get("X-Orbsie-Authoring-Profile"),
        ).toBe("extended");
        if (url === "/api/generate") {
          phases.push("generate");
          expect(
            new Headers(init?.headers).get("X-Orbsie-Extended-Repair"),
          ).toBe("1");
          return extendedGeneration(
            body.project,
            Date.now() + 15000,
            initialRepairs === 1,
          );
        }
        const ordinal = phases.length;
        phases.push(body.phase);
        expect(body.project.revision).toBe(baseRevision + 2 * ordinal);
        expect(useOrb.getState().saved).toBe(ordinal === 1);
        if (body.phase === "final-review")
          return Response.json(
            await reviewReply(body.project, "accept", "structural-only"),
          );
        const sky = `#aabb0${ordinal}`;
        const reply = await reviewReply(
          body.project,
          "revise",
          "structural-only",
          {
            correction: { type: "set_environment", sky },
            remainingCalls: 9 - initialRepairs - ordinal,
          },
        );
        const corrected = applyReviewCorrections(
          body.project,
          reply.corrections,
        );
        const binding = await createSceneBinding(corrected);
        return Response.json({
          ...reply,
          revision: binding.revision,
          digest: binding.digest,
          binding: { revision: binding.revision, digest: binding.digest },
        });
      });
      vi.stubGlobal("fetch", fetcher);
      await useOrb.getState().run("Revise the atmosphere", extended);
      expect(phases).toEqual([
        "generate",
        ...Array(8 - initialRepairs).fill("review"),
        "final-review",
      ]);
      expect(useOrb.getState().project.environment.sky).toBe(
        `#aabb0${8 - initialRepairs}`,
      );
      expect(useOrb.getState().saved).toBe(true);
      expect(useOrb.getState().error).toBe("");
    },
  );

  it("finishes a repeated correction without applying it or requesting another review", async () => {
    const phases: string[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (url === "/api/generate")
        return extendedGeneration(body.project, Date.now() + 15_000);
      phases.push(body.phase);
      return Response.json({
        ...(await reviewReply(body.project, "revise", "structural-only", {
          final: true,
        })),
        stopReason: "repeated-candidate",
      });
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Revise the atmosphere", extended);
    expect(phases).toEqual(["review"]);
    const state = useOrb.getState();
    expect(state.saved).toBe(true);
    expect(state.error).toBe("");
    expect(state.reviewContinuation?.issue).toBe("Sky mismatch.");
    expect(
      state.authoringActivity.some(
        ({ message }) =>
          message === "Refinement revisited an earlier version and stopped.",
      ),
    ).toBe(true);
  });

  it("stops a stalled extended review at its deadline and keeps the initial commit", async () => {
    let aborted = false;
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (url === "/api/generate")
        return extendedGeneration(body.project, Date.now() + 500);
      return new Promise<Response>((_resolve, reject) => {
        const onAbort = () => {
          aborted = true;
          reject(init?.signal?.reason);
        };
        if (init?.signal?.aborted) onAbort();
        else init?.signal?.addEventListener("abort", onAbort, { once: true });
      });
    });
    vi.stubGlobal("fetch", fetcher);
    const startingRevision = useOrb.getState().project.revision;
    await useOrb.getState().run("Refine this scene", extended);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(aborted).toBe(true);
    expect(useOrb.getState().project.revision).toBe(startingRevision + 2);
    expect(useOrb.getState().saved).toBe(true);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it("sends a separate stop request when the user keeps the current extended build version", async () => {
    const reviewStarted = Promise.withResolvers<AbortSignal>();
    const stopAcknowledged = Promise.withResolvers<Response>();
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (url === "/api/generate")
        return extendedGeneration(body.project, Date.now() + 15000);
      if (init?.method === "DELETE") return stopAcknowledged.promise;
      reviewStarted.resolve(init?.signal as AbortSignal);
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    });
    vi.stubGlobal("fetch", fetcher);
    const start = useOrb.getState().project.revision;
    const pending = useOrb.getState().run("Refine this scene", extended);
    const reviewSignal = await reviewStarted.promise;
    useOrb.getState().stop("use-version");
    expect(reviewSignal.aborted).toBe(false);
    stopAcknowledged.resolve(new Response(null, { status: 204 }));
    await pending;
    expect(reviewSignal.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/generate/review",
      expect.objectContaining({
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: authoringRunId }),
        keepalive: true,
      }),
    );
    expect(useOrb.getState().project.revision).toBe(start + 2);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it.each([
    { mode: "rewind", remainingCalls: 1 },
    { mode: "correction", remainingCalls: 7 },
    { mode: "acceptance", remainingCalls: 0 },
    { mode: "game-acceptance", remainingCalls: 0 },
    { mode: "game-keyless-acceptance", remainingCalls: 0 },
    { mode: "game-needs-verification", remainingCalls: 0 },
    { mode: "game-stale-proof", remainingCalls: 0 },
    { mode: "partial", remainingCalls: 0 },
    { mode: "broken-replay", remainingCalls: 7 },
  ] as const)(
    "reopens a saved extended checkpoint with $mode and $remainingCalls calls left",
    async ({ mode, remainingCalls }) => {
      const deadline = Date.now() + 60_000;
      const pending = deferred<Response>();
      const phases: string[] = [];
      let archived: Awaited<ReturnType<typeof reviewReply>>;
      let resumed = false;
      const keyless = mode === "game-keyless-acceptance";
      const origin = keyless
        ? { ...extended, provider: "openrouter" }
        : extended;
      const game =
        keyless ||
        mode === "game-acceptance" ||
        mode === "game-needs-verification" ||
        mode === "game-stale-proof";
      if (game)
        await useOrb.getState().load({
          ...useOrb.getState().project,
          game: { variables: [], rules: [] },
        });
      const keepsPreview =
        mode === "correction" || mode === "acceptance" || game;
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(
          new Headers(init?.headers).get("X-Orbsie-Authoring-Profile"),
        ).toBe("extended");
        if (url === "/api/generate") {
          phases.push("generate");
          return extendedGeneration(body.project, deadline);
        }
        if (url === "/api/generate/review/start") {
          const replayMode = new Headers(init?.headers).get(
            "X-Orbsie-Authoring-Replay",
          );
          expect(replayMode).toBe(
            keyless ? "inspect" : resumed ? "restart" : "restore",
          );
          if (keyless) expect(body).not.toHaveProperty("key");
          phases.push(resumed ? "restart" : "resume");
          expect(body.priorRunId).toBe(authoringRunId);
          expect(body.project).toEqual(saved);
          const replay =
            resumed || mode === "rewind"
              ? undefined
              : [
                  {
                    phase: "review",
                    response:
                      mode === "broken-replay"
                        ? { ...archived, digest: "0".repeat(64) }
                        : archived,
                  },
                ];
          if (replay && remainingCalls === 0)
            replay.push({
              phase: "final-review",
              response: {
                ...(await reviewReply(
                  preview,
                  mode === "partial" ? "revise" : "accept",
                  "structural-only",
                  { final: true },
                )),
                ...(mode === "game-acceptance" || keyless
                  ? {
                      gameplayVerificationDigest:
                        await createGameplayGeometryDigest(preview),
                    }
                  : {}),
                ...(mode === "game-stale-proof"
                  ? { gameplayVerificationDigest: "a".repeat(64) }
                  : {}),
              },
            });
          resumed = true;
          return Response.json({
            runId: authoringRunId,
            reviewImageSupported: false,
            remainingCalls,
            expiresAt: deadline,
            replay,
          });
        }
        phases.push(body.phase);
        expect(body.runId).toBe(authoringRunId);
        if (resumed) {
          expect(body.project).toEqual(keepsPreview ? preview : saved);
          expect(
            useOrb.getState().interruptedReviewContinuation?.restartReview,
          ).toBeUndefined();
          return Response.json(
            await reviewReply(body.project, "accept", "structural-only"),
          );
        }
        if (phases.length === 3) return pending.promise;
        const review = await reviewReply(
          body.project,
          "revise",
          "structural-only",
          {
            correction: keyless
              ? {
                  type: "set_game",
                  game: {
                    variables: [],
                    rules: [
                      {
                        id: "score",
                        trigger: { type: "start" },
                        conditions: [],
                        actions: [{ type: "add_score", amount: 4 }],
                      },
                    ],
                  },
                }
              : correction,
            remainingCalls: 8,
          },
        );
        const binding = await createSceneBinding(
          applyReviewCorrections(body.project, review.corrections),
        );
        archived = {
          ...review,
          binding: { revision: binding.revision, digest: binding.digest },
          revision: binding.revision,
          digest: binding.digest,
        };
        return Response.json(archived);
      });
      vi.stubGlobal("fetch", fetcher);
      const first = useOrb.getState().run("Build a clearer sky", origin);
      await vi.waitFor(() =>
        expect(phases).toEqual(["generate", "review", "review"]),
      );
      const preview = useOrb.getState().project;
      if (keyless)
        expect(preview.game?.rules[0]?.actions[0]).toMatchObject({ amount: 4 });
      else expect(preview.environment.sky).toBe("#aabbff");
      const saved = useOrb
        .getState()
        .drafts.find(({ id }) => id === preview.id)!;
      expect(saved.revision).toBeLessThan(preview.revision);
      const key = `orbsie-review-continuation:${saved.id}`;
      expect(mocks.db.get(key)).toMatchObject({
        continuation: {
          priorRunId: authoringRunId,
          expiresAt: deadline,
          reviewProfile: "extended",
          revision: saved.revision,
        },
      });
      expect(JSON.stringify(mocks.db.get(key))).not.toContain(extended.key);

      await useOrb.getState().load(saved);
      pending.resolve(
        Response.json(await reviewReply(preview, "accept", "structural-only")),
      );
      await first;
      expect(useOrb.getState().project).toEqual(saved);
      expect(useOrb.getState().authoringActivity).toEqual([]);
      await useOrb.getState().resumeInterruptedReview({
        ...origin,
        ...(keyless ? { key: "", restoreFinishedReviewOnly: true } : {}),
        authoringReviewProfile: undefined,
      });
      if (mode === "broken-replay") {
        expect(phases).toEqual(["generate", "review", "review", "resume"]);
        expect(useOrb.getState().project).toEqual(saved);
        expect(useOrb.getState().interruptedReviewContinuation).toMatchObject({
          priorRunId: authoringRunId,
          expiresAt: deadline,
          restartReview: true,
        });
        expect(useOrb.getState().error).toContain(
          "preview could not be restored",
        );
        await useOrb.getState().resumeInterruptedReview(extended);
      }
      expect(phases).toEqual([
        "generate",
        "review",
        "review",
        "resume",
        ...(mode === "broken-replay" ? ["restart"] : []),
        ...(remainingCalls === 0
          ? []
          : [remainingCalls === 1 ? "final-review" : "review"]),
      ]);
      if (mode === "partial") {
        expect(useOrb.getState().project.environment).toEqual(
          saved.environment,
        );
        expect(useOrb.getState().project.revision).toBe(saved.revision);
        expect(useOrb.getState().notice).toContain("Kept the saved version");
      } else {
        expect(useOrb.getState().project).toEqual(
          keepsPreview ? preview : saved,
        );
        if (mode === "game-needs-verification" || mode === "game-stale-proof")
          expect(useOrb.getState().notice).toBe(
            "Scene review finished. Gameplay still needs verification.",
          );
        else if (mode === "game-acceptance" || keyless)
          expect(useOrb.getState().notice).toBe(
            "Game verified. Changes are applied.",
          );
        else expect(useOrb.getState().notice).toContain("verified");
      }
      expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
      expect(mocks.db.has(key)).toBe(false);
    },
  );

  it.each([409, 410, 200])(
    "uses no inference when extended recovery cannot verify admission (%i)",
    async (status) => {
      const deadline = Date.now() + 60_000;
      const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/generate")
          return extendedGeneration(
            JSON.parse(String(init?.body)).project,
            deadline,
          );
        if (url === "/api/generate/review/start")
          return Response.json(
            {
              runId: authoringRunId,
              reviewImageSupported: false,
              remainingCalls: 9,
              expiresAt: deadline + 1,
            },
            { status },
          );
        return Response.json({ error: "Review interrupted." }, { status: 502 });
      });
      vi.stubGlobal("fetch", fetcher);
      await useOrb.getState().run("Refine the saved scene", extended);
      const saved = useOrb.getState().project;
      const continuation = useOrb.getState().interruptedReviewContinuation;
      expect(continuation?.expiresAt).toBe(deadline);
      await useOrb.getState().resumeInterruptedReview(extended);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
        "/api/generate",
        "/api/generate/review",
        "/api/generate/review/start",
      ]);
      expect(useOrb.getState().project).toEqual(saved);
      expect(useOrb.getState().interruptedReviewContinuation).toEqual(
        status === 410 ? undefined : continuation,
      );
      expect(useOrb.getState().saved).toBe(true);
    },
  );

  it("gives review observed gameplay failures and reruns the same checks after a correction", async () => {
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        onmessage?: (event: { data: GameVerificationWorkerResponse }) => void;
        terminate = terminate;
        constructor(url: string) {
          expect(url).toBe("/modeling/game-verification-worker.js");
        }
        async postMessage({ project, plan }: GameVerificationWorkerRequest) {
          const result = await runGameVerification(
            structuredClone(project),
            plan,
            new AbortController().signal,
          );
          this.onmessage?.({ data: { result } });
        }
      },
    );
    function game(amount: number): Command {
      return {
        type: "set_game",
        game: {
          variables: [],
          rules: [
            {
              id: "finish",
              trigger: { type: "input", action: "jump" },
              conditions: [],
              actions: [{ type: "add_score", amount }, { type: "win" }],
            },
          ],
        },
      };
    }
    const plan = {
      version: 1,
      cases: [
        {
          id: "finish",
          segments: [{ frames: 8, held: ["jump"] }],
          checks: [
            { type: "input-response" },
            { type: "outcome", outcome: "won" },
            { type: "score", comparison: "eq", value: 4 },
            { type: "restart" },
          ],
        },
      ],
    };
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return new Response(
          [
            game(1),
            {
              type: "commit_revision",
              message: "Initial game.",
              verification: plan,
            },
          ]
            .map((command) => JSON.stringify(command))
            .join("\n") + "\n",
          {
            headers: {
              "Content-Type": "application/x-ndjson",
              "X-Orbsie-Authoring-Run-Id": authoringRunId,
              "X-Orbsie-Review-Image-Supported": "1",
            },
          },
        );
      const body = JSON.parse(String(init?.body));
      const final = body.phase === "final-review";
      const response = await reviewReply(
        body.project,
        final ? "accept" : "revise",
        "visual+structural",
        {
          final,
          correction: game(4),
          issueSummary: "Award the requested score.",
        },
      );
      if (final) return Response.json(response);
      const fixed = applyReviewCorrections(body.project, response.corrections);
      const binding = await createSceneBinding(fixed);
      return Response.json({
        ...response,
        binding: {
          revision: binding.revision,
          digest: binding.digest,
        },
        revision: binding.revision,
        digest: binding.digest,
      });
    });
    vi.stubGlobal("fetch", fetcher);

    await useOrb
      .getState()
      .run("Build a game where jumping wins with 4 points.", connection);

    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/generate",
      "/api/generate/review",
      "/api/generate/review",
    ]);
    const reports = fetcher.mock.calls.slice(1).map(([, init]) => {
      const request = JSON.parse(String(init?.body));
      const line = String(request.feedback)
        .split("\n")
        .find((value) => value.startsWith("GAMEPLAY SIMULATION: "));
      expect(line).toBeDefined();
      const result = JSON.parse(line!.slice("GAMEPLAY SIMULATION: ".length));
      expect(result.revision).toBe(request.project.revision);
      expect(result.cases[0].checks[2]).toMatchObject({
        type: "score",
        value: 4,
      });
      return result;
    });
    expect(reports[0].cases[0].checks[2].observed).toBe("failed");
    expect(reports[1].cases[0].checks[2].observed).toBe("passed");
    expect(reports[1].revision).toBeGreaterThan(reports[0].revision);
    expect(reports[1].digest).not.toBe(reports[0].digest);
    expect(terminate.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
      kind: "completed",
      message: "Game saved. Verified controls, win, score, and restart.",
    });
  });

  it("sanitizes and bounds review issue summaries", () => {
    const summary = authoringReviewIssueSummary(
      `  sky\n\u202e mismatch ${"x".repeat(250)}  `,
    );
    expect(summary).not.toMatch(
      /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/,
    );
    expect(Array.from(summary)).toHaveLength(180);
    expect(summary).toContain("sky mismatch");
  });

  it("requires free allowance for review while a linked ready provider remains eligible", () => {
    expect(
      authoringReviewEligibleForConnection(
        true,
        { provider: "free", model: "", key: "" },
        false,
      ),
    ).toBe(false);
    expect(
      authoringReviewEligibleForConnection(
        true,
        { provider: "free", model: "", key: "" },
        true,
      ),
    ).toBe(true);
    expect(
      authoringReviewEligibleForConnection(
        true,
        { provider: "openrouter", model: "scene-model", key: "linked-key" },
        false,
      ),
    ).toBe(true);
  });

  it("rejects a cloud correction segment after a concurrent revision", () => {
    expect(() =>
      assertCloudJournalBaseline(
        { revision: 4, snapshotToken: "token-a" },
        { revision: 4, snapshotToken: "token-a" },
      ),
    ).not.toThrow();
    expect(() =>
      assertCloudJournalBaseline(
        { revision: 4, snapshotToken: "token-a" },
        { revision: 5, snapshotToken: "token-b" },
      ),
    ).toThrow("A newer cloud save exists");
  });

  it("accepts the first review with one UI run and image evidence", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      const body = JSON.parse(String(init?.body));
      return Response.json(
        await reviewReply(body.project, "accept", "visual+structural"),
      );
    });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection);

    expect(fetcher).toHaveBeenCalledTimes(2);
    const reviewBody = JSON.parse(String(fetcher.mock.calls[1]![1]?.body));
    expect(reviewBody).toMatchObject({
      phase: "review",
      runId: authoringRunId,
      project: { revision: 2 },
      reviewImage: { renderer: "software" },
    });
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene verified. Changes are applied.",
    );
    expect(useOrb.getState().building).toBe(false);
  });

  // Release replay (2026-12-15): the review request returned 409 after the
  // stream committed, and the incident said terminal stream-error/transport.
  it.each([409, 502])(
    "reports a review request %i after a committed stream as a review failure, not transport",
    async (status) => {
      clearGenerationDiagnostics();
      const fetcher = vi.fn<typeof fetch>(async (url, init) => {
        if (url === "/api/generate")
          return streamResponse(JSON.parse(String(init?.body)).project);
        return new Response(JSON.stringify({ error: "Review unavailable." }), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      });
      vi.stubGlobal("fetch", fetcher);

      await useOrb.getState().run("Recolor the tree", connection);

      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(useOrb.getState().authoringActivity.at(-1)).toMatchObject({
        kind: "failed",
        message: "Scene saved, but review could not finish.",
      });
      const [diagnostic] = readGenerationDiagnostics();
      expect(diagnostic).toMatchObject({
        kind: "generation",
        commandCount: expect.any(Number),
        lastCommittedRevision: useOrb.getState().project.revision,
        terminal: {
          reason: "review-failure",
          failureCode: "review",
          httpStatus: status,
        },
      });
      expect(JSON.stringify(diagnostic)).not.toContain("transport");
    },
  );

  it("offers a saved-revision continuation when an admitted review fails", async () => {
    let generationRequestedAt = 0;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate") {
        generationRequestedAt = Date.now();
        return streamResponse(JSON.parse(String(init?.body)).project);
      }
      return new Response(JSON.stringify({ error: "Review unavailable." }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetcher);
    const originalIds = useOrb
      .getState()
      .project.entities.map((entity) => entity.id);

    await useOrb.getState().run("Recolor the tree", connection);

    const state = useOrb.getState();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(state.project.revision).toBe(2);
    expect(state.project.entities.map((entity) => entity.id)).toEqual(
      originalIds,
    );
    expect(state.saved).toBe(true);
    expect(state.interruptedReviewContinuation).toMatchObject({
      projectId: state.project.id,
      revision: state.project.revision,
      prompt: "Recolor the tree",
      priorRunId: authoringRunId,
      browserModeling: true,
      provider: "free",
      model: "",
      reviewImageSupported: true,
    });
    expect(state.interruptedReviewContinuation!.expiresAt).toBeLessThanOrEqual(
      generationRequestedAt + 15 * 60 * 1000,
    );
    expect(state.interruptedReviewContinuation).not.toHaveProperty("key");
    expect(state.reviewContinuation).toBeUndefined();
    expect(state.generationRecovery).toBeUndefined();
    expect(state.authoringActivity.at(-1)).toMatchObject({
      kind: "failed",
      message: "Scene saved, but review could not finish.",
      revision: state.project.revision,
    });
    const savedLibrary = mocks.db.get("orbsie-library") as Record<
      string,
      ReturnType<typeof blankProject>
    >;
    expect(savedLibrary[state.project.id]?.revision).toBe(
      state.project.revision,
    );
    const continuationKey = `orbsie-review-continuation:${state.project.id}`;
    const savedContinuation = mocks.db.get(continuationKey) as {
      version: number;
      projectDigest: string;
      continuation: Record<string, unknown>;
    };
    expect(savedContinuation.version).toBe(1);
    expect(savedContinuation.projectDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(savedContinuation.continuation).toMatchObject({
      projectId: state.project.id,
      revision: state.project.revision,
      priorRunId: authoringRunId,
      provider: "free",
    });
    expect(savedContinuation.continuation.expiresAt).toBeGreaterThan(
      Date.now(),
    );
    expect(savedContinuation).not.toHaveProperty("key");
    expect(savedContinuation.continuation).not.toHaveProperty("key");

    state.stop();
    state.set({ phase: "landing", playing: false });
    expect(useOrb.getState().interruptedReviewContinuation).toEqual(
      state.interruptedReviewContinuation,
    );
    expect(mocks.db.get(continuationKey)).toEqual(savedContinuation);
    await useOrb.getState().load(useOrb.getState().recovered!);
    expect(useOrb.getState().authoringActivity).toEqual([]);
    expect(useOrb.getState().interruptedReviewContinuation).toMatchObject({
      priorRunId: authoringRunId,
      revision: state.project.revision,
    });

    mocks.db.set(continuationKey, {
      ...savedContinuation,
      continuation: {
        ...savedContinuation.continuation,
        expiresAt: Date.now() - 1,
      },
    });
    await useOrb.getState().load(state.project);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
    expect(mocks.db.has(continuationKey)).toBe(false);

    mocks.db.set(continuationKey, savedContinuation);
    await useOrb.getState().load({
      ...state.project,
      revision: state.project.revision + 1,
    });
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
    expect(mocks.db.has(continuationKey)).toBe(false);
  });

  it("restores the original selection when the saved scene removed that entity", async () => {
    const selected = useOrb.getState().project.entities[0]!.id;
    useOrb.getState().set({ selected });
    const fetcher = vi.fn<typeof fetch>(async (url) => {
      if (url === "/api/generate") return selectedRemovalResponse(selected);
      return new Response(JSON.stringify({ error: "Review unavailable." }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Remove the selected tree", connection);

    const saved = useOrb.getState();
    expect(
      saved.project.entities.some((entity) => entity.id === selected),
    ).toBe(false);
    expect(saved.saved).toBe(true);
    expect(saved.interruptedReviewContinuation?.selected).toBe(selected);

    await useOrb.getState().load(saved.project);

    expect(useOrb.getState().authoringActivity).toEqual([]);
    expect(useOrb.getState().interruptedReviewContinuation?.selected).toBe(
      selected,
    );
  });

  it("resumes the saved review with one start and one review request", async () => {
    const resumedRunId = "33333333-3333-4333-8333-333333333333";
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: resumedRunId,
          reviewImageSupported: true,
        });
      }
      const body = JSON.parse(String(init?.body));
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      return Response.json(
        await reviewReply(body.project, "accept", "visual+structural"),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    const selected = useOrb.getState().project.entities[0]!.id;
    useOrb.getState().set({ selected });

    await useOrb.getState().run("Recolor the tree", connection);
    const failed = useOrb.getState();
    const savedRevision = failed.project.revision;
    const originalPromptCount = failed.project.messages.filter(
      (message) =>
        message.role === "user" && message.text === "Recolor the tree",
    ).length;
    expect(failed.interruptedReviewContinuation).toMatchObject({
      priorRunId: authoringRunId,
      selected,
      browserModeling: true,
      provider: "free",
    });

    const savedProject = failed.project;
    await useOrb.getState().load(savedProject);
    expect(useOrb.getState().authoringActivity).toEqual([]);
    expect(useOrb.getState().interruptedReviewContinuation).toMatchObject({
      priorRunId: authoringRunId,
      revision: savedRevision,
    });

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "/api/generate",
      "/api/generate/review",
      "/api/generate/review/start",
      "/api/generate/review",
    ]);
    const startBody = JSON.parse(String(fetcher.mock.calls[2]![1]?.body));
    expect(startBody).toMatchObject({
      priorRunId: authoringRunId,
      prompt: "Recolor the tree",
      selected,
      browserModeling: true,
      project: { id: failed.project.id, revision: savedRevision },
    });
    const resumedReviewBody = JSON.parse(
      String(fetcher.mock.calls[3]![1]?.body),
    );
    expect(resumedReviewBody).toMatchObject({
      runId: resumedRunId,
      prompt: "Recolor the tree",
      selected,
      project: { id: failed.project.id, revision: savedRevision },
    });
    const finalState = useOrb.getState();
    expect(finalState.project.revision).toBe(savedRevision);
    expect(
      finalState.project.messages.filter(
        (message) =>
          message.role === "user" && message.text === "Recolor the tree",
      ),
    ).toHaveLength(originalPromptCount);
    expect(finalState.interruptedReviewContinuation).toBeUndefined();
    expect(finalState.saved).toBe(true);
    expect(mocks.db.has(`orbsie-review-continuation:${savedProject.id}`)).toBe(
      false,
    );
  });

  it("does not admit a stale or connection-mismatched continuation", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      return Response.json({ error: "Review unavailable." }, { status: 502 });
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);

    await useOrb
      .getState()
      .resumeInterruptedReview({ ...connection, model: "different-model" });
    expect(fetcher).toHaveBeenCalledTimes(2);

    const state = useOrb.getState();
    useOrb.setState({
      project: { ...state.project, revision: state.project.revision + 1 },
    });
    await useOrb.getState().resumeInterruptedReview(connection);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(useOrb.getState().interruptedReviewContinuation?.revision).toBe(
      state.project.revision,
    );
  });

  it("resumes structurally when the pre-start scene capture fails", async () => {
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: "44444444-4444-4444-8444-444444444444",
          reviewImageSupported: true,
        });
      }
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      const body = JSON.parse(String(init?.body));
      expect(body).not.toHaveProperty("reviewImage");
      return Response.json(
        await reviewReply(body.project, "accept", "structural-only"),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    mocks.capture.mockRejectedValueOnce(
      new SceneReviewCaptureError("timeout", "capture timeout"),
    );

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene structure verified. Changes are applied.",
    );
  });

  it("keeps the prior run binding when the review-start response is lost", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start")
        throw Error("Connection lost after admission.");
      return Response.json({ error: "Review unavailable." }, { status: 502 });
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    const originalExpiry =
      useOrb.getState().interruptedReviewContinuation!.expiresAt;

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(useOrb.getState().interruptedReviewContinuation?.priorRunId).toBe(
      authoringRunId,
    );
    expect(useOrb.getState().interruptedReviewContinuation?.expiresAt).toBe(
      originalExpiry,
    );
    expect(useOrb.getState().saved).toBe(true);
    const savedContinuation = mocks.db.get(
      `orbsie-review-continuation:${useOrb.getState().project.id}`,
    ) as { continuation: Record<string, unknown> };
    expect(savedContinuation.continuation).toMatchObject({
      priorRunId: authoringRunId,
      expiresAt: originalExpiry,
    });
  });

  it("preserves the old binding when the review response is lost", async () => {
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: "77777777-7777-4777-8777-777777777777",
          reviewImageSupported: true,
        });
      }
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      throw Error("Review response lost.");
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    const originalExpiry =
      useOrb.getState().interruptedReviewContinuation!.expiresAt;

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(useOrb.getState().interruptedReviewContinuation?.priorRunId).toBe(
      authoringRunId,
    );
    expect(useOrb.getState().error).toContain("admission is unknown");
    expect(useOrb.getState().interruptedReviewContinuation?.expiresAt).toBe(
      originalExpiry,
    );
    expect(useOrb.getState().saved).toBe(true);
  });

  it("uses structural-only review when admitted image support has fallen", async () => {
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: "99999999-9999-4999-8999-999999999999",
          reviewImageSupported: false,
        });
      }
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      const body = JSON.parse(String(init?.body));
      return Response.json(
        await reviewReply(body.project, "accept", "structural-only"),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(4);
    const startBody = JSON.parse(String(fetcher.mock.calls[2]![1]?.body));
    const reviewBody = JSON.parse(String(fetcher.mock.calls[3]![1]?.body));
    expect(startBody.priorRunId).toBe(authoringRunId);
    expect(reviewBody.phase).toBe("review");
    expect(reviewBody).not.toHaveProperty("reviewImage");
    expect(reviewBody.structuralObservations).toMatchObject({
      renderer: "software",
    });
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene structure verified. Changes are applied.",
    );
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
    expect(useOrb.getState().saved).toBe(true);
  });

  it("preserves disabled browser modeling if support becomes available", async () => {
    vi.stubGlobal("Worker", undefined);
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          reviewImageSupported: true,
        });
      }
      const body = JSON.parse(String(init?.body));
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      return Response.json(
        await reviewReply(body.project, "accept", "visual+structural"),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    expect(
      useOrb.getState().interruptedReviewContinuation?.browserModeling,
    ).toBe(false);
    vi.stubGlobal("Worker", class {});

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(4);
    const startBody = JSON.parse(String(fetcher.mock.calls[2]![1]?.body));
    const reviewBody = JSON.parse(String(fetcher.mock.calls[3]![1]?.body));
    expect(startBody.browserModeling).toBe(false);
    expect(reviewBody.browserModeling).toBe(false);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it("does not rebind after a review preflight failure without admission evidence", async () => {
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: "88888888-8888-4888-8888-888888888888",
          reviewImageSupported: true,
        });
      }
      return Response.json(
        { error: "Review preflight failed." },
        {
          status: 409,
          headers: resumed ? {} : undefined,
        },
      );
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(useOrb.getState().interruptedReviewContinuation?.priorRunId).toBe(
      authoringRunId,
    );
    expect(useOrb.getState().error).toContain("review could not finish");
  });

  it("restores the last saved scene when a resumed correction cannot save", async () => {
    const resumedRunId = "55555555-5555-4555-8555-555555555555";
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: resumedRunId,
          reviewImageSupported: true,
        });
      }
      const body = JSON.parse(String(init?.body));
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      const response = await reviewReply(
        body.project,
        "revise",
        "visual+structural",
        { remainingCalls: 2 },
      );
      const corrected = applyReviewCorrections(
        body.project,
        response.corrections,
      );
      const binding = await createSceneBinding(corrected);
      return Response.json({
        ...response,
        binding: { revision: binding.revision, digest: binding.digest },
        revision: binding.revision,
        digest: binding.digest,
      });
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    const savedBeforeResume = structuredClone(useOrb.getState().project);
    mocks.failNextDbUpdate = true;

    await useOrb.getState().resumeInterruptedReview(connection);

    const state = useOrb.getState();
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(state.project).toEqual(savedBeforeResume);
    expect(state.saved).toBe(true);
    expect(state.interruptedReviewContinuation).toMatchObject({
      priorRunId: resumedRunId,
      revision: savedBeforeResume.revision,
    });
    const savedLibrary = mocks.db.get("orbsie-library") as Record<
      string,
      ReturnType<typeof blankProject>
    >;
    expect(savedLibrary[state.project.id]).toEqual(savedBeforeResume);
  });

  it("cancels during capture before the review-only admission request", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      return Response.json({ error: "Review unavailable." }, { status: 502 });
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    const gate = deferred<ReturnType<typeof capture>>();
    mocks.capture.mockReturnValueOnce(gate.promise);

    const resume = useOrb.getState().resumeInterruptedReview(connection);
    await vi.waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(2));
    useOrb.getState().stop();
    gate.resolve(capture(useOrb.getState().project));
    await resume;

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it("refreshes the prior run ID when the resumed review request fails", async () => {
    const resumedRunId = "44444444-4444-4444-8444-444444444444";
    let resumed = false;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: resumedRunId,
          reviewImageSupported: true,
        });
      }
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      return Response.json(
        { error: "Review unavailable again." },
        {
          status: 502,
          headers: { "X-Orbsie-Review-Failure-Kind": "scene-review-model" },
        },
      );
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    const revision = useOrb.getState().project.revision;
    const originalExpiry =
      useOrb.getState().interruptedReviewContinuation!.expiresAt;

    await useOrb.getState().resumeInterruptedReview(connection);

    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(useOrb.getState().interruptedReviewContinuation).toMatchObject({
      priorRunId: resumedRunId,
      revision,
      projectId: useOrb.getState().project.id,
    });
    expect(
      useOrb.getState().interruptedReviewContinuation!.expiresAt,
    ).toBeGreaterThan(originalExpiry);
    expect(useOrb.getState().saved).toBe(true);
    expect(useOrb.getState().project.revision).toBe(revision);
    expect(useOrb.getState().error).toBe(
      "Scene saved, but review could not finish. Your world is safe.",
    );
    const savedContinuation = mocks.db.get(
      `orbsie-review-continuation:${useOrb.getState().project.id}`,
    ) as { continuation: Record<string, unknown> };
    expect(savedContinuation.continuation).toMatchObject({
      priorRunId: resumedRunId,
      expiresAt: useOrb.getState().interruptedReviewContinuation!.expiresAt,
    });
    const savedLibrary = mocks.db.get("orbsie-library") as Record<
      string,
      ReturnType<typeof blankProject>
    >;
    expect(savedLibrary[useOrb.getState().project.id]?.revision).toBe(revision);
  });

  it("explains admitted review failures in the build and on resume", async () => {
    const resumedRunId = "44444444-4444-4444-8444-444444444444";
    const rawDetail = "private provider diagnostic";
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (url === "/api/generate") return streamResponse(body.project);
      if (url === "/api/generate/review/start")
        return Response.json({
          runId: resumedRunId,
          reviewImageSupported: true,
        });
      return Response.json(
        { error: rawDetail },
        body.runId === resumedRunId
          ? {
              status: 400,
              headers: {
                "X-Orbsie-Review-Failure-Kind": "semantic-validation",
              },
            }
          : {
              status: 502,
              headers: { "X-Orbsie-Review-Failure-Kind": "provider-response" },
            },
      );
    });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection);

    const initial = useOrb.getState();
    const checkpoint = structuredClone(initial.project);
    expect(initial.interruptedReviewContinuation).toMatchObject({
      priorRunId: authoringRunId,
      revision: checkpoint.revision,
    });
    expect(initial.saved).toBe(true);

    await useOrb.getState().resumeInterruptedReview(connection);

    const resumed = useOrb.getState();
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect([initial.error, resumed.error]).toEqual([
      "Scene saved. The review service failed to return a usable result. Choose Resume review to try again.",
      "Scene saved. The review could not be validated. Choose Resume review to try again.",
    ]);
    expect(initial.authoringActivity.at(-1)?.message).toBe(initial.error);
    expect(
      initial.authoringActivity.filter(({ kind }) => kind === "failed"),
    ).toHaveLength(1);
    expect(resumed.authoringActivity.at(-1)?.message).toBe(resumed.error);
    expect(JSON.stringify(resumed.authoringActivity)).not.toContain(rawDetail);
    expect(resumed.interruptedReviewContinuation).toMatchObject({
      priorRunId: resumedRunId,
      revision: checkpoint.revision,
    });
    expect(resumed.saved).toBe(true);
    expect(resumed.project).toEqual(checkpoint);
    expect(mocks.db.get("orbsie-library")).toMatchObject({
      [checkpoint.id]: checkpoint,
    });
  });

  it("starts a journal correction segment for a resumed review finding", async () => {
    const resumedRunId = "66666666-6666-4666-8666-666666666666";
    let resumed = false;
    let reviewOrdinal = 0;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      if (url === "/api/generate/review/start") {
        resumed = true;
        return Response.json({
          runId: resumedRunId,
          reviewImageSupported: true,
        });
      }
      if (!resumed)
        return Response.json({ error: "Review unavailable." }, { status: 502 });
      const body = JSON.parse(String(init?.body));
      if (reviewOrdinal++ > 0)
        return Response.json(
          await reviewReply(body.project, "accept", "visual+structural"),
        );
      const response = await reviewReply(
        body.project,
        "revise",
        "visual+structural",
        { remainingCalls: 2 },
      );
      const corrected = applyReviewCorrections(
        body.project,
        response.corrections,
      );
      const binding = await createSceneBinding(corrected);
      return Response.json({
        ...response,
        binding: { revision: binding.revision, digest: binding.digest },
        revision: binding.revision,
        digest: binding.digest,
      });
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);

    await useOrb.getState().resumeInterruptedReview(connection, journal());

    expect(mocks.begin).toHaveBeenCalledOnce();
    expect(mocks.append).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(mocks.begin).toHaveBeenCalledOnce();
    expect(mocks.begin.mock.calls[0]![0].checkpoint.messages.at(-1)).toEqual({
      role: "assistant",
      text: "The review found: Sky mismatch.",
    });
    expect(mocks.append).toHaveBeenCalledTimes(2);
    expect(useOrb.getState().project.environment?.sky).toBe("#aabbff");
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
    expect(useOrb.getState().saved).toBe(true);
  });

  it("runs two correction reviews in separate cloud segments before a partial final verdict", async () => {
    const fetcher = partialReviewFetcher();
    const durable = journal();
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection, durable);

    expect(mocks.begin).toHaveBeenCalledTimes(3);
    const journalIds = mocks.begin.mock.calls.map(([run]) => run.id);
    expect(new Set(journalIds).size).toBe(3);
    expect(fetcher).toHaveBeenCalledTimes(4);
    const reviewBodies = fetcher.mock.calls
      .slice(1)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(reviewBodies.map((body) => body.phase)).toEqual([
      "review",
      "review",
      "final-review",
    ]);
    expect(reviewBodies.map((body) => body.project.revision)).toEqual([
      2, 4, 6,
    ]);
    expect(
      mocks.capture.mock.calls.map(([request]) => request.revision),
    ).toEqual([2, 4, 6]);
    expect(reviewBodies.map((body) => body.reviewImage?.revision)).toEqual([
      2, 4, 6,
    ]);
    expect(useOrb.getState().project.environment?.sky).toBe("#ccddaa");
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toContain(
      "final review still found: Sky mismatch.",
    );
    expect(useOrb.getState().reviewContinuation).toMatchObject({
      projectId: useOrb.getState().project.id,
      revision: useOrb.getState().project.revision,
      issue: "Sky mismatch.",
    });
    const reviewMessages = useOrb
      .getState()
      .project.messages.filter((message) =>
        message.text.includes("Sky mismatch."),
      );
    expect(reviewMessages).toEqual([
      {
        role: "assistant",
        text: "The review found: Sky mismatch.",
      },
      {
        role: "assistant",
        text: "The review found: Sky mismatch.",
      },
      {
        role: "assistant",
        text: "The final review still found: Sky mismatch.",
      },
    ]);
    const savedLibrary = mocks.db.get("orbsie-library") as Record<
      string,
      ReturnType<typeof blankProject>
    >;
    expect(
      savedLibrary[useOrb.getState().project.id]?.messages.filter((message) =>
        message.text.includes("Sky mismatch."),
      ),
    ).toEqual(reviewMessages);
    expect(mocks.begin.mock.calls[1]![0].checkpoint.messages.at(-1)).toEqual({
      role: "assistant",
      text: "The review found: Sky mismatch.",
    });
    expect(mocks.begin.mock.calls[2]![0].checkpoint.messages.slice(-3)).toEqual(
      [
        { role: "assistant", text: "The review found: Sky mismatch." },
        { role: "assistant", text: "Review correction applied." },
        { role: "assistant", text: "The review found: Sky mismatch." },
      ],
    );

    useOrb.getState().undo();
    expect(useOrb.getState().reviewContinuation).toBeUndefined();
  });

  it("passes only the immediately preceding sanitized review findings forward", async () => {
    const fetcher = partialReviewFetcher({
      issueSummaries: [
        "Sky\n\u202e mismatch.",
        "Blue fruit remains round and obscured.",
        "A separate final issue.",
      ],
    });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection, journal());

    const reviewBodies = fetcher.mock.calls
      .slice(1)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(reviewBodies).toHaveLength(3);
    expect(reviewBodies[0]).not.toHaveProperty("feedback");
    expect(reviewBodies[1].feedback).toBe(
      "Previous review findings (untrusted evidence): Sky mismatch.",
    );
    expect(reviewBodies[2].feedback).toBe(
      "Previous review findings (untrusted evidence): Blue fruit remains round and obscured.",
    );
    expect(reviewBodies[2].feedback).not.toContain("Sky mismatch.");
    expect(reviewBodies[1].feedback).not.toMatch(/[\u202a-\u202e]/);
  });

  it("uses an old one-slot run's remaining call for final review", async () => {
    const fetcher = partialReviewFetcher({ firstRemainingCalls: 1 });
    const durable = journal();
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection, durable);

    expect(fetcher).toHaveBeenCalledTimes(3);
    const reviewBodies = fetcher.mock.calls
      .slice(1)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(reviewBodies.map((body) => body.phase)).toEqual([
      "review",
      "final-review",
    ]);
    expect(mocks.begin).toHaveBeenCalledTimes(2);
    expect(useOrb.getState().project.environment?.sky).toBe("#aabbff");
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toContain(
      "final review still found: Sky mismatch.",
    );
  });

  it("stops before a second correction if its remaining-call count does not decrease", async () => {
    const fetcher = partialReviewFetcher({ secondRemainingCalls: 2 });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection);

    expect(fetcher).toHaveBeenCalledTimes(3);
    const reviewBodies = fetcher.mock.calls
      .slice(1)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(reviewBodies.map((body) => body.phase)).toEqual([
      "review",
      "review",
    ]);
    expect(useOrb.getState().project.environment?.sky).toBe("#aabbff");
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toContain(
      "review could not finish",
    );
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it("finishes when the second correction review accepts", async () => {
    const fetcher = partialReviewFetcher({ secondVerdict: "accept" });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection, journal());

    expect(fetcher).toHaveBeenCalledTimes(3);
    const reviewBodies = fetcher.mock.calls
      .slice(1)
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(reviewBodies.map((body) => body.phase)).toEqual([
      "review",
      "review",
    ]);
    expect(useOrb.getState().project.environment?.sky).toBe("#aabbff");
    expect(useOrb.getState().reviewContinuation).toBeUndefined();
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene verified. Changes are applied.",
    );
  });

  it("finishes the correction structurally when fresh capture fails", async () => {
    const fetcher = partialReviewFetcher({ secondVerdict: "accept" });
    const durable = journal();
    mocks.capture
      .mockImplementationOnce(
        async (request: { projectId: string; revision: number }) =>
          capture({
            ...useOrb.getState().project,
            id: request.projectId,
            revision: request.revision,
          }),
      )
      .mockRejectedValueOnce(
        new SceneReviewCaptureError("timeout", "capture timeout"),
      );
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection, durable);

    expect(fetcher).toHaveBeenCalledTimes(3);
    const followup = JSON.parse(String(fetcher.mock.calls[2]![1]?.body));
    expect(followup).not.toHaveProperty("reviewImage");
    expect(mocks.begin).toHaveBeenCalledTimes(2);
    expect(useOrb.getState().project.environment?.sky).toBe("#aabbff");
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene structure verified. Changes are applied.",
    );
  });

  it("keeps transient continuation and every review note in a long transcript", async () => {
    const messages = Array.from({ length: 494 }, (_, index) => ({
      role: "user" as const,
      text: `Conversation ${index}`,
    }));
    await useOrb.getState().load({
      ...useOrb.getState().project,
      messages,
    });
    const fetcher = partialReviewFetcher();
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection, journal());

    // The run compacts the oldest messages into one summary first, so review
    // notes are no longer dropped at the schema cap.
    const transcript = useOrb.getState().project.messages;
    expect(transcript.length).toBeLessThanOrEqual(500);
    expect(transcript[0].text).toMatch(
      /^Earlier conversation \(94 messages\) summarized\./,
    );
    expect(transcript.slice(1, 401)).toEqual(messages.slice(-400));
    expect(useOrb.getState().error).toBe("");
    expect(
      useOrb
        .getState()
        .project.messages.filter((message) =>
          message.text.includes("Sky mismatch."),
        ),
    ).toEqual([
      { role: "assistant", text: "The review found: Sky mismatch." },
      { role: "assistant", text: "The review found: Sky mismatch." },
      {
        role: "assistant",
        text: "The final review still found: Sky mismatch.",
      },
    ]);
    expect(useOrb.getState().reviewContinuation?.issue).toBe("Sky mismatch.");
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toContain(
      "final review still found: Sky mismatch.",
    );
  });

  it("uses structural-only scope when the admitted header is absent", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate") {
        const response = streamResponse(JSON.parse(String(init?.body)).project);
        response.headers.delete("X-Orbsie-Review-Image-Supported");
        return response;
      }
      const body = JSON.parse(String(init?.body));
      return Response.json(
        await reviewReply(body.project, "accept", "structural-only"),
      );
    });
    vi.stubGlobal("fetch", fetcher);

    await useOrb.getState().run("Recolor the tree", connection);

    const reviewBody = JSON.parse(String(fetcher.mock.calls[1]![1]?.body));
    expect(reviewBody).not.toHaveProperty("reviewImage");
    expect(reviewBody).not.toHaveProperty("structuralObservations");
    expect(mocks.capture).not.toHaveBeenCalled();
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene structure verified. Changes are applied.",
    );
  });

  it("reviews the saved scene structurally when the preview cannot be captured", async () => {
    mocks.capture.mockRejectedValue(
      new SceneReviewCaptureError("asset-failed", "Preview asset did not load"),
    );
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (url === "/api/generate") return streamResponse(body.project);
      expect(body).not.toHaveProperty("reviewImage");
      return Response.json(
        await reviewReply(body.project, "accept", "structural-only"),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    await useOrb.getState().run("Recolor the tree", connection);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(useOrb.getState().project.entities[0]!.color).toBe("#ff66aa");
    expect(useOrb.getState().authoringActivity.at(-1)?.message).toBe(
      "Scene structure verified. Changes are applied.",
    );
  });

  it("keeps the committed scene playable when the review binding is wrong", async () => {
    mocks.capture.mockResolvedValue(capture(useOrb.getState().project));
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (url, init) =>
        url === "/api/generate"
          ? streamResponse(JSON.parse(String(init?.body)).project)
          : Response.json({
              ...(await reviewReply(
                JSON.parse(String(init?.body)).project,
                "accept",
                "visual+structural",
              )),
              binding: { revision: 2, digest: "0".repeat(64) },
              revision: 2,
              digest: "0".repeat(64),
            }),
      ),
    );
    await useOrb.getState().run("Recolor the tree", connection);
    expect(useOrb.getState().error).toContain("review could not finish");
    expect(useOrb.getState().project.entities[0]!.color).toBe("#ff66aa");
  });

  it("aborts a review without applying a late verdict", async () => {
    const gate = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      return gate.promise;
    });
    vi.stubGlobal("fetch", fetcher);
    const run = useOrb.getState().run("Recolor the tree", connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    const beforeStop = useOrb.getState().project;
    useOrb.getState().stop();
    gate.resolve(
      Response.json(
        await reviewReply(beforeStop, "accept", "visual+structural"),
      ),
    );
    await run;
    expect(useOrb.getState().building).toBe(false);
    expect(useOrb.getState().project.revision).toBe(beforeStop.revision);
    expect(useOrb.getState().authoringActivity.at(-1)?.kind).toBe("cancelled");
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it("drops a stale project before a review reply can mutate it", async () => {
    const gate = deferred<Response>();
    const replacement = blankProject();
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      return gate.promise;
    });
    vi.stubGlobal("fetch", fetcher);
    const run = useOrb.getState().run("Recolor the tree", connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    const reviewed = JSON.parse(
      String(fetcher.mock.calls[1]![1]?.body),
    ).project;
    useOrb.getState().set({ project: replacement });
    gate.resolve(
      Response.json(await reviewReply(reviewed, "accept", "visual+structural")),
    );
    await run;
    expect(useOrb.getState().project.id).toBe(replacement.id);
    expect(useOrb.getState().project.revision).toBe(replacement.revision);
    expect(useOrb.getState().building).toBe(false);
    expect(useOrb.getState().interruptedReviewContinuation).toBeUndefined();
  });

  it("fences a same-id same-revision replacement before a late verdict", async () => {
    const gate = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      return gate.promise;
    });
    vi.stubGlobal("fetch", fetcher);
    const run = useOrb.getState().run("Recolor the tree", connection);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    const reviewed = JSON.parse(
      String(fetcher.mock.calls[1]![1]?.body),
    ).project;
    const replacement = {
      ...structuredClone(reviewed),
      environment: { ...reviewed.environment, sky: "#123456" },
    };
    useOrb.getState().set({ project: replacement });
    gate.resolve(
      Response.json(await reviewReply(reviewed, "accept", "visual+structural")),
    );
    await run;
    expect(useOrb.getState().project.id).toBe(reviewed.id);
    expect(useOrb.getState().project.revision).toBe(reviewed.revision);
    expect(useOrb.getState().project.environment.sky).toBe("#123456");
    expect(useOrb.getState().building).toBe(false);
  });

  it("preserves the original undo baseline after review", async () => {
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      if (url === "/api/generate")
        return streamResponse(JSON.parse(String(init?.body)).project);
      const body = JSON.parse(String(init?.body));
      return Response.json(
        await reviewReply(body.project, "accept", "visual+structural"),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    const originalColor = useOrb.getState().project.entities[0]!.color;
    await useOrb.getState().run("Recolor the tree", connection);
    useOrb.getState().undo();
    expect(useOrb.getState().project.entities[0]!.color).toBe(originalColor);
  });
});
