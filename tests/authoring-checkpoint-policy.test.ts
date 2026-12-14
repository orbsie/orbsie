import { describe, expect, it } from "vitest";
import {
  authoringStepRecordSchema,
  isAuthoringStepRecord,
  prepareAuthoringCheckpoint,
  unfinishedAuthoringRequirements,
} from "../src/lib/authoring-checkpoint-policy";
import {
  applyOperation,
  blankProject,
  projectSchema,
  type Project,
} from "../src/lib/protocol";
import { evaluateAuthoringContract } from "../src/lib/authoring-contract";
import { reconcileAuthoringPlan } from "../src/lib/authoring-contract-followup";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { decodeWorld, encodeWorld } from "../src/lib/export";
import { missingGameVerificationCoverage } from "../src/lib/game-verification-plan";
import { localBuildResumeSchema } from "../src/lib/local-build-checkpoint";
import {
  AuthoringPlanError,
  authoringPlanSchema,
  compileAuthoringPlan,
  type AuthoringPlan,
} from "../src/lib/authoring-plan";
import lanternWorldPlan from "./fixtures/interactive-lantern-world-plan.json";

const trace = {
  expected: "won" as const,
  segments: [{ frames: 30, held: [] }],
};

const verification = {
  version: 1 as const,
  cases: [
    {
      id: "finish",
      segments: [{ frames: 30, held: ["right" as const] }],
      checks: [
        { type: "input-response" as const },
        { type: "outcome" as const, outcome: "won" as const },
        { type: "restart" as const },
      ],
    },
  ],
};

function readyProject(): Project {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: "orb",
        label: "Orb",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#6ead60",
        geometry: { kind: "crystal", detail: "refined" },
        stage: "ready",
      },
    ],
  });
}

function basePlan(): AuthoringPlan {
  return {
    type: "authoring_plan",
    version: 1,
    intent: "object",
    requirements: [
      { id: "ready", kind: "ready-entities", targets: ["orb"] },
      { id: "visual", kind: "visual", summary: "A clear silhouette" },
    ],
    steps: [
      {
        id: "shape-step",
        summary: "Refine the shape",
        targets: ["orb"],
        dependsOn: [],
        requirements: ["ready", "visual"],
      },
    ],
  };
}

function candidateFrom(previous: Project): Project {
  return projectSchema.parse({
    ...previous,
    revision: previous.revision + 1,
    entities: previous.entities.map((entity) =>
      entity.id === "orb" ? { ...entity, position: [0.25, 0, 0] } : entity,
    ),
  });
}

describe("authoring step records", () => {
  it("uses a strict record schema and a type discriminant guard", () => {
    expect(
      authoringStepRecordSchema.parse({
        type: "authoring_step",
        version: 1,
        stepId: "shape-step",
      }),
    ).toEqual({ type: "authoring_step", version: 1, stepId: "shape-step" });
    expect(
      authoringStepRecordSchema.safeParse({
        type: "authoring_step",
        version: 1,
        stepId: "shape-step",
        extra: true,
      }).success,
    ).toBe(false);
    expect(isAuthoringStepRecord({ type: "authoring_step" })).toBe(true);
    expect(isAuthoringStepRecord({ type: "authoring_plan" })).toBe(false);
  });
});

