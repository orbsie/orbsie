import { existsSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  getSession: vi.fn(),
  query: vi.fn(),
  connect: vi.fn(),
}));

// Real requireUser, with better-auth and pg replaced by a session stub.
vi.mock("better-auth", () => ({
  betterAuth: () => ({ api: { getSession: state.getSession } }),
}));
vi.mock("better-auth/plugins", () => ({ anonymous: () => ({}) }));
vi.mock("pg", () => ({
  Pool: class {
    query = state.query;
    connect = state.connect;
  },
}));

import { PUT as putProject } from "../src/app/api/projects/route";
import { POST as publish } from "../src/app/api/publish/route";
import { PUT as putGeneratedModel } from "../src/app/api/generated-models/route";

const origin = "https://orbsie.test";
const request = (path: string, method: string, body: unknown) =>
  new Request(origin + path, {
    method,
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://test");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  state.getSession.mockReset();
  state.query.mockReset();
  state.connect.mockReset();
  state.getSession.mockResolvedValue({
    session: { id: "guest-session" },
    user: { id: "guest", name: "Guest", isAnonymous: true },
  });
});

it("refuses cloud saves from a guest session before touching the database", async () => {
  const response = await putProject(
    request("/api/projects", "PUT", { project: {}, baseRevision: null }),
  );

  expect(response.status).toBe(403);
  expect((await response.json()).error).toContain("Create an account to save");
  expect(state.query).not.toHaveBeenCalled();
  expect(state.connect).not.toHaveBeenCalled();
});

it("refuses publishing from a guest session before any database or Vercel work", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  const response = await publish(
    request("/api/publish", "POST", { projectId: "orb", revision: 1 }),
  );

  expect(response.status).toBe(403);
  expect((await response.json()).error).toContain("Create an account to save");
  expect(state.connect).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("refuses generated model uploads from a guest session", async () => {
  vi.stubEnv("GCS_BUCKET", "bucket");
  vi.stubEnv("GCP_WORKLOAD_IDENTITY_PROVIDER", "audience");

  const response = await putGeneratedModel(
    request("/api/generated-models", "PUT", {}),
  );

  expect(response.status).toBe(403);
  expect(state.connect).not.toHaveBeenCalled();
});

it("still admits a registered account", async () => {
  state.getSession.mockResolvedValue({
    session: { id: "session" },
    user: { id: "member", name: "Member", isAnonymous: false },
  });

  const response = await putProject(
    request("/api/projects", "PUT", { project: {}, baseRevision: null }),
  );

  // The guard passes; the invalid body is then rejected on its own merits.
  expect(response.status).toBe(400);
});

it("no longer serves the guest-session bootstrap route", () => {
  expect(existsSync("src/app/api/provider-session/route.ts")).toBe(false);
});
