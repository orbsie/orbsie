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
  claim: vi.fn(
    async (
      _identity?: unknown,
      _options?: { onGlobalHeadroom?: (units: number) => void },
    ) => 2,
  ),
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
import {
  generateCommands,
  GenerationProviderError,
} from "../src/lib/server/generation";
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
    // The composer shows the per-visitor daily cap, not the lifetime cap.
    limit: 10,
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

it("does not refund legacy prompts for model output failures", async () => {
  // A provider 429 is now refunded (see the WP07 refund tests below); a
  // stream whose output is rejected is the model's failure and stays charged.
  const upstream = vi.fn(async () =>
    ndjsonRound([{ type: "set_label", id: "ghost", label: "Ghost" }]),
  );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(records.at(-1)).toMatchObject({ failure: "parser-failure" });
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
    failureSettlement: () => undefined,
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

it.each([
  { settlement: { promptRefunded: true, trialRemaining: 7 }, header: "7" },
  { settlement: { promptRefunded: false }, header: "1" },
  { settlement: undefined, header: "1" },
])(
  "reports a review-bound provider failure before output with its ledger settlement ($header left)",
  async ({ settlement, header }) => {
    quota.authoringConfigured.mockReturnValue(true);
    const fail = vi.fn(async () => {});
    quota.admitAuthoring.mockResolvedValueOnce({
      runId: "synthetic-run",
      trialRemaining: 1,
      trialCookie: "synthetic-review-cookie",
      lifecycle: {},
      complete: async () => {},
      fail,
      failureSettlement: () =>
        fail.mock.calls.length ? Promise.resolve(settlement) : undefined,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );

    const response = await POST(request({ authoringReview: true }));

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ code: "FREE_PROVIDER_UNAVAILABLE" });
    if (settlement?.promptRefunded)
      expect(body.error).toMatch(/wasn't counted/);
    else expect(body.error).not.toMatch(/wasn't counted/);
    expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe(header);
    expect(fail).toHaveBeenCalledExactlyOnceWith(
      expect.any(GenerationProviderError),
      { providerFailedBeforeOutput: true },
    );
    expect(quota.claim).not.toHaveBeenCalled();
    expect(quota.refund).not.toHaveBeenCalled();
  },
);

it("does not ask the ledger to refund a review-bound run that failed for another reason", async () => {
  quota.authoringConfigured.mockReturnValue(true);
  const fail = vi.fn(async () => {});
  quota.admitAuthoring.mockResolvedValueOnce({
    runId: "synthetic-run",
    trialRemaining: 1,
    trialCookie: "synthetic-review-cookie",
    lifecycle: {},
    complete: async () => {},
    fail,
    failureSettlement: () => Promise.resolve({ promptRefunded: false }),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 200 })),
  );

  const response = await POST(request({ authoringReview: true }));

  expect(response.status).toBe(500);
  expect(fail).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
    providerFailedBeforeOutput: false,
  });
  expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("1");
});

it("hands a review-bound stream failure before output to the admission lifecycle", async () => {
  quota.authoringConfigured.mockReturnValue(true);
  const onFailure = vi.fn();
  quota.admitAuthoring.mockResolvedValueOnce({
    runId: "synthetic-run",
    trialRemaining: 1,
    trialCookie: "synthetic-review-cookie",
    lifecycle: { onFailure },
    complete: async () => {},
    fail: async () => {},
    failureSettlement: () => undefined,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  `data: ${JSON.stringify({ error: { code: 502 } })}\n\n`,
                ),
              );
              controller.close();
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    ),
  );

  const records = await streamRecords(
    await POST(request({ authoringReview: true })),
  );

  expect(records.at(-1)).toMatchObject({ failure: "provider-error" });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ providerFailedBeforeOutput: true }),
  );
  expect(quota.refund).not.toHaveBeenCalled();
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

// --- WP07: sponsored repairs, deadlines, add-on isolation and refunds ---

