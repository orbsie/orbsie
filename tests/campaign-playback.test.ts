import { describe, expect, it, vi } from "vitest";
import {
  CampaignPlayback,
  playableCampaign,
} from "../src/lib/campaign-playback";
import { activeCampaignGuidance } from "../src/lib/campaign-world";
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
  session.sync(
    view.project.id,
    view.project.game,
    view.attempt,
    view.entry,
    view.checkpoint,
  );
  return { view, session };
}

function click(session: GameSession, entityId: string) {
  session.queueClick(entityId);
  return session.advance(1 / 60)!;
}

describe("campaign playback", () => {
  it("shows only the active stage's authored instructions or saved objectives", () => {
    const opening = ["Take the ferry key.", "Board the ferry."];
    const instructions = "Use the carried key to open the lantern tower.";
    const assembled = project([towerLevel]);
    const planned = projectSchema.parse({
      ...assembled,
      campaign: {
        ...assembled.campaign,
        plan: {
          ...manifest,
          levels: manifest.levels.map((level) => ({
            ...level,
            controller: "continuous",
            entry: "Enter the stage.",
            objectives: (level.id === "harbor"
              ? opening
              : ["Open the door."]
            ).map((description, index) => ({
              id: `objective-${index}`,
              description,
            })),
            dependsOn: level.id === "tower" ? ["harbor"] : [],
            sharedAssetIds: [],
          })),
          sharedAssets: [],
        },
        levels: [
          {
            ...towerLevel,
            scene: {
              ...towerLevel.scene,
              game: { ...tower, instructions },
            },
          },
        ],
      },
    });
    const { campaign, save } = host(planned);
    const state = (playback: CampaignPlayback, playing = true) => ({
      project: planned,
      playing,
      campaignPlayback: playback.view,
    });
    const { view, session } = start(campaign);
    expect(activeCampaignGuidance(state(campaign))).toEqual(opening);
    expect(activeCampaignGuidance(state(campaign, false))).toBeUndefined();
    session.advance(1 / 60, ["right"]);
    view.onWin(click(session, "ferry"));
    expect(activeCampaignGuidance(state(campaign))).toBeUndefined();

    expect(campaign.continueLevel()).toBe(true);
    expect(activeCampaignGuidance(state(campaign))).toEqual([instructions]);
    const restored = host(planned, save()).campaign;
    expect(activeCampaignGuidance(state(restored))).toEqual([instructions]);
    const second = start(restored);
    second.view.onWin(click(second.session, "door"));
    expect(activeCampaignGuidance(state(restored))).toBeUndefined();
    restored.restart();
    expect(activeCampaignGuidance(state(restored))).toEqual(opening);

    const legacy = host(assembled).campaign;
    expect(
      activeCampaignGuidance({
        project: assembled,
        playing: true,
        campaignPlayback: legacy.view,
      }),
    ).toBeUndefined();
  });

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

  it("resumes a named checkpoint with earned objective progress and rejects stale saves", () => {
    const station = {
      ...towerLevel,
      scene: {
        ...towerLevel.scene,
        entities: [
          ...towerLevel.scene.entities,
          { ...button("tool"), behavior: { type: "collect" } },
        ],
        game: {
          ...tower,
          modules: [
            ...tower.modules,
            {
              type: "checkpoints",
              id: "service",
              version: 1,
              checkpoints: [{ id: "bench", spawn: [1.5, 0.45, 0] }],
            },
          ],
          variables: [{ name: "repairs", initial: 0 }],
          rules: [
            {
              id: "arrive",
              trigger: { type: "start" },
              actions: [{ type: "add_score", amount: 1 }],
            },
            {
              id: "tool",
              trigger: { type: "collect", entityId: "tool" },
              actions: [
                { type: "add_score", amount: 5 },
                { type: "add_variable", name: "repairs", amount: 1 },
                { type: "set_visibility", entityId: "tool", visible: false },
              ],
            },
            {
              id: "service",
              trigger: { type: "input", action: "up" },
              actions: [
                {
                  type: "set_checkpoint",
                  moduleId: "service",
                  checkpointId: "bench",
                },
              ],
            },
            {
              id: "reset",
              trigger: { type: "input", action: "left" },
              actions: [{ type: "reset" }],
            },
            ...tower.rules,
          ],
        },
      },
    };
    const draft = project([station]);
    const game = host(draft);
    const first = start(game.campaign);
    first.session.advance(1 / 60, ["right"]);
    first.view.onWin(click(first.session, "ferry"));
    expect(game.campaign.continueLevel()).toBe(true);

    const towerRun = start(game.campaign);
    towerRun.session.advance(1 / 60);
    towerRun.session.emitCollections(["tool"]);
    towerRun.session.advance(1 / 60, ["up"]);
    const checkpoint = towerRun.session.takeCheckpointUpdate()!;
    towerRun.view.onCheckpoint(checkpoint);
    expect(towerRun.session.takeCheckpointUpdate()).toBeUndefined();
    expect(towerRun.session.checkpointSpawn).toBeUndefined();

    const restored = host(draft, game.save());
    const resumed = start(restored.campaign);
    expect(resumed.session.checkpointSpawn).toEqual([1.5, 0.45, 0]);
    expect(resumed.session.acceptedCollections).toEqual(["tool"]);
    expect(resumed.session.state).toMatchObject({
      score: 16,
      modules: {
        cargo: { type: "inventory", items: { key: 1 } },
        service: { type: "checkpoints", active: "bench" },
      },
      variables: { repairs: 1 },
      firedRuleIds: ["arrive"],
      entityOverrides: { tool: { visible: false } },
    });
    resumed.session.advance(1 / 60);
    resumed.session.emitCollections(["tool"]);
    expect(resumed.session.state?.score).toBe(16);
    expect(resumed.session.takeCheckpointUpdate()).toBeUndefined();
    expect(restored.campaign.score).toBe(16);

    const winning = host(draft, game.save());
    const repaired = start(winning.campaign);
    repaired.view.onWin(click(repaired.session, "door"));
    expect(winning.campaign.progress.status).toBe("completed");
    expect(winning.campaign.score).toBe(19);

    const edited = project([
      {
        ...station,
        scene: {
          ...station.scene,
          game: { ...station.scene.game, instructions: "A revised tower" },
        },
      },
    ]);
    const incompatible = start(host(edited, game.save()).campaign);
    expect(incompatible.session.checkpointSpawn).toBeUndefined();
    expect(incompatible.session.state?.score).toBe(10);

    resumed.session.advance(1 / 60, ["left"]);
    expect(resumed.session.takeCheckpointUpdate()).toBeNull();
    resumed.view.onCheckpoint(null);
    expect(
      start(host(draft, restored.save()).campaign).session.checkpointSpawn,
    ).toBeUndefined();

    game.campaign.restart();
    towerRun.view.onCheckpoint(checkpoint);
    const restarted = start(host(draft, game.save()).campaign);
    expect(restarted.session.checkpointSpawn).toBeUndefined();
    expect(restarted.session.state?.score).toBe(10);
  });
});
