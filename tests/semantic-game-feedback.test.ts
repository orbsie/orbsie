import { describe, expect, it, vi } from "vitest";
import {
  applyArtDirectionPatch,
  artDirectionPatchSchema,
} from "../src/lib/art-direction";
import { decodeWorld, encodeWorld } from "../src/lib/export";
import {
  createGameProgramFeedbackSource,
  gameplayFeedbackPatchSchema,
  gameplayFeedbackSchema,
  semanticGameplayFeedback,
  type GameplayFeedbackSettings,
} from "../src/lib/game-feedback";
import {
  gameProgramSchema,
  type GameProgramAction,
} from "../src/lib/game-program";
import { GameSession } from "../src/lib/game-session";
import { blankProject } from "../src/lib/protocol";

const settings = {
  gateOpen: {
    binding: { kind: "hidden", entityId: "entry-gate" },
    tone: "chime",
  },
  damage: {
    binding: { kind: "health", moduleId: "vitality" },
    color: "#e37c63",
  },
  pursuit: { binding: { kind: "steering", entityId: "sentry" }, tone: "pulse" },
} satisfies GameplayFeedbackSettings;

const chase = {
  type: "steer_entity",
  entityId: "sentry",
  mode: "follow",
  target: { type: "player" },
  speed: 3,
  radius: 0.3,
  range: 18,
  stopDistance: 0.2,
} satisfies GameProgramAction;

const open = {
  type: "set_visibility",
  entityId: "entry-gate",
  visible: false,
} satisfies GameProgramAction;
const damage = {
  type: "damage",
  moduleId: "vitality",
  amount: 1,
} satisfies GameProgramAction;

function click(id: string, ...actions: GameProgramAction[]) {
  return { id, trigger: { type: "click", entityId: id }, actions };
}

const game = gameProgramSchema.parse({
  variables: [],
  modules: [
    { id: "vitality", type: "health", version: 1, initial: 2, max: 2 },
    { id: "other", type: "health", version: 1, initial: 2, max: 2 },
  ],
  rules: [
    click("open-entry", open),
    click("close-entry", { ...open, visible: true }),
    click("open-side", { ...open, entityId: "side-gate" }),
    click("hurt", damage),
    click("heal", { ...damage, type: "heal" }),
    click("hurt-other", { ...damage, moduleId: "other" }),
    click("pursue", chase),
    click("stop", { type: "stop_motion", entityId: "sentry" }),
    click("follow-other", {
      ...chase,
      target: { type: "entity", entityId: "decoy" },
    }),
    click("pursue-other", { ...chase, entityId: "other-sentry" }),
    click("reset", { type: "reset" }),
    click("all-at-once", open, damage, chase),
  ],
});

function startGame() {
  const source = createGameProgramFeedbackSource();
  const events: string[] = [];
  const unsubscribe = source.subscribe((update) => {
    if (update.type === "clear") {
      events.push(`clear:${update.projectId}`);
      return;
    }
    for (const { event } of semanticGameplayFeedback(
      settings,
      update.previous,
      update.current,
    ))
      events.push(event);
  });
  const session = new GameSession(undefined, source.publish);
  session.sync("orb-1", game);
  const press = (...ids: string[]) => {
    for (const id of ids) session.queueClick(id);
    session.advance(0.01);
  };
  return { events, press, session, unsubscribe };
}

describe("semantic gameplay feedback", () => {
  it("requires bounded explicit references and supports saved, downloaded and patched settings", () => {
    for (const bad of [
      { gateOpen: { tone: "chime" } },
      {
        gateOpen: {
          binding: { kind: "hidden", entityId: "Gate Label" },
          tone: "chime",
        },
      },
      {
        damage: {
          binding: { kind: "hidden", entityId: "side-gate" },
          tone: "warning",
        },
      },
      {
        damage: {
          binding: { kind: "health", moduleId: "a".repeat(33) },
          tone: "warning",
        },
      },
      { pursuit: { binding: { kind: "steering", entityId: "sentry" } } },
    ])
      expect(gameplayFeedbackSchema.safeParse(bad).success).toBe(false);

    const oldStyle = { feedback: { score: { tone: "chime" } } } as const;
    const artDirection = applyArtDirectionPatch(
      oldStyle,
      artDirectionPatchSchema.parse({ feedback: settings }),
    );
    const world = blankProject();
    world.environment.artDirection = artDirection;
    expect(decodeWorld(encodeWorld(world)).environment.artDirection).toEqual({
      feedback: { ...oldStyle.feedback, ...settings },
    });
    const patch = gameplayFeedbackPatchSchema.parse({
      gateOpen: {
        binding: { kind: "hidden", entityId: "backup-gate" },
        color: "#ffaa55",
      },
      damage: null,
    });
    expect(
      applyArtDirectionPatch(artDirection, { feedback: patch })?.feedback,
    ).toEqual({
      ...oldStyle.feedback,
      gateOpen: {
        tone: "chime",
        color: "#ffaa55",
        binding: { kind: "hidden", entityId: "backup-gate" },
      },
      pursuit: settings.pursuit,
    });
  });

  it("signals only actual gate hides, health decreases and pursuit policy changes for bound IDs", () => {
    const { events, press, session } = startGame();
    press("open-side", "hurt-other", "pursue-other", "follow-other", "heal");
    expect(events).toEqual([]);

    press("open-entry", "open-entry", "hurt", "pursue", "pursue");
    session.advance(1);
    expect(events).toEqual(["gateOpen", "damage", "pursuitStarted"]);

    press(
      "hurt",
      "hurt",
      "heal",
      "close-entry",
      "open-entry",
      "follow-other",
      "stop",
    );
    expect(events).toEqual([
      "gateOpen",
      "damage",
      "pursuitStarted",
      "damage",
      "gateOpen",
      "pursuitEnded",
    ]);
  });

  it("keeps simultaneous changes, clears on resets and world switches, and removes listeners", () => {
    const { events, press, session, unsubscribe } = startGame();
    press("all-at-once");
    expect(events).toEqual(["damage", "gateOpen", "pursuitStarted"]);
    press("reset");
    expect(events.at(-1)).toBe("clear:orb-1");
    expect(events).toHaveLength(4);
    press("open-entry");
    expect(events.at(-1)).toBe("gateOpen");

    session.sync("orb-1", game, 1);
    session.sync("orb-2", game, 1);
    press("heal", "hurt");
    expect(events.slice(-3)).toEqual(["clear:orb-1", "clear:orb-1", "damage"]);
    session.dispose();
    expect(events.at(-1)).toBe("clear:orb-2");
    unsubscribe();
    session.sync("orb-3", game);
    press("all-at-once");
    expect(events.at(-1)).toBe("clear:orb-2");
  });

  it("keeps the rule trace when presentation fails", () => {
    const render = vi.fn(() => {
      throw new Error("feedback unavailable");
    });
    const session = new GameSession(undefined, render);
    session.sync("orb-1", game);
    session.queueClick("all-at-once");
    session.advance(0.01);
    expect(render).toHaveBeenCalledTimes(1);
    expect(session.error).toBeUndefined();
    expect(session.state).toMatchObject({
      entityOverrides: { "entry-gate": { visible: false } },
      modules: { vitality: { value: 1 } },
      steering: { sentry: chase },
    });
  });
});