const sponsoredCrate = (index: number) => ({
  id: `crate-${index}`,
  label: `Crate ${index + 1}`,
  position: [index * 2 - 9, 0.5, 0],
  scale: [1, 1, 1],
  color: "#c9a26b",
  stage: "seed",
});
const sponsoredGeometry = (index: number) => ({
  type: "set_geometry",
  id: `crate-${index}`,
  geometry: { kind: "platform", detail: "refined" },
});
const sponsoredScene = Array.from({ length: 10 }, (_, index) => [
  { type: "reserve_entity", entity: sponsoredCrate(index) },
  sponsoredGeometry(index),
]).flat();
const winAtCrate = (entityId: string) => ({
  type: "set_game",
  game: {
    variables: [],
    rules: [
      {
        id: "reach-crate",
        trigger: { type: "collision", entityId },
        conditions: [],
        actions: [{ type: "win" }],
      },
    ],
  },
});
const verifiedCommit = {
  type: "commit_revision",
  message: "Your crate course is ready.",
  verification: {
    version: 1,
    cases: [
      {
        id: "reach",
        segments: [{ frames: 60, held: ["up"] }],
        checks: [{ type: "outcome", outcome: "won" }],
      },
    ],
  },
};
function ndjsonRound(commands: unknown[], finishReason = "stop") {
  return new Response(
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            content:
              commands.map((command) => JSON.stringify(command)).join("\n") +
              "\n",
          },
          finish_reason: finishReason,
        },
      ],
    })}\n\ndata: [DONE]\n\n`,
  );
}
async function streamRecords(response: Response) {
  return (await response.text())
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
function useSponsoredAstra() {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openai");
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", "gpt-6-astra");
  vi.stubEnv("OPENAI_API_KEY", "sk-synthetic-sponsored-key-0000");
  vi.stubEnv(
    "ORBSIE_GENERATION_FORMAT_OVERRIDES",
    JSON.stringify({ "openai:gpt-6-astra": "ndjson" }),
  );
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "0");
}
function useSponsoredFlash() {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  vi.stubEnv(
    "ORBSIE_GENERATION_FORMAT_OVERRIDES",
    JSON.stringify({ [`openrouter:${DEEPSEEK_FLASH_1017_MODEL}`]: "ndjson" }),
  );
}
function featureRequest(features: string | undefined, extra = {}) {
  const base = request(extra);
  if (features) base.headers.set("X-Orbsie-Stream-Features", features);
  return base;
}
const ghostLabel = { type: "set_label", id: "ghost", label: "Ghost" };

it("repairs a sponsored Astra rejected command with exactly one claimed round", async () => {
  useSponsoredAstra();
  const reserve = { type: "reserve_entity", entity: sponsoredCrate(0) };
  const commit = { type: "commit_revision", message: "Ready." };
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([commit]))
    .mockResolvedValueOnce(ndjsonRound([reserve, ghostLabel]))
    .mockResolvedValueOnce(ndjsonRound([sponsoredGeometry(0), commit]));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());
  const records = await streamRecords(response);

  expect(response.status).toBe(200);
  expect(quota.claim).toHaveBeenCalledOnce();
  expect(quota.claimContinuation).toHaveBeenCalledOnce();
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(String(upstream.mock.calls[0][0])).toContain("api.openai.com");
  expect(records).toEqual([reserve, sponsoredGeometry(0), commit]);
  expect(quota.refund).not.toHaveBeenCalled();
});

it("stops a sponsored Astra repair the shared pool cannot pay for", async () => {
  useSponsoredAstra();
  quota.claimContinuation.mockResolvedValueOnce(false);
  const reserve = { type: "reserve_entity", entity: sponsoredCrate(0) };
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(ndjsonRound([reserve, ghostLabel]));
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(upstream).toHaveBeenCalledOnce();
  expect(quota.claimContinuation).toHaveBeenCalledOnce();
  expect(records[0]).toEqual(reserve);
  expect(records.at(-1)).toMatchObject({
    failure: "parser-failure",
    diagnostic: { commandType: "set_label" },
  });
  expect(records.some(({ type }) => type === "commit_revision")).toBe(false);
  // The visitor received a built object, so the prompt stays charged.
  expect(quota.refund).not.toHaveBeenCalled();
});

function admitStandardReview() {
  quota.authoringConfigured.mockReturnValue(true);
  const reviewSlot = vi.fn(async () => ({ remainingReviewCalls: 2 }));
  quota.admitAuthoring.mockResolvedValueOnce({
    runId: "33333333-3333-4333-8333-333333333333",
    trialRemaining: 1,
    trialCookie: "synthetic-review-cookie",
    lifecycle: {},
    claimInitialContinuation: reviewSlot,
    complete: async () => {},
    fail: async () => {},
  });
  return reviewSlot;
}

it("commits a review-bound sponsored Astra run with a skipped add-on, without spending a review slot", async () => {
  useSponsoredAstra();
  vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
  const reviewSlot = admitStandardReview();
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(
      ndjsonRound([
        ...sponsoredScene,
        winAtCrate("missing-crate"),
        verifiedCommit,
      ]),
    );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(
    await POST(
      featureRequest("rejected-records,pause-reasons", {
        authoringReview: true,
      }),
    ),
  );

  expect(quota.admitAuthoring).toHaveBeenCalledOnce();
  expect(upstream).toHaveBeenCalledOnce();
  expect(reviewSlot).not.toHaveBeenCalled();
  expect(quota.claimContinuation).not.toHaveBeenCalled();
  // The standard-run editor rejects a repair notice; none is sent.
  expect(records.some(({ type }) => type === "authoring_repair")).toBe(false);
  expect(
    records.filter(({ type }) => type === "scene_command_rejected"),
  ).toHaveLength(1);
  expect(records.at(-1)).toEqual({
    type: "commit_revision",
    message: expect.any(String),
  });
});

it("does not repair a review-bound sponsored Astra hard rejection with a review slot", async () => {
  useSponsoredAstra();
  vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
  const reviewSlot = admitStandardReview();
  const reserve = { type: "reserve_entity", entity: sponsoredCrate(0) };
  const ghostGeometry = {
    type: "set_geometry",
    id: "ghost",
    geometry: { kind: "platform", detail: "refined" },
  };
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(ndjsonRound([reserve, ghostGeometry]));
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(
    await POST(
      featureRequest("rejected-records,pause-reasons", {
        authoringReview: true,
      }),
    ),
  );

  expect(upstream).toHaveBeenCalledOnce();
  expect(reviewSlot).not.toHaveBeenCalled();
  expect(records.some(({ type }) => type === "authoring_repair")).toBe(false);
  expect(records[0]).toEqual(reserve);
  expect(records.at(-1)).toMatchObject({ failure: "parser-failure" });
});

it.each([
  { features: "rejected-records,pause-reasons,plan-repair", repaired: true },
  { features: "rejected-records,pause-reasons", repaired: false },
])(
  "spends one review slot on a review-bound round with only an unusable plan (features: $features)",
  async ({ features, repaired }) => {
    useSponsoredAstra();
    vi.stubEnv("ORBSIE_AUTHORING_REVIEW", "1");
    const reviewSlot = admitStandardReview();
    // This request asked for no plan, so the server drops the plan record.
    const unusablePlan = { type: "authoring_plan", version: 1, steps: [] };
    const upstream = vi
      .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
      .mockResolvedValueOnce(ndjsonRound([unusablePlan]))
      .mockResolvedValueOnce(
        ndjsonRound([...sponsoredScene, winAtCrate("crate-0"), verifiedCommit]),
      );
    vi.stubGlobal("fetch", upstream);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});

    const records = await streamRecords(
      await POST(featureRequest(features, { authoringReview: true })),
    );

    // An editor that cannot read a standard-run repair notice keeps today's
    // failure and its full review budget.
    expect(upstream).toHaveBeenCalledTimes(repaired ? 2 : 1);
    expect(reviewSlot).toHaveBeenCalledTimes(repaired ? 1 : 0);
    expect(quota.claimContinuation).not.toHaveBeenCalled();
    if (repaired) {
      const repair = JSON.parse(
        JSON.parse(String(upstream.mock.calls[1][1]?.body)).messages.at(-1)
          .content,
      );
      expect(repair).toMatchObject({
        reason: "invalid-plan",
        planCheck: "not-requested",
      });
      expect(records[0]).toEqual({
        type: "authoring_repair",
        version: 1,
        remainingReviewCalls: 2,
      });
      expect(records.at(-1)).toMatchObject({ type: "commit_revision" });
    } else {
      expect(records.some(({ type }) => type === "authoring_repair")).toBe(
        false,
      );
      expect(records.at(-1)).toMatchObject({
        diagnostic: { protocolSubreason: "invalid-authoring-plan" },
      });
    }
  },
);

it.each([
  { features: "rejected-records,pause-reasons", reason: "deadline" },
  { features: undefined, reason: undefined },
])(
  "does not start a repair with under 75 seconds left (features: $features)",
  async ({ features, reason }) => {
    useSponsoredAstra();
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const reserve = { type: "reserve_entity", entity: sponsoredCrate(0) };
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    // Core geometry for a missing object is never skipped as an add-on.
    const ghostGeometry = {
      type: "set_geometry",
      id: "ghost",
      geometry: { kind: "platform", detail: "refined" },
    };
    const upstream = vi.fn(async (_url: string, _init?: RequestInit) => {
      // The first round used all but 60 seconds of the request deadline.
      vi.setSystemTime(Date.now() + 235_000);
      return ndjsonRound([reserve, ghostGeometry]);
    });
    vi.stubGlobal("fetch", upstream);

    const records = await streamRecords(await POST(featureRequest(features)));

    expect(upstream).toHaveBeenCalledOnce();
    expect(quota.claimContinuation).not.toHaveBeenCalled();
    expect(records[0]).toEqual(reserve);
    const pause = records.find(
      ({ type }) => type === "generation_continuation_paused",
    );
    if (reason)
      expect(pause).toEqual({
        type: "generation_continuation_paused",
        version: 1,
        attempts: 0,
        reason,
      });
    else expect(pause).toBeUndefined();
    expect(records.at(-1)).toMatchObject({ failure: "parser-failure" });
    expect(quota.refund).not.toHaveBeenCalled();
    const rounds = info.mock.calls
      .map(([line]) => JSON.parse(String(line)))
      .filter(({ event }) => event === "generation-round-start");
    expect(rounds).toEqual([
      expect.objectContaining({ round: 1, kind: "initial" }),
    ]);
    expect(rounds[0].remainingMs).toBeGreaterThan(290_000);
  },
);

it("keeps ten finished objects when a late add-on is rejected (with stream features)", async () => {
  useSponsoredFlash();
  // No shared unit is left for an add-on repair in this run.
  quota.claimContinuation.mockResolvedValueOnce(false);
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(
      ndjsonRound([
        ...sponsoredScene,
        winAtCrate("missing-crate"),
        verifiedCommit,
      ]),
    );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(
    await POST(featureRequest("rejected-records,pause-reasons")),
  );

  expect(upstream).toHaveBeenCalledOnce();
  expect(records.slice(0, sponsoredScene.length)).toEqual(sponsoredScene);
  const rejected = records.filter(
    ({ type }) => type === "scene_command_rejected",
  );
  expect(rejected).toEqual([
    expect.objectContaining({
      type: "scene_command_rejected",
      version: 1,
      operation: sponsoredScene.length + 1,
      commandType: "set_game",
      failure: "rejected",
      diagnostic: expect.objectContaining({
        application: expect.objectContaining({ reason: "missing-game-entity" }),
      }),
    }),
  ]);
  // The proposed check and the model's "ready" message would describe rules
  // that were never applied; the editor reports what is still missing.
  expect(records.slice(-2)).toEqual([
    {
      type: "scene_command_skips",
      version: 1,
      unresolved: [{ commandType: "set_game" }],
    },
    { type: "commit_revision", message: "Here’s the world so far." },
  ]);
  expect(records.some((record) => "error" in record)).toBe(false);
  expect(quota.refund).not.toHaveBeenCalled();
});

it("repairs a rejected add-on once while holding the clean commit", async () => {
  useSponsoredFlash();
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(
      ndjsonRound([
        ...sponsoredScene,
        winAtCrate("missing-crate"),
        verifiedCommit,
      ]),
    )
    .mockResolvedValueOnce(
      ndjsonRound([winAtCrate("crate-9"), verifiedCommit]),
    );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(
    await POST(featureRequest("rejected-records")),
  );

  expect(upstream).toHaveBeenCalledTimes(2);
  expect(quota.claimContinuation).toHaveBeenCalledOnce();
  const repair = JSON.parse(String(upstream.mock.calls[1][1]?.body));
  const context = JSON.parse(repair.messages.at(-1).content);
  expect(context).toMatchObject({
    reason: "rejected-add-on",
    skippedCommands: [
      expect.objectContaining({
        commandType: "set_game",
        rejectedCommand: winAtCrate("missing-crate"),
      }),
    ],
  });
  expect(context.project.entities).toHaveLength(10);
  expect(records.slice(-3)).toEqual([
    winAtCrate("crate-9"),
    { type: "scene_command_skips", version: 1, unresolved: [] },
    verifiedCommit,
  ]);
});

it("keeps the held commit when the add-on repair fails", async () => {
  useSponsoredFlash();
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(
      ndjsonRound([
        ...sponsoredScene,
        winAtCrate("missing-crate"),
        verifiedCommit,
      ]),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(
    await POST(featureRequest("rejected-records")),
  );

  expect(upstream).toHaveBeenCalledTimes(2);
  expect(records.at(-1)).toEqual({
    type: "commit_revision",
    message: "Here’s the world so far.",
  });
  expect(records.some((record) => "error" in record)).toBe(false);
});

it("keeps the legacy all-or-nothing record for editors without stream features", async () => {
  useSponsoredFlash();
  quota.claimContinuation.mockResolvedValueOnce(false);
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => ndjsonRound([]))
    .mockResolvedValueOnce(
      ndjsonRound([
        ...sponsoredScene,
        winAtCrate("missing-crate"),
        verifiedCommit,
      ]),
    );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(records.slice(0, sponsoredScene.length)).toEqual(sponsoredScene);
  expect(records.at(-1)).toEqual({
    error: "The model returned a scene change that could not be applied.",
    failure: "parser-failure",
    code: "INVALID_SCENE_PROTOCOL",
    diagnostic: {
      operation: sponsoredScene.length + 1,
      issues: [],
      application: {
        reason: "missing-game-entity",
        missingEntityRefs: 1,
        unreadyEntityRefs: 0,
      },
      finishReason: "stop",
      protocolSubreason: "command-apply-rejected",
      commandType: "set_game",
    },
  });
  expect(records).toHaveLength(sponsoredScene.length + 1);
});

it.each([429, 500, 401])(
  "refunds a claimed legacy prompt when the provider rejects with %i before streaming",
  async (status) => {
    quota.refund.mockResolvedValueOnce(3);
    const upstream = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", upstream);

    const response = await POST(request());

    expect(quota.claim).toHaveBeenCalledOnce();
    expect(quota.refund).toHaveBeenCalledOnce();
    expect(await response.json()).toMatchObject({
      code: "FREE_PROVIDER_UNAVAILABLE",
      error: expect.stringMatching(/wasn't counted.*try again/),
    });
    expect(response.headers.get("X-Orbsie-Trial-Remaining")).toBe("3");
  },
);

it("reports an unreachable OpenRouter provider as a provider error and refunds once", async () => {
  useSponsoredFlash();
  quota.refund.mockResolvedValueOnce(3);
  const upstream = vi.fn(async () => {
    throw new TypeError("fetch failed");
  });
  vi.stubGlobal("fetch", upstream);
  await expect(
    generateCommands({
      provider: "openrouter",
      model: DEEPSEEK_FLASH_1017_MODEL,
      key: "private-synthetic-openrouter-key",
      prompt: "A tiny orb",
      project: blankProject(),
      signal: new AbortController().signal,
      keepaliveIntervalMs: 0,
    }),
  ).rejects.toBeInstanceOf(GenerationProviderError);

  const response = await POST(request());

  expect(response.status).toBe(503);
  expect(quota.refund).toHaveBeenCalledOnce();
  expect(await response.json()).toMatchObject({
    code: "FREE_PROVIDER_UNAVAILABLE",
    error: expect.stringMatching(/wasn't counted/),
  });
});

it("refunds a sponsored stream that fails before any command", async () => {
  useSponsoredFlash();
  const upstream = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(Error("socket hang up"));
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(records.at(-1)).toMatchObject({ failure: "stream-error" });
  expect(quota.refund).toHaveBeenCalledOnce();
});

it("does not refund a sponsored stream after a command reached the visitor", async () => {
  useSponsoredFlash();
  const reserve = { type: "reserve_entity", entity: sponsoredCrate(0) };
  const encoder = new TextEncoder();
  let sent = false;
  const upstream = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (sent) return controller.error(Error("socket hang up"));
            sent = true;
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: `${JSON.stringify(reserve)}\n` } }] })}\n\n`,
              ),
            );
          },
        }),
      ),
  );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(records[0]).toEqual(reserve);
  expect(records.at(-1)).toMatchObject({ failure: "stream-error" });
  expect(quota.refund).not.toHaveBeenCalled();
});

