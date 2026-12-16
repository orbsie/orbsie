import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as route from "../src/app/api/generation-diagnostics/route";
import {
  GENERATION_INCIDENT_MAX_BYTES,
  generationIncidentSchema,
  type GenerationIncident,
} from "../src/lib/generation-incident";
import { orbSessionId } from "../src/lib/orb-session";
import { GENERATION_INCIDENT_LIMITS } from "../src/lib/server/generation-incident-store";

const mockDatabase = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/server/auth", async (original) => ({
  ...(await original<typeof import("../src/lib/server/auth")>()),
  database: mockDatabase,
}));

const origin = "https://orbsie.test";
const databaseUrl = process.env.ORBSIE_INCIDENT_TEST_DATABASE_URL;
const projectId = "44444444-4444-4444-8444-444444444444";
const sessionId = orbSessionId(projectId)!;

function report(): GenerationIncident {
  return {
    version: 1,
    runId: randomUUID(),
    requestId: randomUUID(),
    sessionId,
    provider: "openai",
    renderer: "software",
    coarseCapabilities: { touch: false, coarsePointer: false, online: true },
    startedAt: new Date().toISOString(),
    durationMs: 250,
    phases: [{ phase: "finalization", elapsedMs: 250 }],
    initialRevision: 0,
    inputBytes: 1234,
    outputBytes: 456,
    commandCount: 1,
    commandCounts: { set_geometry: 1 },
    terminal: { reason: "parser-failure", failureCode: "parser" },
  };
}

function submit(value: object, extra: Record<string, string> = {}) {
  return route.POST(
    new Request(`${origin}/api/generation-diagnostics`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        "sec-fetch-site": "same-origin",
        ...extra,
      },
      body: JSON.stringify(value),
    }),
  );
}

afterEach(() => vi.unstubAllEnvs());

it("provides no public read method and requires the exact app origin", async () => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  expect(route).not.toHaveProperty("GET");
  expect(
    (await submit(report(), { origin: "https://elsewhere.test" })).status,
  ).toBe(403);
  expect(
    (await submit(report(), { "sec-fetch-site": "same-site" })).status,
  ).toBe(403);
  expect(mockDatabase).not.toHaveBeenCalled();
});

it("bounds the request and rejects private fields, invalid values and non-failures", async () => {
  vi.stubEnv("BETTER_AUTH_URL", origin);
  const source = report();
  expect((await submit(source, { "content-type": "text/plain" })).status).toBe(
    415,
  );
  expect(
    (
      await submit({
        ...source,
        prompt: "p".repeat(GENERATION_INCIDENT_MAX_BYTES),
      })
    ).status,
  ).toBe(413);
  for (const invalid of [
    { ...source, prompt: "private prompt" },
    { ...source, sessionId: orbSessionId("private_project_title") },
    { ...source, buildId: "local-private-label" },
    { ...source, startedAt: "2020-01-01T00:00:00.000Z" },
    {
      ...source,
      phases: [{ phase: "apply", elapsedMs: 3, apiKey: "private key" }],
    },
    { ...source, terminal: { reason: "completed" } },
    {
      ...source,
      terminal: { reason: "parser-failure", error: "private error" },
    },
    {
      ...source,
      terminal: {
        ...source.terminal,
        sceneFailure: {
          code: "INVALID_SCENE_UPDATE",
          operation: 3,
          issues: [
            { code: "invalid_type", path: ["geometry", "private-name"] },
          ],
        },
      },
    },
    {
      ...source,
      terminal: {
        ...source.terminal,
        sceneFailure: {
          code: "INVALID_SCENE_PROTOCOL",
          operation: 3,
          commandType: "set_geometry",
          issues: [],
          modelingFailure: {
            stage: "asset-bake",
            code: "private recipe details",
          },
        },
      },
    },
  ]) {
    expect((await submit(invalid)).status).toBe(400);
  }
  expect(mockDatabase).not.toHaveBeenCalled();
});

it("accepts a review-phase failure with its own reason and code", () => {
  const source = report();
  expect(
    generationIncidentSchema.safeParse({
      ...source,
      terminal: {
        reason: "review-failure",
        failureCode: "review",
        httpStatus: 409,
      },
    }).success,
  ).toBe(true);
});

