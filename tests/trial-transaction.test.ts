import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock("../src/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/auth")>()),
  database: state.database,
}));

import type { PoolClient } from "pg";
import {
  claimTrialInTransaction,
  FreePoolAtCapacity,
  nextTrialReset,
  trialDisplayLimit,
  TrialExhausted,
  trialGlobalHeadroomFromCounts,
  trialIdentity,
  trialNetworkKey,
  withDatabaseTransaction,
} from "../src/lib/server/trial";

function client() {
  return {
    query: vi.fn(async (_sql: string) => ({ rows: [], rowCount: 0 })),
    release: vi.fn(),
  };
}

function flush() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe("database transaction acquisition", () => {
  beforeEach(() => state.database.mockReset());

  it("releases an immediately resolved client when acquisition is pre-aborted", async () => {
    const connection = client();
    state.database.mockReturnValue({
      connect: vi.fn(() => Promise.resolve(connection)),
    });
    const controller = new AbortController();
    controller.abort();

    await expect(
      withDatabaseTransaction(async () => "unreachable", {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await flush();

    expect(connection.release).toHaveBeenCalledOnce();
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("releases a client that arrives after an aborted acquisition", async () => {
    let resolveClient!: (value: ReturnType<typeof client>) => void;
    state.database.mockReturnValue({
      connect: vi.fn(
        () =>
          new Promise<ReturnType<typeof client>>((resolve) => {
            resolveClient = resolve;
          }),
      ),
    });
    const controller = new AbortController();
    const operation = withDatabaseTransaction(async () => "unreachable", {
      signal: controller.signal,
    });
    controller.abort();

    await expect(operation).rejects.toMatchObject({ name: "AbortError" });
    const connection = client();
    resolveClient(connection);
    await flush();

    expect(connection.release).toHaveBeenCalledOnce();
    expect(connection.query).not.toHaveBeenCalled();
  });

  it.each(["acquireTimeoutMs", "lockTimeoutMs", "statementTimeoutMs"] as const)(
    "validates %s before opening a pool connection",
    async (option) => {
      const connect = vi.fn(() => Promise.resolve(client()));
      state.database.mockReturnValue({ connect });

      await expect(
        withDatabaseTransaction(async () => "unreachable", {
          [option]: 0,
        }),
      ).rejects.toThrow(RangeError);

      expect(connect).not.toHaveBeenCalled();
    },
  );

  it("releases a successfully used client exactly once", async () => {
    const connection = client();
    state.database.mockReturnValue({
      connect: vi.fn(async () => connection),
    });

    await expect(withDatabaseTransaction(async () => "done")).resolves.toBe(
      "done",
    );

    expect(connection.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "COMMIT",
    ]);
    expect(connection.release).toHaveBeenCalledOnce();
  });
});

/** In-memory stand-in for the statements the claim path issues. */
function ledger(used: Record<string, number> = {}) {
  const counts = new Map(Object.entries(used));
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.startsWith("INSERT")) return { rows: [], rowCount: 0 };
    if (sql.startsWith("SELECT used"))
      return { rows: [{ used: counts.get(String(params?.[0])) ?? 0 }] };
    if (sql.startsWith("UPDATE")) {
      const keys = params?.[0] as string[];
      const units = Number(params?.[1]);
      return {
        rows: keys.map((key) => {
          const next =
            (counts.get(key) ?? 0) + (key.startsWith("global:") ? units : 1);
          counts.set(key, next);
          return { bucket: key, used: next };
        }),
      };
    }
    throw new Error(`Unexpected statement: ${sql}`);
  });
  return { client: { query } as unknown as PoolClient, counts, query };
}

function visitor(ip: string, cookie?: string) {
  return trialIdentity(
    new Request("https://orbsie.test/api/generate", {
      headers: {
        "x-vercel-forwarded-for": ip,
        ...(cookie ? { cookie: cookie.split(";")[0] } : {}),
      },
    }),
  );
}

describe("fair free-prompt buckets", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-secret");
    vi.stubEnv("VERCEL", "1");
  });

  it("caps one visitor per day below the network and shared pools", async () => {
    vi.stubEnv("FREE_PROMPTS_VISITOR_DAILY_LIMIT", "3");
    vi.stubEnv("FREE_PROMPTS_NETWORK_DAILY_LIMIT", "25");
    vi.stubEnv("FREE_PROMPTS_DAILY_LIMIT", "100");
    const subject = visitor("203.0.113.9");
    const { client } = ledger();
    expect(trialDisplayLimit(subject)).toBe(3);

    expect(await claimTrialInTransaction(client, subject)).toBe(2);
    expect(await claimTrialInTransaction(client, subject)).toBe(1);
    expect(await claimTrialInTransaction(client, subject)).toBe(0);
    const exhausted = await claimTrialInTransaction(client, subject).catch(
      (error: unknown) => error,
    );
    expect(exhausted).toBeInstanceOf(TrialExhausted);
    expect(exhausted).not.toBeInstanceOf(FreePoolAtCapacity);
    expect(exhausted).toMatchObject({
      status: 429,
      resetAt: nextTrialReset(),
      message: expect.stringMatching(/today's free prompts.*00:00 UTC/),
    });

    // Another visitor on the same network still has today's prompts.
    expect(await claimTrialInTransaction(client, visitor("203.0.113.9"))).toBe(
      2,
    );
  });

  it("keys IPv6 visitors by their /64 network", () => {
    expect(trialNetworkKey("2001:db8:1:2:aaaa::1")).toBe(
      "2001:0db8:0001:0002::/64",
    );
    expect(trialNetworkKey("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe(
      "2001:0db8:0001:0002::/64",
    );
    expect(trialNetworkKey("2001:db8:1:3::1")).toBe("2001:0db8:0001:0003::/64");
    expect(trialNetworkKey("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(trialNetworkKey("198.51.100.7")).toBe("198.51.100.7");

    const network = (ip: string) =>
      visitor(ip).buckets.find(({ key }) => key.startsWith("network:"))!.key;
    expect(network("2001:db8:1:2::1")).toBe(network("2001:db8:1:2:9::42"));
    expect(network("2001:db8:1:2::1")).not.toBe(network("2001:db8:1:3::1"));
    expect(network("198.51.100.7")).not.toBe(network("198.51.100.8"));
  });

  it("shares the daily network cap across rotating IPv6 addresses", async () => {
    vi.stubEnv("FREE_PROMPTS_VISITOR_DAILY_LIMIT", "10");
    vi.stubEnv("FREE_PROMPTS_NETWORK_DAILY_LIMIT", "2");
    const { client } = ledger();
    await claimTrialInTransaction(client, visitor("2001:db8:5:6::1"));
    await claimTrialInTransaction(client, visitor("2001:db8:5:6::2"));
    await expect(
      claimTrialInTransaction(client, visitor("2001:db8:5:6:7::3")),
    ).rejects.toMatchObject({ resetAt: nextTrialReset() });
    await expect(
      claimTrialInTransaction(client, visitor("2001:db8:5:7::1")),
    ).resolves.toBeGreaterThan(0);
  });

  it("reports an empty shared pool as capacity, with the UTC reset", async () => {
    vi.stubEnv("FREE_PROMPTS_DAILY_LIMIT", "4");
    const subject = visitor("203.0.113.20");
    const day = subject.buckets.find(({ key }) => key.startsWith("global:"))!;
    const { client, counts } = ledger({ [day.key]: 3 });
    expect(trialGlobalHeadroomFromCounts(subject, counts)).toBe(1);

    await claimTrialInTransaction(client, subject);
    const capacity = await claimTrialInTransaction(client, subject).catch(
      (error: unknown) => error,
    );
    expect(capacity).toBeInstanceOf(FreePoolAtCapacity);
    expect(capacity).toBeInstanceOf(TrialExhausted);
    expect(capacity).toMatchObject({
      status: 429,
      resetAt: nextTrialReset(),
      message: expect.stringMatching(/at capacity today/),
    });
    // Nothing was charged for the refused claim.
    expect(counts.get(day.key)).toBe(4);
  });

  it("keeps the lifetime visitor cap as a plain exhaustion", async () => {
    const subject = visitor("203.0.113.30");
    const lifetime = subject.buckets.find(({ key }) =>
      /^visitor:[0-9a-f]{64}$/.test(key),
    )!;
    const { client } = ledger({ [lifetime.key]: lifetime.limit });
    const error = await claimTrialInTransaction(client, subject).catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(TrialExhausted);
    expect(error).not.toBeInstanceOf(FreePoolAtCapacity);
    expect(error).toMatchObject({ resetAt: undefined });
  });

  it("resets daily buckets at the next UTC midnight", () => {
    expect(nextTrialReset(new Date("2026-12-14T23:59:59.000Z"))).toBe(
      "2026-12-15T00:00:00.000Z",
    );
    expect(nextTrialReset(new Date("2026-12-31T00:00:00.000Z"))).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});
