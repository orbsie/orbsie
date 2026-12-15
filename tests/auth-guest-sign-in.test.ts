import { beforeEach, expect, it, vi } from "vitest";

// Real better-auth over a recording pg stand-in that answers every query with
// no rows, so the test sees exactly which statements reach the database.
const pool = vi.hoisted(() => {
  const statements: string[] = [];
  const query = vi.fn(async (sql: unknown) => {
    statements.push(
      typeof sql === "string" ? sql : String((sql as { text?: string }).text),
    );
    return { rows: [], rowCount: 0, command: "SELECT", fields: [] };
  });
  return {
    statements,
    query,
    connect: vi.fn(async () => ({ query, release: () => {} })),
  };
});
vi.mock("pg", () => ({
  Pool: class {
    query = pool.query;
    connect = pool.connect;
    on() {}
    end = vi.fn();
  },
}));

const origin = "https://orbsie.test";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgres://unused");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  pool.statements.length = 0;
});

it("no longer lets anyone mint a guest session", async () => {
  const { getAuth } = await import("../src/lib/server/auth");
  const response = await getAuth()!.handler(
    new Request(`${origin}/api/auth/sign-in/anonymous`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    }),
  );

  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Not Found");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(pool.statements.filter((sql) => /\binsert\b/i.test(sql))).toEqual([]);
});

it("refuses only the guest sign-in path", async () => {
  const { getAuth } = await import("../src/lib/server/auth");
  // Email sign-in passes the disabled-path guard and reaches the next request
  // stage, better-auth's schema check, which fails on this empty test pool.
  await expect(
    getAuth()!.handler(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "a@b.test", password: "password1" }),
      }),
    ),
  ).rejects.toThrow("Database schema mismatch");
});