it("returns FREE_POOL_AT_CAPACITY with the UTC reset time", async () => {
  const { FreePoolAtCapacity } = await import("../src/lib/server/trial");
  quota.claim.mockRejectedValueOnce(
    new FreePoolAtCapacity("2026-12-15T00:00:00.000Z"),
  );
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request());

  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({
    error: expect.stringMatching(/at capacity today.*00:00 UTC/),
    code: "FREE_POOL_AT_CAPACITY",
    remaining: 0,
    resetAt: "2026-12-15T00:00:00.000Z",
  });
  expect(upstream).not.toHaveBeenCalled();
});

const lookupAsset = "kenney.nature.bridge-wood";
function responsesEvents(...events: { type: string }[]) {
  return new Response(
    events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(""),
  );
}
const searchAssetsRound = () =>
  responsesEvents(
    {
      type: "response.output_item.added",
      item: {
        id: "fc_1",
        type: "function_call",
        call_id: "call_1",
        name: "search_assets",
      },
    } as { type: string },
    {
      type: "response.output_item.done",
      item: {
        id: "fc_1",
        type: "function_call",
        call_id: "call_1",
        name: "search_assets",
        arguments: JSON.stringify({ query: lookupAsset }),
      },
    } as { type: string },
    {
      type: "response.completed",
      response: { status: "completed", usage: { output_tokens: 60 } },
    } as { type: string },
  );
