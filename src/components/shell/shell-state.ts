"use client";

import type { AuthoringActivity } from "@/lib/authoring-activity";
import { campaignResumePrefix } from "@/lib/campaign-resume";
import { activeCampaignEditView } from "@/lib/campaign-world";
import { catalogDraftScopeKey } from "@/lib/catalog-draft";
import type { Project } from "@/lib/protocol";
import type { useOrb } from "@/lib/store";

export type OrbState = ReturnType<typeof useOrb.getState>;

/**
 * The store fields the editor shell renders from, read with useShallow.
 *
 * Streamed scene operations replace the project and add activity many times
 * a second. The shell reads only fields that change on a user action or at a
 * build's start and end, so those operations re-render the world and the
 * sections that show them instead of the whole shell. A field that changes
 * with every operation, such as the project or its revision, must not be
 * added here; select a derived value that is stable between operations.
 *
 * The save flag, saved drafts, the recovered world and the initial wait also
 * change while a build runs and ends, so the sections that show them select
 * them on their own (OrbSlice), and the shell selects narrower values.
 */
export function selectShellState(state: OrbState) {
  return {
    phase: state.phase,
    playing: state.playing,
    building: state.building,
    readOnly: state.readOnly,
    error: state.error,
    notice: state.notice,
    selected: state.selected,
    won: state.won,
    lost: state.lost,
    gameScore: state.gameScore,
    reset: state.reset,
    generationErrorCode: state.generationErrorCode,
    generationRecovery: state.generationRecovery,
    awaitingCheckedBuild: state.awaitingCheckedBuild,
    checkedBuild: state.checkedBuild,
    roundProject: state.roundProject,
    campaignResumeRun: state.campaignResumeRun,
    failedAuthoringAttempt: state.failedAuthoringAttempt,
    stoppedAttempt: state.stoppedAttempt,
    reviewAvailableRevision: state.reviewAvailableRevision,
    reviewContinuation: state.reviewContinuation,
    interruptedReviewContinuation: state.interruptedReviewContinuation,
    projectId: state.project.id,
    projectTitle: state.project.title,
    projectCampaign: state.project.campaign,
    projectHasGame: Boolean(state.project.game),
    // Kept between operations; a run replaces it when it adds a message.
    projectMessages: state.project.messages,
    canUndo: state.history.length > 0,
    canRedo: state.future.length > 0,
    set: state.set,
    stop: state.stop,
    stopBackgroundReview: state.stopBackgroundReview,
    undo: state.undo,
    redo: state.redo,
    recover: state.recover,
    loadDrafts: state.loadDrafts,
    load: state.load,
    loadCloud: state.loadCloud,
    openLocalOrb: state.openLocalOrb,
    playCheckedBuild: state.playCheckedBuild,
    resetLocalData: state.resetLocalData,
  };
}

/**
 * Saved on this device and not building. A build saves several times as it
 * ends, so this changes once, with the end of the build, instead.
 */
export function savedWhenIdleOf(state: OrbState) {
  return state.saved && !state.building;
}

/** The chat's creation updates and the wait for the first response. */
export function authoringActivityOf(state: OrbState) {
  return {
    activity: state.authoringActivity,
    wait: state.initialAuthoringWait,
  };
}

/**
 * The current value when the next one has the same fields, so a state
 * update that changes nothing does not re-render.
 */
export function keepUnchanged<T extends object>(current: T, next: T): T {
  const keys = Object.keys(next) as (keyof T)[];
  return Object.keys(current).length === keys.length &&
    keys.every((key) => Object.is(current[key], next[key]))
    ? current
    : next;
}

/** The project the editor edits: a campaign level or the world itself. */
export function editProjectOf(state: OrbState) {
  return activeCampaignEditView(state)?.project ?? state.project;
}

/**
 * The edited project and the one object a shared-model scope can select.
 * Both fields are stable references, so it can be read with useShallow.
 */
export function editScopeOf(state: OrbState): EditScope {
  const view = activeCampaignEditView(state);
  return {
    project: view?.project ?? state.project,
    sharedSourceId: view?.sharedSourceId,
  };
}

export type EditScope = { project: Project; sharedSourceId?: string };

/** Objects an edit scope can select. */
export function scopeEntities({ project, sharedSourceId }: EditScope) {
  return sharedSourceId
    ? project.entities.filter(({ id }) => id === sharedSourceId)
    : project.entities;
}

/** The selected object when the current edit scope can select it. */
export function selectedEntityOf(state: OrbState) {
  const { selected } = state;
  if (selected === undefined) return;
  const { project, sharedSourceId } = editScopeOf(state);
  if (sharedSourceId && sharedSourceId !== selected) return;
  return project.entities.find(({ id }) => id === selected);
}

/** The scope a catalog draft was made for. */
export function catalogScopeKeyOf(state: OrbState) {
  return catalogDraftScopeKey({
    projectId: state.project.id,
    revision: state.project.revision,
    sceneRevision: editProjectOf(state).revision,
    selectedId: selectedEntityOf(state)?.id,
    campaign: activeCampaignEditView(state)?.scope,
  });
}

const resumableCampaigns = new WeakMap<Project, boolean>();
/** Whether a partial campaign can resume; cached because it compiles a plan. */
export function hasCampaignResumePrefix(project: Project) {
  let resumable = resumableCampaigns.get(project);
  if (resumable === undefined) {
    resumable = Boolean(campaignResumePrefix(project));
    resumableCampaigns.set(project, resumable);
  }
  return resumable;
}

export function isTerminalActivity(activity: AuthoringActivity) {
  return (
    activity.kind === "completed" ||
    activity.kind === "paused" ||
    activity.kind === "cancelled" ||
    activity.kind === "failed"
  );
}

export function latestTerminalActivityOf(state: OrbState) {
  const activity = state.authoringActivity;
  for (let index = activity.length - 1; index >= 0; index--)
    if (isTerminalActivity(activity[index])) return activity[index];
}

/** The latest activity once a run has ended, so it is stable while building. */
export function settledActivityOf(state: OrbState) {
  const latest = state.authoringActivity.at(-1);
  return latest && isTerminalActivity(latest) ? latest : undefined;
}
