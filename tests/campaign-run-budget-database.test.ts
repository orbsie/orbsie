import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const state = vi.hoisted(() => ({ database: vi.fn(), getAuth: vi.fn() }));
vi.mock("../src/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/server/auth")>()),
  database: state.database,
  getAuth: state.getAuth,
}));

import {
  abandonCampaignInference,
  CAMPAIGN_RESUME_FINGERPRINT_PREFIX,
  CAMPAIGN_RUN_CALL_LIMIT,
  cancelCampaignRunBudget,
  claimCampaignInference,
  completeCampaignInference,
  finishCampaignRunBudget,
  resolveCampaignRunIdentity,
  startCampaignRunBudget,
} from "../src/lib/server/campaign-run-budget";
import { AUTHORING_RUN_TTL_MS } from "../src/lib/server/authoring-run-ledger";

const url = process.env.ORBSIE_LEDGER_TEST_DATABASE_URL;
const pool = url ? new Pool({ connectionString: url, max: 12 }) : null;
const run = it.runIf(process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST === "1");
const projects = new Set<string>();

function binding() {
  const projectId = `campaign-budget-${randomUUID()}`;
  projects.add(projectId);
  return {
    identityHash: "a".repeat(64),
    projectId,
    model: "deepseek/deepseek-v4-pro",
    effort: "xhigh",
    baseRevision: 4,
    baseDigest: "b".repeat(64),
    requestFingerprint: "c".repeat(64),
  };
}

function generate(levelIndex = 0) {
  return { stage: "generate", levelIndex } as const;
}

function repair(levelIndex: number, repairAttempt: 1 | 2) {
  return { stage: "repair", levelIndex, repairAttempt } as const;
}

function resumeFingerprint(digit: string) {
  return CAMPAIGN_RESUME_FINGERPRINT_PREFIX + digit.repeat(62);
}

async function startedRun() {
  const input = binding();
  return { ...input, ...(await startCampaignRunBudget(input)) };
}

beforeAll(async () => {
  if (process.env.RUN_AUTHORING_LEDGER_DATABASE_TEST !== "1") return;
  if (!pool)
    throw Error("Set ORBSIE_LEDGER_TEST_DATABASE_URL to a scratch database.");
  state.database.mockReturnValue(pool);
  const schema = await readFile("scripts/campaign-run-schema.sql", "utf8");
  await pool.query(schema);
  await pool.query(schema);
});

afterAll(async () => {
  if (!pool) return;
  try {
    if (projects.size > 0)
      await pool.query(
        "DELETE FROM orbsie_campaign_runs WHERE project_id=ANY($1::text[])",
        [[...projects]],
      );
  } finally {
    await pool.end();
  }
});

