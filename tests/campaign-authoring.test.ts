import { describe, expect, it, vi } from "vitest";
import {
  CAMPAIGN_CALL_LIMIT,
  CAMPAIGN_TIME_LIMIT_MS,
  classifyBuildScope,
  compileCampaignPlan,
  previewCampaignFollowUp,
  runCampaignAuthoring,
  runCampaignFollowUp,
  toCampaignManifest,
  type CampaignAuthoringInput,
  type CampaignPlan,
} from "../src/lib/server/campaign-authoring";

const prompt =
  "Build a two-act greenhouse courier game carrying a package and health between acts.";

function greenhousePlan(length = 2): CampaignPlan {
  const names = [
    "Atrium",
    "Glasshouse",
    "Orchard",
    "Nursery",
    "Conservatory",
    "Depot",
  ];
  const levels = names.slice(0, length).map((label, index) => ({
    id: label.toLowerCase(),
    label,
    controller: index === 0 ? ("grid" as const) : ("continuous" as const),
    entry: `Enter at the ${label.toLowerCase()} sign.`,
    objectives: [
      {
        id: "delivery",
        description: `Deliver a package at the ${label.toLowerCase()} gate.`,
      },
    ],
    dependsOn: index === 0 ? [] : [names[index - 1].toLowerCase()],
    sharedAssetIds: ["sign"],
  }));
  return {
    version: 1,
    startLevelId: "atrium",
    levels,
    transitions: levels.slice(0, -1).map(({ id }, index) => ({
      id: `exit_${id}`,
      fromLevelId: id,
      toLevelId: levels[index + 1].id,
      gate: "Courier inventory must contain the stamped package.",
    })),
    finishLevelIds: [levels[length - 1].id],
    carry: { score: true, moduleIds: ["courier", "health"] },
    sharedAssets: [
      {
        id: "sign",
        label: "Copper sign",
        description: "Editable copper arrow",
        priority: "hero",
        source: "editable",
      },
    ],
  };
}

type Candidate = { id: string; repaired: boolean };

function fixture(plan = greenhousePlan()) {
  const activity: string[] = [];
  const controller = new AbortController();
  let head = 12;
  const stored = new Map<string, Candidate>();
  const options: CampaignAuthoringInput<Candidate> = {
    prompt,
    runId: "courier-run",
    signal: controller.signal,
    initialRevision: head,
    admitInference: async ({ expectedRevision, callNumber }) => {
      activity.push(`admit:${callNumber}`);
      return expectedRevision === head ? "admitted" : "stale";
    },
    infer: async (request) => {
      const id =
        request.kind === "initial" ? plan.startLevelId : request.level.id;
      activity.push(`${request.kind}:${id}`);
      return {
        ...(request.kind === "initial" ? { plan } : {}),
        candidate: { id, repaired: request.kind === "repair" },
      };
    },
    verifyLevel: async ({ level, candidate }) => {
      activity.push(`verify:${level.id}`);
      return {
        passed: true,
        witness: `${candidate.id} completed in 96 frames`,
      };
    },
    verifyCampaign: async () => {
      activity.push("verify:campaign");
      return { passed: true, witness: "Package and health reached the finish" };
    },
    commitLevel: async ({ expectedRevision, level, candidate, signal }) => {
      signal.throwIfAborted();
      if (expectedRevision !== head) return { status: "stale" };
      stored.set(level.id, candidate);
      activity.push(`save:${level.id}`);
      return { status: "committed", revision: ++head };
    },
    publishStage: ({ levelId }) => {
      activity.push(`publish:${levelId}`);
    },
    commitCompletion: async ({ expectedRevision, signal }) => {
      signal.throwIfAborted();
      if (expectedRevision !== head) return { status: "stale" };
      activity.push("finish:campaign");
      return { status: "committed", revision: ++head };
    },
  };
  return { activity, controller, options, stored };
}

function resumeFixture() {
  const plan = greenhousePlan(4);
  const state = fixture(plan);
  const stages = plan.levels.slice(0, 2).map(({ id }, index) => ({
    levelId: id,
    revision: index === 0 ? state.options.initialRevision : 9,
    candidate: { id, repaired: false },
    witness: `${id} reached the verified checkpoint`,
  }));
  for (const stage of stages) state.stored.set(stage.levelId, stage.candidate);
  state.options.resume = { plan, stages };
  return { ...state, plan, stages };
}