// Production (2026-12-16): the first post of a page load got 503 and the
// posts right behind it, about 1.3-1.8 s later, got 202. The first reached a
// fresh instance whose first database connection outlasted the 1 s acquire
// budget; the warm pool then served the rest.
describe("diagnostic ingestion on a cold or stale database connection", () => {
  type FakeClient = {
    query: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };
  function client(broken = false): FakeClient {
    return {
      query: vi.fn(async (sql: string) => {
        if (broken) throw new Error("Connection terminated unexpectedly");
        if (sql.includes("count(*)"))
          return { rows: [{ total: 0, recent: 0, visitor: 0, network: 0 }] };
        return { rows: [], rowCount: 1 };
      }),
      release: vi.fn(),
    };
  }
  const inserts = (clients: FakeClient[]) =>
    clients.flatMap(({ query }) =>
      query.mock.calls.filter(([sql]) =>
        String(sql).includes("INSERT INTO public.orbsie_generation_incidents"),
      ),
    );

  function stubEnv() {
    vi.stubEnv("DATABASE_URL", "postgres://synthetic.invalid/orbsie");
    vi.stubEnv("BETTER_AUTH_URL", origin);
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-diagnostics-test-secret");
  }
  afterEach(() => mockDatabase.mockReset());

  it("waits for a cold first connection instead of answering 503", async () => {
    stubEnv();
    const fresh = client();
    const connect = vi.fn(
      () =>
        new Promise<FakeClient>((resolve) =>
          setTimeout(() => resolve(fresh), 1500),
        ),
    );
    mockDatabase.mockReturnValue({ connect });
    expect((await submit(report())).status).toBe(202);
    expect(connect).toHaveBeenCalledOnce();
    expect(inserts([fresh])).toHaveLength(1);
  });

  it("retries once on a pooled connection that closed while idle", async () => {
    stubEnv();
    const stale = client(true);
    const fresh = client();
    const connect = vi
      .fn()
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(fresh);
    mockDatabase.mockReturnValue({ connect });
    expect((await submit(report())).status).toBe(202);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(inserts([stale, fresh])).toHaveLength(1);
    // The closed client is evicted, not returned to the pool.
    expect(stale.release).toHaveBeenCalledWith(expect.any(Error));
  });

  it("answers 503 after one retry and logs only the error class", async () => {
    stubEnv();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const connect = vi.fn(async () => client(true));
    mockDatabase.mockReturnValue({ connect });
    expect((await submit(report())).status).toBe(503);
    expect(connect).toHaveBeenCalledTimes(2);
    const lines = error.mock.calls.map(([line]) => String(line));
    expect(lines).toEqual([
      JSON.stringify({
        event: "generation-diagnostics-store-failed",
        name: "Error",
        code: null,
        transient: true,
      }),
    ]);
    error.mockRestore();
  });

  it("does not retry a statement failure", async () => {
    stubEnv();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = client();
    failing.query.mockImplementation(async (sql: string) => {
      if (sql.includes("DELETE FROM"))
        throw Object.assign(new Error("relation does not exist"), {
          code: "42P01",
        });
      return { rows: [], rowCount: 0 };
    });
    const connect = vi.fn(async () => failing);
    mockDatabase.mockReturnValue({ connect });
    expect((await submit(report())).status).toBe(503);
    expect(connect).toHaveBeenCalledOnce();
    expect(String(error.mock.calls[0]?.[0])).toContain('"code":"42P01"');
    expect(String(error.mock.calls[0]?.[0])).not.toContain("relation");
    error.mockRestore();
  });
});

