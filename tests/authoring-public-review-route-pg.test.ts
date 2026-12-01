import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { readFile } from "node:fs/promises";

const state = vi.hoisted(() => ({
  database: vi.fn(),
  after: vi.fn(),
  send: vi.fn(
    async (_topic: string, _message: { runId: string; jobId: string }) => ({
      messageId: "synthetic-review-wake",
    }),
  ),
}));
vi.mock("next/server", () => ({ after: state.after }));
vi.mock("@vercel/queue", () => ({ send: state.send }));
vi.mock("../src/lib/server/auth", async (original) => ({
  ...(await original<typeof import("../src/lib/server/auth")>()),
  database: state.database,
  getAuth: vi.fn(() => null),
}));

import { blankProject, projectSchema } from "../src/lib/protocol";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import {
  createGameplayGeometryDigest,
  createSceneBinding,
} from "../src/lib/scene-binding";
import { trialIdentity, type TrialIdentity } from "../src/lib/server/trial";
import {
  admitAuthoringReviewPhase,
  admitInitialAuthoringRun,
} from "../src/lib/server/authoring-run-admission";
import type { AuthoringProvider } from "../src/lib/server/authoring-run-ledger";
import { readAuthoringRun } from "../src/lib/server/authoring-run-ledger";
import { DELETE, POST } from "../src/app/api/generate/review/route";
import { POST as startReview } from "../src/app/api/generate/review/start/route";
import {
  EXTENDED_BACKGROUND_HEADER,
  EXTENDED_DURABLE_HEADER,
} from "../src/lib/server/authoring-run-limits";
import {
  DURABLE_REVIEW_TOPIC,
  processDetachedAuthoringReview,
} from "../src/lib/server/durable-authoring-review";

const databaseUrl = process.env.ORBSIE_LEDGER_TEST_DATABASE_URL;
const pool = databaseUrl
  ? new Pool({ connectionString: databaseUrl, max: 5 })
  : null;
const model = "openai/gpt-6-luna";
const nonRecommendedModel = "provider/non-recommended";

async function seedCompletedRun(
  project: ReturnType<typeof blankProject>,
  cookie: string,
  seedModel = model,
  provider: AuthoringProvider = "gateway",
  seedTrialIdentity?: TrialIdentity,
  reviewProfile?: "extended",
  prompt = "  Make   a garden ",
) {
  const initialRequest = new Request("https://orbsie.test/api/generate", {
    headers: { cookie },
  });
  const initial = await admitInitialAuthoringRun({
    request: initialRequest,
    project,
    prompt,
    provider,
    model: seedModel,
    localModeling: false,
    browserModeling: false,
    reviewProfile,
    signal: new AbortController().signal,
    ...(provider === "free" ? { trialIdentity: seedTrialIdentity } : {}),
  });
  await initial.complete(
    await createSceneBinding(project),
    new AbortController().signal,
  );
  return initial;
}

function reviewRequest(
  cookie: string,
  body: Record<string, unknown>,
  options: {
    extended?: boolean;
    replayMode?: "restore" | "restart" | "inspect";
    background?: boolean;
    durable?: boolean;
    signal?: AbortSignal;
  } = {},
) {
  const path = options.replayMode ? "/review/start" : "/review";
  return new Request(`https://orbsie.test/api/generate${path}`, {
    method: "POST",
    headers: {
      origin: "https://orbsie.test",
      cookie,
      "Content-Type": "application/json",
      ...(options.extended ? { "X-Orbsie-Authoring-Profile": "extended" } : {}),
      ...(options.background ? { [EXTENDED_BACKGROUND_HEADER]: "1" } : {}),
      ...(options.durable ? { [EXTENDED_DURABLE_HEADER]: "1" } : {}),
      ...(options.replayMode
        ? { "X-Orbsie-Authoring-Replay": options.replayMode }
        : {}),
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });
}

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-public-review-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
  vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "synthetic-free-key");
  vi.stubEnv("DATABASE_URL", databaseUrl ?? "synthetic");
  if (!pool) return;
  state.database.mockReturnValue({
    query: pool.query.bind(pool),
    connect: pool.connect.bind(pool),
  });
  await pool.query(await readFile("scripts/trial-schema.sql", "utf8"));
  await pool.query(await readFile("scripts/authoring-run-schema.sql", "utf8"));
});

