import { describe, expect, it, vi } from "vitest";
import { createGameCountdownHud } from "../src/lib/game-countdown-hud";
import { gameProgramSchema } from "../src/lib/game-program";
import { GameSession } from "../src/lib/game-session";

function stormGame(seconds: number) {
  return gameProgramSchema.parse({
    rules: [
      {
        id: "arm",
        trigger: { type: "collect", entityId: "brass-key" },
        actions: [
          { type: "start_countdown", name: "storm-clock", seconds },
          { type: "start_countdown", name: "backup_clock", seconds: 1 },
        ],
      },
      {
        id: "storm",
        trigger: { type: "countdown", name: "storm-clock" },
        actions: [{ type: "lose" }],
      },
      {
        id: "backup",
        trigger: { type: "countdown", name: "backup_clock" },
        actions: [{ type: "add_score", amount: 1 }],
      },
      {
        id: "cancel",
        trigger: { type: "input", action: "jump" },
        actions: [{ type: "cancel_countdown", name: "backup_clock" }],
      },
      {
        id: "shelter",
        trigger: { type: "collision", entityId: "blue-shelter" },
        actions: [{ type: "win" }],
      },
    ],
  });
}

describe("game countdown HUD", () => {
  it("publishes active countdowns only when the displayed whole seconds change", () => {
    const hud = createGameCountdownHud();
    const session = new GameSession();
    session.sync("depot", stormGame(3));
    hud.update(session.advance(0));
    expect(hud.getState().active).toEqual([]);
    const changed = vi.fn();
    hud.subscribe(changed);

    hud.update(session.emitCollections(["brass-key"]));
    const armed = hud.getState();
    expect(armed.active).toEqual([
      { name: "storm-clock", seconds: 3 },
      { name: "backup_clock", seconds: 1 },
    ]);

    for (let frame = 0; frame < 24; frame += 1)
      hud.update(session.advance(0.04));
    expect(hud.getState()).toBe(armed);
    expect(changed).toHaveBeenCalledTimes(1);

    hud.update(session.advance(0.04));
    expect(hud.getState().active).toEqual([
      { name: "storm-clock", seconds: 2 },
    ]);
    expect(session.state?.status).toBe("playing");

    for (let frame = 0; frame < 50; frame += 1)
      hud.update(session.advance(0.04));
    expect(hud.getState()).toEqual({
      active: [],
      lossCountdownName: "storm-clock",
    });
    expect(session.state?.status).toBe("lost");
    expect(changed).toHaveBeenCalledTimes(4);

    hud.update(session.advance(0.04));
    expect(changed).toHaveBeenCalledTimes(4);
    session.sync("depot", stormGame(3), 1);
    hud.update(session.advance(0));
    expect(hud.getState().lossCountdownName).toBeUndefined();
  });

  it("clears on cancel, Edit, a new game revision, winning and restarting", () => {
    const hud = createGameCountdownHud();
    const session = new GameSession();
    session.sync("depot", stormGame(3));
    session.advance(0);
    hud.update(session.emitCollections(["brass-key"]));

    hud.update(session.advance(0, ["jump"]));
    expect(hud.getState().active).toEqual([
      { name: "storm-clock", seconds: 3 },
    ]);
    hud.update();
    expect(hud.getState().active).toEqual([]);

    const edited = stormGame(6);
    expect(session.sync("depot", edited)).toBe("rules-changed");
    hud.update(session.advance(0));
    expect(hud.getState().active).toEqual([]);
    hud.update(session.emitCollections(["brass-key"]));
    expect(hud.getState().active[0]).toEqual({
      name: "storm-clock",
      seconds: 6,
    });

    hud.update(session.emitContacts(["blue-shelter"]));
    expect(session.state?.countdowns?.["storm-clock"]).toBe(6);
    expect(hud.getState().active).toEqual([]);
    expect(hud.getState().lossCountdownName).toBeUndefined();

    session.sync("depot", edited, 1);
    session.advance(0);
    hud.update(session.emitCollections(["brass-key"]));
    expect(hud.getState().active).toHaveLength(2);
    session.sync("depot", edited, 2);
    hud.update(session.advance(0));
    expect(hud.getState().active).toEqual([]);
  });
});
