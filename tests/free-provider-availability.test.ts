import { afterEach, expect, it, vi } from "vitest";
import { createFreeProviderAvailability } from "../src/lib/server/free-provider-availability";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function setKey() {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "gateway");
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "private-synthetic-shared-key");
}

function setOpenRouterKey(key = "private-synthetic-openrouter-key") {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  vi.stubEnv("OPENROUTER_API_KEY_FREE", key);
}

it("allows a positive balance and caches concurrent and recent checks", async () => {
  setKey();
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
  expect(url).toBe("https://ai-gateway.vercel.sh/v1/credits");
  expect(new Headers(options.headers).get("Authorization")).toBe(
    "Bearer private-synthetic-shared-key",
  );
  expect(options.cache).toBe("no-store");
  expect(options.redirect).toBe("error");

  resolveResponse(Response.json({ balance: 0.25 }));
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

it("separates provider cache entries even when the inference key matches", async () => {
  const sharedKey = "private-synthetic-shared-key";
  setKey();
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", sharedKey);
  vi.stubEnv("OPENROUTER_API_KEY_FREE", sharedKey);
  const fetcher = vi.fn(async (input: Parameters<typeof fetch>[0]) =>
    String(input) === "https://openrouter.ai/api/v1/key"
      ? Response.json({
          data: {
            is_free_tier: false,
            is_management_key: false,
            limit: 2,
            limit_remaining: 1,
          },
        })
      : Response.json({ balance: 1 }),
  );
  const available = createFreeProviderAvailability({ fetcher });

  expect(await available()).toBe(true);
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openrouter");
  expect(await available()).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ["zero", { balance: 0 }],
  ["negative", { balance: -0.0045 }],
  ["whitespace", { balance: " 0.25" }],
  ["missing", { credits: 0.25 }],
])("fails closed for a %s balance response", async (_name, body) => {
  setKey();
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () => Response.json(body)),
  });

  expect(await available()).toBe(false);
});

