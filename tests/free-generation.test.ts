vi.mock("../src/lib/server/model-preflight", () => ({
  requireGenerationModel: vi.fn(async () => ({})),
}));
vi.mock(
  "@/lib/server/generation-limits",
  async () => import("../src/lib/server/generation-limits"),
);
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { generationRequest } from "../src/lib/generation-connection";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
const quota = vi.hoisted(() => ({
  claim: vi.fn(async () => 2),
  claimContinuation: vi.fn(async () => true),
  refund: vi.fn(async () => 3),
  identity: vi.fn(() => ({ cookie: "synthetic-cookie", buckets: [] })),
  providerAvailable: vi.fn(async () => true),
  remaining: vi.fn(async () => 2),
  authoringConfigured: vi.fn(() => false),
  admitAuthoring: vi.fn(),
}));
const meshPreflight = vi.hoisted(() => ({
  validate: vi.fn<
    (
      recipe: import("../src/lib/browser-modeling").BrowserModelRecipe,
    ) => Promise<
      | { status: "valid" }
      | { status: "rejected"; message: string }
      | { status: "unavailable" }
    >
  >(async () => ({ status: "valid" })),
  close: vi.fn(async () => {}),
}));
vi.mock("../src/lib/server/manifold-preflight", () => ({
  createManifoldPreflight: () => meshPreflight,
}));
vi.mock("@/lib/protocol", async () => import("../src/lib/protocol"));
vi.mock("@/lib/server/auth", async () => import("../src/lib/server/auth"));
vi.mock(
  "@/lib/server/generation",
  async () => import("../src/lib/server/generation"),
);
vi.mock("@/lib/server/trial", async () => ({
  ...(await import("../src/lib/server/trial")),
  trialIdentity: quota.identity,
  trialProviderAvailable: quota.providerAvailable,
  trialRemaining: quota.remaining,
  claimTrial: quota.claim,
  claimTrialContinuation: quota.claimContinuation,
  refundTrial: quota.refund,
}));
vi.mock("@/lib/server/authoring-run-admission", async () => ({
  ...(await vi.importActual("@/lib/server/authoring-run-admission")),
  authoringReviewConfigured: quota.authoringConfigured,
  admitInitialAuthoringRun: quota.admitAuthoring,
}));
import { POST } from "../src/app/api/generate/route";
import { requireGenerationModel } from "../src/lib/server/model-preflight";
import { GET as getTrial } from "../src/app/api/trial/route";
import { TrialExhausted } from "../src/lib/server/trial";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";
beforeEach(() => {
  // Continuation and provider-specific fixtures explicitly use Flash.
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", DEEPSEEK_FLASH_1017_MODEL);
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  quota.claim.mockResolvedValue(2);
  quota.claimContinuation.mockResolvedValue(true);
  quota.refund.mockResolvedValue(3);
  quota.providerAvailable.mockResolvedValue(true);
  quota.remaining.mockResolvedValue(2);
  quota.authoringConfigured.mockReturnValue(false);
  meshPreflight.validate.mockReset().mockResolvedValue({ status: "valid" });
});
function request(extra = {}) {
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic");
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
  return new Request("https://orbsie.test/api/generate", {
    method: "POST",
    headers: { origin: "https://orbsie.test" },
    body: JSON.stringify({
      provider: "free",
      prompt: "A tiny orb",
      project: blankProject(),
      ...extra,
    }),
  });
}

function compactionNotice(attempt: 1 | 2) {
  return { type: "generation_compaction", version: 1, attempt };
}

