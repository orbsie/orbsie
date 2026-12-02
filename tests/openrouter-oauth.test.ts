import { expect, it, vi } from "vitest";
import {
  classifyOpenRouterOAuthCallback,
  consumeOpenRouterOAuthCallback,
  createOpenRouterCodeChallenge,
  exchangeOpenRouterCode,
  OPENROUTER_OAUTH_TTL_MS,
  startOpenRouterOAuth,
  validateOpenRouterOAuthDraftCallback,
  type OpenRouterOAuthCallback,
  type OpenRouterOAuthTransaction,
} from "../src/lib/openrouter-oauth";
import { decodeOAuthDraft, encodeOAuthDraft } from "../src/lib/oauth-draft";

const origin = "https://orbsie.test";

it("creates the RFC 7636 S256 challenge known vector", async () => {
  await expect(
    createOpenRouterCodeChallenge(
      "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
    ),
  ).resolves.toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

it("starts a same-origin callback transaction with PKCE authorization URL", async () => {
  const started = await startOpenRouterOAuth(origin, {
    now: 1_700_000_000_000,
  });
  const transaction = started.transaction;
  const authorization = new URL(started.authorizationUrl);
  expect(authorization.origin).toBe("https://openrouter.ai");
  expect(authorization.pathname).toBe("/auth");
  expect(authorization.searchParams.get("callback_url")).toBe(
    transaction.callbackUrl,
  );
  expect(authorization.searchParams.get("code_challenge")).toBe(
    transaction.challenge,
  );
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256");
  expect(new URL(transaction.callbackUrl).origin).toBe(origin);
  expect(new URL(transaction.callbackUrl).pathname).toBe("/");
  expect(transaction.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(transaction.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(transaction.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

it("allows loopback HTTP development origins but rejects other insecure origins", async () => {
  await expect(
    startOpenRouterOAuth("http://localhost:3000", { now: 1_700_000_000_000 }),
  ).resolves.toMatchObject({
    transaction: {
      callbackUrl: expect.stringContaining("http://localhost:3000/"),
    },
  });
  await expect(
    startOpenRouterOAuth("http://192.168.1.10:3000", {
      now: 1_700_000_000_000,
    }),
  ).rejects.toThrow("valid app origin");
});

async function transaction(now = 1_700_000_000_000) {
  return (await startOpenRouterOAuth(origin, { now })).transaction;
}

function callbackUrl(
  transaction: OpenRouterOAuthTransaction,
  code = "code-123",
) {
  const url = new URL(transaction.callbackUrl);
  url.searchParams.set("code", code);
  return url;
}

it("consumes a matching callback and binds it to the transaction", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  const consumed = consumeOpenRouterOAuthCallback(
    callbackUrl(transactionValue),
    transactionValue,
    now + 1,
  );
  expect(consumed.code).toBe("code-123");
  expect(consumed.transaction).toBe(transactionValue);
});

it("accepts OpenRouter's markerless root callback for its pending transaction", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  const callback = callbackUrl(transactionValue);
  callback.searchParams.delete("orbsie_oauth");

  expect(
    consumeOpenRouterOAuthCallback(callback, transactionValue, now + 1),
  ).toEqual({ code: "code-123", transaction: transactionValue });
});

it("accepts the markerful callback URL for compatibility", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  expect(
    consumeOpenRouterOAuthCallback(
      callbackUrl(transactionValue),
      transactionValue,
      now + 1,
    ),
  ).toMatchObject({ code: "code-123" });
});

it("restores a matching draft for a canceled callback without accepting a code", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  const callback = callbackUrl(transactionValue);
  callback.searchParams.delete("code");
  callback.searchParams.set("error", "access_denied");
  callback.searchParams.set("error_description", "User canceled sign-in");
  const draft = {
    version: 1 as const,
    state: transactionValue.state,
    createdAt: now,
    prompt: "princess in a castle",
    projectId: "local-world",
    selectedId: "tree-1",
  };

  const binding = validateOpenRouterOAuthDraftCallback(
    callback,
    transactionValue,
    now + 1,
  );
  expect(decodeOAuthDraft(encodeOAuthDraft(draft), binding, now + 1)).toEqual(
    draft,
  );
  expect(() =>
    consumeOpenRouterOAuthCallback(callback, transactionValue, now + 1),
  ).toThrow("canceled");
});

it.each([
  ["state only", "?state=fixture", false, "ignore"],
  ["code only", "?code=fixture", false, "ignore"],
  [
    "markerless response without a pending transaction",
    "?state=fixture&code=fixture",
    false,
    "strip",
  ],
  [
    "markerless response with a pending transaction",
    "?state=fixture&code=fixture",
    true,
    "process",
  ],
  [
    "marked callback without a pending transaction",
    "?orbsie_oauth=openrouter",
    false,
    "process",
  ],
])("classifies %s", (_name, query, hasPending, expected) => {
  expect(
    classifyOpenRouterOAuthCallback(new URL(query, origin), hasPending),
  ).toBe(expected);
});

it.each([
  ["missing code", (url: URL) => url.searchParams.delete("code")],
  [
    "mismatched state",
    (url: URL) => url.searchParams.set("state", "x".repeat(43)),
  ],
  ["duplicate state", (url: URL) => url.searchParams.append("state", "other")],
  ["duplicate code", (url: URL) => url.searchParams.append("code", "other")],
  [
    "unexpected callback marker",
    (url: URL) => url.searchParams.set("orbsie_oauth", "other"),
  ],
  [
    "duplicate callback marker",
    (url: URL) => url.searchParams.append("orbsie_oauth", "openrouter"),
  ],
  ["wrong origin", (url: URL) => url],
])("rejects %s callback", async (name, mutate) => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  const url = callbackUrl(transactionValue);
  if (name === "wrong origin") {
    url.hostname = "other.test";
  } else mutate(url);
  expect(() =>
    consumeOpenRouterOAuthCallback(url, transactionValue, now + 1),
  ).toThrow();
});

it("accepts a single provider error without treating it as a code", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  const url = callbackUrl(transactionValue);
  url.searchParams.delete("code");
  url.searchParams.set("error", "access_denied");
  expect(() =>
    consumeOpenRouterOAuthCallback(url, transactionValue, now + 1),
  ).toThrow("canceled");

  url.searchParams.append("error", "server_error");
  expect(() =>
    consumeOpenRouterOAuthCallback(url, transactionValue, now + 1),
  ).toThrow();
});

it("rejects callbacks that contain both a code and an error", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  const url = callbackUrl(transactionValue);
  url.searchParams.set("error", "access_denied");
  expect(() =>
    consumeOpenRouterOAuthCallback(url, transactionValue, now + 1),
  ).toThrow();
});