describe("campaign build scope", () => {
  it.each([
    ["Make a one-scene lantern puzzle.", "scene"],
    ["Build a lantern with two separately editable handles.", "scene"],
    ["Make three props that stay independently editable.", "assets"],
    [
      "Create separately editable levels connected by a checkpoint.",
      "campaign",
    ],

    ["Build a tower with a courtyard and an access ramp.", "scene"],
    ["Make a multilevel tower for a tiny island.", "scene"],
    [
      "Build one continuous map with two floors and a ramp to the tower.",
      "scene",
    ],
    ["Raise the entry platform in level two.", "scene"],
    ["No campaign. Make a lantern puzzle.", "scene"],
    ["Make several editable props and store them in a single scene.", "assets"],
    ["Build a three-stage cloud-lighthouse climb. Carry an ember.", "campaign"],
    ["Create a multi-floor museum heist carrying a keycard.", "campaign"],
    [prompt, "campaign"],
    [
      "Travel through two distinct environments with separate saves.",
      "campaign",
    ],
    [
      "Use grid movement in the museum and then switch to continuous movement on the roof.",
      "campaign",
    ],
    ["Keep the collected relic across levels.", "campaign"],
  ] as const)("routes %s to %s", (prompt, scope) => {
    expect(classifyBuildScope(prompt)).toBe(scope);
  });
});

describe("campaign planning", () => {
  it("uses runtime route order and retains gates, carried IDs, and shared asset references", () => {
    const plan = greenhousePlan();
    plan.levels.reverse();
    const approved = compileCampaignPlan(plan);
    expect(approved.levels.map(({ id }) => id)).toEqual([
      "atrium",
      "glasshouse",
    ]);
    expect(approved.transitions[0].gate).toContain("stamped package");
    expect(toCampaignManifest(approved)).toEqual({
      version: 1,
      startLevelId: "atrium",
      levels: [
        { id: "atrium", label: "Atrium" },
        { id: "glasshouse", label: "Glasshouse" },
      ],
      transitions: [
        { id: "exit_atrium", fromLevelId: "atrium", toLevelId: "glasshouse" },
      ],
      finishLevelIds: ["glasshouse"],
      carry: { score: true, moduleIds: ["courier", "health"] },
    });
  });

  it("rejects an unreachable finish, a forward dependency, and an unknown shared asset", () => {
    const disconnected = greenhousePlan();
    disconnected.transitions[0].toLevelId = "atrium";
    expect(() => compileCampaignPlan(disconnected)).toThrow(
      /invalid progression/,
    );
    const forward = greenhousePlan();
    forward.levels[0].dependsOn.push("glasshouse");
    expect(() => compileCampaignPlan(forward)).toThrow(/invalid progression/);
    const missingAsset = greenhousePlan();
    missingAsset.levels[0].sharedAssetIds.push("statue");
    expect(() => compileCampaignPlan(missingAsset)).toThrow(
      /invalid progression/,
    );
  });
});