it.each([
  {
    profile: "free",
    configured: undefined,
    allowance: 65_536,
    effort: "xhigh",
  },
  { profile: "free", configured: "512", allowance: 512, effort: "low" },
  {
    profile: "extended",
    configured: undefined,
    allowance: 65_536,
    effort: "xhigh",
  },
  { profile: "extended", configured: "512", allowance: 512, effort: "low" },
] as const)(
  "sends revision-bound shape evidence through $profile DeepSeek under the $allowance-token cap",
  async ({ profile, configured, allowance, effort }) => {
    const extended = profile === "extended";
    vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");
    vi.stubEnv("DATABASE_URL", "synthetic");
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic");
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
    vi.stubEnv("ORBSIE_GENERATION_FORMAT_OVERRIDES", "");
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", configured);
    const onComplete = vi.fn();
    if (extended) {
      vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
      vi.stubEnv("ORBSIE_EXTENDED_AUTHORING", "1");
      quota.authoringConfigured.mockReturnValue(true);
      quota.admitAuthoring.mockResolvedValueOnce({
        runId: "synthetic-extended-run",
        trialRemaining: null,
        extendedDeadline: Date.now() + 60_000,
        lifecycle: { onComplete },
      });
    }
    const project = projectSchema.parse({
      ...blankProject(),
      revision: 8,
      entities: [
        {
          id: "curved-screen",
          label: "Curved Screen",
          position: [4, 1, 7],
          stage: "ready",
          geometry: {
            kind: "custom",
            parts: [
              {
                shape: "box",
                position: [0, 1, 0],
                scale: [2, 2, 0.1],
                color: "#a7552b",
              },
            ],
          },
        },
      ],
    });
    const commit = { type: "commit_revision", message: "Ready." };
    const upstream = vi.fn<typeof fetch>(
      async () =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(commit) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
        ),
    );
    vi.stubGlobal("fetch", upstream);
    const { url, init } = generationRequest(
      {
        provider: extended ? "openrouter" : "free",
        model: DEEPSEEK_FLASH_1017_MODEL,
        key: extended ? "private-synthetic-connected-key" : "",
        ...(extended ? { authoringReviewProfile: "extended" as const } : {}),
      },
      {
        project,
        selected: "curved-screen",
        prompt: "Round the top of this screen.",
        authoringReview: extended,
      },
    );
    const headers = new Headers(init.headers);
    headers.set("origin", "https://orbsie.test");
    const response = await POST(
      new Request(new URL(url, "https://orbsie.test"), { ...init, headers }),
    );
    expect(response.status).toBe(200);
    expect(JSON.parse((await response.text()).trim())).toEqual(commit);
    expect(upstream).toHaveBeenCalledOnce();
    expect(upstream.mock.calls[0][0]).toBe(
      "https://openrouter.ai/api/v1/chat/completions",
    );
    const body = String(upstream.mock.calls[0][1]?.body);
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(512 * 1024);
    const submitted = JSON.parse(body);
    expect(submitted).toMatchObject({
      model: DEEPSEEK_FLASH_1017_MODEL,
      max_tokens: allowance,
      reasoning: { effort },
    });
    const payload = JSON.parse(submitted.messages[1].content);
    expect(payload.customPartShapeInspection).toMatchObject({
      projectId: project.id,
      revision: project.revision,
      sceneDigest: (await createSceneBinding(project)).digest,
      objects: [{ entityId: "curved-screen", dimensionsMeters: [2, 2, 0.1] }],
    });
    expect(quota.claim).toHaveBeenCalledTimes(extended ? 0 : 1);
    expect(quota.claimContinuation).not.toHaveBeenCalled();
    expect(quota.admitAuthoring).toHaveBeenCalledTimes(extended ? 1 : 0);
    expect(onComplete).toHaveBeenCalledTimes(extended ? 1 : 0);
  },
);