afterAll(async () => {
  await pool?.end();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1")(
  "finishes the admitted Extended review after disconnect and restores it without another model call",
  async () => {
    if (!pool) throw Error("Synthetic PostgreSQL URL required");
    const project = blankProject();
    const cookie = trialIdentity(
      new Request("https://orbsie.test/api/generate"),
    ).cookie.split(";", 1)[0];
    const initial = await seedCompletedRun(
      project,
      cookie,
      model,
      "gateway",
      undefined,
      "extended",
    );
    const controller = new AbortController();
    const providerStarted = Promise.withResolvers<AbortSignal>();
    const releaseProvider = Promise.withResolvers<void>();
    const providerFetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://ai-gateway.vercel.sh/v1/models")
          return Response.json({
            data: [
              {
                id: model,
                type: "language",
                architecture: { output_modalities: ["text"] },
                modalities: { input: ["text"] },
              },
            ],
          });
        if (url === "https://ai-gateway.vercel.sh/v1/chat/completions") {
          providerStarted.resolve(init?.signal as AbortSignal);
          await releaseProvider.promise;
          init?.signal?.throwIfAborted();
          return Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    version: 1,
                    projectId: project.id,
                    reviewedRevision: project.revision,
                    scope: "structural-only",
                    verdict: "accept",
                    summary: "The scene is coherent.",
                    issues: [],
                    corrections: [],
                  }),
                },
                finish_reason: "stop",
              },
            ],
          });
        }
        throw Error(`Unexpected synthetic fetch: ${url}`);
      },
    );
    vi.stubGlobal("fetch", providerFetch);
    try {
      const input = {
        provider: "gateway",
        model,
        key: "synthetic-provider-key",
        prompt: "Make a garden",
        project,
      };
      const pending = POST(
        reviewRequest(
          cookie,
          {
            ...input,
            runId: initial.runId,
            phase: "review",
          },
          { extended: true, signal: controller.signal },
        ),
      );
      const providerSignal = await providerStarted.promise;
      controller.abort();
      expect(providerSignal.aborted).toBe(false);
      const retained = state.after.mock.calls.at(-1)?.[0]();
      expect(retained).toBeInstanceOf(Promise);
      releaseProvider.resolve();
      const result = await pending;
      await retained;
      expect(result.status).toBe(200);
      const response = await result.json();
      expect(response).toMatchObject({
        review: { verdict: "accept" },
        remainingCalls: 0,
      });

      const restore = { extended: true, replayMode: "restore" } as const;
      const start = { ...input, priorRunId: initial.runId };
      const replayed = await startReview(reviewRequest(cookie, start, restore));
      expect(replayed.status).toBe(200);
      expect(replayed.headers.get("Cache-Control")).toBe("no-store");
      expect(await replayed.json()).toEqual({
        runId: initial.runId,
        reviewImageSupported: false,
        remainingCalls: 0,
        expiresAt: initial.extendedDeadline,
        replay: [{ phase: "review", response }],
      });
      const wrongOwner = await startReview(reviewRequest("", start, restore));
      expect(wrongOwner.status).toBe(410);
      expect(await wrongOwner.json()).not.toHaveProperty("replay");
      const restart = await startReview(
        reviewRequest(cookie, start, {
          extended: true,
          replayMode: "restart",
        }),
      );
      expect(restart.status).toBe(410);
      expect(
        providerFetch.mock.calls.filter(([input]) =>
          String(input).endsWith("/chat/completions"),
        ),
      ).toHaveLength(1);
    } finally {
      releaseProvider.resolve();
      await pool.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
        initial.runId,
      ]);
    }
  },
  15000,
);