describe("campaign authoring", () => {
  it("makes level one available before the second call and persists completion after the chained witness", async () => {
    const { options, activity, stored } = fixture();
    const infer = options.infer;
    options.infer = async (request) => {
      if (request.kind === "level") {
        expect(activity.at(-2)).toBe("publish:atrium");
        expect(stored.get("atrium")).toEqual({ id: "atrium", repaired: false });
        expect(request.prompt).toContain('"controller":"continuous"');
        expect(request.prompt).toContain('"reuse":true');
        expect(request.prompt).toContain("stamped package");
      }
      return infer(request);
    };
    const result = await runCampaignAuthoring(options);
    expect(result).toMatchObject({
      status: "complete",
      revision: 15,
      calls: 2,
      firstStageElapsedMs: expect.any(Number),
    });
    expect(activity).toEqual([
      "admit:1",
      "initial:atrium",
      "verify:atrium",
      "save:atrium",
      "publish:atrium",
      "admit:2",
      "level:glasshouse",
      "verify:glasshouse",
      "save:glasshouse",
      "publish:glasshouse",
      "verify:campaign",
      "finish:campaign",
    ]);
  });

  it("repairs the failed check at the saved head and keeps the exact first checkpoint when repair fails", async () => {
    const { options, activity, stored } = fixture();
    const infer = options.infer;
    const verify = options.verifyLevel;
    options.verifyLevel = async (request) =>
      request.level.id === "atrium"
        ? verify(request)
        : {
            passed: false,
            witness: request.candidate.repaired
              ? "gate remained locked at frame 81"
              : "gate remained locked at frame 90",
          };
    options.infer = async (request) => {
      if (request.kind === "repair") {
        expect(request.expectedRevision).toBe(13);
        expect(request.failure).toEqual({
          phase: "level",
          levelId: "glasshouse",
          witness: "gate remained locked at frame 90",
        });
        expect(request.prompt).toContain("gate remained locked at frame 90");
      }
      return infer(request);
    };
    const result = await runCampaignAuthoring(options);
    expect(result).toMatchObject({
      status: "partial",
      revision: 13,
      calls: 3,
      failure: {
        reason: "verification",
        verification: { witness: "gate remained locked at frame 81" },
      },
      stages: [{ levelId: "atrium", revision: 13 }],
    });
    expect(result.stages[0].candidate).toBe(stored.get("atrium"));
    expect(Array.from(stored.keys())).toEqual(["atrium"]);
    expect(activity).not.toContain("finish:campaign");
  });

  it("does not commit a journey repair until the individual and chained checks pass", async () => {
    const { options, activity, stored } = fixture();
    const verify = options.verifyCampaign;
    options.verifyCampaign = async (request) => {
      if (request.stages[1].candidate.repaired) {
        expect(stored.get("glasshouse")?.repaired).toBe(false);
        return verify(request);
      }
      return {
        passed: false,
        levelId: "glasshouse",
        witness: "The imported package is missing at entry.",
      };
    };
    const result = await runCampaignAuthoring(options);
    expect(result).toMatchObject({
      status: "complete",
      calls: 3,
      revision: 16,
    });
    expect(
      result.stages.map(({ levelId, revision }) => [levelId, revision]),
    ).toEqual([
      ["atrium", 13],
      ["glasshouse", 15],
    ]);
    expect(activity.indexOf("verify:campaign")).toBeLessThan(
      activity.lastIndexOf("save:glasshouse"),
    );
  });

  it("enforces the absolute ten-call cap and preserves the original finishing requirement", async () => {
    const { options, activity } = fixture(greenhousePlan(6));
    options.maxCalls = 80;
    const canBuildUnrepaired = new Set(["conservatory", "depot"]);
    options.verifyLevel = async ({ candidate }) => ({
      passed: candidate.repaired || canBuildUnrepaired.has(candidate.id),
      witness: "A control was unresponsive.",
    });
    options.verifyCampaign = async () => ({
      passed: false,
      levelId: "depot",
      witness: "Finish lacked the required package.",
    });
    const result = await runCampaignAuthoring(options);
    expect(CAMPAIGN_CALL_LIMIT).toBe(10);
    expect(CAMPAIGN_TIME_LIMIT_MS).toBe(900_000);
    expect(result).toMatchObject({
      status: "partial",
      calls: 10,
      failure: { reason: "budget" },
      plan: { finishLevelIds: ["depot"] },
    });
    expect(result.stages).toHaveLength(6);
    expect(activity).not.toContain("admit:11");
    expect(activity).not.toContain("finish:campaign");
  });

  it("honors the deadline before it can admit a call", async () => {
    const { options, activity } = fixture();
    const result = await runCampaignAuthoring({ ...options, deadlineMs: 0 });
    expect(result).toMatchObject({
      status: "failed",
      calls: 0,
      failure: { reason: "deadline" },
    });
    expect(activity).toEqual([]);
  });

  it("retains a committed checkpoint on cancellation and avoids duplicate commits on stale admission", async () => {
    const cancelled = fixture();
    const commit = cancelled.options.commitLevel;
    cancelled.options.commitLevel = async (request) => {
      const receipt = await commit(request);
      cancelled.controller.abort();
      return receipt;
    };
    expect(await runCampaignAuthoring(cancelled.options)).toMatchObject({
      status: "cancelled",
      calls: 1,
      revision: 13,
      stages: [{ levelId: "atrium" }],
    });
    expect(cancelled.activity.at(-1)).toBe("save:atrium");

    const stale = fixture();
    const admit = stale.options.admitInference;
    stale.options.admitInference = (request) =>
      request.callNumber === 1 ? admit(request) : Promise.resolve("stale");
    expect(await runCampaignAuthoring(stale.options)).toMatchObject({
      status: "stale",
      calls: 1,
      revision: 13,
      stages: [{ levelId: "atrium" }],
    });
    expect(stale.activity.at(-1)).toBe("publish:atrium");
  });
});

