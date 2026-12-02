import {
  campaignLevelProject,
  type CampaignPlaybackView,
} from "./campaign-world";
import {
  advanceGameCampaignRun,
  createGameCampaignRun,
  getGameCampaignLevelSeed,
  restartGameCampaignLevel,
  restoreGameCampaignRun,
  resumeGameCampaignRun,
  type GameCampaignRun,
} from "./game-campaign";
import {
  restoreCampaignCheckpoint,
  saveCampaignCheckpoint,
  type CampaignCheckpointSave,
} from "./campaign-checkpoint";
import type { GameSessionCheckpointEntry } from "./game-session";
import type { GameProgramState } from "./game-program";
import type { Project } from "./protocol";

type CampaignProject = Project & { campaign: NonNullable<Project["campaign"]> };
type PlayingRun = Extract<GameCampaignRun, { status: "playing" }>;

type PlaybackSave = {
  run: GameCampaignRun;
  levelEntry: PlayingRun;
  checkpoint?: CampaignCheckpointSave;
};

export type CampaignPlaybackProgress = {
  status: "playing" | "replay" | "intermission" | "completed";
  label: string;
  nextLevel?: { label: string; ready: boolean };
};

export function playableCampaign(project: Project): project is CampaignProject {
  return Boolean(project.campaign && project.game);
}

function restorePlayback(
  project: CampaignProject,
  value: unknown,
):
  | { save: PlaybackSave; startCheckpoint?: GameSessionCheckpointEntry }
  | undefined {
  if (!value || typeof value !== "object") return;
  const saved = value as Partial<Record<keyof PlaybackSave, unknown>>;
  const { manifest } = project.campaign;
  const run = restoreGameCampaignRun(manifest, saved.run);
  if (!run) return;
  const level = campaignLevelProject(project, run.levelId);
  if (!level) return;
  if (run.status === "playing") {
    const restored = restoreCampaignCheckpoint(level, saved.checkpoint);
    return {
      save: { run, levelEntry: run, checkpoint: restored?.stored },
      startCheckpoint: restored?.seed,
    };
  }
  const entry = restoreGameCampaignRun(manifest, saved.levelEntry);
  if (
    entry?.status !== "playing" ||
    entry.levelId !== run.levelId ||
    entry.runId !== run.runId ||
    entry.attempt !== run.attempt + 1
  )
    return;
  return { save: { run, levelEntry: { ...entry, attempt: run.attempt } } };
}

function sameValue(first: unknown, second: unknown) {
  return first === second || JSON.stringify(first) === JSON.stringify(second);
}

function sameScene(first: Project, second: Project) {
  return (
    first.id === second.id &&
    first.title === second.title &&
    first.seed === second.seed &&
    sameValue(first.entities, second.entities) &&
    sameValue(first.groups, second.groups) &&
    sameValue(first.levelLayouts, second.levelLayouts) &&
    sameValue(first.environment, second.environment) &&
    sameValue(first.game, second.game)
  );
}

export class CampaignPlayback {
  private project: CampaignProject;
  private save: PlaybackSave;
  private startCheckpoint?: GameSessionCheckpointEntry;
  private replay?: PlayingRun;
  private replayEntry?: PlayingRun;
  private frameAttempt?: PlayingRun;
  private frameEntry?: PlayingRun;
  private frame?: CampaignPlaybackView;
  private projection?: { source: Project; levelId: string; project?: Project };

  constructor(
    project: CampaignProject,
    saved: unknown,
    private readonly newRunId: () => string,
    private readonly persist: (save: PlaybackSave) => void,
    private readonly receiveResult: (
      playback: CampaignPlayback,
      view: CampaignPlaybackView,
      apply: () => void,
    ) => void,
  ) {
    this.project = project;
    const restored = restorePlayback(project, saved);
    this.save = restored?.save ?? this.freshRun();
    this.startCheckpoint = restored?.startCheckpoint;
    this.persist(this.save);
  }

  private freshRun(): PlaybackSave {
    const run = createGameCampaignRun(
      this.project.campaign.manifest,
      this.newRunId(),
    ) as PlayingRun;
    return { run, levelEntry: run };
  }

  private enter(run: PlayingRun, checkpoint?: CampaignCheckpointSave) {
    this.replay = undefined;
    this.replayEntry = undefined;
    const level = checkpoint && campaignLevelProject(this.project, run.levelId);
    const restored = level && restoreCampaignCheckpoint(level, checkpoint);
    this.startCheckpoint = restored?.seed;
    this.save = { run, levelEntry: run, checkpoint: restored?.stored };
    this.persist(this.save);
  }

  updateProject(project: CampaignProject) {
    if (this.project === project) return;
    if (
      project.id !== this.project.id ||
      (project.campaign.manifest !== this.project.campaign.manifest &&
        !restoreGameCampaignRun(project.campaign.manifest, this.save.run)) ||
      !this.isLevelReady(this.save.run.levelId, project)
    )
      return "incompatible";
    const previous = this.view?.project.game;
    this.project = project;
    const next = this.view?.project.game;
    if (!this.view?.paused && !sameValue(previous, next)) {
      this.restart();
      return "rules-changed";
    }
  }