it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1").each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  "continues OpenRouter refinement after disconnect and replays the original checkpoint (game: %s, queue consent: %s)",
  async (game, durable) => {
    if (!pool) throw Error("Synthetic PostgreSQL URL required");
    vi.stubEnv("ORBSIE_DURABLE_REVIEW_QUEUE", "1");
    state.send.mockClear();
    const program = (amount: number) => ({
      variables: [],
      rules: [
        {
          id: "finish",
          trigger: { type: "input", action: "jump" },
          conditions: [],
          actions: [{ type: "add_score", amount }, { type: "win" }],
        },
      ],
    });
    const plans: GameVerificationPlan[] = [
      {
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
      },
    ];
    const project = projectSchema.parse({
      ...blankProject(),
      ...(game ? { game: program(1) } : {}),
    });
    const prompt = game
      ? "Create a garden game that awards four points for a jump."
      : "Make a garden";
    const openRouterModel = "deepseek/deepseek-v4.1-flash-1017";
    const cookie = trialIdentity(
      new Request("https://orbsie.test/api/generate"),
    ).cookie.split(";", 1)[0];
    const initial = await seedCompletedRun(
      project,
      cookie,
      openRouterModel,
      "openrouter",
      undefined,
      "extended",
      prompt,
    );
    const controller = new AbortController();
    const firstStarted = Promise.withResolvers<void>();
    const releaseFirst = Promise.withResolvers<void>();
    const secondStarted = Promise.withResolvers<void>();
    const releaseSecond = Promise.withResolvers<void>();
    const providerRequests: {
      messages: { role: string; content: string }[];
    }[] = [];
    const upstream = vi.fn(
      async (resource: RequestInfo | URL, init?: RequestInit) => {
        const url = String(resource);
        if (url === "https://openrouter.ai/api/v1/models")
          return Response.json({
            data: [
              {
                id: openRouterModel,
                architecture: {
                  input_modalities: ["text"],
                  output_modalities: ["text"],
                },
                supported_parameters: ["max_tokens"],
              },
            ],
          });
        if (url !== "https://openrouter.ai/api/v1/chat/completions")
          throw Error("Unexpected synthetic fetch");
        const call = providerRequests.length;
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer synthetic-openrouter-key",
        );
        providerRequests.push(JSON.parse(String(init?.body)));
        if (call === 0) {
          firstStarted.resolve();
          await releaseFirst.promise;
        } else if (call === 1) {
          secondStarted.resolve();
          await releaseSecond.promise;
        }
        init?.signal?.throwIfAborted();
        if (call > 2) throw Error("Unexpected additional review");
        const revise = call < 2;
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  version: 1,
                  projectId: project.id,
                  reviewedRevision: project.revision + call * 2,
                  scope: "structural-only",
                  verdict: revise ? "revise" : "accept",
                  summary: revise
                    ? "Update the garden lighting."
                    : "The garden lighting is ready.",
                  issues: revise
                    ? [
                        {
                          summary:
                            game && call === 1
                              ? "The jump awards one point."
                              : "The garden needs a different sky.",
                          entityIds: [],
                        },
                      ]
                    : [],
                  corrections: revise
                    ? game && call === 1
                      ? [{ type: "set_game", game: program(4) }]
                      : [
                          {
                            type: "set_environment",
                            sky: call ? "#a2c7de" : "#b0c9cc",
                          },
                        ]
                    : [],
                }),
              },
            },
          ],
        });
      },
    );
    vi.stubGlobal("fetch", upstream);
    const input = {
      provider: "openrouter",
      model: openRouterModel,
      key: "synthetic-openrouter-key",
      prompt,
      project,
    };
    const recovery = () =>
      startReview(
        reviewRequest(
          cookie,
          { ...input, priorRunId: initial.runId },
          { extended: true, replayMode: "restore" },
        ),
      );
    const inspect = (ownerCookie = cookie) =>
      startReview(
        reviewRequest(
          ownerCookie,
          { ...input, key: undefined, priorRunId: initial.runId },
          { extended: true, replayMode: "inspect" },
        ),
      );
    let pending: Promise<Response> | undefined;
    let worker: Promise<"next" | "waiting" | "done"> | undefined;
    try {
      pending = POST(
        reviewRequest(
          cookie,
          {
            ...input,
            runId: initial.runId,
            phase: "review",
            ...(game ? { gameplayPlans: plans } : {}),
          },
          {
            extended: true,
            background: true,
            durable,
            signal: controller.signal,
          },
        ),
      );
      await firstStarted.promise;
      controller.abort();
      const retained: Promise<void> = state.after.mock.calls.at(-1)?.[0]();
      releaseFirst.resolve();
      let wakeup: { runId: string; jobId: string } | undefined;
      if (durable) {
        expect((await pending).status).toBe(200);
        await retained;
        expect(providerRequests).toHaveLength(1);
        expect(state.send).toHaveBeenCalledTimes(1);
        const [topic, message] = state.send.mock.calls[0];
        expect(topic).toBe(DURABLE_REVIEW_TOPIC);
        expect(message).toEqual({
          runId: initial.runId,
          jobId: expect.any(String),
        });
        wakeup = message;
        const stored = await pool.query<{
          detached_review_payload: string | null;
        }>(
          "SELECT detached_review_payload FROM orbsie_authoring_runs WHERE run_id=$1",
          [initial.runId],
        );
        expect(stored.rows[0].detached_review_payload).toMatch(/^[\w-]+$/);
        expect(stored.rows[0].detached_review_payload).not.toContain(input.key);
        expect((await recovery()).status).toBe(409);
        expect((await inspect()).status).toBe(409);
        worker = processDetachedAuthoringReview(wakeup);
      }
      await secondStarted.promise;
      const lease = await pool.query<{ seconds: number }>(
        `SELECT EXTRACT(EPOCH FROM (extended_review_lease_until - updated_at))::float AS seconds
         FROM orbsie_authoring_runs WHERE run_id=$1`,
        [initial.runId],
      );
      expect(lease.rows[0].seconds).toBeGreaterThan(295);
      expect((await recovery()).status).toBe(409);
      releaseSecond.resolve();
      if (wakeup) {
        await expect(worker).resolves.toBe("next");
        expect(providerRequests).toHaveLength(2);
        await expect(processDetachedAuthoringReview(wakeup)).resolves.toBe(
          "done",
        );
        await expect(processDetachedAuthoringReview(wakeup)).resolves.toBe(
          "done",
        );
        const stored = await pool.query<{
          detached_review_payload: string | null;
        }>(
          "SELECT detached_review_payload FROM orbsie_authoring_runs WHERE run_id=$1",
          [initial.runId],
        );
        expect(stored.rows[0].detached_review_payload).toBeNull();
      } else {
        expect((await pending).status).toBe(200);
        await retained;
        expect(state.send).not.toHaveBeenCalled();
      }
      const restored = await recovery();
      expect(restored.status).toBe(200);
      const restoredBody = await restored.json();
      expect(restoredBody).toMatchObject({
        runId: initial.runId,
        expiresAt: initial.extendedDeadline,
        remainingCalls: 0,
        replay: [
          {
            phase: "review",
            response: {
              review: { reviewedRevision: 0, verdict: "revise" },
              revision: 2,
              remainingCalls: 8,
            },
          },
          {
            phase: "review",
            response: {
              review: { reviewedRevision: 2, verdict: "revise" },
              revision: 4,
              remainingCalls: 7,
            },
          },
          {
            phase: "review",
            response: {
              review: { reviewedRevision: 4, verdict: "accept" },
              revision: 4,
              remainingCalls: 0,
              ...(game
                ? {
                    gameplayVerificationDigest:
                      await createGameplayGeometryDigest({
                        ...project,
                        revision: 4,
                      }),
                  }
                : {}),
            },
          },
        ],
      });
      if (durable) {
        const keyless = await inspect();
        expect(keyless.status).toBe(200);
        expect(await keyless.json()).toEqual(restoredBody);
        const otherCookie = trialIdentity(
          new Request("https://orbsie.test/api/generate"),
        ).cookie.split(";", 1)[0];
        expect((await inspect(otherCookie)).status).toBe(410);
      }
      expect(providerRequests).toHaveLength(3);
      if (game) {
        for (const [call, status] of [
          [1, "failed"],
          [2, "passed"],
        ] as const) {
          const request = providerRequests[call].messages.find(
            ({ role }) => role === "user",
          );
          expect(request).toBeDefined();
          const feedback = JSON.parse(
            request!.content.replace(/^REVIEW CONTENT JSON: /, ""),
          ).feedback as string;
          const line = feedback
            .split("\n")
            .find((entry) => entry.startsWith("GAMEPLAY SIMULATION: "));
          expect(line).toBeDefined();
          expect(
            JSON.parse(line!.slice("GAMEPLAY SIMULATION: ".length)),
          ).toMatchObject({
            projectId: project.id,
            revision: call * 2,
            status,
          });
        }
      }
    } finally {
      releaseFirst.resolve();
      releaseSecond.resolve();
      await pending?.catch(() => undefined);
      await worker?.catch(() => undefined);
      vi.stubEnv("ORBSIE_DURABLE_REVIEW_QUEUE", undefined);
      await pool.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
        initial.runId,
      ]);
    }
  },
  15_000,
);

