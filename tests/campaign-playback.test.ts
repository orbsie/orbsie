import { describe, expect, it, vi } from "vitest";
import {
  CampaignPlayback,
  playableCampaign,
} from "../src/lib/campaign-playback";
import { GameSession } from "../src/lib/game-session";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";

const inventory = {
  type: "inventory",
  id: "cargo",
  version: 1,
  items: [{ id: "key", capacity: 1, initial: 0 }],
};

const button = (id: string) => ({
  id,
  label: id,
  stage: "ready",
  position: [0, 0.5, -1.5],
  scale: [1, 1, 1],
  color: "#cc6633",
  geometry: { kind: "crystal" },
});

const harbor = {
  spawn: [0, 0.45, 0],
  modules: [inventory],
  rules: [
    {
      id: "key",
      trigger: { type: "input", action: "right" },
      actions: [
        {
          type: "inventory_change",
          moduleId: "cargo",
          itemId: "key",
          amount: 1,
        },
        { type: "add_score", amount: 10 },
      ],
    },
    {
      id: "embark",
      trigger: { type: "click", entityId: "ferry" },
      conditions: [
        {
          operand: { type: "inventory", moduleId: "cargo", itemId: "key" },
          comparison: "eq",
          value: 1,
        },
      ],
      actions: [{ type: "win" }],
    },
  ],
};

const tower = {
  modules: [inventory],
  rules: [
    {
      id: "unlock",
      trigger: { type: "click", entityId: "door" },
      conditions: harbor.rules[1].conditions,
      actions: [
        {
          type: "inventory_change",
          moduleId: "cargo",
          itemId: "key",
          amount: -1,
        },
        { type: "add_score", amount: 3 },
        { type: "win" },
      ],
    },
  ],
};

const base = blankProject();
const towerLevel = {
  id: "tower",
  revision: 1,
  scene: {
    entities: [button("door")],
    environment: base.environment,
    game: tower,
  },
};
const manifest = {
  version: 1,
  startLevelId: "harbor",
  levels: [
    { id: "harbor", label: "Lantern Harbor" },
    { id: "tower", label: "Lantern Tower" },
  ],
  transitions: [{ id: "passage", fromLevelId: "harbor", toLevelId: "tower" }],
  finishLevelIds: ["tower"],
  carry: { score: true, moduleIds: ["cargo"] },
};

function project(levels: unknown[] = [], campaignManifest = manifest) {
  const draft = projectSchema.parse({
    ...base,
    id: "lantern-voyage",
    entities: [button("ferry")],
    game: harbor,
    revision: 1 + levels.length,
    campaign: { manifest: campaignManifest, levels },
  });
  if (!playableCampaign(draft)) throw Error("Missing playable campaign.");
  return draft;
}

function host(draft: Project, persisted?: unknown) {
  if (!playableCampaign(draft)) throw Error("Missing playable campaign.");
  let count = 0;
  let saved = persisted;
  const persist = vi.fn((next: unknown) => {
    saved = JSON.parse(JSON.stringify(next));
  });
  const campaign = new CampaignPlayback(
    draft,
    saved,
    () => `voyage-${++count}`,
    persist,
    (_campaign, _view, accept) => accept(),
  );
  return { campaign, persist, save: () => saved };
}

function start(campaign: CampaignPlayback, session = new GameSession()) {
  const view = campaign.view!;
  session.sync(view.project.id, view.project.game, view.attempt, view.entry);
  return { view, session };
}

function click(session: GameSession, entityId: string) {
  session.queueClick(entityId);
  return session.advance(1 / 60)!;
}