describe("partial campaign continuation", () => {
  it("builds only the missing route stages and verifies and reports the entire pinned route", async () => {
    const { options, plan, activity, stages, stored } = resumeFixture();
    plan.levels.reverse();
    const verifyLevel = options.verifyLevel;
    options.verifyLevel = async (request) => {
      expect(request.previousStages[0]).toBe(stages[0]);
      expect(request.previousStages[1]).toBe(stages[1]);
      expect(request.previousStages.map(({ levelId }) => levelId)).toEqual(
        request.level.id === "orchard"
          ? ["atrium", "glasshouse"]
          : ["atrium", "glasshouse", "orchard"],
      );
      return verifyLevel(request);
    };
    const verifyCampaign = options.verifyCampaign;
    options.verifyCampaign = async (request) => {
      expect(request.stages[0]).toBe(stages[0]);
      expect(request.stages[1]).toBe(stages[1]);
      expect(request.stages.map(({ levelId }) => levelId)).toEqual([
        "atrium",
        "glasshouse",
        "orchard",
        "nursery",
      ]);
      return verifyCampaign(request);
    };
    const commitCompletion = vi.fn(options.commitCompletion);
    options.commitCompletion = commitCompletion;

    const result = await runCampaignAuthoring(options);

    expect(result).toMatchObject({
      status: "complete",
      calls: 2,
      revision: 15,
    });
    expect(result.plan?.finishLevelIds).toEqual(["nursery"]);
    expect(result.stages.slice(0, 2)).toEqual(stages);
    expect(result.stages.map(({ revision }) => revision)).toEqual([
      12, 9, 13, 14,
    ]);
    expect(commitCompletion).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 14, stages: result.stages }),
    );
    expect(stored.get("atrium")).toBe(stages[0].candidate);
    expect(stored.get("glasshouse")).toBe(stages[1].candidate);
    expect(activity).toEqual([
      "admit:1",
      "level:orchard",
      "verify:orchard",
      "save:orchard",
      "publish:orchard",
      "admit:2",
      "level:nursery",
      "verify:nursery",
      "save:nursery",
      "publish:nursery",
      "verify:campaign",
      "finish:campaign",
    ]);
  });

  it("retains the saved prefix when the final witness identifies a fault in it", async () => {
    const { options, activity, stages } = resumeFixture();
    options.verifyCampaign = async () => ({
      passed: false,
      levelId: "glasshouse",
      witness: "The saved exit did not carry the package.",
    });

    const result = await runCampaignAuthoring(options);

    expect(result).toMatchObject({
      status: "partial",
      calls: 2,
      revision: 14,
      failure: {
        reason: "verification",
        verification: { phase: "campaign", levelId: "glasshouse" },
      },
    });
    expect(result.stages.slice(0, 2)).toEqual(stages);
    expect(
      activity.filter((event) => /^(?:repair|save):glasshouse/.test(event)),
    ).toEqual([]);
    expect(activity).not.toContain("finish:campaign");
  });

  it("can repair a stage built during continuation after its final witness fails", async () => {
    const { options, activity, stages } = resumeFixture();
    options.verifyCampaign = async ({ stages }) => ({
      passed: stages[3].candidate.repaired,
      levelId: "nursery",
      witness: "Verify the final package delivery.",
    });

    const result = await runCampaignAuthoring(options);

    expect(result).toMatchObject({
      status: "complete",
      calls: 3,
      revision: 16,
    });
    expect(result.stages.slice(0, 2)).toEqual(stages);
    expect(result.stages[3]).toMatchObject({ revision: 15 });
    expect(activity).toContain("repair:nursery");
  });

  it("returns the saved prefix when cancellation or the call allowance prevents a missing stage from committing", async () => {
    const cancelled = resumeFixture();
    cancelled.controller.abort();
    expect(await runCampaignAuthoring(cancelled.options)).toMatchObject({
      status: "cancelled",
      revision: 12,
      calls: 0,
      stages: cancelled.stages,
    });
    expect(cancelled.activity).toEqual([]);

    const budget = resumeFixture();
    budget.options.maxCalls = 1;
    budget.options.verifyLevel = async () => ({
      passed: false,
      witness: "The orchard gates stayed closed.",
    });
    expect(await runCampaignAuthoring(budget.options)).toMatchObject({
      status: "partial",
      revision: 12,
      calls: 1,
      stages: budget.stages,
      failure: {
        reason: "budget",
        verification: { phase: "level", levelId: "orchard" },
      },
    });
    expect(budget.activity).toEqual(["admit:1", "level:orchard"]);
  });

  it("leaves the saved checkpoints available when building and repairing the next level both fail", async () => {
    const { options, activity, stages } = resumeFixture();
    options.verifyLevel = async ({ candidate }) => ({
      passed: false,
      witness: candidate.repaired
        ? "The orchard gate still stayed closed."
        : "The orchard gate stayed closed.",
    });

    expect(await runCampaignAuthoring(options)).toMatchObject({
      status: "partial",
      revision: 12,
      calls: 2,
      stages,
      failure: {
        reason: "verification",
        verification: {
          phase: "level",
          levelId: "orchard",
          witness: "The orchard gate still stayed closed.",
        },
      },
    });
    expect(activity).toEqual([
      "admit:1",
      "level:orchard",
      "admit:2",
      "repair:orchard",
    ]);
  });

  it("rejects a missing, noncontiguous, complete, or future prefix before admitting any calls", async () => {
    const { options, activity, plan, stages } = resumeFixture();
    const fullRoute = plan.levels.map(({ id }) => ({
      ...stages[0],
      levelId: id,
    }));
    for (const incompatible of [
      [],
      [stages[1], stages[0]],
      fullRoute,
      [stages[0], { ...stages[1], levelId: "orchard" }],
      [{ ...stages[0], revision: 13 }],
      [{ ...stages[0], revision: -1 }],
      [{ ...stages[0], witness: " " }],
    ]) {
      const result = await runCampaignAuthoring({
        ...options,
        resume: { plan, stages: incompatible },
      });
      expect(result).toMatchObject({
        status: "failed",
        calls: 0,
        stages: [],
        failure: { reason: "invalid-plan" },
      });
    }
    expect(activity).toEqual([]);
  });
});