it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1")(
  "an explicit owner Stop aborts the detached provider call and fences later reviews",
  async () => {
    if (!pool) throw Error("Synthetic PostgreSQL URL required");
    const project = blankProject();
    const anonymousCookie = () =>
      trialIdentity(
        new Request("https://orbsie.test/api/generate"),
      ).cookie.split(";", 1)[0];
    const cookie = anonymousCookie();
    const initial = await seedCompletedRun(
      project,
      cookie,
      model,
      "gateway",
      undefined,
      "extended",
    );
    const providerStarted = Promise.withResolvers<void>();
    const stop = (cookie: string) =>
      DELETE(
        new Request("https://orbsie.test/api/generate/review", {
          method: "DELETE",
          headers: {
            cookie,
            origin: "https://orbsie.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ runId: initial.runId }),
        }),
      );
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/v1/models"))
          return Response.json({
            data: [
              {
                id: model,
                type: "language",
                architecture: { output_modalities: ["text"] },
                modalities: { input: ["text"] },
              },
            ],
          });
        if (url.endsWith("/v1/chat/completions")) {
          providerStarted.resolve();
          const signal = init?.signal;
          return new Promise<Response>((_, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          });
        }
        throw Error("Unexpected synthetic fetch");
      },
    );
    vi.stubGlobal("fetch", fetcher);
    const input = {
      provider: "gateway",
      model,
      key: "synthetic-provider-key",
      prompt: "Make a garden",
      project,
    };
    const start = () =>
      POST(
        reviewRequest(
          cookie,
          { ...input, runId: initial.runId, phase: "review" },
          { extended: true },
        ),
      );
    const pending = start();
    try {
      await providerStarted.promise;
      expect((await stop(anonymousCookie())).status).toBe(204);
      expect(await readAuthoringRun(initial.runId)).toMatchObject({
        phase: "reviewing",
        remainingReviewSlots: 8,
      });
      expect((await stop(cookie)).status).toBe(204);
      expect((await pending).status).toBe(499);
      expect(await readAuthoringRun(initial.runId)).toMatchObject({
        phase: "failed",
        remainingReviewSlots: 0,
        completedRevision: project.revision,
      });
      expect((await start()).status).toBe(409);
      expect(
        fetcher.mock.calls.filter(([url]) =>
          String(url).endsWith("/v1/chat/completions"),
        ),
      ).toHaveLength(1);
      const archived = await pool.query(
        "SELECT 1 FROM orbsie_extended_review_results WHERE run_id=$1",
        [initial.runId],
      );
      expect(archived.rowCount).toBe(0);
    } finally {
      await stop(cookie);
      await pending;
      await pool.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
        initial.runId,
      ]);
    }
  },
  15000,
);

