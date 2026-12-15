import { describe, expect, it } from "vitest";
import {
  generationFailureCopy,
  generationFeedbackForFailure,
  generationFeedbackInstruction,
  generationFeedbackSchema,
} from "../src/lib/generation-feedback";
import {
  ChatGPTGenerationError,
  generationDiagnostic,
} from "../src/lib/generation-diagnostics";

const diagnosticRecord = {
  error: "provider secret and raw node id must never be forwarded",
  code: "INVALID_SCENE_UPDATE",
  diagnostic: {
    operation: 2,
    finishReason: "stop",
    issues: [
      {
        code: "invalid_type",
        path: ["geometry", "job", "recipe", "nodes", 2],
        reason: "unreachable_recipe_node",
      },
    ],
    raw: "must be ignored",
  },
};

describe("generation retry feedback", () => {
  it("names an undefined layout tile without needing its raw value", () => {
    const details = {
      commandType: "build_grid_layout" as const,
      issues: [
        {
          code: "custom" as const,
          path: ["rows", 2, 1],
          reason: "grid-undefined-tile",
        },
      ],
    };
    expect(
      generationFailureCopy("parser-failure", undefined, details),
    ).toContain("tile with no definition");
  });

  it("never blames a free user's own provider", () => {
    expect(generationFailureCopy("provider-error")).toMatch(
      /^Your AI provider could not complete this request\./,
    );
    const free = generationFailureCopy("provider-error", undefined, undefined, {
      freeAccess: true,
    });
    expect(free).not.toMatch(/your (?:ai )?provider/i);
    expect(free).toMatch(/Your last working scene is safe\.$/);
  });

  it("explains an unrequested movement change in plain words", () => {
    const movement = {
      protocolSubreason: "edit-scope-rejected",
      commandType: "set_behavior",
      issues: [],
    } as const;
    expect(
      generationFailureCopy("parser-failure", undefined, movement, {
        behaviorNotRequested: "geometry",
      }),
    ).toBe(
      "This edit didn’t ask to change how the object moves, so I left its movement as it was. Nothing was changed.",
    );
    expect(
      generationFailureCopy("parser-failure", undefined, movement, {
        behaviorNotRequested: "material",
      }),
    ).toBe(
      "This edit was limited to the object’s look, so I didn’t change how it moves. Nothing was changed.",
    );
    // A request that asked for movement only saw the model move the wrong
    // object; it must not hear that it never asked.
    expect(generationFailureCopy("parser-failure", undefined, movement)).toBe(
      "The model tried to change something outside this edit. Your last working scene is safe.",
    );
    expect(
      generationFailureCopy("parser-failure", undefined, {
        protocolSubreason: "edit-scope-rejected",
        commandType: "set_material",
        issues: [],
      }),
    ).toContain("outside this edit");
  });

  it("extracts only bounded diagnostic fields and builds a safe correction instruction", () => {
    const feedback = generationFeedbackForFailure(
      "project-a",
      diagnosticRecord,
    );
    expect(feedback).toEqual({
      version: 1,
      projectId: "project-a",
      code: "INVALID_SCENE_UPDATE",
      finishReason: "stop",
      issues: [
        {
          code: "invalid_type",
          path: ["geometry", "job", "recipe", "nodes", 2],
          reason: "unreachable_recipe_node",
        },
      ],
    });
    const instruction = generationFeedbackInstruction(feedback);
    expect(instruction).toContain("INVALID_SCENE_UPDATE");
    expect(instruction).toContain("unreachable_recipe_node");
    expect(instruction).not.toContain("provider secret");
    expect(instruction).not.toContain("must be ignored");
  });

  it("drops malformed or unallowlisted feedback instead of forwarding it", () => {
    expect(
      generationFeedbackForFailure("project-a", {
        code: "INVALID_SCENE_UPDATE",
        diagnostic: {
          finishReason: "stop",
          issues: [{ code: "arbitrary", path: ["secret-node"] }],
        },
      }),
    ).toBeUndefined();
    expect(
      generationFeedbackSchema.safeParse({
        version: 1,
        projectId: "project-a",
        code: "INVALID_SCENE_UPDATE",
        finishReason: "stop",
        issues: [],
        rawProviderBody: "secret",
      }).success,
    ).toBe(false);
  });

  it.each([
    "catalog-tool-turn-invalid",
    "catalog-tool-budget-unavailable",
    "model-geometry-rejected",
  ])("retains the allowlisted %s reason", (protocolSubreason) => {
    const feedback = generationFeedbackForFailure("project-a", {
      ...diagnosticRecord,
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic: { issues: [], protocolSubreason },
    });
    expect(feedback?.protocolSubreason).toBe(protocolSubreason);
    const instruction = generationFeedbackInstruction(feedback);
    expect(instruction).toContain(protocolSubreason);
    expect(instruction).not.toContain("authoring record");
  });

  it("explains and corrects a response that ended with only progress notes", () => {
    const diagnostic = { issues: [], protocolSubreason: "notes-only" as const };
    expect(
      generationFailureCopy("clean-eof-without-commit", undefined, diagnostic),
    ).toContain("stopped before changing the scene");
    const feedback = generationFeedbackForFailure("project-a", {
      error: "Generation ended before committing this turn.",
      code: "INVALID_SCENE_PROTOCOL",
      diagnostic,
    });
    expect(generationFeedbackInstruction(feedback)).toContain(
      "Start with the first scene command, skip optional progress notes",
    );
  });

  it.each([
    {
      failure: "clean-eof-without-commit",
      protocolSubreason: "plan-only",
      copy: "stopped after planning the edit",
      guidance: "Start with the first scene command",
    },
    {
      failure: "clean-eof-without-commit",
      protocolSubreason: "plan-only-budget-unavailable",
      copy: "this attempt had no continuation available",
      guidance: "Start with the first scene command",
    },
    {
      failure: "parser-failure",
      protocolSubreason: "invalid-authoring-plan",
      copy: "sent a plan that could not be used",
      guidance: "one valid authoring_plan followed by scene commands",
    },
    {
      failure: "parser-failure",
      protocolSubreason: "invalid-authoring-step",
      copy: "reported a build checkpoint before changing the scene",
      guidance: "before its authoring_step checkpoint",
    },
  ] as const)(
    "keeps safe retry guidance for $protocolSubreason",
    ({ failure, protocolSubreason, copy, guidance }) => {
      const diagnostic = {
        issues: [],
        protocolSubreason,
        plan: "private build plan",
      };
      expect(generationFailureCopy(failure, undefined, diagnostic)).toContain(
        copy,
      );
      const feedback = generationFeedbackForFailure("project-a", {
        error: "private upstream error",
        code: "INVALID_SCENE_PROTOCOL",
        diagnostic,
      });
      const instruction = generationFeedbackInstruction(feedback);
      expect(instruction).toContain(guidance);
      expect(instruction).not.toContain("private build plan");
    },
  );

  it("ignores an unknown protocol reason while preserving the other feedback", () => {
    const protocolSubreason = "private provider output";
    const feedback = generationFeedbackForFailure("project-a", {
      ...diagnosticRecord,
      diagnostic: { ...diagnosticRecord.diagnostic, protocolSubreason },
    });
    expect(feedback).toEqual(
      generationFeedbackForFailure("project-a", diagnosticRecord),
    );
    expect(
      generationFeedbackSchema.safeParse({ ...feedback, protocolSubreason })
        .success,
    ).toBe(false);
  });

  it("does not create feedback for unrelated projects", () => {
    const feedback = generationFeedbackForFailure(
      "project-b",
      diagnosticRecord,
    );
    expect(feedback?.projectId).toBe("project-b");
    expect(generationFeedbackInstruction(undefined)).toBe("");
  });

  it("uses safe starting-cell ordering guidance on an explicit retry", () => {
    const feedback = generationFeedbackForFailure("project-a", {
      ...diagnosticRecord,
      diagnostic: {
        issues: [],
        operation: 1,
        commandType: "set_grid_spawn",
        application: {
          reason: "grid-spawn-controller-required",
          layoutName: "private",
        },
      },
    });
    expect(feedback?.applicationReason).toBe("grid-spawn-controller-required");
    expect(generationFeedbackInstruction(feedback)).toContain(
      "before set_grid_spawn",
    );
    expect(JSON.stringify(feedback)).not.toContain("private");
  });

  it("retains safe callback and transport metadata without scene correction", () => {
    const callbackFailure = generationDiagnostic(
      new ChatGPTGenerationError("stream", "callback-validation", {
        rpcCode: 400,
        sceneDiagnostic: {
          code: "INVALID_SCENE_UPDATE",
          diagnostic: { operation: 3, issues: [] },
        },
      }),
      3,
    );
    const feedback = generationFeedbackForFailure("project-a", {
      error: "safe public error",
      ...callbackFailure!,
    });
    expect(feedback).toEqual({
      version: 1,
      projectId: "project-a",
      code: "INVALID_SCENE_UPDATE",
      finishReason: null,
      issues: [],
      stage: "stream",
      reason: "callback-validation",
      rpcCode: 400,
    });
    const providerFailure = generationDiagnostic(
      new ChatGPTGenerationError("turn-start", "rpc-rejection", {
        rpcCode: 401,
      }),
    );
    const providerFeedback = generationFeedbackForFailure("project-a", {
      error: "access_token=provider-secret",
      ...providerFailure!,
    });
    expect(providerFeedback).toEqual({
      version: 1,
      projectId: "project-a",
      code: "CHATGPT_GENERATION_ERROR",
      finishReason: null,
      issues: [],
      stage: "turn-start",
      reason: "rpc-rejection",
      rpcCode: 401,
    });
    expect(generationFeedbackInstruction(providerFeedback)).toBe("");
    expect(JSON.stringify(providerFeedback)).not.toContain("provider-secret");
  });
});

it("explains a bounded generated asset rejection without exposing raw geometry", () => {
  expect(
    generationFailureCopy("parser-failure", undefined, {
      protocolSubreason: "generated-asset-size-budget",
      issues: [],
    }),
  ).toContain("separate editable parts");
});