describe("campaign playback", () => {
  it("persists a verified gated exit and carries its state through reload and completion", () => {
    const partial = project();
    const first = host(partial);
    const { view, session } = start(first.campaign);
    view.onWin(click(session, "ferry"));
    expect(first.campaign.progress.status).toBe("playing");
    expect(first.persist).toHaveBeenCalledTimes(1);

    session.advance(1 / 60, ["right"]);
    const result = click(session, "ferry");
    expect(result.status).toBe("won");
    view.onWin(result);
    expect(first.persist).toHaveBeenCalledTimes(2);
    expect(first.campaign.view?.paused).toBe(true);
    expect(first.campaign.continueLevel()).toBe(false);

    const restored = host(partial, first.save());
    expect(restored.campaign.progress).toEqual({
      status: "intermission",
      label: "Lantern Harbor",
      nextLevel: { label: "Lantern Tower", ready: false },
    });
    expect(restored.campaign.score).toBe(10);

    restored.campaign.restart();
    const replay = start(restored.campaign);
    expect(replay.view.entry?.score).toBe(0);
    expect(click(replay.session, "ferry").status).toBe("playing");
    expect(restored.save()).toEqual(first.save());

    const complete = project([towerLevel]);
    expect(restored.campaign.updateProject(complete)).toBeUndefined();
    expect(restored.campaign.view).toBe(replay.view);
    expect(restored.campaign.progress.nextLevel?.ready).toBe(true);
    expect(restored.campaign.continueLevel()).toBe(true);
    replay.view.onWin(result);

    const towerReload = host(complete, restored.save());
    const second = start(towerReload.campaign);
    expect(second.view.project.title).toBe("Lantern Tower");
    expect(second.view.entry).toEqual({
      score: 10,
      modules: { cargo: { type: "inventory", items: { key: 1 } } },
    });
    const final = click(second.session, "door");
    expect(final.status).toBe("won");
    second.view.onWin(final);
    expect(towerReload.campaign.progress.status).toBe("completed");
    expect(towerReload.campaign.score).toBe(13);

    const finished = host(complete, towerReload.save());
    expect(finished.campaign.progress.status).toBe("completed");
    expect(finished.campaign.view?.paused).toBe(true);
    finished.campaign.restart();
    expect(finished.campaign.progress).toEqual({
      status: "playing",
      label: "Lantern Harbor",
    });
    expect(finished.campaign.score).toBe(0);
  });

  it("preserves an active session and its queued input when a different level is installed", () => {
    const { campaign, persist } = host(project());
    const { session, view } = start(campaign);
    session.queueInput("right");
    expect(campaign.updateProject(project([towerLevel]))).toBeUndefined();
    expect(campaign.view).toBe(view);
    start(campaign, session);
    expect(session.resetGeneration).toBe(0);
    expect(persist).toHaveBeenCalledTimes(1);
    const result = click(session, "ferry");
    expect(result).toMatchObject({ status: "won", score: 10 });
    view.onWin(result);
    expect(campaign.progress.nextLevel?.ready).toBe(true);
  });

  it("rejects obsolete callbacks and restarts with original stage entry values", () => {
    const { campaign } = host(project([towerLevel]));
    const first = start(campaign);
    first.session.advance(1 / 60, ["right"]);
    const oldWin = click(first.session, "ferry");
    campaign.restart();
    const second = start(campaign, first.session);
    first.view.onWin(oldWin);
    expect(campaign.progress.status).toBe("playing");
    expect(click(second.session, "ferry").status).toBe("playing");

    second.session.advance(1 / 60, ["right"]);
    second.view.onWin(click(second.session, "ferry"));
    expect(campaign.continueLevel()).toBe(true);
    const beforeRestart = start(campaign, first.session);
    const result = click(beforeRestart.session, "door");
    expect(result.status).toBe("won");
    campaign.restart();
    const afterRestart = start(campaign, first.session);
    beforeRestart.view.onWin(result);
    expect(campaign.progress.status).toBe("playing");
    expect(afterRestart.view.entry).toEqual(beforeRestart.view.entry);
  });

  it("replays a later stage from its carried entry while preserving its verified exit", () => {
    const threeLevels = {
      ...manifest,
      levels: [...manifest.levels, { id: "loft", label: "Lantern Loft" }],
      transitions: [
        ...manifest.transitions,
        { id: "stairs", fromLevelId: "tower", toLevelId: "loft" },
      ],
      finishLevelIds: ["loft"],
    };
    const dawn = project([towerLevel], threeLevels);
    const game = host(dawn);
    const first = start(game.campaign);
    first.session.advance(1 / 60, ["right"]);
    first.view.onWin(click(first.session, "ferry"));
    expect(game.campaign.continueLevel()).toBe(true);
    const second = start(game.campaign);
    second.view.onWin(click(second.session, "door"));
    expect(game.campaign.score).toBe(13);

    const restored = host(dawn, game.save());
    restored.campaign.restart();
    const replay = start(restored.campaign);
    expect(replay.session.state?.score).toBe(10);
    expect(replay.session.state?.modules?.cargo).toEqual({
      type: "inventory",
      items: { key: 1 },
    });
    replay.view.onWin(click(replay.session, "door"));
    expect(restored.campaign.progress).toMatchObject({
      status: "intermission",
      nextLevel: { label: "Lantern Loft", ready: false },
    });
    expect(restored.save()).toEqual(game.save());
  });
});