it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1")(
  "admits two correction reviews and one final verdict through PostgreSQL",
  async () => {
    if (!pool) throw Error("Synthetic PostgreSQL URL required");
    const project = blankProject();
    const seedIdentity = trialIdentity(
      new Request("https://orbsie.test/api/generate"),
    );
    const cookie = seedIdentity.cookie.split(";", 1)[0];
    const initial = await seedCompletedRun(
      project,
      cookie,
      model,
      "free",
      seedIdentity,
    );
    const signal = new AbortController().signal;
    const firstCorrection = {
      ...project,
      revision: project.revision + 1,
      environment: { ...project.environment, sky: "#aabbff" },
    };
    const secondCorrection = {
      ...firstCorrection,
      revision: firstCorrection.revision + 1,
      environment: { ...firstCorrection.environment, sky: "#88ccff" },
    };
    const admit = (
      scene: typeof project,
      reviewPhase: "review" | "final-review",
    ) =>
      admitAuthoringReviewPhase({
        request: reviewRequest(cookie, {}),
        project: scene,
        prompt: "Make a garden",
        provider: "free",
        model,
        localModeling: false,
        browserModeling: false,
        runId: initial.runId,
        reviewPhase,
        signal,
        trialIdentity: seedIdentity,
      });
    try {
      const first = await admit(project, "review");
      expect(first.remainingReviewSlots).toBe(2);
      await first.complete(
        await createSceneBinding(firstCorrection),
        false,
        signal,
      );

      const second = await admit(firstCorrection, "review");
      expect(second.remainingReviewSlots).toBe(1);
      await second.complete(
        await createSceneBinding(secondCorrection),
        false,
        signal,
      );

      const final = await admit(secondCorrection, "final-review");
      expect(final.remainingReviewSlots).toBe(0);
      await final.complete(
        await createSceneBinding(secondCorrection),
        true,
        signal,
      );
      expect(await readAuthoringRun(initial.runId)).toMatchObject({
        phase: "finalized",
        remainingReviewSlots: 0,
        completedRevision: secondCorrection.revision,
      });
      await expect(admit(secondCorrection, "final-review")).rejects.toThrow();
    } finally {
      await pool.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
        initial.runId,
      ]);
    }
  },
  15000,
);