describe("scoped campaign follow-ups", () => {
  it("previews each shared instance and avoids inference on a stale revision", async () => {
    const plan = greenhousePlan();
    const scope = { kind: "shared-asset", id: "sign" } as const;
    const preview = previewCampaignFollowUp(plan, scope, 13, 13);
    expect(preview).toMatchObject({
      status: "ready",
      affectedLevelIds: ["atrium", "glasshouse"],
    });
    const admitInference = vi.fn(async () => "admitted" as const);
    const infer = vi.fn(async () => ({ material: "brass" }));
    const verify = vi.fn(async () => ({
      passed: true,
      witness: "Both signs use brass.",
    }));
    const commit = vi.fn(async () => ({
      status: "committed" as const,
      revision: 14,
    }));
    const input = {
      plan,
      scope,
      currentRevision: 13,
      expectedRevision: 12,
      runId: "material-edit",
      prompt: "Use brass on the sign.",
      signal: new AbortController().signal,
      admitInference,
      infer,
      verify,
      commit,
    };
    expect(await runCampaignFollowUp(input)).toEqual({
      status: "stale",
      calls: 0,
    });
    expect(admitInference).not.toHaveBeenCalled();
    expect(
      await runCampaignFollowUp({ ...input, expectedRevision: 13 }),
    ).toEqual({
      status: "committed",
      revision: 14,
      affectedLevelIds: ["atrium", "glasshouse"],
      calls: 1,
    });
    expect(commit).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: "material-edit:edit:shared-asset:sign",
        expectedRevision: 13,
        affectedLevelIds: ["atrium", "glasshouse"],
      }),
    );
  });
});