it("rejects expired, future, and overlong authorization codes", async () => {
  const now = 1_700_000_000_000;
  const transactionValue = await transaction(now);
  expect(() =>
    consumeOpenRouterOAuthCallback(
      callbackUrl(transactionValue),
      transactionValue,
      now + OPENROUTER_OAUTH_TTL_MS + 1,
    ),
  ).toThrow(/expired/);
  const future = await transaction(now + 2);
  expect(() =>
    consumeOpenRouterOAuthCallback(callbackUrl(future), future, now),
  ).toThrow(/expired/);
  expect(() =>
    consumeOpenRouterOAuthCallback(
      callbackUrl(transactionValue, "x".repeat(2049)),
      transactionValue,
      now + 1,
    ),
  ).toThrow(/authorization code/);
});

it.each(["code", "error"])(
  "binds a matching markerless %s return after authorization expires",
  async (response) => {
    const transactionValue = await transaction();
    const now = transactionValue.createdAt + OPENROUTER_OAUTH_TTL_MS + 1;
    const url = new URL(transactionValue.callbackUrl);
    url.searchParams.delete("orbsie_oauth");
    url.searchParams.set(response, "fixture-response");

    expect(
      validateOpenRouterOAuthDraftCallback(url, transactionValue, now),
    ).toEqual({
      state: transactionValue.state,
      createdAt: transactionValue.createdAt,
    });
    expect(() =>
      consumeOpenRouterOAuthCallback(url, transactionValue, now),
    ).toThrow(/expired/);
  },
);

