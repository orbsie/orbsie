import { parse } from "pg-connection-string";
import { describe, expect, it } from "vitest";
import { strictDatabaseUrl } from "../src/lib/server/database-url";

const base = "postgresql://user:p%40ss@ep-example.neon.tech/db";

describe("strictDatabaseUrl", () => {
  it.each(["prefer", "require", "verify-ca"])(
    "names verify-full for sslmode=%s",
    (mode) => {
      expect(strictDatabaseUrl(`${base}?sslmode=${mode}`)).toBe(
        `${base}?sslmode=verify-full`,
      );
      expect(
        strictDatabaseUrl(`${base}?channel_binding=require&sslmode=${mode}`),
      ).toBe(`${base}?channel_binding=require&sslmode=verify-full`);
    },
  );

  it("keeps the connection settings pg resolves today", () => {
    const before = parse(`${base}?sslmode=require&channel_binding=require`);
    const after = parse(
      strictDatabaseUrl(`${base}?sslmode=require&channel_binding=require`),
    );
    expect(after).toEqual({ ...before, sslmode: "verify-full" });
    expect(after.password).toBe("p@ss");
  });

  it("leaves other URLs exactly as written", () => {
    for (const url of [
      base,
      `${base}?sslmode=verify-full`,
      `${base}?sslmode=disable`,
      `${base}?uselibpqcompat=true&sslmode=require`,
      `${base}?application_name=sslmode=require`,
    ])
      expect(strictDatabaseUrl(url)).toBe(url);
  });
});
