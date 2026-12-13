import { afterEach, expect, it, vi } from "vitest";
import { createFreeProviderAvailability } from "../src/lib/server/free-provider-availability";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function setOpenRouterKey(key = "private-synthetic-openrouter-key") {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", key);
}

it("allows a positive balance and caches concurrent and recent checks", async () => {
  setOpenRouterKey();
  let resolveResponse!: (response: Response) => void;
  const diagnostics: unknown[] = [];
  const fetcher = vi.fn(
    () => new Promise<Response>((resolve) => (resolveResponse = resolve)),
  );
  const available = createFreeProviderAvailability({
    fetcher,
    logger: (event) => diagnostics.push(event),
  });

  const first = available();
  const second = available();
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, options] = fetcher.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  expect(url).toBe("https://openrouter.ai/api/v1/key");
  expect(new Headers(options.headers).get("Authorization")).toBe(
    "Bearer private-synthetic-openrouter-key",
  );
  expect(options.cache).toBe("no-store");
  expect(options.redirect).toBe("error");

  resolveResponse(Response.json({
    data: {
      is_free_tier: false,
      is_management_key: false,
      limit: 2,
      limit_remaining: 0.25,
    },
  }));
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(await available()).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(diagnostics).toEqual([
    { event: "free_provider_credits_probe", reason: "available" },
  ]);
});

it("allows a paid OpenRouter key with remaining limit and protects its bearer", async () => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const fetcher = vi.fn(async () =>
    Response.json({
      data: {
        is_free_tier: false,
        is_management_key: false,
        limit: 5,
        limit_remaining: 2.5,
      },
      private_response_value: "PRIVATE_RESPONSE_VALUE",
    }),
  );
  const available = createFreeProviderAvailability({
    fetcher,
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(true);
  const [url, options] = fetcher.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  expect(url).toBe("https://openrouter.ai/api/v1/key");
  expect(options.method).toBe("GET");
  expect(options.cache).toBe("no-store");
  expect(options.redirect).toBe("error");
  expect(new Headers(options.headers).get("Authorization")).toBe(
    "Bearer private-synthetic-openrouter-key",
  );
  expect(diagnostics).toEqual([
    { event: "free_provider_credits_probe", reason: "available" },
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain("PRIVATE_");
  expect(JSON.stringify(diagnostics)).not.toContain(
    "private-synthetic-openrouter-key",
  );
});

it("allows an uncapped OpenRouter key only when the limit is null", async () => {
  setOpenRouterKey();
  const fetcher = vi.fn(async () =>
    Response.json({
      data: {
        is_free_tier: false,
        is_management_key: false,
        limit: null,
        limit_remaining: null,
      },
    }),
  );
  const available = createFreeProviderAvailability({ fetcher });

  expect(await available()).toBe(true);
});

it.each([
  ["exhausted", { is_free_tier: false, is_management_key: false, limit: 2, limit_remaining: 0 }, "nonpositive_balance"],
  ["unpaid", { is_free_tier: true, is_management_key: false, limit: 2, limit_remaining: 2 }, "free_tier_key"],
  ["management", { is_free_tier: false, is_management_key: true, limit: 2, limit_remaining: 2 }, "management_key"],
])("fails closed for an OpenRouter %s key", async (_name, data, reason) => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () => Response.json({ data })),
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(diagnostics).toEqual([
    { event: "free_provider_credits_probe", reason },
  ]);
});

it.each([
  ["missing free tier flag", { is_management_key: false, limit: 2, limit_remaining: 2 }],
  ["invalid remaining limit", { is_free_tier: false, is_management_key: false, limit: 2, limit_remaining: "PRIVATE_LIMIT" }],
  ["remaining without an uncapped limit", { is_free_tier: false, is_management_key: false, limit: 2, limit_remaining: null }],
  ["missing data", undefined],
])("fails closed for an OpenRouter key with %s", async (_name, data) => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () =>
      Response.json(data === undefined ? { PRIVATE_VALUE: "secret" } : { data }),
    ),
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(diagnostics).toEqual([
    expect.objectContaining({
      event: "free_provider_credits_probe",
      reason: "malformed_openrouter_body",
    }),
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain("PRIVATE_");
});

it("fails closed on an unreadable or rejected credit request", async () => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const malformed = createFreeProviderAvailability({
    fetcher: vi.fn(async () => new Response("not json", { status: 200 })),
    logger: (event) => diagnostics.push(event),
  });
  const rejected = createFreeProviderAvailability({
    fetcher: vi.fn(async () => {
      throw new Error("synthetic network failure");
    }),
    logger: (event) => diagnostics.push(event),
  });
  const denied = createFreeProviderAvailability({
    fetcher: vi.fn(async () => new Response("", { status: 503 })),
    logger: (event) => diagnostics.push(event),
  });

  expect(await malformed()).toBe(false);
  expect(await rejected()).toBe(false);
  expect(await denied()).toBe(false);
  expect(diagnostics).toEqual([
    {
      event: "free_provider_credits_probe",
      reason: "malformed_openrouter_body",
      schema: { jsonKind: "unreadable" },
    },
    { event: "free_provider_credits_probe", reason: "fetch_error" },
    {
      event: "free_provider_credits_probe",
      reason: "upstream_http_failure",
      status: 503,
    },
  ]);
});