it.each([
  ["wrong state", (url: URL) => url.searchParams.set("state", "x".repeat(43))],
  ["duplicate state", (url: URL) => url.searchParams.append("state", "x")],
  ["wrong marker", (url: URL) => url.searchParams.set("orbsie_oauth", "other")],
  [
    "wrong origin",
    (url: URL) => {
      url.hostname = "other.test";
    },
  ],
  [
    "wrong path",
    (url: URL) => {
      url.pathname = "/other";
    },
  ],
])(
  "refuses draft recovery for an expired return with %s",
  async (_name, mutate) => {
    const transactionValue = await transaction();
    const now = transactionValue.createdAt + OPENROUTER_OAUTH_TTL_MS + 1;
    const url = callbackUrl(transactionValue);
    mutate(url);

    expect(() =>
      validateOpenRouterOAuthDraftCallback(url, transactionValue, now),
    ).toThrow(/did not match/);
  },
);

it("rejects draft binding with a future transaction timestamp", async () => {
  const transactionValue = await transaction();
  expect(() =>
    validateOpenRouterOAuthDraftCallback(
      callbackUrl(transactionValue),
      transactionValue,
      transactionValue.createdAt - 1,
    ),
  ).toThrow(/expired/);
});

it("makes no key request if authorization expires between consumption and exchange", async () => {
  const transactionValue = await transaction();
  const expiresAt = transactionValue.createdAt + OPENROUTER_OAUTH_TTL_MS;
  const callback = consumeOpenRouterOAuthCallback(
    callbackUrl(transactionValue),
    transactionValue,
    expiresAt,
  );
  const fetcher = vi.fn<typeof fetch>();

  await expect(
    exchangeOpenRouterCode({ callback, fetcher, now: expiresAt + 1 }),
  ).rejects.toThrow(/expired/);
  expect(fetcher).not.toHaveBeenCalled();
});

function validCallback(): Promise<OpenRouterOAuthCallback> {
  return transaction(Date.now()).then((value) => ({
    code: "auth-code",
    transaction: value,
  }));
}

it("exchanges through the fixed HTTPS endpoint with the exact PKCE payload", async () => {
  const callback = await validCallback();
  const fetcher = vi.fn<typeof fetch>(
    async (_url, _init) =>
      new Response(JSON.stringify({ key: "sk-or-v1-12345678" })),
  );
  await expect(exchangeOpenRouterCode({ callback, fetcher })).resolves.toBe(
    "sk-or-v1-12345678",
  );
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe("https://openrouter.ai/api/v1/auth/keys");
  expect(init?.method).toBe("POST");
  expect(init?.redirect).toBe("error");
  expect(init?.headers).toEqual({ "Content-Type": "application/json" });
  expect(JSON.parse(String(init?.body))).toEqual({
    code: callback.code,
    code_verifier: callback.transaction.verifier,
    code_challenge_method: "S256",
  });
});

it("sanitizes provider failures and malformed key responses", async () => {
  const callback = await validCallback();
  const failing = vi.fn<typeof fetch>(
    async () => new Response("private provider diagnostic", { status: 403 }),
  );
  await expect(
    exchangeOpenRouterCode({ callback, fetcher: failing }),
  ).rejects.toThrow("could not be completed");
  const malformed = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ key: "" })),
  );
  await expect(
    exchangeOpenRouterCode({ callback, fetcher: malformed }),
  ).rejects.toThrow("invalid key response");
  const implausible = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ key: "short-key" })),
  );
  await expect(
    exchangeOpenRouterCode({ callback, fetcher: implausible }),
  ).rejects.toThrow("invalid key response");
  const control = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ key: "sk-or-v1-1234567\n" })),
  );
  await expect(
    exchangeOpenRouterCode({ callback, fetcher: control }),
  ).rejects.toThrow("invalid key response");
});
