import { describe, expect, it } from "vitest";
import { GAME_PROGRAM_LIMITS } from "../src/lib/game-program";
import { LEVEL_PHYSICS } from "../src/lib/level-connectivity";
import { blankProject } from "../src/lib/protocol";
import {
  authoringPromptSections,
  systemPromptForCapabilities,
} from "../src/lib/server/generation";
import { createChatGPTSceneStream } from "../src/lib/server/chatgpt-scene-stream";

const formats = [
  "ndjson",
  "json-object",
  "json-schema",
  "json-schema-strict",
] as const;

const coreGuidance = [
  "Use recentConversation only as context",
  "recognizable silhouette",
  "defining silhouette and relative scale",
  "requested attached forms visibly connected and unobscured before surface decoration",
  "preserve requested colors on defining features",
  "When a catalog asset cannot express a requested defining feature",
  "keeping suitable catalog pieces",
  "Do not mandate a fixed style, prop arrangement, or template catalogue",
  "Explicit new-only policy prohibits catalog reuse for that scope",
  "reachable objective",
  "For individually created entities, reserve only NEW entities FIRST",
  "Finish referenced entities to ready before set_game",
  "Use build_grid_layout for repetitive floors, walls and cell-based levels",
  "with zero-based indexes",
  "Built-in procedural kinds may carry custom parts in the same object",
  "its profile points are [radius,height] revolved about part-local Y",
  "solid (bounded wall collision)",
  "Match distinctive object forms, not just their color",
  "Each command must match the provided command schema",
];