describe("campaign inference identity", () => {
  const request = new Request("https://orbsie.test/campaign");
  beforeEach(() => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-only-campaign-signing-secret");
    vi.stubEnv("VERCEL", "0");
  });
  afterEach(() => {
    state.getAuth.mockReset();
    vi.unstubAllEnvs();
  });

  it("derives a stable authenticated budget identity across sessions", async () => {
    const getSession = vi
      .fn()
      .mockResolvedValueOnce({
        user: { id: "owner-a" },
        session: { id: "session-a" },
      })
      .mockResolvedValueOnce({
        user: { id: "owner-a" },
        session: { id: "session-b" },
      })
      .mockResolvedValueOnce({
        user: { id: "owner-b" },
        session: { id: "session-c" },
      });
    state.getAuth.mockReturnValue({ api: { getSession } });
    const first = await resolveCampaignRunIdentity(request);
    expect(first).toEqual({
      identityHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    await expect(resolveCampaignRunIdentity(request)).resolves.toEqual(first);
    await expect(resolveCampaignRunIdentity(request)).resolves.not.toEqual(
      first,
    );
    expect(getSession).toHaveBeenCalledWith({ headers: request.headers });
  });

  it("reuses a valid signed visitor cookie and discards forged identities", async () => {
    state.getAuth.mockReturnValue({
      api: { getSession: vi.fn().mockResolvedValue(null) },
    });
    const issued = await resolveCampaignRunIdentity(request);
    expect(issued.trialCookie).toContain("HttpOnly");
    expect(issued.trialCookie).toContain("Secure");
    const cookie = issued.trialCookie!.split(";")[0];
    const headers = { cookie, "x-orbsie-identity": "f".repeat(64) };
    const replay = new Request(request, { headers });
    await expect(resolveCampaignRunIdentity(replay)).resolves.toEqual(issued);
    const forged = new Request(request, {
      headers: {
        ...headers,
        cookie: `${cookie.split(".")[0]}.${"0".repeat(64)}`,
      },
    });
    await expect(resolveCampaignRunIdentity(forged)).resolves.not.toEqual(
      issued,
    );
  });

  it("rejects an unavailable or malformed authenticated session", async () => {
    const getSession = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({ user: { id: "owner" } });
    state.getAuth.mockReturnValue({ api: { getSession } });
    await expect(resolveCampaignRunIdentity(request)).rejects.toMatchObject({
      status: 503,
    });
    await expect(resolveCampaignRunIdentity(request)).rejects.toMatchObject({
      status: 503,
    });
    vi.stubEnv("BETTER_AUTH_SECRET", undefined);
    await expect(resolveCampaignRunIdentity(request)).rejects.toMatchObject({
      status: 503,
    });
  });
});

describe("campaign inference budget in PostgreSQL", () => {
  run(
    "binds a paid campaign to its provider through claim and cancellation",
    async () => {
      const input = {
        ...binding(),
        provider: "openai" as const,
        model: "gpt-6-astra",
      };
      const active = { ...input, ...(await startCampaignRunBudget(input)) };
      await expect(
        startCampaignRunBudget({ ...input, provider: "openrouter" }),
      ).rejects.toMatchObject({ code: "binding-mismatch" });
      await expect(
        claimCampaignInference({
          ...active,
          provider: "openrouter",
          ...generate(),
        }),
      ).rejects.toMatchObject({ code: "binding-mismatch" });
      await expect(
        cancelCampaignRunBudget({ ...active, provider: "openrouter" }),
      ).rejects.toMatchObject({ code: "binding-mismatch" });
      const claim = await claimCampaignInference({ ...active, ...generate() });
      expect(claim.remainingCalls).toBe(CAMPAIGN_RUN_CALL_LIMIT - 1);
      await completeCampaignInference({ ...active, ...claim });
      await cancelCampaignRunBudget(active);
      await expect(
        claimCampaignInference({ ...active, ...generate(1) }),
      ).rejects.toMatchObject({ code: "closed" });
    },
  );

  run(
    "replays a start without resetting the allowance or accepting a different binding",
    async () => {
      const input = binding();
      const now = Date.now();
      const starts = await Promise.all(
        Array.from({ length: 12 }, () => startCampaignRunBudget(input)),
      );
      expect(new Set(starts.map(({ runId }) => runId)).size).toBe(1);
      const [admission] = starts;
      expect(admission.expiresAt.getTime()).toBeGreaterThanOrEqual(
        now + AUTHORING_RUN_TTL_MS,
      );
      expect(admission.remainingCalls).toBe(CAMPAIGN_RUN_CALL_LIMIT);

      const inference = await claimCampaignInference({
        ...input,
        ...admission,
        ...generate(),
      });
      const replay = await startCampaignRunBudget(input);
      expect(replay).toEqual({
        ...admission,
        remainingCalls: admission.remainingCalls - 1,
      });
      expect(replay.expiresAt.getTime()).toBe(inference.expiresAt.getTime());
      await expect(
        startCampaignRunBudget({ ...input, model: "other/model" }),
      ).rejects.toMatchObject({
        code: "binding-mismatch",
      });
      await expect(
        startCampaignRunBudget({
          ...input,
          model: "other/model",
          baseRevision: input.baseRevision + 1,
          requestFingerprint: "d".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "run-conflict" });
      await abandonCampaignInference({ ...input, ...inference });
    },
  );

  run(
    "admits a single concurrent call and fences identity, project, model and base scene",
    async () => {
      const active = await startedRun();
      const foreign = binding();
      const attempts = await Promise.allSettled(
        Array.from({ length: 12 }, (_, index) =>
          claimCampaignInference({ ...active, ...generate(index % 2) }),
        ),
      );
      const admitted = attempts.filter(
        (result) => result.status === "fulfilled",
      );
      const denied = attempts.filter((result) => result.status === "rejected");
      expect(admitted).toHaveLength(1);
      expect(admitted[0].value).toMatchObject({
        callOrdinal: 1,
        remainingCalls: 9,
      });
      expect(denied).toHaveLength(11);
      expect(denied.every(({ reason }) => reason.code === "in-flight")).toBe(
        true,
      );
      const claim = admitted[0].value;
      const input = { ...active, ...claim };
      for (const mismatch of [
        { identityHash: "e".repeat(64) },
        { projectId: foreign.projectId },
      ]) {
        await expect(
          completeCampaignInference({ ...input, ...mismatch }),
        ).rejects.toMatchObject({
          code: "not-found",
        });
      }
      for (const mismatch of [
        { model: "other/model" },
        { effort: "low" },
        { baseDigest: "e".repeat(64) },
        { baseRevision: active.baseRevision + 1 },
        { requestFingerprint: "e".repeat(64) },
      ]) {
        await expect(
          completeCampaignInference({ ...input, ...mismatch }),
        ).rejects.toMatchObject({
          code: "binding-mismatch",
        });
      }
      await expect(
        completeCampaignInference({ ...input, claimToken: randomUUID() }),
      ).rejects.toMatchObject({
        code: "claim-conflict",
      });
      await completeCampaignInference(input);
      await completeCampaignInference(input);
      const stored = await pool!.query(
        "SELECT token_hash FROM orbsie_campaign_inference_claims WHERE run_id=$1",
        [active.runId],
      );
      expect(stored.rows[0].token_hash).toBe(
        createHash("sha256").update(claim.claimToken).digest("hex"),
      );
    },
  );

  run(
    "counts abandoned calls and both ordered repairs against the ten-call limit",
    async () => {
      const active = await startedRun();
      await expect(
        claimCampaignInference({ ...active, ...repair(0, 1) }),
      ).rejects.toMatchObject({ code: "stage-conflict" });
      for (let levelIndex = 0; levelIndex < 3; levelIndex++) {
        const initial = await claimCampaignInference({
          ...active,
          ...generate(levelIndex),
        });
        expect(initial.callOrdinal).toBe(levelIndex * 3 + 1);
        await abandonCampaignInference({ ...active, ...initial });
        await abandonCampaignInference({ ...active, ...initial });
        await expect(
          claimCampaignInference({ ...active, ...generate(levelIndex) }),
        ).rejects.toMatchObject({ code: "stage-conflict" });
        await expect(
          claimCampaignInference({ ...active, ...repair(levelIndex, 2) }),
        ).rejects.toMatchObject({ code: "stage-conflict" });

        const firstRepair = await claimCampaignInference({
          ...active,
          ...repair(levelIndex, 1),
        });
        expect(firstRepair.callOrdinal).toBe(levelIndex * 3 + 2);
        await abandonCampaignInference({ ...active, ...firstRepair });
        const secondRepair = await claimCampaignInference({
          ...active,
          ...repair(levelIndex, 2),
        });
        expect(secondRepair.callOrdinal).toBe(levelIndex * 3 + 3);
        await expect(
          completeCampaignInference({ ...active, ...firstRepair }),
        ).rejects.toMatchObject({ code: "claim-conflict" });
        await completeCampaignInference({ ...active, ...secondRepair });
        await expect(
          claimCampaignInference({ ...active, ...repair(levelIndex, 2) }),
        ).rejects.toMatchObject({ code: "stage-conflict" });
      }
      const tenth = await claimCampaignInference({ ...active, ...generate(3) });
      expect(tenth).toMatchObject({ callOrdinal: 10, remainingCalls: 0 });
      await abandonCampaignInference({ ...active, ...tenth });
      await expect(
        claimCampaignInference({ ...active, ...repair(3, 1) }),
      ).rejects.toMatchObject({ code: "exhausted" });
      await expect(startCampaignRunBudget(active)).resolves.toMatchObject({
        runId: active.runId,
        remainingCalls: 0,
      });
    },
  );

  run(
    "fences stale claims without extending the original deadline or refunding a call",
    async () => {
      const active = await startedRun();
      const initial = await claimCampaignInference({
        ...active,
        ...generate(),
      });
      await pool!.query(
        "UPDATE orbsie_campaign_inference_claims SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
        [active.runId],
      );
      await expect(
        completeCampaignInference({ ...active, ...initial }),
      ).rejects.toMatchObject({ code: "claim-conflict" });
      const recovery = await claimCampaignInference({
        ...active,
        ...repair(0, 1),
      });
      expect(recovery).toMatchObject({
        expiresAt: active.expiresAt,
        callOrdinal: 2,
        remainingCalls: 8,
      });
      await pool!.query(
        "UPDATE orbsie_campaign_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE run_id=$1",
        [active.runId],
      );
      await expect(
        completeCampaignInference({ ...active, ...recovery }),
      ).rejects.toMatchObject({ code: "expired" });
      await expect(
        claimCampaignInference({ ...active, ...repair(0, 2) }),
      ).rejects.toMatchObject({ code: "expired" });
      await expect(startCampaignRunBudget(active)).rejects.toMatchObject({
        code: "expired",
      });
      await expect(
        abandonCampaignInference({ ...active, ...recovery }),
      ).resolves.toMatchObject({ remainingCalls: 8 });
      await expect(
        startCampaignRunBudget({
          ...active,
          requestFingerprint: "d".repeat(64),
        }),
      ).resolves.toMatchObject({ remainingCalls: 10 });
    },
  );

  run(
    "cancels in-flight work without clearing its charge or opening a new allowance",
    async () => {
      const active = await startedRun();
      const initial = await claimCampaignInference({
        ...active,
        ...generate(),
      });
      const cancelled = await cancelCampaignRunBudget(active);
      expect(cancelled).toMatchObject({
        remainingCalls: 9,
        expiresAt: initial.expiresAt,
      });
      await expect(cancelCampaignRunBudget(active)).resolves.toEqual(cancelled);
      await expect(
        completeCampaignInference({ ...active, ...initial }),
      ).rejects.toMatchObject({ code: "closed" });
      await expect(
        abandonCampaignInference({ ...active, ...initial }),
      ).resolves.toEqual(cancelled);
      await expect(startCampaignRunBudget(active)).rejects.toMatchObject({
        code: "closed",
      });
      await expect(
        startCampaignRunBudget({
          ...active,
          requestFingerprint: "d".repeat(64),
        }),
      ).rejects.toMatchObject({ code: "run-conflict" });
      await expect(
        claimCampaignInference({ ...active, ...repair(0, 1) }),
      ).rejects.toMatchObject({ code: "closed" });
    },
  );

  run(
    "admits one explicit resume after Stop and fences old claims and repeated intents",
    async () => {
      const initial = await startedRun();
      const firstResume = {
        ...initial,
        requestFingerprint: resumeFingerprint("2"),
      };
      const secondResume = {
        ...initial,
        requestFingerprint: resumeFingerprint("3"),
      };
      await expect(startCampaignRunBudget(firstResume)).rejects.toMatchObject({
        code: "run-conflict",
      });

      const stoppedClaim = await claimCampaignInference({
        ...initial,
        ...generate(),
      });
      await cancelCampaignRunBudget(initial);
      const admissions = await Promise.all(
        Array.from({ length: 6 }, () => startCampaignRunBudget(firstResume)),
      );
      expect(new Set(admissions.map(({ runId }) => runId)).size).toBe(1);
      const [admission] = admissions;
      expect(admission).toMatchObject({
        remainingCalls: CAMPAIGN_RUN_CALL_LIMIT,
      });
      expect(admission.runId).not.toBe(initial.runId);
      const resumed = { ...firstResume, ...admission };

      const activeClaim = await claimCampaignInference({
        ...resumed,
        ...generate(1),
      });
      await expect(startCampaignRunBudget(secondResume)).rejects.toMatchObject({
        code: "run-conflict",
      });
      await expect(
        completeCampaignInference({ ...initial, ...stoppedClaim }),
      ).rejects.toMatchObject({ code: "closed" });
      await expect(
        abandonCampaignInference({ ...initial, ...stoppedClaim }),
      ).resolves.toMatchObject({ remainingCalls: 9 });
      await expect(startCampaignRunBudget(firstResume)).resolves.toMatchObject({
        runId: resumed.runId,
        remainingCalls: 9,
      });

      await cancelCampaignRunBudget(resumed);
      await expect(startCampaignRunBudget(firstResume)).rejects.toMatchObject({
        code: "closed",
      });
      const retried = await startCampaignRunBudget(secondResume);
      expect(retried.runId).not.toBe(resumed.runId);
      await expect(
        completeCampaignInference({ ...resumed, ...activeClaim }),
      ).rejects.toMatchObject({ code: "closed" });
      await expect(
        claimCampaignInference({ ...secondResume, ...retried, ...generate(1) }),
      ).resolves.toMatchObject({ callOrdinal: 1, remainingCalls: 9 });
    },
  );

  run(
    "requires settled inference for every missing level in an admitted resume",
    async () => {
      const input = {
        ...binding(),
        requestFingerprint: resumeFingerprint("4"),
      };
      const active = { ...input, ...(await startCampaignRunBudget(input)) };
      await expect(finishCampaignRunBudget(active)).rejects.toMatchObject({
        code: "invalid-input",
      });
      await expect(
        finishCampaignRunBudget({
          ...active,
          followUp: true,
          resumeLevelIndices: [1],
        }),
      ).rejects.toMatchObject({ code: "invalid-input" });
      const stageOne = await claimCampaignInference({
        ...active,
        ...generate(1),
      });
      await expect(
        finishCampaignRunBudget({ ...active, resumeLevelIndices: [1, 2] }),
      ).rejects.toMatchObject({ code: "in-flight" });
      await completeCampaignInference({ ...active, ...stageOne });
      await expect(
        finishCampaignRunBudget({ ...active, resumeLevelIndices: [1, 2] }),
      ).rejects.toMatchObject({ code: "stage-conflict" });
      const stageTwo = await claimCampaignInference({
        ...active,
        ...generate(2),
      });
      await completeCampaignInference({ ...active, ...stageTwo });
      await expect(
        finishCampaignRunBudget({ ...active, resumeLevelIndices: [1, 2] }),
      ).resolves.toMatchObject({ remainingCalls: 8 });

      const anotherInput = {
        ...binding(),
        requestFingerprint: resumeFingerprint("5"),
      };
      const oneMissing = {
        ...anotherInput,
        ...(await startCampaignRunBudget(anotherInput)),
      };
      const stage = await claimCampaignInference({
        ...oneMissing,
        ...generate(2),
      });
      await completeCampaignInference({ ...oneMissing, ...stage });
      await expect(
        finishCampaignRunBudget({ ...oneMissing, resumeLevelIndices: [2] }),
      ).resolves.toMatchObject({ remainingCalls: 9 });

      const normal = await startedRun();
      await expect(
        finishCampaignRunBudget({ ...normal, resumeLevelIndices: [2] }),
      ).rejects.toMatchObject({ code: "invalid-input" });
    },
  );

  run(
    "closes a verified successful run and admits an independent request without replaying the original",
    async () => {
      const active = await startedRun();
      await expect(finishCampaignRunBudget(active)).rejects.toMatchObject({
        code: "stage-conflict",
      });
      const initial = await claimCampaignInference({
        ...active,
        ...generate(),
      });
      await expect(finishCampaignRunBudget(active)).rejects.toMatchObject({
        code: "in-flight",
      });
      await completeCampaignInference({ ...active, ...initial });
      await expect(finishCampaignRunBudget(active)).rejects.toMatchObject({
        code: "stage-conflict",
      });
      const nextLevel = await claimCampaignInference({
        ...active,
        ...generate(1),
      });
      await completeCampaignInference({ ...active, ...nextLevel });
      const finished = await finishCampaignRunBudget(active);
      await expect(finishCampaignRunBudget(active)).resolves.toEqual(finished);
      await expect(startCampaignRunBudget(active)).rejects.toMatchObject({
        code: "closed",
      });
      await expect(
        claimCampaignInference({ ...active, ...generate(1) }),
      ).rejects.toMatchObject({ code: "closed" });
      const next = await startCampaignRunBudget({
        ...active,
        requestFingerprint: "d".repeat(64),
      });
      expect(next.runId).not.toBe(active.runId);
      expect(next.remainingCalls).toBe(10);
      await expect(cancelCampaignRunBudget(active)).rejects.toMatchObject({
        code: "closed",
      });
      await expect(
        claimCampaignInference({
          ...active,
          ...next,
          requestFingerprint: "d".repeat(64),
          ...generate(),
        }),
      ).resolves.toMatchObject({ callOrdinal: 1 });
    },
  );
});