it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1")(
  "runs one real public review route through coordinator, provider adapter, and PostgreSQL",
  async () => {
    if (!pool) throw Error("Synthetic PostgreSQL URL required");
    const project = blankProject();
    const seedIdentity = trialIdentity(
      new Request("https://orbsie.test/api/generate"),
    );
    const cookie = seedIdentity.cookie.split(";", 1)[0];
    const initial = await seedCompletedRun(
      project,
      cookie,
      model,
      "free",
      seedIdentity,
    );

    const providerCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://ai-gateway.vercel.sh/v1/models")
          return Response.json({
            data: [
              {
                id: model,
                type: "language",
                architecture: { output_modalities: ["text"] },
                modalities: { input: ["text"] },
              },
            ],
          });
        if (url === "https://ai-gateway.vercel.sh/v1/chat/completions") {
          providerCalls.push(String(init?.body));
          return Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    version: 1,
                    projectId: project.id,
                    reviewedRevision: project.revision,
                    scope: "structural-only",
                    verdict: "accept",
                    summary: "The scene is coherent.",
                    issues: [],
                    corrections: [],
                  }),
                },
                finish_reason: "stop",
              },
            ],
          });
        }
        throw Error(`Unexpected synthetic fetch: ${url}`);
      }),
    );

    const response = await POST(
      reviewRequest(cookie, {
        runId: initial.runId,
        phase: "review",
        provider: "free",
        prompt: "Make a garden",
        project,
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.review.verdict).toBe("accept");
    expect(body.remainingCalls).toBe(0);
    expect(body).not.toHaveProperty("phaseToken");
    expect(response.headers.get("X-Orbsie-Request-Id")).toMatch(
      /^[0-9a-f-]{36}$/,
    );
    expect(providerCalls).toHaveLength(1);
    expect(JSON.parse(providerCalls[0])).toMatchObject({
      model,
      reasoning: { effort: "low" },
    });
    expect(await readAuthoringRun(initial.runId)).toMatchObject({
      phase: "finalized",
      remainingReviewSlots: 0,
      completedRevision: project.revision,
    });

    await pool.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
      initial.runId,
    ]);
  },
  15000,
);