describe.skipIf(!databaseUrl)("diagnostic ingestion against PostgreSQL", () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl, max: 5 });
    mockDatabase.mockImplementation(() => pool);
    const schema = await readFile(
      "scripts/generation-diagnostics-schema.sql",
      "utf8",
    );
    await pool.query(schema);
    await pool.query(schema);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("deduplicates retries, applies visitor/network/retained limits, and retrieves by exact session URL", async () => {
    vi.stubEnv("DATABASE_URL", databaseUrl);
    vi.stubEnv("BETTER_AUTH_URL", origin);
    vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-diagnostics-test-secret");
    vi.stubEnv("VERCEL", "1");
    const network = { "x-vercel-forwarded-for": "192.0.2.5" };
    const source = report();
    const first = await submit(source, network);
    expect(first.status).toBe(202);
    const cookie = first.headers.get("set-cookie")!.split(";")[0];
    const {
      rows: [stored],
    } = await pool.query(
      "SELECT visitor_hash, network_hash, report FROM public.orbsie_generation_incidents WHERE run_id = $1",
      [source.runId],
    );
    expect(stored.report).toEqual(source);
    for (const hash of [stored.visitor_hash, stored.network_hash]) {
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    }

    const repeated = await Promise.all([
      submit({ ...source, outputBytes: 999 }, { ...network, cookie }),
      submit(source, { ...network, cookie }),
    ]);
    expect(repeated.map(({ status }) => status)).toEqual([202, 202]);
    const duplicateCount = await pool.query(
      "SELECT report FROM public.orbsie_generation_incidents WHERE run_id = $1",
      [source.runId],
    );
    expect(duplicateCount.rows).toEqual([{ report: source }]);

    const cli = (flag: string, selector: string) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ["scripts/download-generation-diagnostics.mjs", flag, selector],
          {
            encoding: "utf8",
            env: { ...process.env, DATABASE_URL: databaseUrl },
          },
        ),
      );
    const url = `${origin}/?session=${sessionId}&ignored=private-value`;
    for (const [flag, selector] of [
      ["--session", url],
      ["--request", source.requestId!],
      ["--run", source.runId],
    ]) {
      const matches = cli(flag, selector);
      expect(matches).toHaveLength(1);
      expect(matches[0].report).toEqual(source);
      expect(JSON.stringify(matches)).not.toMatch(
        /visitor_hash|network_hash|private-value/,
      );
    }

    await pool.query(
      `INSERT INTO public.orbsie_generation_incidents (run_id, received_at, visitor_hash, network_hash, report)
       SELECT gen_random_uuid(), now(), $1, $2, '{}'::jsonb FROM generate_series(1, $3)`,
      [
        stored.visitor_hash,
        stored.network_hash,
        GENERATION_INCIDENT_LIMITS.perVisitorPerDay - 1,
      ],
    );
    expect((await submit(report(), { ...network, cookie })).status).toBe(429);
    expect((await submit(source, { ...network, cookie })).status).toBe(429);
    await pool.query(
      `INSERT INTO public.orbsie_generation_incidents (run_id, received_at, visitor_hash, network_hash, report)
       SELECT gen_random_uuid(), now(), $1, $2, '{}'::jsonb FROM generate_series(1, $3)`,
      [
        stored.visitor_hash,
        stored.network_hash,
        GENERATION_INCIDENT_LIMITS.perNetworkPerDay -
          GENERATION_INCIDENT_LIMITS.perVisitorPerDay,
      ],
    );
    expect((await submit(report(), network)).status).toBe(429);

    await pool.query(
      `UPDATE public.orbsie_generation_incidents
       SET received_at = now() - interval '15 days' WHERE network_hash = $1`,
      [stored.network_hash],
    );
    expect(cli("--session", url)).toHaveLength(0);
    expect((await submit(report(), { ...network, cookie })).status).toBe(202);
    const expired = await pool.query(
      "SELECT 1 FROM public.orbsie_generation_incidents WHERE run_id = $1",
      [source.runId],
    );
    expect(expired.rowCount).toBe(0);

    await pool.query(
      `INSERT INTO public.orbsie_generation_incidents (run_id, received_at, visitor_hash, network_hash, report)
       SELECT gen_random_uuid(), now() - interval '2 days', $1, $2, '{}'::jsonb FROM generate_series(1, $3)`,
      [
        stored.visitor_hash,
        stored.network_hash,
        GENERATION_INCIDENT_LIMITS.totalRetained - 1,
      ],
    );
    expect(
      (await submit(report(), { "x-vercel-forwarded-for": "192.0.2.7" }))
        .status,
    ).toBe(429);
  });
});
