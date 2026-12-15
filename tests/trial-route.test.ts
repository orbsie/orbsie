import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  allowance: vi.fn(),
  release: vi.fn(),
}));
vi.mock("@/lib/server/trial", async (original) => ({
  ...(await original<typeof import("../src/lib/server/trial")>()),
  trialEnabled: () => true,
  trialProviderAvailable: async () => true,
  trialIdentity: () => ({
    identityHash: "a".repeat(64),
    cookie: "orbsie_trial=synthetic",
    buckets: [
      { key: `visitor:${"a".repeat(64)}`, limit: 100 },
      { key: `network:2026-12-15:${"e".repeat(64)}`, limit: 100 },
      { key: "global:2026-12-15", limit: 100 },
      { key: `visitor:2026-12-15:${"a".repeat(64)}`, limit: 10 },
    ],
  }),
  trialAllowance: state.allowance,
}));
vi.mock("@/lib/server/authoring-run-ledger", () => ({
  releaseExpiredFreeAuthoringRuns: state.release,
}));

import { GET } from "../src/app/api/trial/route";

async function readTrial() {
  const response = await GET(new Request("https://orbsie.test/api/trial"));
  expect(response.status).toBe(200);
  return response.json();
}

afterEach(() => {
  state.allowance.mockReset();
  state.release.mockReset();
});

it.each([
  { name: "prompts are left", remaining: 4 },
  { name: "only a personal cap is spent", remaining: 0 },
])(
  "reads the allowance once and releases nothing when $name",
  async ({ remaining }) => {
    state.allowance.mockResolvedValue({ remaining, capacity: false });

    await expect(readTrial()).resolves.toEqual({
      enabled: true,
      remaining,
      limit: 10,
    });
    expect(state.allowance).toHaveBeenCalledOnce();
    expect(state.release).not.toHaveBeenCalled();
  },
);

it("reports capacity when no expired reservation could be returned", async () => {
  state.allowance.mockResolvedValue({ remaining: 0, capacity: true });
  state.release.mockResolvedValue(0);

  await expect(readTrial()).resolves.toEqual({
    enabled: true,
    remaining: 0,
    limit: 10,
    capacity: true,
    resetAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/),
  });
  expect(state.release).toHaveBeenCalledOnce();
  expect(state.allowance).toHaveBeenCalledOnce();
});

it("reopens a pool that only expired, unused reservations had filled", async () => {
  state.allowance
    .mockResolvedValueOnce({ remaining: 0, capacity: true })
    .mockResolvedValueOnce({ remaining: 3, capacity: false });
  state.release.mockResolvedValue(9);

  await expect(readTrial()).resolves.toEqual({
    enabled: true,
    remaining: 3,
    limit: 10,
  });
  expect(state.release).toHaveBeenCalledOnce();
  expect(state.allowance).toHaveBeenCalledTimes(2);
});