describe("prepareAuthoringCheckpoint", () => {
  it("qualifies a ready, scoped scene change and leaves visual requirements outstanding", () => {
    const previous = readyProject();
    const project = candidateFrom(previous);

    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toEqual({
      project,
      completedStepIds: ["shape-step"],
      remainingRequirementIds: ["visual"],
    });
  });

  it("requires dependency closure for the new step and prior completed steps", () => {
    const previous = readyProject();
    const project = candidateFrom(previous);
    const plan: AuthoringPlan = {
      ...basePlan(),
      requirements: [
        { id: "ready", kind: "ready-entities", targets: ["orb"] },
        { id: "visual", kind: "visual", summary: "A clear silhouette" },
      ],
      steps: [
        {
          id: "foundation",
          summary: "Establish the base",
          targets: ["orb"],
          dependsOn: [],
          requirements: ["ready"],
        },
        {
          id: "shape-step",
          summary: "Refine the shape",
          targets: ["orb"],
          dependsOn: ["foundation"],
          requirements: ["visual"],
        },
      ],
    };

    expect(
      prepareAuthoringCheckpoint({
        plan,
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan,
        stepId: "shape-step",
        completedStepIds: ["foundation"],
        previous,
        project,
      })?.completedStepIds,
    ).toEqual(["foundation", "shape-step"]);
    expect(
      prepareAuthoringCheckpoint({
        plan,
        stepId: "shape-step",
        completedStepIds: ["shape-step"],
        previous,
        project,
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan,
        stepId: "shape-step",
        completedStepIds: ["unknown"],
        previous,
        project,
      }),
    ).toBeUndefined();
  });

  it("rejects seed, coarse, geometry-less, and dangling-reference snapshots", () => {
    const previous = readyProject();
    const project = candidateFrom(previous);
    const notReady = (patch: Record<string, unknown>) =>
      projectSchema.parse({
        ...project,
        entities: project.entities.map((entity) =>
          entity.id === "orb" ? { ...entity, ...patch } : entity,
        ),
      });

    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: notReady({ stage: "seed" }),
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: notReady({
          geometry: { kind: "crystal", detail: "coarse" },
        }),
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: notReady({ geometry: undefined }),
      }),
    ).toBeUndefined();
    const dangling = {
      ...project,
      entities: project.entities.map((entity) =>
        entity.id === "orb" ? { ...entity, parentId: "missing-group" } : entity,
      ),
    } as unknown as Project;
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: dangling,
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: notReady({
          geometry: {
            kind: "generated",
            detail: "refined",
            job: {
              version: 1,
              parts: [{ id: "body", shape: "box", color: "#123456" }],
            },
          },
        }),
      }),
    ).toBeUndefined();
  });

  it("requires an exact project identity, increasing revision, and in-scope changes", () => {
    const previous = readyProject();
    const project = candidateFrom(previous);

    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: { ...project, id: "another-project" },
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: { ...project, revision: previous.revision },
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project: projectSchema.parse({
          ...previous,
          revision: project.revision,
          messages: [{ role: "assistant", text: "Only a message changed." }],
        }),
      }),
    ).toBeUndefined();

    const expandedPrevious = projectSchema.parse({
      ...previous,
      entities: [
        ...previous.entities,
        {
          id: "other",
          label: "Other",
          position: [3, 0, 0],
          scale: [1, 1, 1],
          color: "#6ead60",
          geometry: { kind: "rock", detail: "refined" },
          stage: "ready",
        },
      ],
    });
    const outOfScope = projectSchema.parse({
      ...expandedPrevious,
      revision: expandedPrevious.revision + 1,
      entities: expandedPrevious.entities.map((entity) =>
        entity.id === "other" ? { ...entity, position: [4, 0, 0] } : entity,
      ),
    });
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous: expandedPrevious,
        project: outOfScope,
      }),
    ).toBeUndefined();
  });

  it("supports a targeted group transform while rejecting unscoped group changes", () => {
    const previous = projectSchema.parse({
      ...readyProject(),
      groups: [
        {
          id: "cluster",
          label: "Cluster",
          position: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
      entities: readyProject().entities.map((entity) => ({
        ...entity,
        parentId: "cluster",
      })),
    });
    const project = projectSchema.parse({
      ...previous,
      revision: previous.revision + 1,
      groups: previous.groups!.map((group) => ({
        ...group,
        position: [0.5, 0, 0],
      })),
    });
    const plan: AuthoringPlan = {
      ...basePlan(),
      steps: [
        {
          id: "shape-step",
          summary: "Move the group",
          targets: ["cluster"],
          dependsOn: [],
          requirements: ["ready", "visual"],
        },
      ],
    };

    expect(
      prepareAuthoringCheckpoint({
        plan,
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project,
      })?.project.groups?.[0].position,
    ).toEqual([0.5, 0, 0]);
    expect(
      prepareAuthoringCheckpoint({
        plan: basePlan(),
        stepId: "shape-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toBeUndefined();
  });

  it("requires a declared proof for gameplay requirements and any game checkpoint", () => {
    const previous = projectSchema.parse({
      ...readyProject(),
      game: { variables: [], rules: [] },
    });
    const project = candidateFrom(previous);
    const gameplayPlan: AuthoringPlan = {
      type: "authoring_plan",
      version: 1,
      intent: "game",
      requirements: [
        {
          id: "playable",
          kind: "gameplay",
          summary: "Reach the goal",
          playtest: trace,
        },
      ],
      steps: [
        {
          id: "game-step",
          summary: "Tune the game",
          targets: ["orb"],
          dependsOn: [],
          requirements: ["playable"],
        },
      ],
    };
    const noTracePlan: AuthoringPlan = {
      ...gameplayPlan,
      requirements: [
        { id: "playable", kind: "gameplay", summary: "Reach the goal" },
      ],
    };

    expect(
      prepareAuthoringCheckpoint({
        plan: noTracePlan,
        stepId: "game-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toBeUndefined();
    expect(
      prepareAuthoringCheckpoint({
        plan: gameplayPlan,
        stepId: "game-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toMatchObject({
      project,
      playtest: trace,
      remainingRequirementIds: [],
    });

    const verificationPlan: AuthoringPlan = {
      ...gameplayPlan,
      requirements: [
        {
          id: "playable",
          kind: "gameplay",
          summary: "Reach the goal",
          verification,
        },
      ],
    };
    expect(
      prepareAuthoringCheckpoint({
        plan: verificationPlan,
        stepId: "game-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toMatchObject({
      project,
      verification,
      remainingRequirementIds: [],
    });

    const noPlanTrace: AuthoringPlan = {
      ...gameplayPlan,
      requirements: [
        { id: "visual", kind: "visual", summary: "A clear silhouette" },
      ],
      steps: [
        {
          id: "game-step",
          summary: "Tune the existing game scene",
          targets: ["orb"],
          dependsOn: [],
          requirements: ["visual"],
        },
      ],
    };
    expect(
      prepareAuthoringCheckpoint({
        plan: noPlanTrace,
        stepId: "game-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toBeUndefined();

    const gameOnlyPlan: AuthoringPlan = {
      ...gameplayPlan,
      requirements: [
        { id: "visual", kind: "visual", summary: "A clear silhouette" },
        {
          id: "playable",
          kind: "gameplay",
          summary: "Reach the goal",
          verification,
        },
      ],
      steps: [
        {
          id: "game-step",
          summary: "Tune the game scene",
          targets: ["orb"],
          dependsOn: [],
          requirements: ["visual"],
        },
        {
          id: "future-playtest",
          summary: "Validate the game",
          targets: [],
          dependsOn: ["game-step"],
          requirements: ["playable"],
        },
      ],
    };
    expect(
      prepareAuthoringCheckpoint({
        plan: gameOnlyPlan,
        stepId: "game-step",
        completedStepIds: [],
        previous,
        project,
      }),
    ).toMatchObject({
      verification,
      remainingRequirementIds: ["visual", "playable"],
    });
  });
});

describe("authoring plan gameplay proofs", () => {
  function lanternVerification(plan: AuthoringPlan) {
    const toggle = plan.requirements.find(({ id }) => id === "light-toggle");
    if (toggle?.kind !== "gameplay" || !toggle.verification)
      throw new Error("Missing lantern verification");
    return toggle.verification;
  }

  const gamePlan = (
    requirements: AuthoringPlan["requirements"],
  ): AuthoringPlan => ({
    type: "authoring_plan",
    version: 1,
    intent: "game",
    requirements,
    steps: [
      {
        id: "game-step",
        summary: "Build the game",
        targets: [],
        dependsOn: [],
        requirements: requirements.map(({ id }) => id),
      },
    ],
  });

  it("accepts one full verification suite and keeps legacy playtests valid", () => {
    const fullSuite = gamePlan([
      {
        id: "playable",
        kind: "gameplay",
        summary: "Reach the goal",
        verification,
      },
    ]);
    expect(compileAuthoringPlan(fullSuite, []).requirements).toEqual(
      fullSuite.requirements,
    );

    const legacy = gamePlan([
      {
        id: "playable",
        kind: "gameplay",
        summary: "Reach the goal",
        playtest: trace,
      },
    ]);
    expect(compileAuthoringPlan(legacy, []).requirements).toEqual(
      legacy.requirements,
    );
  });

  it("keeps a world's interaction proof in the saved and reconciled contract", () => {
    const expected = authoringPlanSchema.parse(lanternWorldPlan);
    lanternVerification(expected).cases[0].checks.push({
      type: "input-response",
    });
    const plan = compileAuthoringPlan(lanternWorldPlan, []);
    expect(plan).toEqual(expected);
    expect(compileAuthoringPlan(plan, [])).toEqual(plan);
    const project = readyProject();
    const progress = evaluateAuthoringContract(plan, project);
    expect(progress.results).toContainEqual({
      requirementId: "light-toggle",
      status: "unverified",
    });
    const resume = localBuildResumeSchema.parse({
      version: 1,
      runId: "ea92b5de-1d7b-4c37-8fd5-99ae63b98789",
      sequence: 6,
      prompt: "Finish the lantern switch",
      plan,
      completedStepIds: ["sculpt"],
      remainingRequirementIds: ["light-toggle"],
    });
    const proposal: AuthoringPlan = {
      ...basePlan(),
      requirements: [
        { id: "visual", kind: "visual", summary: "A clear silhouette" },
      ],
      steps: [
        {
          id: "detail",
          summary: "Refine the silhouette",
          targets: ["prince"],
          dependsOn: [],
          requirements: ["visual"],
        },
      ],
    };
    const followup = reconcileAuthoringPlan({
      prior: resume.plan,
      proposed: proposal,
      scope: { kind: "project" },
      existingEntityIds: ["prince"],
    });
    expect(followup?.intent).toBe("world");
    expect(followup?.requirements).toContainEqual(
      plan.requirements.find(({ id }) => id === "light-toggle"),
    );
  });

  it("requires a real response to the captured clicks without a win or loss", async () => {
    const plan = compileAuthoringPlan(lanternWorldPlan, []);
    const suite = lanternVerification(plan);
    const previous = readyProject();
    const click = { type: "click", entityId: "prince" };
    const when = (value: number) => [
      {
        operand: { type: "variable", name: "lampOn" },
        comparison: "eq",
        value,
      },
    ];
    const setLamp = (value: number) => [
      { type: "set_variable", name: "lampOn", value },
    ];
    const rules = [
      {
        id: "begin-off",
        trigger: click,
        conditions: when(1),
        actions: setLamp(2),
      },
      {
        id: "switch-on",
        trigger: click,
        conditions: when(0),
        actions: setLamp(1),
      },
      {
        id: "finish-off",
        trigger: click,
        conditions: when(2),
        actions: setLamp(0),
      },
    ];
    const project = projectSchema.parse({
      ...previous,
      entities: [{ ...previous.entities[0], id: "prince" }],
      game: { variables: [{ name: "lampOn", initial: 0 }], rules },
    });
    expect(
      missingGameVerificationCoverage(
        project.game!,
        suite,
        "Tap to toggle the lantern",
      ),
    ).toEqual([]);
    expect(
      (await runGameVerification(project, suite, AbortSignal.timeout(3000)))
        .status,
    ).toBe("passed");
    const autonomous = projectSchema.parse({
      ...project,
      game: {
        variables: project.game!.variables,
        rules: [
          {
            id: "cosmetic-click",
            trigger: click,
            actions: [{ type: "add_variable", name: "lampOn", amount: 0 }],
          },
          { id: "auto-on", trigger: { type: "start" }, actions: setLamp(1) },
          {
            id: "auto-off",
            trigger: { type: "timer", seconds: 4 / 60 },
            actions: setLamp(0),
          },
        ],
      },
    });
    const result = await runGameVerification(
      autonomous,
      suite,
      AbortSignal.timeout(3000),
    );
    expect(result.status).toBe("failed");
    expect(result.cases[0].checks).toEqual([
      { type: "variable", status: "passed" },
      { type: "outcome", status: "passed" },
      { type: "input-response", status: "failed" },
    ]);
  });

  it("keeps a full world verification suite within its check budget", () => {
    const plan = authoringPlanSchema.parse(lanternWorldPlan);
    const suite = lanternVerification(plan);
    for (const test of suite.cases)
      while (test.checks.length < 8) test.checks.push({ type: "restart" });
    expect(compileAuthoringPlan(plan, [])).toEqual(plan);
  });

  it("rejects a second verification proof on a world", () => {
    const plan = authoringPlanSchema.parse(lanternWorldPlan);
    const toggle = plan.requirements.find(({ id }) => id === "light-toggle")!;
    const second = { ...toggle, id: "second-proof" };
    plan.requirements.push(second);
    plan.steps.find(({ id }) => id === "switch")!.requirements.push(second.id);
    expect(() => compileAuthoringPlan(plan, [])).toThrow(AuthoringPlanError);
  });

  it("rejects multiple offered proofs, both proof forms, and object proofs", () => {
    expect(() =>
      compileAuthoringPlan(
        gamePlan([
          {
            id: "playable",
            kind: "gameplay",
            summary: "Reach the goal",
            playtest: trace,
            verification,
          },
        ]),
        [],
      ),
    ).toThrow(AuthoringPlanError);

    expect(() =>
      compileAuthoringPlan(
        gamePlan([
          {
            id: "controls",
            kind: "gameplay",
            summary: "Respond to controls",
            playtest: trace,
          },
          {
            id: "finish",
            kind: "gameplay",
            summary: "Reach the goal",
            verification,
          },
        ]),
        [],
      ),
    ).toThrow(AuthoringPlanError);

    expect(() =>
      compileAuthoringPlan(
        {
          ...gamePlan([
            {
              id: "playable",
              kind: "gameplay",
              summary: "Reach the goal",
              verification,
            },
          ]),
          intent: "object",
        },
        [],
      ),
    ).toThrow(AuthoringPlanError);
  });
});

describe("unfinishedAuthoringRequirements", () => {
  const plan: AuthoringPlan = {
    ...basePlan(),
    requirements: [
      { id: "ready", kind: "ready-entities", targets: ["orb", "missing"] },
      { id: "visual", kind: "visual", summary: "A clear silhouette" },
      { id: "playable", kind: "gameplay", summary: "Reach the goal" },
    ],
    steps: [
      {
        id: "shape-step",
        summary: "Refine the shape",
        targets: ["orb"],
        dependsOn: [],
        requirements: ["ready", "visual", "playable"],
      },
    ],
  };

  it("returns mandatory structural, visual and gameplay requirements that still need proof", () => {
    const ready = projectSchema.parse({
      ...readyProject(),
      game: { spawn: [0, 0.42, 0], variables: [], rules: [] },
    });
    const gameplay = {
      projectId: ready.id,
      revision: ready.revision,
      requirementId: "playable",
    };
    expect(unfinishedAuthoringRequirements(plan, ready, gameplay)).toEqual(
      plan.requirements.slice(0, 2),
    );
    expect(unfinishedAuthoringRequirements(plan, ready)).toEqual(
      plan.requirements,
    );
    expect(
      unfinishedAuthoringRequirements(
        plan,
        { ...ready, revision: ready.revision + 1 },
        gameplay,
      ),
    ).toEqual(plan.requirements);
    expect(
      unfinishedAuthoringRequirements(
        plan,
        { ...ready, id: "copied-world" },
        gameplay,
      ),
    ).toEqual(plan.requirements);
  });

  it("requires generated geometry to be refined and baked", () => {
    const generated = projectSchema.parse({
      ...readyProject(),
      entities: [
        {
          ...readyProject().entities[0],
          geometry: {
            kind: "generated",
            detail: "refined",
            job: {
              version: 1,
              parts: [{ id: "body", shape: "box", color: "#123456" }],
            },
          },
        },
      ],
    });
    const generatedPlan: AuthoringPlan = {
      ...plan,
      requirements: [{ id: "ready", kind: "ready-entities", targets: ["orb"] }],
      steps: [
        {
          id: "shape-step",
          summary: "Bake the shape",
          targets: ["orb"],
          dependsOn: [],
          requirements: ["ready"],
        },
      ],
    };
    expect(unfinishedAuthoringRequirements(generatedPlan, generated)).toEqual(
      generatedPlan.requirements,
    );

    const baked = projectSchema.parse({
      ...generated,
      entities: generated.entities.map((entity) => ({
        ...entity,
        geometry: {
          ...entity.geometry!,
          model: {
            version: 1,
            sha256: "a".repeat(64),
            bytes: 32,
            source: "local-blender",
            blenderVersion: "4.0.2",
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            createdAt: "2026-09-08T00:00:00.000Z",
          },
        },
      })),
    });
    expect(unfinishedAuthoringRequirements(generatedPlan, baked)).toEqual([]);
  });
});

describe("saved authoring contract", () => {
  const contract = compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "object",
      design: { purpose: "A two-metre green platform", parts: ["Platform"] },
      requirements: [
        {
          id: "count",
          kind: "ready-entity-count",
          targets: ["orb", "spare"],
          count: 1,
        },
        {
          id: "width",
          kind: "entity-dimensions",
          target: "orb",
          axis: "x",
          min: 1.99,
          max: 2.01,
        },
        {
          id: "finish",
          kind: "entity-material",
          target: "orb",
          color: "#6EAD60",
          role: "primary",
        },
        {
          id: "render",
          kind: "visual",
          summary: "A crisp silhouette",
          optional: true,
        },
      ],
      steps: [
        {
          id: "shape",
          summary: "Build the platform",
          targets: ["orb", "spare"],
          dependsOn: [],
          requirements: ["count", "width", "finish", "render"],
        },
      ],
    },
    [],
  );

  function platform(): Project {
    const project = readyProject();
    return projectSchema.parse({
      ...project,
      groups: [
        { id: "frame", label: "Frame", position: [0, 0, 0], scale: [2, 1, 1] },
      ],
      entities: [
        {
          ...project.entities[0],
          materialRole: "primary",
          parentId: "frame",
          geometry: { kind: "platform", detail: "refined" },
        },
      ],
    });
  }

  it("round-trips in existing project, copy and player link formats with optional polish recorded", () => {
    const project = platform();
    expect(project.authoring).toBeUndefined();
    const progress = evaluateAuthoringContract(contract, project);
    expect(progress).toMatchObject({
      projectId: project.id,
      revision: project.revision,
      status: "verified",
      results: [
        { requirementId: "count", status: "verified", observed: { count: 1 } },
        { requirementId: "width", status: "verified", observed: { meters: 2 } },
        {
          requirementId: "finish",
          status: "verified",
          observed: { color: "#6ead60", role: "primary" },
        },
        { requirementId: "render", status: "unverified" },
      ],
    });
    const saved = { ...project, authoring: { plan: contract, progress } };
    expect(projectSchema.parse(JSON.parse(JSON.stringify(saved)))).toEqual(
      saved,
    );
    expect(decodeWorld(encodeWorld(saved)).authoring).toEqual(saved.authoring);
    expect(
      projectSchema.parse({ ...saved, id: "another-world" }).authoring,
    ).toEqual({ plan: contract });
  });

  it("clears stale evidence on a scoped edit and verifies the unaffected requirements again", () => {
    const project = platform();
    const next = applyOperation(
      {
        ...project,
        authoring: {
          plan: contract,
          progress: evaluateAuthoringContract(contract, project),
        },
      },
      {
        version: 1,
        projectId: project.id,
        runId: "run",
        sequence: 1,
        operationId: "edit-1",
        baseRevision: project.revision,
        command: {
          type: "set_material",
          id: "orb",
          color: "#d94626",
          materialRole: "primary",
        },
      },
      { runId: "run", sequence: 0, seen: new Set() },
    ).project;
    expect(next.authoring).toEqual({ plan: contract });
    expect(evaluateAuthoringContract(contract, next)).toMatchObject({
      status: "partial",
      results: [
        { requirementId: "count", status: "verified" },
        { requirementId: "width", status: "verified" },
        {
          requirementId: "finish",
          status: "unmet",
          observed: { color: "#d94626" },
        },
        { requirementId: "render", status: "unverified" },
      ],
    });
  });

  it("rejects impossible measures and claimed proof in a model plan", () => {
    for (const requirement of [
      { id: "count", kind: "ready-entity-count", targets: ["orb"], count: 2 },
      {
        id: "width",
        kind: "entity-dimensions",
        target: "orb",
        axis: "x",
        min: 3,
        max: 2,
      },
      { id: "finish", kind: "entity-material", target: "orb" },
      {
        id: "render",
        kind: "visual",
        summary: "A crisp silhouette",
        status: "verified",
      },
    ])
      expect(() =>
        compileAuthoringPlan(
          {
            ...contract,
            requirements: contract.requirements.map((entry) =>
              entry.id === requirement.id ? requirement : entry,
            ),
          },
          [],
        ),
      ).toThrow(AuthoringPlanError);
  });
});