it("logs only documented OpenRouter field names and kinds", async () => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () =>
      Response.json({
        data: {
          label: "PRIVATE_LABEL",
          is_free_tier: false,
          is_management_key: false,
          limit: 5,
          limit_remaining: { PRIVATE_KEY: "PRIVATE_VALUE" },
          PRIVATE_EXTRA_FIELD: "PRIVATE_UNEXPECTED_VALUE",
        },
        PRIVATE_OUTER_FIELD: "PRIVATE_OUTER_VALUE",
      }),
    ),
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(diagnostics).toEqual([
    {
      event: "free_provider_credits_probe",
      reason: "malformed_openrouter_body",
      schema: {
        jsonKind: "object",
        keys: ["data"],
        dataKeys: ["label", "is_free_tier", "is_management_key", "limit", "limit_remaining"],
        isFreeTierKind: "boolean",
        isManagementKeyKind: "boolean",
        limitKind: "number",
        limitRemainingKind: "object",
      },
    },
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain("PRIVATE_");
});

it.each([
  ["array", ["PRIVATE_ARRAY_VALUE"]],
  ["null", null],
  ["string", "PRIVATE_TOP_LEVEL_VALUE"],
])(
  "reports only the top-level %s kind for non-object JSON",
  async (kind, body) => {
    setOpenRouterKey();
    const diagnostics: unknown[] = [];
    const available = createFreeProviderAvailability({
      fetcher: vi.fn(async () => Response.json(body)),
      logger: (event) => diagnostics.push(event),
    });

    expect(await available()).toBe(false);
    expect(diagnostics).toEqual([
      {
        event: "free_provider_credits_probe",
        reason: "malformed_openrouter_body",
        schema: { jsonKind: kind },
      },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain("PRIVATE_");
  },
);

it("logs missing keys once per state transition without calling the provider", async () => {
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "");
  const diagnostics: unknown[] = [];
  const fetcher = vi.fn();
  const available = createFreeProviderAvailability({
    fetcher,
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(await available()).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
  expect(diagnostics).toEqual([
    { event: "free_provider_credits_probe", reason: "missing_key" },
  ]);
});

it("logs nonpositive balances without including the balance or key", async () => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () => Response.json({
        data: {
          is_free_tier: false,
          is_management_key: false,
          limit: 2,
          limit_remaining: 0,
        },
      })),
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(diagnostics).toEqual([
    {
      event: "free_provider_credits_probe",
      reason: "nonpositive_balance",
    },
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain(
    "private-synthetic-openrouter-key",
  );
});

it("suppresses repeated diagnostic states and records an HTTP status change", async () => {
  setOpenRouterKey();
  const diagnostics: unknown[] = [];
  const fetcher = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(
      new Response("private-response-body", { status: 503 }),
    )
    .mockResolvedValueOnce(
      new Response("private-response-body", { status: 503 }),
    )
    .mockResolvedValueOnce(
      new Response("private-response-body", { status: 402 }),
    );
  const available = createFreeProviderAvailability({
    fetcher,
    cacheMs: 0,
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(await available()).toBe(false);
  expect(await available()).toBe(false);
  expect(diagnostics).toEqual([
    {
      event: "free_provider_credits_probe",
      reason: "upstream_http_failure",
      status: 503,
    },
    {
      event: "free_provider_credits_probe",
      reason: "upstream_http_failure",
      status: 402,
    },
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain("private-response-body");
});

it("aborts and returns unavailable when the credits request exceeds its timeout", async () => {
  setOpenRouterKey();
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  const diagnostics: unknown[] = [];
  const fetcher = vi.fn(
    (
      _url: Parameters<typeof fetch>[0],
      options?: Parameters<typeof fetch>[1],
    ) =>
      new Promise<Response>(() => {
        signal = options?.signal as AbortSignal;
      }),
  );
  const available = createFreeProviderAvailability({
    fetcher,
    timeoutMs: 25,
    logger: (event) => diagnostics.push(event),
  });

  const result = available();
  await vi.advanceTimersByTimeAsync(25);

  expect(await result).toBe(false);
  expect(signal?.aborted).toBe(true);
  expect(diagnostics).toEqual([
    { event: "free_provider_credits_probe", reason: "timeout" },
  ]);
});
