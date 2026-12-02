import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  getSession: vi.fn(),
  ensureCatalogRelease: vi.fn(),
  connect: vi.fn(),
}));

vi.mock("better-auth", () => ({
  betterAuth: () => ({ api: { getSession: state.getSession } }),
}));
vi.mock("better-auth/plugins", () => ({ anonymous: () => ({}) }));
vi.mock("pg", () => ({
  Pool: class {
    connect = state.connect;
  },
}));
vi.mock("@/lib/server/catalog-release", () => ({
  ensureCatalogRelease: state.ensureCatalogRelease,
}));

import { PUT } from "../src/app/api/projects/route";
import { ORBSIE_ACCOUNT_HEADER } from "../src/lib/account-request";
import { requireUser } from "../src/lib/server/auth";

const origin = "http://localhost:3000";
const user = { id: "active-account" };

function request(expectedAccount?: string) {
  const headers = new Headers({ Origin: origin });
  if (expectedAccount !== undefined)
    headers.set(ORBSIE_ACCOUNT_HEADER, expectedAccount);
  return new Request(origin + "/api/projects", { method: "PUT", headers });
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://test");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret");
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.clearAllMocks();
  state.getSession.mockResolvedValue({ user });
});

afterEach(() => vi.unstubAllEnvs());

it("accepts the verified session with a matching expectation or a legacy request", async () => {
  await expect(requireUser(request(user.id))).resolves.toBe(user);
  await expect(requireUser(request())).resolves.toBe(user);
});

it("requires a verified session even with an expected account header", async () => {
  state.getSession.mockResolvedValue(null);
  await expect(requireUser(request(user.id))).rejects.toMatchObject({
    status: 401,
  });
});

it("rejects the switched account before cloud save can do any work", async () => {
  const pending = request("previous-account");
  const response = await PUT(pending);
  expect(state.getSession).toHaveBeenCalledWith({ headers: pending.headers });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: "Your Orbsie account changed. Reload this page and try again.",
  });
  expect(state.ensureCatalogRelease).not.toHaveBeenCalled();
  expect(state.connect).not.toHaveBeenCalled();
});

it("rejects a present but empty expected account header", async () => {
  await expect(requireUser(request(""))).rejects.toMatchObject({ status: 409 });
});