it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1")(
  "fails and fences a review after provider rejection through PostgreSQL",
  async () => {
    if (!pool) throw Error("Synthetic PostgreSQL URL required");
    const project = blankProject();
    const seedIdentity = trialIdentity(
      new Request("https://orbsie.test/api/generate"),
    );
    const cookie = seedIdentity.cookie.split(";", 1)[0];
    const initial = await seedCompletedRun(
      project,
      cookie,
      nonRecommendedModel,
    );
    const providerCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "https://ai-gateway.vercel.sh/v1/models")
          return Response.json({
            data: [
              {
                id: nonRecommendedModel,
                type: "language",
                architecture: { output_modalities: ["text"] },
                modalities: { input: ["text"] },
              },
            ],
          });
        if (url === "https://ai-gateway.vercel.sh/v1/chat/completions") {
          providerCalls.push(String(init?.body));
          return Response.json(
            {
              error: {
                message: "raw-provider-secret-must-not-cross-the-route",
              },
            },
            { status: 429 },
          );
        }
        throw Error(`Unexpected synthetic fetch: ${url}`);
      }),
    );

    const body = {
      runId: initial.runId,
      phase: "review",
      provider: "gateway",
      model: nonRecommendedModel,
      key: "synthetic-provider-key",
      prompt: "Make a garden",
      project,
    };
    try {
      const response = await POST(reviewRequest(cookie, body));
      expect(response.status).toBe(502);
      const responseText = await response.text();
      expect(responseText).toContain(
        "The scene review provider rejected the request.",
      );
      expect(responseText).not.toContain(
        "raw-provider-secret-must-not-cross-the-route",
      );
      expect(responseText).not.toContain("synthetic-provider-key");
      expect(responseText).not.toContain("phaseToken");
      expect(providerCalls).toHaveLength(1);
      expect(JSON.parse(providerCalls[0]).reasoning).toBeUndefined();
      expect(await readAuthoringRun(initial.runId)).toMatchObject({
        phase: "failed",
      });

      const replay = await POST(reviewRequest(cookie, body));
      expect(replay.status).toBe(409);
      const replayText = await replay.text();
      expect(replayText).not.toContain(
        "raw-provider-secret-must-not-cross-the-route",
      );
      expect(replayText).not.toContain("synthetic-provider-key");
      expect(replayText).not.toContain("phaseToken");
      expect(providerCalls).toHaveLength(1);
      expect(await readAuthoringRun(initial.runId)).toMatchObject({
        phase: "failed",
      });
    } finally {
      await pool.query("DELETE FROM orbsie_authoring_runs WHERE run_id=$1", [
        initial.runId,
      ]);
    }
  },
  15000,
);