it.each([
  { denySecondClaim: false, cap: 4096 },
  { denySecondClaim: true, cap: 512 },
])(
  "bounds quota-reserved Flash continuations at $cap tokens when the second claim is denied: $denySecondClaim",
  async ({ denySecondClaim, cap }) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", String(cap));
    if (denySecondClaim)
      quota.claimContinuation
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
    const frame = (delta: object) =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "length" }] })}\n\n`,
      );
    const upstream = vi
      .fn(async (_url: string, _options?: RequestInit) => frame({}))
      .mockResolvedValueOnce(frame({ reasoning: "Planning" }));
    vi.stubGlobal("fetch", upstream);
    const response = await POST(request());
    const records = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(quota.claim).toHaveBeenCalledOnce();
    expect(quota.claimContinuation).toHaveBeenCalledTimes(2);
    expect(upstream).toHaveBeenCalledTimes(denySecondClaim ? 2 : 3);
    expect(quota.claimContinuation.mock.invocationCallOrder[0]).toBeLessThan(
      upstream.mock.invocationCallOrder[1],
    );
    if (!denySecondClaim)
      expect(quota.claimContinuation.mock.invocationCallOrder[1]).toBeLessThan(
        upstream.mock.invocationCallOrder[2],
      );
    for (const [, options] of upstream.mock.calls) {
      expect(JSON.parse(String(options?.body))).toMatchObject({
        max_tokens: cap,
        reasoning: { effort: "low" },
      });
    }
    expect(records.slice(0, -1)).toEqual([
      compactionNotice(1),
      ...(denySecondClaim ? [] : [compactionNotice(2)]),
      {
        type: "generation_continuation_paused",
        version: 1,
        attempts: denySecondClaim ? 1 : 2,
      },
    ]);
    expect(records.at(-1)).toMatchObject({ failure: "output-limit" });
  },
);

it.each([
  { first: 2, second: 18, budget: true },
  { first: 1, second: 15, budget: true },
  { first: 2, second: 18, budget: false },
])(
  "repairs a root progress record split at $first/$second with continuation budget $budget",
  async ({ first, second, budget }) => {
    const badRoot = '{"type":"authoring_note","version';
    const prefix = [
      badRoot.slice(0, first),
      badRoot.slice(first, second),
      badRoot.slice(second),
    ];
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "synthetic-openrouter-key");
    vi.stubEnv(
      "ORBSIE_GENERATION_FORMAT_OVERRIDES",
      JSON.stringify({
        [`openrouter:${DEEPSEEK_FLASH_1017_MODEL}`]: "json-object",
      }),
    );
    quota.claimContinuation.mockResolvedValueOnce(budget);
    const seed = {
      type: "reserve_entity",
      entity: {
        id: "frame",
        label: "Frame",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#886644",
        stage: "seed",
      },
    };
    const geometry = {
      type: "set_geometry",
      id: "frame",
      geometry: { kind: "platform", detail: "refined" },
    };
    const commit = { type: "commit_revision", message: "Ready" };
    const frame = (content: string) =>
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
    const finish =
      'data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    const wrapped = JSON.stringify({ commands: [seed, geometry, commit] });
    const upstream = vi
      .fn(async (_url: string, _options?: RequestInit) => {
        return new Response(frame(wrapped) + finish);
      })
      .mockResolvedValueOnce(
        new Response(
          [...prefix, ':1,"message":"I’ll build the frame first."}']
            .map(frame)
            .join("") + finish,
        ),
      );
    vi.stubGlobal("fetch", upstream);
    const input = request({ prompt: "Build a small frame" });
    input.headers.set("X-Orbsie-Authoring-Notes", "1");

    const response = await POST(input);
    const records = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(quota.claim).toHaveBeenCalledOnce();
    expect(quota.claimContinuation).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledTimes(budget ? 2 : 1);
    for (const [, options] of upstream.mock.calls)
      expect(JSON.parse(String(options?.body))).toMatchObject({
        model: DEEPSEEK_FLASH_1017_MODEL,
        response_format: { type: "json_object" },
      });
    if (budget) {
      expect(records.filter(({ type }) => type !== "authoring_note")).toEqual([
        seed,
        geometry,
        commit,
      ]);
    } else {
      expect(records.at(-1)).toMatchObject({
        failure: "parser-failure",
        code: "INVALID_SCENE_PROTOCOL",
        diagnostic: {
          operation: 0,
          protocolSubreason: "structured-root-record",
        },
      });
      expect(records.some(({ type }) => type === "commit_revision")).toBe(
        false,
      );
    }
  },
);

it.each([512, 4096, 16_384])(
  "keeps each connected DeepSeek call within %i tokens without charging free prompts",
  async (cap) => {
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", String(cap));
    const commit = { type: "commit_revision", message: "Ready" };
    const upstream = vi
      .fn(
        async (_url: string, _options?: RequestInit) =>
          new Response(
            `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(commit) }, finish_reason: "stop" }] })}\n\n`,
          ),
      )
      .mockResolvedValueOnce(
        new Response('data: {"choices":[{"finish_reason":"length"}]}\n\n'),
      );
    vi.stubGlobal("fetch", upstream);
    const response = await POST(
      request({
        provider: "openrouter",
        key: "private-synthetic-openrouter-key",
        model: DEEPSEEK_FLASH_1017_MODEL,
      }),
    );
    const records = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records).toEqual([compactionNotice(1), commit]);
    expect(quota.claim).not.toHaveBeenCalled();
    expect(quota.claimContinuation).not.toHaveBeenCalled();
    expect(upstream).toHaveBeenCalledTimes(2);
    for (const [, options] of upstream.mock.calls) {
      expect(JSON.parse(String(options?.body))).toMatchObject({
        max_tokens: cap,
        reasoning: { effort: "low" },
      });
    }
  },
);
it("forces an explicitly configured sponsored Flash connection despite client overrides, with bounded output", async () => {
  const endpoint = "https://openrouter.ai/api/v1/chat/completions";
  const model = DEEPSEEK_FLASH_1017_MODEL;
  const key = "private-synthetic-openrouter-key";
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  onTestFinished(() => info.mockRestore());
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "10000");
  const upstream = vi.fn(
    async (_url: string, _options?: RequestInit) =>
      new Response(
        'data: {"choices":[{"delta":{"content":"{\\"type\\":\\"commit_revision\\",\\"message\\":\\"Ready\\"}\\n"}}]}\n\n',
      ),
  );
  vi.stubGlobal("fetch", upstream);
  const response = await POST(
    request({
      key: "attacker-key",
      model: "expensive-other-model",
      maxTokens: 100000,
      // Unknown client fields cannot enable or disable this server policy.
      reasoning: { effort: "none" },
    }),
  );
  expect(response.status).toBe(200);
  expect(quota.claim).toHaveBeenCalledOnce();
  expect(upstream).toHaveBeenCalledOnce();
  const [url, options] = upstream.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  expect(url).toBe(endpoint);
  expect(new Headers(options.headers).get("Authorization")).toBe(
    `Bearer ${key}`,
  );
  const body = JSON.parse(options.body as string);
  expect(body).toMatchObject({
    model,
    max_tokens: 10_000,
  });
  expect(body.reasoning).toEqual({ effort: "low" });
  expect(body.provider).toEqual({
    ignore: ["Krea"],
    require_parameters: true,
  });
  expect(body.messages[0].content).toContain("COMPLETE THE CORE IN THIS PASS");
  expect(
    JSON.parse(JSON.parse(options.body as string).messages[1].content)
      .browserModeling,
  ).toBe(false);
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("2");
  expect(await response.text()).not.toContain("private-synthetic");
  expect(
    info.mock.calls.map(([line]) => JSON.parse(String(line))),
  ).toContainEqual(
    expect.objectContaining({
      layer: "provider",
      reasoningEffort: "low",
      requestedOutputTokens: 10_000,
    }),
  );
  expect(JSON.stringify([...response.headers])).not.toContain(
    "private-synthetic",
  );
});
it.each([
  { configured: undefined, allowance: 65_536 },
  { configured: "16384", allowance: 16_384 },
  { configured: "4096", allowance: 4_096 },
  { configured: "512", allowance: 512 },
])(
  "uses Astra at low effort with the $allowance-token sponsored budget despite client overrides",
  async ({ configured, allowance }) => {
    vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", undefined);
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", configured);
    const content = JSON.stringify({
      type: "commit_revision",
      message: "Ready",
    });
    const event = JSON.stringify({
      choices: [{ delta: { content }, finish_reason: "stop" }],
    });
    const upstream = vi.fn(
      async (_url: string, _options?: RequestInit) =>
        new Response(`data: ${event}\n\ndata: [DONE]\n\n`),
    );
    vi.stubGlobal("fetch", upstream);
    const response = await POST(
      request({
        key: "attacker-key",
        model: DEEPSEEK_FLASH_1017_MODEL,
        maxTokens: 100000,
        reasoning: { effort: "high" },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("commit_revision");
    expect(quota.claim).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledOnce();
    const [url, options] = upstream.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(new Headers(options?.headers).get("Authorization")).toBe(
      "Bearer private-synthetic-openrouter-key",
    );
    expect(JSON.parse(String(options?.body))).toMatchObject({
      model: "openai/gpt-6-astra",
      max_tokens: allowance,
      reasoning: { effort: "low" },
    });
  },
);

it("rejects a disallowed sponsored model before admission or provider calls", async () => {
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", "openai/gpt-6-luna");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const result = await POST(request());
  expect(result.status).toBe(503);
  expect(await result.json()).toMatchObject({
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(requireGenerationModel).not.toHaveBeenCalled();
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("rejects an invalid server budget before admitting or sending a free request", async () => {
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "65537");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request());
  expect(response.status).toBe(500);
  expect(requireGenerationModel).not.toHaveBeenCalled();
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});
it("forwards an explicitly advertised browser capability to the shared provider", async () => {
  const upstream = vi.fn(
    async (_url: string, _options?: RequestInit) =>
      new Response(
        'data: {"choices":[{"delta":{"content":"{\\"type\\":\\"commit_revision\\",\\"message\\":\\"Ready\\"}\\n"}}]}\n\n',
      ),
  );
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request({ browserModeling: true }));
  expect(response.status).toBe(200);
  await response.text();
  const options = upstream.mock.calls[0][1] as RequestInit;
  expect(
    JSON.parse(JSON.parse(options.body as string).messages[1].content)
      .browserModeling,
  ).toBe(true);
});

it.each([
  { format: "ndjson", budget: true, finishes: true },
  { format: "json-object", budget: true, finishes: true },
  { format: "ndjson", budget: false, finishes: false },
  { format: "ndjson", budget: true, finishes: false },
])(
  "continues a valid DeepSeek $format draft once (budget=$budget, finishes=$finishes)",
  async ({ format, budget, finishes }) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
    vi.stubEnv(
      "ORBSIE_GENERATION_FORMAT_OVERRIDES",
      JSON.stringify({
        [`openrouter:${DEEPSEEK_FLASH_1017_MODEL}`]: format,
      }),
    );
    quota.claimContinuation.mockResolvedValueOnce(budget);
    const seed = {
      type: "reserve_entity",
      entity: {
        id: "rocket",
        label: "Landing Rocket",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#4488ff",
        stage: "seed",
      },
    };
    const geometry = {
      type: "set_geometry",
      id: "rocket",
      geometry: { kind: "rock", detail: "refined" },
    };
    const commit = {
      type: "commit_revision",
      message: "Your rocket is ready.",
    };
    const answer = (commands: unknown[]) => {
      const content =
        format === "ndjson"
          ? commands.map((command) => JSON.stringify(command)).join("\n")
          : JSON.stringify({ commands });
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
      );
    };
    const upstream = vi
      .fn(async (_url: string, _options?: RequestInit) => answer([]))
      .mockResolvedValueOnce(answer([seed]))
      .mockResolvedValueOnce(
        answer(finishes ? [geometry, commit] : [geometry]),
      );
    vi.stubGlobal("fetch", upstream);

    const response = await POST(request({ prompt: "Build a landing rocket" }));
    const records = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(quota.claim).toHaveBeenCalledOnce();
    expect(quota.claimContinuation).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledTimes(budget ? 2 : 1);
    expect(records[0]).toEqual(seed);
    if (budget) {
      expect(records[1]).toMatchObject(geometry);
      const continuation = JSON.parse(String(upstream.mock.calls[1][1]?.body));
      expect(continuation).toMatchObject({
        model: DEEPSEEK_FLASH_1017_MODEL,
        max_tokens: 65_536,
      });
      expect(continuation.messages.at(-1).content).toContain('"id":"rocket"');
    }
    expect(records.at(-1)).toMatchObject(
      finishes
        ? commit
        : {
            failure: "clean-eof-without-commit",
            diagnostic: {
              finishReason: "stop",
              protocolSubreason: "missing-commit",
            },
          },
    );
  },
);
it("never forwards a prompt after quota exhaustion", async () => {
  quota.claim.mockRejectedValueOnce(new TrialExhausted());
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request());
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({
    code: "FREE_LIMIT_REACHED",
    remaining: 0,
  });
  expect(upstream).not.toHaveBeenCalled();
});

it.each(["rejected-command", "output-limit", "content-filter"] as const)(
  "resumes a sponsored draft from its last applied operation for %s",
  async (reason) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
    const reserved = {
      type: "reserve_entity",
      entity: {
        id: "islet",
        label: "Islet",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#77aa55",
        stage: "seed",
      },
    };
    const invalid = {
      type: "set_geometry",
      id: "islet",
      geometry: {
        kind: "generated",
        assetPolicy: "catalog-allowed",
        collision: "none",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: "islet-solid",
            nodes: [
              {
                id: "islet-solid",
                kind: "cylinder",
                radius: 1.1,
                depth: -0.3,
                axis: "y",
                segments: 48,
              },
            ],
          },
        },
      },
    };
    const repaired = {
      type: "set_geometry",
      id: "islet",
      assetPolicy: "catalog-allowed",
      geometry: {
        kind: "generated",
        collision: "none",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            ...invalid.geometry.job.recipe,
            nodes: [{ ...invalid.geometry.job.recipe.nodes[0], depth: 0.3 }],
          },
        },
      },
    };
    const commit = { type: "commit_revision", message: "Your islet is ready." };
    const frame = (content: string, finishReason: string) =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`,
      );
    const first =
      reason === "rejected-command"
        ? frame(
            `${JSON.stringify(reserved)}\n${JSON.stringify(invalid)}\n`,
            "stop",
          )
        : reason === "output-limit"
          ? frame(`${JSON.stringify(reserved)}\n{"type":"set_geomet`, "length")
          : frame(`${JSON.stringify(reserved)}\n`, "content_filter");
    const upstream = vi
      .fn(async (_url: string, _options?: RequestInit) => frame("", "stop"))
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(
        frame(
          `${JSON.stringify(repaired)}\n${JSON.stringify(commit)}\n`,
          "stop",
        ),
      );
    vi.stubGlobal("fetch", upstream);
    const response = await POST(request({ browserModeling: true }));
    const records = (await response.text())
      .trim()
      .split("\n")
      .map((record) => JSON.parse(record));
    expect(quota.claim).toHaveBeenCalledOnce();
    if (reason === "content-filter") {
      expect(quota.claimContinuation).not.toHaveBeenCalled();
      expect(upstream).toHaveBeenCalledOnce();
      expect(records.some(({ type }) => type === "commit_revision")).toBe(
        false,
      );
      return;
    }
    expect(quota.claimContinuation).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledTimes(2);
    const continuation = JSON.parse(String(upstream.mock.calls[1][1]?.body));
    const context = JSON.parse(continuation.messages.at(-1).content);
    expect(continuation.max_tokens).toBe(65_536);
    expect(context).toMatchObject({
      project: { entities: [reserved.entity] },
    });
    if (reason === "output-limit") {
      expect(continuation.messages).toHaveLength(2);
      expect(context).toMatchObject({
        instruction: "A tiny orb",
        continuation: { reason: "output-limit", acceptedCommands: 1 },
      });
      expect(context).not.toHaveProperty("recentConversation");
      expect(context).not.toHaveProperty("rejectedCommand");
      expect(records).toEqual([
        reserved,
        compactionNotice(1),
        repaired,
        commit,
      ]);
    } else {
      expect(context).toMatchObject({
        reason: "rejected-command",
        validationFailure: { code: "INVALID_SCENE_UPDATE", operation: 2 },
        rejectedCommand: invalid,
      });
      expect(records).toEqual([reserved, repaired, commit]);
    }
  },
);
it.each([
  { format: "ndjson", repair: "valid" },
  { format: "json-object", repair: "valid" },
  { format: "json-object", repair: "rejected" },
  { format: "ndjson", repair: "no-budget" },
] as const)(
  "checks the generated mesh before relay and bounds $format repair ($repair)",
  async ({ format, repair }) => {
    vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
    vi.stubEnv(
      "ORBSIE_GENERATION_FORMAT_OVERRIDES",
      JSON.stringify({ [`openrouter:${DEEPSEEK_FLASH_1017_MODEL}`]: format }),
    );
    const reserved = {
      type: "reserve_entity",
      entity: {
        id: "table",
        label: "Table",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#77aa55",
        stage: "seed",
      },
    };
    const geometry = (touching: boolean) => ({
      type: "set_geometry",
      id: "table",
      geometry: {
        kind: "generated",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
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
                position: [0, touching ? 0.6 : 0.58, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
              },
              touching
                ? {
                    id: "assembly",
                    kind: "compose",
                    inputs: ["base", "raised-top"],
                  }
                : {
                    id: "assembly",
                    kind: "boolean",
                    operation: "union",
                    operands: ["base", "raised-top"],
                  },
            ],
          },
        },
      },
    });
    const invalid = geometry(true);
    const replacement = repair === "valid" ? geometry(false) : invalid;
    const discarded = { type: "set_label", id: "table", label: "Unverified" };
    const commit = { type: "commit_revision", message: "Table ready." };
    const answer = (commands: unknown[]) => {
      const content =
        format === "ndjson"
          ? commands.map((command) => JSON.stringify(command) + "\n").join("")
          : JSON.stringify({ commands });
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
      );
    };
    const workerRejection = {
      status: "rejected" as const,
      message:
        "[browser-modeling-kernel] node assembly contains touching or overlapping solids.",
    };
    meshPreflight.validate.mockResolvedValueOnce(workerRejection);
    if (repair === "rejected")
      meshPreflight.validate.mockResolvedValueOnce(workerRejection);
    quota.claimContinuation.mockResolvedValueOnce(repair !== "no-budget");
    const upstream = vi
      .fn(async (_url: string, _options?: RequestInit) => answer([]))
      .mockResolvedValueOnce(answer([reserved, invalid, discarded, commit]))
      .mockResolvedValueOnce(answer([replacement, commit]));
    vi.stubGlobal("fetch", upstream);

    const response = await POST(request({ browserModeling: true }));
    const records = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(quota.claim).toHaveBeenCalledOnce();
    expect(quota.claimContinuation).toHaveBeenCalledOnce();
    const rounds = repair === "no-budget" ? 1 : 2;
    expect(upstream).toHaveBeenCalledTimes(rounds);
    expect(meshPreflight.validate).toHaveBeenCalledTimes(rounds);
    expect(meshPreflight.validate).toHaveBeenNthCalledWith(
      1,
      invalid.geometry.job.recipe,
    );
    expect(meshPreflight.close).toHaveBeenCalledOnce();
    if (rounds === 2) {
      const continuation = JSON.parse(String(upstream.mock.calls[1][1]?.body));
      expect(JSON.parse(continuation.messages.at(-1).content)).toMatchObject({
        reason: "rejected-command",
        validationFailure: {
          operation: 2,
          protocolSubreason: "model-geometry-rejected",
        },
        modelBuildError: workerRejection.message,
        rejectedCommand: invalid,
        project: { entities: [reserved.entity] },
      });
    }
    expect(records).toHaveLength(repair === "valid" ? 3 : 2);
    expect(records[0]).toEqual(reserved);
    if (repair === "valid") {
      expect(records[1]).toMatchObject(replacement);
      expect(records[2]).toEqual(commit);
    } else {
      expect(records[1]).toMatchObject({
        failure: "parser-failure",
        diagnostic: { protocolSubreason: "model-geometry-rejected" },
      });
      expect(records[1]).not.toHaveProperty("modelBuildError");
    }
  },
);
it("leaves anonymous BYOK outside the shared quota", async () => {
  const upstream = vi.fn(async () => new Response("", { status: 401 }));
  vi.stubGlobal("fetch", upstream);
  expect(
    (
      await POST(
        request({
          provider: "openrouter",
          key: "synthetic-own-key",
          model: "openai/gpt-6-luna",
        }),
      )
    ).status,
  ).toBe(401);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).toHaveBeenCalledOnce();
});
it("fails closed before upstream calls when the private credential is unavailable", async () => {
  const req = request();
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  expect((await POST(req)).status).toBe(503);
  expect(upstream).not.toHaveBeenCalled();
  expect(quota.claim).not.toHaveBeenCalled();
});