describe("creative and playable authoring prompt", () => {
  it("assembles named sections in their priority order", () => {
    expect(Object.keys(authoringPromptSections)).toEqual([
      "currentUserIntentAndPreservation",
      "artisticIntent",
      "artDirection",
      "playableExperience",
      "builtInPlatformClearance",
      "stagedAuthoring",
      "supportedCapabilitiesAndOutput",
      "completionBudget",
      "catalogMotion",
      "planetController",
      "gridController",
      "connectedLevels",
      "gridLayout",
      "characterMotion",
      "gameModules",
      "rigidBodyPhysics",
      "objectContacts",
      "countdowns",
      "traversalChecks",
      "gamePlaytest",
      "attachments",
      "copies",
      "transformAnimation",
    ]);

    const prompt = systemPromptForCapabilities();
    const positions = Object.values(authoringPromptSections).map((section) =>
      prompt.indexOf(section),
    );
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("asks for portable player instructions and keeps them current through edits", () => {
    const prompt = systemPromptForCapabilities();
    expect(prompt).toContain("Write a short game.instructions");
    expect(prompt).toContain(
      `at most ${GAME_PROGRAM_LIMITS.maxInstructionsLength} characters`,
    );
    expect(prompt).toContain(
      "including the goal and any required order or action",
    );
    expect(prompt).toContain(
      "Keep these instructions current when mechanics change",
    );
  });

  it("explains stair clearance without changing the requested controller mode", () => {
    const prompt = systemPromptForCapabilities();
    expect(prompt).toContain("elevation change divided by N+1");
    expect(prompt).toContain("clear edge-to-edge span divided by N");
    expect(prompt).toContain(
      `each riser must be at most ${LEVEL_PHYSICS.walkStepUpMax} m and each tread at least ${LEVEL_PHYSICS.walkStepMinTread} m`,
    );
    expect(prompt).toContain(
      `${LEVEL_PHYSICS.jumpStepUpMax} m per riser and ${LEVEL_PHYSICS.jumpStepMinTread} m per tread`,
    );
    expect(prompt).toContain("split the climb with an intermediate landing");
    expect(prompt).toContain("Preserve the requested movement mode");
  });

  it("preserves identity for edits while allowing requested removal", () => {
    const prompt = systemPromptForCapabilities();
    expect(prompt).toContain(
      "never reserve them again or remove/recreate them as an editing shortcut",
    );
    expect(prompt).toContain(
      "When an edit changes an existing object's identity, use set_label on its existing ID",
    );
    expect(prompt).toContain(
      "for material- or shape-only edits, preserve its current label",
    );
    expect(prompt).toContain(
      "Remove only objects the current request asks to remove, respecting game and group references",
    );
  });

  it("coordinates moving-platform starts and visible collectible scoring", () => {
    const prompt = systemPromptForCapabilities();
    expect(prompt).toContain(
      "align its entity position with the first world-space point in its move_path",
    );
    expect(prompt).toContain(
      "update the entity position and first path point together",
    );
    expect(prompt).toContain(
      "pair each collect rule's objective-variable increment with a positive add_score action",
    );
    expect(prompt).toContain(
      "An explicit user request for no scoring takes precedence",
    );
  });

  it("makes requested portal goals explicit without closing exploratory worlds", () => {
    const prompt = systemPromptForCapabilities();
    expect(prompt).toContain(
      "When reaching or entering a portal is a requested completion objective",
    );
    expect(prompt).toContain('ready portal entity behavior.type "portal"');
    expect(prompt).toContain("collision-triggered set_game rule");
    expect(prompt).toContain("requested collection-progress target");
    expect(prompt).toContain("otherwise the portal collision itself may win");
    expect(prompt).toContain("reachable from the actual spawn");
    expect(prompt).toContain(
      "An arch shape or portal label alone is decorative",
    );
    expect(prompt).toContain(
      "Preserve exploratory/open-ended requests and explicit no-win constraints",
    );
  });

  it("allows horizontal worlds while preserving explicit bounded game spaces", () => {
    const prompt = systemPromptForCapabilities();
    expect(prompt).toContain(
      "default ground extends in every horizontal direction",
    );
    expect(prompt).toContain(
      "Create a bounded island, walls, cliffs, or other barriers only when the user or game concept explicitly calls for them",
    );
    expect(prompt).toContain("Islands and cliffs remain visual geometry.");
    expect(prompt).toContain(
      'For explicitly requested physical walls, give each ready bounded wall entity behavior.type "solid"',
    );
    expect(prompt).toContain(
      "collision uses a conservative world-space AABB derived from committed geometry bounds",
    );
    expect(prompt).toContain(
      "Entity and group position components may use finite parent-local coordinates from -1,000,000 to 1,000,000 meters",
    );
    expect(prompt).toContain("Use at most 70 objects");
    expect(prompt).toContain(
      "local custom-part positions, scales, and rotations",
    );
    expect(prompt).not.toContain("island has radius 8");
    expect(prompt).not.toContain("Keep all objects on the island");
  });

  it.each(
    formats.flatMap((outputFormat) =>
      [false, true].flatMap((localModeling) =>
        [false, true].map(
          (browserModeling) =>
            [outputFormat, localModeling, browserModeling] as const,
        ),
      ),
    ),
  )(
    "retains creative, gameplay, preservation and policy guidance for %s local=%s browser=%s",
    (outputFormat, localModeling, browserModeling) => {
      const prompt = systemPromptForCapabilities(
        localModeling,
        browserModeling,
        outputFormat,
      );
      for (const guidance of coreGuidance) expect(prompt).toContain(guidance);
      expect(prompt).toContain(
        'keep the entity behavior.type as "bounce" and use a game-program move_path action on that same entity',
      );
      expect(prompt).toContain("JUMP_SPEED 6 and gravity 15 (ideal rise 1.2");
      expect(prompt).toContain(
        'geometry.kind is "platform", gameplay uses a top surface at entity.position.y + 0.52 * entity.scale.y',
      );
      expect(prompt).toContain(
        "at least 0.2 meters below the ideal ground-jump apex",
      );
      expect(prompt).toContain("landing-center limit at 1.42 meters");
      expect(prompt).toContain("entity.position.y must be at most 0.48 meters");
      expect(prompt).toContain("Aim for at most 16 custom parts per object");
      expect(prompt).toContain(
        "custom-parts geometry schema hard limit is 32 parts per object",
      );
      if (localModeling) expect(prompt).toContain("typed local Blender job");
      if (browserModeling) expect(prompt).toContain("browser-manifold recipe");
    },
  );

  it("passes the shared authoring contract to hosted ChatGPT", async () => {
    let instructions = "";
    const stream = createChatGPTSceneStream(
      {
        prompt: "Build a small playable garden",
        project: blankProject(),
        model: "gpt-6-luna",
        effort: "low",
        browserModeling: true,
      },
      {
        generate: async (input) => {
          instructions = input.instructions;
          input.onText('{"type":"commit_revision","message":"Ready"}\n');
        },
      },
    );

    await new Response(stream).text();
    expect(instructions).toContain("ARTISTIC INTENT");
    expect(instructions).toContain("PLAYABLE EXPERIENCE");
    expect(instructions).toContain("browser-manifold recipe");
    expect(instructions).toContain(
      "Each command must match the provided command schema",
    );
  });

  it("omits specialized game-engine sections when gameplay guidance is disabled", () => {
    const visualPrompt = systemPromptForCapabilities(
      false,
      true,
      "json-object",
      false,
      true,
      true,
      false,
    );
    expect(visualPrompt).toContain("ARTISTIC INTENT");
    expect(visualPrompt).toContain("TRANSFORM ANIMATION");
    expect(visualPrompt).not.toContain("GRID MOVEMENT:");
    expect(visualPrompt).not.toContain("RIGID-BODY PHYSICS:");
    expect(visualPrompt).not.toContain("GAME VERIFICATION:");
  });
});