  private isLevelReady(levelId: string, project = this.project) {
    return levelId === project.campaign.manifest.startLevelId
      ? Boolean(project.game)
      : project.campaign.levels.some(({ id }) => id === levelId);
  }

  private label(levelId: string) {
    return (
      this.project.campaign.manifest.levels.find(({ id }) => id === levelId)
        ?.label ?? levelId
    );
  }

  get progress(): CampaignPlaybackProgress {
    const { run } = this.save;
    return {
      label: this.label(run.levelId),
      status: this.replay ? "replay" : run.status,
      ...(run.status === "intermission" && {
        nextLevel: {
          label: this.label(run.pendingLevelId),
          ready: this.isLevelReady(run.pendingLevelId),
        },
      }),
    };
  }

  get score() {
    return (
      this.replay?.score ??
      (this.save.run.status === "playing"
        ? this.startCheckpoint?.score
        : undefined) ??
      this.save.run.score
    );
  }

  get view() {
    const { run, levelEntry } = this.save;
    const attempt = this.replay ?? (run.status === "playing" ? run : undefined);
    const entryRun = attempt ?? levelEntry;
    if (
      this.projection?.source !== this.project ||
      this.projection.levelId !== run.levelId
    ) {
      const projected = campaignLevelProject(this.project, run.levelId);
      const previous = this.projection?.project;
      this.projection = {
        source: this.project,
        levelId: run.levelId,
        project:
          previous && projected && sameScene(previous, projected)
            ? previous
            : projected,
      };
    }
    const project = this.projection.project;
    if (!project) return;
    const previous = this.frame;
    const sameEntry =
      previous &&
      this.frameEntry === entryRun &&
      previous.project.game === project.game;
    if (
      sameEntry &&
      this.frameAttempt === attempt &&
      previous.project === project
    )
      return previous;
    const view: CampaignPlaybackView = {
      ownerProjectId: this.project.id,
      levelId: run.levelId,
      project,
      attempt: entryRun.attempt,
      paused: !attempt,
      checkpoint: this.replay ? undefined : this.startCheckpoint,
      entry: sameEntry
        ? previous.entry
        : getGameCampaignLevelSeed(
            this.project.campaign.manifest,
            entryRun,
            project.game?.modules,
          ),
      onCheckpoint: (checkpoint) => {
        if (!attempt || this.save.run !== attempt || this.frame !== view)
          return;
        this.receiveResult(this, view, () => {
          if (!checkpoint && !this.save.checkpoint) return;
          this.save = {
            ...this.save,
            checkpoint: checkpoint
              ? saveCampaignCheckpoint(project, checkpoint)
              : undefined,
          };
          this.persist(this.save);
        });
      },
      onWin: (result) => {
        if (!attempt || result.status !== "won" || this.frame !== view) return;
        this.receiveResult(this, view, () => this.win(attempt, result));
      },
    };
    this.frame = view;
    this.frameAttempt = attempt;
    this.frameEntry = entryRun;
    return view;
  }

  private win(attempt: PlayingRun, result: GameProgramState) {
    if (this.replay === attempt) {
      this.replay = undefined;
      return;
    }
    const next = advanceGameCampaignRun(
      this.project.campaign.manifest,
      this.save.run,
      {
        runId: attempt.runId,
        levelId: attempt.levelId,
        attempt: attempt.attempt,
        result,
      },
    );
    if (next === this.save.run) return;
    this.save = { run: next, levelEntry: this.save.levelEntry };
    this.persist(this.save);
  }

  /** Leave a running attempt at its entry while keeping completed exits intact. */
  suspend() {
    const { run, checkpoint } = this.save;
    if (run.status === "playing") {
      this.enter(restartGameCampaignLevel(run) as PlayingRun, checkpoint);
    } else {
      this.replay = undefined;
    }
    this.frame = undefined;
  }

  restart() {
    const { run, levelEntry } = this.save;
    if (run.status === "completed") {
      this.startCheckpoint = undefined;
      this.save = this.freshRun();
      this.persist(this.save);
    } else if (run.status === "intermission") {
      this.replay = restartGameCampaignLevel(
        this.replayEntry ?? levelEntry,
      ) as PlayingRun;
      this.replayEntry = this.replay;
    } else {
      this.enter(restartGameCampaignLevel(run) as PlayingRun);
    }
  }

  continueLevel() {
    const next = resumeGameCampaignRun(
      this.project.campaign.manifest,
      this.save.run,
      (levelId) => this.isLevelReady(levelId),
    );
    if (next === this.save.run || next.status !== "playing") return false;
    this.enter(next);
    return true;
  }
}