it.each([
  ["positive", "0.25", true, "available"],
  ["zero", "0", false, "nonpositive_balance"],
  ["negative", "-0.0045", false, "nonpositive_balance"],
])(
  "handles a %s decimal-string balance without logging its value",
  async (_name, balance, expected, reason) => {
    setKey();
    const diagnostics: unknown[] = [];
    const available = createFreeProviderAvailability({
      fetcher: vi.fn(async () => Response.json({ balance })),
      logger: (event) => diagnostics.push(event),
    });

    expect(await available()).toBe(expected);
    expect(diagnostics).toEqual([
      { event: "free_provider_credits_probe", reason },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain(balance);
  },
);

it.each([
  ["empty", ""],
  ["leading whitespace", " 0.25"],
  ["trailing whitespace", "0.25 "],
  ["plus sign", "+0.25"],
  ["leading decimal point", ".25"],
  ["trailing decimal point", "1."],
  ["leading zero", "00.25"],
  ["exponent notation", "1e3"],
  ["NaN", "NaN"],
  ["infinity", "Infinity"],
  ["invalid text", "not-a-number"],
  ["nonfinite decimal", "9".repeat(309)],
  ["overlength decimal", "9".repeat(513)],
])(
  "fails closed for a %s balance string without logging its value",
  async (_name, balance) => {
    setKey();
    const diagnostics: unknown[] = [];
    const available = createFreeProviderAvailability({
      fetcher: vi.fn(async () => Response.json({ balance })),
      logger: (event) => diagnostics.push(event),
    });

    expect(await available()).toBe(false);
    expect(diagnostics).toEqual([
      {
        event: "free_provider_credits_probe",
        reason: "malformed_credits_body",
        schema: {
          jsonKind: "object",
          keys: ["balance"],
          balanceKind: "string",
        },
      },
    ]);
    if (balance) expect(JSON.stringify(diagnostics)).not.toContain(balance);
  },
);

it("fails closed on an unreadable or rejected credit request", async () => {
  setKey();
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
      reason: "malformed_credits_body",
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

it("bounds malformed body schema keys and never logs body values", async () => {
  setKey();
  const diagnostics: unknown[] = [];
  const longIdentifier = "x".repeat(40);
  const data = Object.fromEntries(
    Array.from({ length: 10 }, (_, index) => [
      `nested${index}`,
      `value${index}`,
    ]),
  );
  const credits = Object.fromEntries(
    Array.from({ length: 10 }, (_, index) => [
      `credit${index}`,
      `value${index}`,
    ]),
  );
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () =>
      Response.json({
        balance: "PRIVATE_BALANCE_VALUE",
        data: { ...data, "user-input": "PRIVATE_USER_VALUE" },
        credits: { ...credits, token: "PRIVATE_TOKEN_VALUE" },
        "bad-key": "PRIVATE_IGNORED_VALUE",
        [longIdentifier]: "PRIVATE_LONG_KEY_VALUE",
        ...Object.fromEntries(
          Array.from({ length: 10 }, (_, index) => [
            `field${index}`,
            `PRIVATE_FIELD_VALUE_${index}`,
          ]),
        ),
      }),
    ),
    logger: (event) => diagnostics.push(event),
  });

  expect(await available()).toBe(false);
  expect(diagnostics).toEqual([
    {
      event: "free_provider_credits_probe",
      reason: "malformed_credits_body",
      schema: {
        jsonKind: "object",
        balanceKind: "string",
        keys: [
          "balance",
          "data",
          "credits",
          "x".repeat(32),
          "field0",
          "field1",
          "field2",
          "field3",
        ],
        dataKeys: [
          "nested0",
          "nested1",
          "nested2",
          "nested3",
          "nested4",
          "nested5",
          "nested6",
          "nested7",
        ],
        creditsKeys: [
          "credit0",
          "credit1",
          "credit2",
          "credit3",
          "credit4",
          "credit5",
          "credit6",
          "credit7",
        ],
      },
    },
  ]);
  const serializedDiagnostics = JSON.stringify(diagnostics);
  for (const secret of [
    "PRIVATE_BALANCE_VALUE",
    "PRIVATE_USER_VALUE",
    "PRIVATE_TOKEN_VALUE",
    "PRIVATE_IGNORED_VALUE",
    "PRIVATE_LONG_KEY_VALUE",
    "PRIVATE_FIELD_VALUE_0",
    "private-synthetic-shared-key",
  ]) {
    expect(serializedDiagnostics).not.toContain(secret);
  }
});

it.each([
  ["string", "PRIVATE_BALANCE_VALUE"],
  ["null", null],
  ["object", { PRIVATE_OBJECT_KEY: "PRIVATE_OBJECT_VALUE" }],
])(
  "reports malformed balance fields by %s kind only",
  async (kind, balance) => {
    setKey();
    const diagnostics: unknown[] = [];
    const available = createFreeProviderAvailability({
      fetcher: vi.fn(async () => Response.json({ balance })),
      logger: (event) => diagnostics.push(event),
    });

    expect(await available()).toBe(false);
    expect(diagnostics).toEqual([
      {
        event: "free_provider_credits_probe",
        reason: "malformed_credits_body",
        schema: {
          jsonKind: "object",
          keys: ["balance"],
          balanceKind: kind,
        },
      },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain("PRIVATE_");
  },
);

it.each([
  ["array", ["PRIVATE_ARRAY_VALUE"]],
  ["null", null],
  ["string", "PRIVATE_TOP_LEVEL_VALUE"],
])(
  "reports only the top-level %s kind for non-object JSON",
  async (kind, body) => {
    setKey();
    const diagnostics: unknown[] = [];
    const available = createFreeProviderAvailability({
      fetcher: vi.fn(async () => Response.json(body)),
      logger: (event) => diagnostics.push(event),
    });

    expect(await available()).toBe(false);
    expect(diagnostics).toEqual([
      {
        event: "free_provider_credits_probe",
        reason: "malformed_credits_body",
        schema: { jsonKind: kind },
      },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain("PRIVATE_");
  },
);

it("logs missing keys once per state transition without calling the provider", async () => {
  vi.stubEnv("AI_GATEWAY_API_KEY_FREE", "");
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
  setKey();
  const diagnostics: unknown[] = [];
  const available = createFreeProviderAvailability({
    fetcher: vi.fn(async () => Response.json({ balance: 0 })),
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
    "private-synthetic-shared-key",
  );
});

it("suppresses repeated diagnostic states and records an HTTP status change", async () => {
  setKey();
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
  setKey();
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