it("does not admit free generation when the shared provider has no credits", async () => {
  quota.providerAvailable.mockResolvedValueOnce(false);
  const { requireGenerationModel } =
    await import("../src/lib/server/model-preflight");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    error:
      "Free generation is temporarily unavailable. Connect your provider to continue.",
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(quota.providerAvailable).toHaveBeenCalledOnce();
  expect(vi.mocked(requireGenerationModel)).not.toHaveBeenCalled();
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("does not advertise free prompts when the shared provider has no credits", async () => {
  quota.providerAvailable.mockResolvedValueOnce(false);
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
  vi.stubEnv("DATABASE_URL", "synthetic");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic");
  vi.stubEnv("BETTER_AUTH_URL", "https://orbsie.test");

  const response = await getTrial(new Request("https://orbsie.test/api/trial"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    enabled: false,
    remaining: 0,
    limit: 100,
  });
  expect(quota.providerAvailable).toHaveBeenCalledOnce();
  expect(quota.remaining).not.toHaveBeenCalled();
  expect(response.headers.get("Set-Cookie")).toBeNull();
});

it("rejects oversized selection metadata before quota admission or inference", async () => {
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request({ selected: "x".repeat(430000) }));
  expect(response.status).toBe(400);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("does not consume a free prompt when model preflight rejects it", async () => {
  const { requireGenerationModel } =
    await import("../src/lib/server/model-preflight");
  const { HttpError } = await import("../src/lib/server/auth");
  vi.mocked(requireGenerationModel).mockRejectedValueOnce(
    new HttpError(400, "Unsupported model"),
  );
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);
  const response = await POST(request());
  expect(response.status).toBe(400);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it("refunds a claimed legacy prompt when the provider rejects with 402 before streaming", async () => {
  quota.claim.mockResolvedValueOnce(1);
  quota.refund.mockResolvedValueOnce(2);
  const upstream = vi.fn(async () => new Response(null, { status: 402 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(402);
  expect(await response.json()).toMatchObject({
    error:
      "Free generation is temporarily unavailable. Connect your provider to continue.",
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(quota.claim).toHaveBeenCalledOnce();
  expect(quota.refund).toHaveBeenCalledOnce();
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("2");
  expect(response.headers.get("Set-Cookie")).toBe("synthetic-cookie");
});

it("does not refund legacy prompts for other upstream failures", async () => {
  const upstream = vi.fn(async () => new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(429);
  expect(quota.claim).toHaveBeenCalledOnce();
  expect(quota.refund).not.toHaveBeenCalled();
});

it("keeps authoring-review admission outside the legacy refund path", async () => {
  quota.authoringConfigured.mockReturnValue(true);
  quota.admitAuthoring.mockResolvedValueOnce({
    runId: "synthetic-run",
    trialRemaining: 1,
    trialCookie: "synthetic-review-cookie",
    lifecycle: {},
    complete: async () => {},
    fail: async () => {},
  });
  const upstream = vi.fn(async () => new Response(null, { status: 402 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request({ authoringReview: true }));

  expect(response.status).toBe(402);
  expect(await response.json()).toMatchObject({
    code: "FREE_PROVIDER_UNAVAILABLE",
  });
  expect(response.headers.get("Set-Cookie")).toBe("synthetic-review-cookie");
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("1");
  expect(quota.claim).not.toHaveBeenCalled();
  expect(quota.refund).not.toHaveBeenCalled();
  expect(quota.admitAuthoring).toHaveBeenCalledOnce();
});

it("forwards a validated viewport screenshot to vision-capable DeepSeek on follow-up edits", async () => {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "private-synthetic-openrouter-key");
  vi.mocked(requireGenerationModel).mockResolvedValueOnce({
    id: DEEPSEEK_FLASH_1017_MODEL,
    name: "DeepSeek V4.1 Flash",
    inputPrice: 0.02,
    cachedInputPrice: 0.001,
    outputPrice: 0.2,
    qualityRank: null,
    capabilities: {
      text: { supported: true, source: "catalog" },
      streamingText: { supported: true, source: "provider-contract" },
      tools: { supported: true, source: "catalog" },
      structuredOutput: { supported: true, source: "catalog" },
      jsonObject: { supported: true, source: "catalog" },
      jsonSchema: { supported: true, source: "catalog" },
      imageInput: { supported: true, source: "catalog" },
    },
  });
  const project = { ...blankProject(), revision: 3 };
  const png1x1 =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const upstream = vi.fn(
    async (_url: string, _options?: RequestInit) =>
      new Response(
        'data: {"choices":[{"delta":{"content":"{\\"type\\":\\"commit_revision\\",\\"message\\":\\"Polished\\"}\\n"},"finish_reason":"stop"}]}\n\n',
      ),
  );
  vi.stubGlobal("fetch", upstream);
  const response = await POST(
    request({
      prompt: "Make the princess gown look richer and more detailed.",
      project,
      reviewImage: {
        projectId: project.id,
        revision: project.revision,
        renderer: "webgl",
        width: 1,
        height: 1,
        image: png1x1,
      },
    }),
  );
  expect(response.status).toBe(200);
  await response.text();
  expect(upstream).toHaveBeenCalledOnce();
  const submitted = JSON.parse(String(upstream.mock.calls[0][1]?.body));
  expect(submitted.messages[0].content).toContain(
    "A current viewport image of this scene is attached",
  );
  expect(submitted.messages[0].content).not.toContain("GRID MOVEMENT:");
  expect(submitted.messages[1].content).toEqual([
    expect.objectContaining({ type: "text" }),
    { type: "image_url", image_url: { url: png1x1 } },
  ]);
});

it("rejects a stale catalog visual reference before claiming free usage", async () => {
  const { findCatalogAsset } = await import("../src/lib/asset-catalog");
  const asset = findCatalogAsset("kenney.nature.bridge-wood")!;
  const project = blankProject();
  const response = await POST(
    request({
      project,
      catalogVisualReference: {
        version: 1,
        assetId: asset.id,
        sha256: asset.sha256,
        projectId: project.id,
        revision: project.revision + 1,
        images: [
          {
            angle: "front",
            image:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          },
        ],
      },
    }),
  );
  expect(response.status).toBe(400);
  expect(quota.claim).not.toHaveBeenCalled();
  expect(quota.admitAuthoring).not.toHaveBeenCalled();
});
