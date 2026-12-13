import { afterEach, expect, it, vi } from "vitest";
import { freeProviderConfig } from "../src/lib/server/free-provider-config";
import { createFreeProviderAvailability } from "../src/lib/server/free-provider-availability";

const key = "synthetic-openai-service-account-key";
function configure() {
  vi.stubEnv("FREE_GENERATION_PROVIDER", "openai");
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", undefined);
  vi.stubEnv("OPENAI_API_KEY", key);
  vi.stubEnv("OPENROUTER_API_KEY_FREE", "unrelated-router-key");
}
afterEach(() => vi.unstubAllEnvs());

it("uses only the selected OpenAI credential and native Astra ID", () => {
  configure();
  expect(freeProviderConfig()).toEqual({
    provider: "openai",
    model: "gpt-6-astra",
    key,
  });
  vi.stubEnv("ORBSIE_FREE_GENERATION_MODEL", "openai/gpt-6-astra");
  expect(freeProviderConfig()).toBeNull();
});

it("checks authenticated model access without claiming a credit balance or invoking inference", async () => {
  configure();
  const events: unknown[] = [];
  const fetcher = vi.fn(async () =>
    Response.json({ data: [{ id: "gpt-6-astra" }], private: key }),
  );
  const available = createFreeProviderAvailability({
    fetcher,
    logger: (event) => events.push(event),
  });
  expect(await available()).toBe(true);
  expect(await available()).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith(
    "https://api.openai.com/v1/models",
    expect.objectContaining({
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      redirect: "error",
    }),
  );
  expect(events).toEqual([
    { event: "free_provider_model_probe", reason: "model_access_available" },
  ]);
  expect(JSON.stringify(events)).not.toContain(key);
});

it.each([
  [200, { data: [{ id: "gpt-6-sol" }] }, "model_unavailable"],
  [200, { data: "private-provider-response" }, "malformed_openai_body"],
  [401, { error: { message: key } }, "upstream_http_failure"],
  [429, { error: { message: key } }, "upstream_http_failure"],
] as const)(
  "fails closed for status %s and %j without another provider",
  async (status, body, reason) => {
    configure();
    const events: unknown[] = [];
    const fetcher = vi.fn(async () => Response.json(body, { status }));
    const available = createFreeProviderAvailability({
      fetcher,
      logger: (event) => events.push(event),
    });
    expect(await available()).toBe(false);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(events[0]).toMatchObject({
      event: "free_provider_model_probe",
      reason,
    });
    expect(JSON.stringify(events)).not.toMatch(
      /private-provider-response|synthetic-openai-service-account-key|unrelated-router-key/,
    );
  },
);

it("does not reuse model access after credential rotation", async () => {
  configure();
  const fetcher = vi.fn(async () =>
    Response.json({ data: [{ id: "gpt-6-astra" }] }),
  );
  const available = createFreeProviderAvailability({
    fetcher,
    logger: () => {},
  });
  expect(await available()).toBe(true);
  vi.stubEnv("OPENAI_API_KEY", "different-synthetic-key");
  expect(await available()).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
  vi.stubEnv("OPENAI_API_KEY", "");
  expect(await available()).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("bounds an unresponsive model-access check", async () => {
  configure();
  let signal: AbortSignal | undefined;
  const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return await new Promise<Response>(() => {});
  });
  const available = createFreeProviderAvailability({
    fetcher,
    timeoutMs: 5,
    logger: () => {},
  });
  expect(await available()).toBe(false);
  expect(signal?.aborted).toBe(true);
});