async function useSponsoredAstraLookups() {
  useSponsoredAstra();
  vi.stubEnv(
    "ORBSIE_GENERATION_FORMAT_OVERRIDES",
    JSON.stringify({ "openai:gpt-6-astra": "json-object" }),
  );
  vi.stubEnv("ORBSIE_CATALOG_LOOKUP_ROUNDS", "1");
  const { openAIModelCapabilities, OPENAI_DEFAULT_MODEL } =
    await import("../src/lib/openai-model-catalog");
  vi.mocked(requireGenerationModel).mockResolvedValueOnce({
    id: OPENAI_DEFAULT_MODEL,
    capabilities: openAIModelCapabilities(),
  } as Awaited<ReturnType<typeof requireGenerationModel>>);
}

it("refunds a zero-command lookup the shared pool cannot pay for", async () => {
  await useSponsoredAstraLookups();
  quota.claimContinuation.mockResolvedValueOnce(false);
  const upstream = vi
    .fn(async (_url: string, _init?: RequestInit) => searchAssetsRound())
    .mockResolvedValueOnce(searchAssetsRound());
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(upstream).toHaveBeenCalledOnce();
  expect(String(upstream.mock.calls[0][0])).toContain("/v1/responses");
  expect(quota.claimContinuation).toHaveBeenCalledOnce();
  expect(records.at(-1)).toMatchObject({
    diagnostic: { protocolSubreason: "catalog-tool-budget-unavailable" },
  });
  expect(quota.refund).toHaveBeenCalledOnce();
});

it("offers no catalog lookups when the shared pool has no headroom", async () => {
  await useSponsoredAstraLookups();
  quota.claim.mockImplementationOnce(
    async (
      _identity: unknown,
      options?: { onGlobalHeadroom?: (units: number) => void },
    ) => {
      options?.onGlobalHeadroom?.(0);
      return 2;
    },
  );
  const reserve = { type: "reserve_entity", entity: sponsoredCrate(0) };
  const commit = { type: "commit_revision", message: "Ready." };
  const upstream = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: JSON.stringify({
                  commands: [reserve, sponsoredGeometry(0), commit],
                }),
              },
              finish_reason: "stop",
            },
          ],
        })}\n\ndata: [DONE]\n\n`,
      ),
  );
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(await POST(request()));

  expect(upstream).toHaveBeenCalledOnce();
  const body = JSON.parse(String(upstream.mock.calls[0][1]?.body));
  expect(String(upstream.mock.calls[0][0])).toContain("/chat/completions");
  expect(body.tools).toBeUndefined();
  expect(records.at(-1)).toEqual(commit);
  expect(quota.claimContinuation).not.toHaveBeenCalled();
});

it("never refunds a lookup stopped by the request deadline", async () => {
  await useSponsoredAstraLookups();
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const upstream = vi.fn(async (_url: string, _init?: RequestInit) => {
    vi.setSystemTime(Date.now() + 235_000);
    return searchAssetsRound();
  });
  vi.stubGlobal("fetch", upstream);

  const records = await streamRecords(
    await POST(featureRequest("rejected-records,pause-reasons")),
  );

  expect(upstream).toHaveBeenCalledOnce();
  expect(quota.claimContinuation).not.toHaveBeenCalled();
  expect(records).toContainEqual({
    type: "generation_continuation_paused",
    version: 1,
    attempts: 0,
    reason: "deadline",
  });
  expect(records.at(-1)).toMatchObject({ failure: "deadline" });
  expect(quota.refund).not.toHaveBeenCalled();
});
