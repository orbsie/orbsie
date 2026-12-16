"use client";

import { isExtendedAuthoringProvider } from "@/lib/server/authoring-run-limits";
import dynamic from "next/dynamic";
import { markExperience } from "@/lib/experience-metrics";
import { capturePublicationThumbnail } from "@/lib/publication-thumbnail";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  Download,
  Globe2,
  Leaf,
  LoaderCircle,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  Undo2,
  Upload,
  X,
  Link2,
  LibraryBig,
  MousePointer2,
  Sun,
} from "lucide-react";
import { ChatFollowLatest } from "./shell/chat-follow-latest";
import { ComposerPrompt } from "./shell/composer-prompt";
import {
  createElementSlot,
  useElementSlot,
  type ElementSlot,
} from "./shell/element-slot";
import { OrbSlice } from "./shell/orb-slice";
import { isLaunchWait, ShellAnnouncer } from "./shell/shell-announcer";
import { SheetPeek } from "./shell/sheet-peek";
import { WORLD_NAVIGATION_KEY_SHORTCUTS } from "@/lib/world-navigation-keyboard";
import {
  createPromptStore,
  PromptHasText,
  PromptText,
} from "./shell/prompt-store";
import { adoptPrehydrationDraft } from "@/lib/prehydration-draft";
import {
  authoringActivityOf,
  catalogScopeKeyOf,
  editProjectOf,
  editScopeOf,
  hasCampaignResumePrefix,
  isTerminalActivity,
  keepUnchanged,
  latestTerminalActivityOf,
  savedWhenIdleOf,
  scopeEntities,
  selectedEntityOf,
  selectShellState,
  settledActivityOf,
  type EditScope,
  type OrbState,
} from "./shell/shell-state";
import {
  authoringEntityLabel,
  type AuthoringActivity,
} from "@/lib/authoring-activity";
import {
  authoringActivityCopy,
  isInitialAuthoringWait,
  type AuthoringRunState,
} from "@/lib/authoring-activity-summary";
import {
  isLaunchBuild,
  keptDraftRequestEdit,
  splitKeptDraftContinuation,
} from "@/lib/kept-draft-continuation";
import { connectionNoticeCopy } from "@/lib/connection-messages";
import { formatWait } from "@/lib/generation-http-failure";
import { CHATGPT_STALE_CONNECTION_CODE } from "@/lib/chatgpt-connection-errors";
import { modelModesForProvider, type CatalogModel } from "@/lib/model-modes";
import { modelRankingMetadata } from "@/lib/model-rankings";
import {
  createObjectFinderRows,
  filterObjectFinderRows,
} from "@/lib/object-finder";
import {
  scopedValue,
  createProjectScope,
  publicationPending,
  readPublication,
  type ProjectValue,
  type Publication,
} from "@/lib/project-state";
import {
  assertCloudJournalBaseline,
  authoringReviewEligibleForConnection,
  historyNoteKind,
  isRunRejection,
  matchingKeptCloudBase,
  redoStepLabel,
  undoEmptiesWorld,
  undoStepLabel,
  useOrb,
} from "@/lib/store";
import { editSuggestions } from "@/lib/selection-suggestions";
import {
  collectibleNoun,
  playerControlsHelp,
  playerSpaceControl,
} from "@/lib/player-controls";
import { usesObjectInspection } from "@/lib/world-navigation";
import { TouchControls, type TouchMovementLabels } from "./touch-controls";
import {
  activeCampaignEditView,
  activeCampaignGuidance,
  campaignEditView,
  rememberCampaignEditSelection,
  renderedProject,
} from "@/lib/campaign-world";
import { useCampaignPlayback } from "@/lib/use-campaign-playback";
import { useResultCardVisible } from "@/lib/use-result-card-reveal";
import {
  classifyBuildScope,
  type CampaignFollowUpScope,
} from "@/lib/campaign-authoring-plan";
import { campaignResumePrefix } from "@/lib/campaign-resume";
import {
  createPlayHud,
  derivedObjective,
  type PlayHud,
} from "@/lib/game-progress";
import { AuthoringWaitTime } from "./authoring-wait-time";
import { CampaignObjectives } from "./campaign-objectives";
import {
  EditorGameHud,
  PlayResultDetail,
  PortalHint,
} from "./game-progress-hud";
import {
  autoplayRequested,
  PlayStartCard,
  resultCardStyles,
  type PlayCardMode,
} from "./play-start-card";
import {
  GameCountdownHud,
  GameCountdownLossReason,
} from "./game-countdown-hud";
import {
  recoveredGenerationInput,
  recoveredGenerationProject,
} from "@/lib/generation-journal";
import {
  latestCloudGenerationRun,
  readCloudGenerationCheckpoint,
  settleCloudGenerationRecovery,
  startCloudGenerationRun,
} from "@/lib/cloud-generation-journal";
import { ORBSIE_ACCOUNT_HEADER } from "@/lib/account-request";
import { uploadCloudGeneratedModels } from "@/lib/cloud-generated-models";
import {
  readFollowUpDraft,
  wasFollowUpApplied,
  writeFollowUpDraft,
  type FollowUpDraft,
} from "@/lib/follow-up-draft";
import {
  AuthoringEditScopeError,
  deriveAuthoringEditScope,
} from "@/lib/authoring-edit-scope";
import {
  assertCloudBuildResume,
  assertPendingAccountBuildBase,
  assertPendingAccountBuildSnapshot,
  cloudBuildRecoveryProject,
  type CloudBuildResume,
  type PendingAccountBuildSave,
} from "@/lib/local-build-checkpoint";
import {
  assertKeptDraftCloudBase,
  compactProjectMessages,
} from "@/lib/kept-draft";
import {
  preflightRequestSignal,
  preflightTimedOut,
  SUBMIT_PREFLIGHT_TIMEOUT_MS,
} from "@/lib/submit-preflight";
import {
  computeProjectSnapshotToken,
  createCloudSaveAcknowledgement,
  prepareCloudSaveContinuation,
  readCloudSaveAcknowledgement,
  writeCloudSaveAcknowledgement,
} from "@/lib/cloud-save-continuation";
import {
  canUseImplicitFree,
  isCampaignConnectionReady,
  isFreeCampaignSupported,
  isGenerationReady,
  supportsCatalogReferenceImages,
  type GenerationConnection,
} from "@/lib/generation-connection";
import { committed, projectSchema, type Project } from "@/lib/protocol";
import { resolveEditorCatalogForProjects } from "@/lib/editor-catalog";
import { deriveAssetPolicy } from "@/lib/asset-policy";
import { canTransformCatalogPart } from "@/lib/catalog-part-edits";
import {
  catalogDraftInstruction,
  catalogPartDraftInstruction,
  catalogDraftScopeKey,
  removeCatalogDraft,
  type CatalogDraftMode,
} from "@/lib/catalog-draft";
import {
  validateCatalogVisualReference,
  type CatalogVisualReference,
} from "@/lib/catalog-visual-reference";
import { createSceneBinding } from "@/lib/scene-binding";
import {
  classifyOpenRouterOAuthCallback,
  startOpenRouterOAuth,
  consumeOpenRouterOAuthCallback,
  exchangeOpenRouterCode,
  validateOpenRouterOAuthDraftCallback,
} from "@/lib/openrouter-oauth";
import {
  encodeOAuthDraft,
  decodeOAuthDraft,
  type OAuthDraft,
} from "@/lib/oauth-draft";
/** A key still held from gameplay must not activate a newly focused button. */
function ignoreHeldKey(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.repeat) event.preventDefault();
}
type WorkspaceHistoryEntry = { orbsie: "workspace"; projectId: string };
/** History entries Orbsie pushes for an open workspace (Back = planet). */
function isWorkspaceHistoryEntry(
  state: unknown,
): state is WorkspaceHistoryEntry {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as { orbsie?: unknown }).orbsie === "workspace" &&
    typeof (state as { projectId?: unknown }).projectId === "string"
  );
}
/**
 * Add the workspace entry. Call only on entering a workspace or from a user
 * action: Chromium marks the previous entry skippable for browser Back when
 * an entry is added without user activation, so Back would leave Orbsie.
 */
function pushWorkspaceEntry(projectId: string) {
  const entry: WorkspaceHistoryEntry = { orbsie: "workspace", projectId };
  history.pushState(
    entry,
    "",
    setOrbSession(new URL(location.href), projectId).href,
  );
}
/** Replace the current entry with the planet URL (no session, no marker). */
function replaceWithPlanetUrl() {
  const url = new URL(location.href);
  url.searchParams.delete(ORB_SESSION_PARAMETER);
  // Next.js copies its router state into this entry.
  history.replaceState({}, "", url.href);
}
// Touch control names kept stable for the existing browser checks.
const EDITOR_TOUCH_LABELS: TouchMovementLabels = {
  up: "Move w",
  left: "Move a",
  down: "Move s",
  right: "Move d",
};
/** How long a fresh Play shows the objectives before folding them away. */
const OBJECTIVES_OPEN_MS = 4000;
function isTypingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}
const OAUTH_DRAFT_KEY = "orbsie-openrouter-draft";
const OAUTH_PENDING_KEY = "orbsie-openrouter-oauth";
const OAUTH_STORAGE_MESSAGE =
  "OpenRouter sign-in needs browser storage. Enable site storage and try again.";
import { exportWorld, shareWorld, decodeWorldForEditor } from "@/lib/export";
import {
  ORB_SESSION_PARAMETER,
  projectIdForOrbSession,
  setOrbSession,
} from "@/lib/orb-session";
import {
  canExportAnimatedModel,
  canExportStaticModel,
} from "@/lib/static-model-export-eligibility";
import {
  exportGenerationDiagnostics,
  readGenerationDiagnostics,
  recordStartupDiagnostic,
} from "@/lib/generation-diagnostics-client";
import { parcelTransitionController } from "@/lib/parcel-transition";
import { yieldToNextFrame } from "@/lib/main-thread-yield";
import {
  parseChatGPTSnapshot,
  parseChatGPTModels,
  type ChatGPTModelOption,
  type ProviderSessionUser,
} from "./chatgpt-connection";
import ModelQualitySelector from "./model-quality-selector";
import {
  modelQualityOptions,
  modelForCatalog,
  isCurrentCatalogRequest,
  openAIModelCatalogRequest,
  parseCatalogModels,
  parseOpenAIModelCatalog,
  selectedModelQuality,
} from "../lib/model-quality-presets";
import { GraphicsGuidance } from "./graphics-guidance";
import { NoticeCopy } from "./notice-copy";
import {
  clearChatGPTStartupPreference,
  writeChatGPTStartupPreference,
  type ChatGPTStartupPreference,
} from "../lib/chatgpt-startup-preference";
import {
  restoreChatGPTStartup,
  type ChatGPTStartupRestoreResult,
} from "../lib/chatgpt-startup-restore";
import type { ChatGPTPresetLabel } from "../lib/chatgpt-model-presets";
const CatalogDialog = dynamic(
  () => import("./catalog-browser").then((module) => module.CatalogDialog),
  { ssr: false },
);

const World = dynamic(() => import("./world"), {
  ssr: false,
  loading: () => (
    <div className="world-loading">
      <span className="loading-orb" />
    </div>
  ),
});
type Connection = GenerationConnection;
type RendererAvailability = "initializing" | "ready" | "unavailable";
type ProviderLogoKind = "chatgpt" | "openai" | "openrouter" | "gateway";
type ChatGPTRestoreStatus =
  "idle" | "restoring" | "transient" | "reconnect" | "selection-required";

const providerLogoSources: Record<ProviderLogoKind, string> = {
  chatgpt: "/providers/openai.svg",
  openai: "/providers/openai.svg",
  openrouter: "/providers/openrouter.svg",
  gateway: "/providers/vercel.svg",
};

function providerLogoKind(provider: string): ProviderLogoKind | undefined {
  if (provider === "chatgpt-hosted") return "chatgpt";
  if (
    provider === "openai" ||
    provider === "openrouter" ||
    provider === "gateway"
  )
    return provider;
  return undefined;
}

function parseProviderSessionUser(value: unknown): ProviderSessionUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  if (
    typeof user.id !== "string" ||
    user.id.length === 0 ||
    typeof user.name !== "string" ||
    typeof user.isAnonymous !== "boolean"
  )
    return null;
  return {
    id: user.id,
    name: user.name,
    isAnonymous: user.isAnonymous,
  };
}

function ProviderLogo({
  provider,
  className = "",
}: {
  provider: ProviderLogoKind;
  className?: string;
}) {
  return (
    <img
      className={`provider-logo ${className}`.trim()}
      src={providerLogoSources[provider]}
      alt=""
      aria-hidden="true"
      width={20}
      height={20}
      draggable={false}
    />
  );
}

const tokenPrice = (value: number | null | undefined) =>
  value == null
    ? "—"
    : `$${value.toLocaleString("en-US", { maximumFractionDigits: 6 })}`;
const publicationStatusError = "Publication status could not be loaded.";
const cloudSaveSnapshotChanged =
  "The world changed while saving to your account. Try again with the current revision.";
type CloudProject = {
  snapshotToken: string;
  id: string;
  title: string;
  revision: number;
  snapshot: ReturnType<typeof useOrb.getState>["project"];
  updated_at: string;
  public_url?: string | null;
  publication_revision?: number | null;
};
type CloudBaseline = { revision: number; snapshotToken: string };
export function createCloudGenerationJournal({
  accountId,
  originProjectId,
  originBaseline,
  isAccountCurrent,
  setConflict,
  rememberCloudBaseline,
}: {
  accountId: string;
  originProjectId: string;
  originBaseline: CloudBaseline | null;
  isAccountCurrent: () => boolean;
  setConflict: (conflict: CloudProject) => void;
  rememberCloudBaseline: (
    project: Project,
    accountId: string,
    revision: number,
    snapshotToken: string,
    isCurrent: () => boolean,
  ) => Promise<boolean>;
}) {
  let lastJournalRunId: string | undefined;
  let lastJournalAcknowledgement:
    { revision: number; snapshotToken: string } | undefined;
  return {
    accountId,
    isCurrent: isAccountCurrent,
    checkpointBase: (
      run: Awaited<ReturnType<typeof startCloudGenerationRun>>,
    ) => {
      if (
        run.id !== lastJournalRunId ||
        run.baseRevision !== lastJournalAcknowledgement?.revision
      )
        return;
      return {
        accountId,
        baseRevision: lastJournalAcknowledgement.revision,
        baseSnapshotToken: lastJournalAcknowledgement.snapshotToken,
      };
    },
    begin: async (
      project: Project,
      runId: string,
      intent: string,
      selected?: string,
    ) => {
      const current = () =>
        isAccountCurrent() &&
        useOrb.getState().project.id === project.id &&
        useOrb.getState().project.revision === project.revision;
      if (
        !current() ||
        !(await uploadCloudGeneratedModels(project, current, { accountId }))
      )
        throw Error(
          "Generation account changed before cloud recovery could start.",
        );
      let baseRevision =
        project.id === originProjectId
          ? (originBaseline?.revision ?? null)
          : null;
      let baseSnapshotToken =
        project.id === originProjectId
          ? (originBaseline?.snapshotToken ?? null)
          : null;
      if (lastJournalRunId && lastJournalRunId !== runId) {
        const latestResponse = await fetch(
          `/api/projects?id=${encodeURIComponent(project.id)}`,
          {
            credentials: "same-origin",
            redirect: "error",
            cache: "no-store",
            headers: { [ORBSIE_ACCOUNT_HEADER]: accountId },
          },
        );
        const latest = await latestResponse.json().catch(() => ({}));
        if (!current())
          throw Error(
            "Generation account changed before cloud recovery could start.",
          );
        if (!latestResponse.ok || !latest.project)
          throw Error(
            latest.error ?? "Cloud recovery could not read the reviewed world.",
          );
        if (!lastJournalAcknowledgement)
          throw Error("Cloud recovery could not verify the reviewed world.");
        try {
          assertCloudJournalBaseline(lastJournalAcknowledgement, {
            revision: latest.project.revision,
            snapshotToken: latest.project.snapshotToken,
          });
        } catch (error) {
          setConflict(latest.project);
          throw error;
        }
        baseRevision = lastJournalAcknowledgement.revision;
        baseSnapshotToken = lastJournalAcknowledgement.snapshotToken;
      }
      const response = await fetch("/api/projects", {
        method: "PUT",
        credentials: "same-origin",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          [ORBSIE_ACCOUNT_HEADER]: accountId,
        },
        body: JSON.stringify({
          project,
          baseRevision,
          baseSnapshotToken,
        }),
      });
      const result = await response.json();
      if (!current())
        throw Error(
          "Generation account changed before cloud recovery could start.",
        );
      if (!response.ok) {
        if (response.status === 409 && result.conflict)
          setConflict(result.conflict);
        throw Error(
          result.error ?? "Cloud recovery could not save the starting world.",
        );
      }
      await rememberCloudBaseline(
        project,
        accountId,
        result.revision,
        result.snapshotToken,
        current,
      );
      lastJournalAcknowledgement = {
        revision: result.revision,
        snapshotToken: result.snapshotToken,
      };
      const run = await startCloudGenerationRun({
        project,
        runId,
        prompt: intent,
        selected,
      });
      if (!current())
        throw Error(
          "Generation account changed before cloud recovery could start.",
        );
      lastJournalRunId = runId;
      return run;
    },
    promoteVerified: async (project: Project, signal: AbortSignal) => {
      const expected = lastJournalAcknowledgement ?? originBaseline;
      const current = () =>
        !signal.aborted &&
        isAccountCurrent() &&
        useOrb.getState().project.id === project.id &&
        useOrb.getState().project.revision === project.revision;
      if (
        !expected ||
        !current() ||
        !(await uploadCloudGeneratedModels(project, current, {
          accountId,
          signal,
        }))
      )
        throw Error("The verified version could not be synchronized.");
      if (!current()) throw Error("The scene review is stale.");
      const expectedSnapshotToken = await serializedProjectToken(
        committed(projectSchema.parse(project)),
      );
      if (!current()) throw Error("The scene review is stale.");
      const response = await fetch("/api/projects", {
        method: "PUT",
        credentials: "same-origin",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          [ORBSIE_ACCOUNT_HEADER]: accountId,
        },
        body: JSON.stringify({
          project,
          baseRevision: expected.revision,
          baseSnapshotToken: expected.snapshotToken,
        }),
        signal,
      });
      const result = await response.json().catch(() => ({}));
      if (current() && response.status === 409 && result.conflict)
        setConflict(result.conflict);
      if (
        !response.ok ||
        result.revision !== project.revision ||
        result.snapshotToken !== expectedSnapshotToken
      )
        throw Error("The verified version could not be synchronized.");
      const remembered = await rememberCloudBaseline(
        project,
        accountId,
        result.revision,
        result.snapshotToken,
        current,
      );
      if (!remembered || !current()) throw Error("The scene review is stale.");
      lastJournalAcknowledgement = {
        revision: result.revision,
        snapshotToken: result.snapshotToken,
      };
    },
  };
}
type AccountUser = { id: string; name: string };
type FollowUp = FollowUpDraft & {
  after: number;
  connectionVersion: number;
  accountVersion: number;
} & (
    | { status: "waiting" | "paused" }
    | { status: "ready" | "sending"; revision: number }
  );

type PendingConnectionSubmission =
  | {
      kind: "campaign";
      text?: string;
      selected?: string | null;
      retrying?: boolean;
      queued?: FollowUp;
      campaignResume?: boolean;
      isCurrent?: () => boolean;
    }
  | {
      kind: "free";
      text: string;
      selected: string | null;
      retrying: boolean;
      queued?: FollowUp;
      isCurrent: () => boolean;
    };

function parseAccountUser(value: unknown): AccountUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  return typeof user.id === "string" &&
    user.id.length > 0 &&
    typeof user.name === "string"
    ? { id: user.id, name: user.name }
    : null;
}

function canonicalizeSnapshot(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeSnapshot);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonicalizeSnapshot(entry)]),
    );
  return value;
}

function sameSnapshot(left: unknown, right: unknown) {
  return (
    JSON.stringify(canonicalizeSnapshot(left)) ===
    JSON.stringify(canonicalizeSnapshot(right))
  );
}

function serializedProjectToken(project: Project) {
  return computeProjectSnapshotToken(JSON.parse(JSON.stringify(project)));
}

/** Settle with the signal's reason when it aborts before the promise settles. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/** How long a notice without actions stays on screen. */
const TOAST_NOTICE_MS = 4000;

// The chat becomes a bottom sheet that can collapse at these sizes.
const COMPACT_SHEET_QUERY =
  "(max-width: 650px), (orientation: landscape) and (max-height: 600px) and (pointer: coarse)";
function subscribeCompactSheet(change: () => void) {
  const query = window.matchMedia(COMPACT_SHEET_QUERY);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
function useCompactSheet() {
  return useSyncExternalStore(
    subscribeCompactSheet,
    () => window.matchMedia(COMPACT_SHEET_QUERY).matches,
    () => false,
  );
}

/** Progress lines a build keeps in view; older ones leave the chat. */
const VISIBLE_PROGRESS_LINES = 3;
// Read only while idle: a build's own objects arrive while it runs.
const idleLaunchBuildOf = (state: OrbState) =>
  !state.building && isLaunchBuild(state);

// Play is the next step after a world's first build until it is played once
// in this tab. Storage can be unavailable; the set then lasts for the page.
const PLAYED_SESSION_PREFIX = "orbsie.played:";
const playedThisPage = new Set<string>();
function playedInSession(projectId: string) {
  if (playedThisPage.has(projectId)) return true;
  try {
    if (sessionStorage.getItem(PLAYED_SESSION_PREFIX + projectId) !== "1")
      return false;
  } catch {
    return false;
  }
  playedThisPage.add(projectId);
  return true;
}
function markPlayedInSession(projectId: string) {
  playedThisPage.add(projectId);
  try {
    sessionStorage.setItem(PLAYED_SESSION_PREFIX + projectId, "1");
  } catch {
    // The page-lifetime set still holds it.
  }
}

/** A short quote of a request for tooltips and chat markers. */
function requestQuote(text: string) {
  const line = text.replace(/\s+/g, " ").trim();
  return `“${line.length > 60 ? `${line.slice(0, 59)}…` : line}”`;
}

function ObjectFinder({
  entities,
  groups,
  selected,
  onSelect,
  onClose,
  inert,
}: {
  entities: Project["entities"];
  groups: Project["groups"];
  selected: string | undefined;
  /** `fromKeyboard` when Enter or Space picked the row. */
  onSelect: (id: string, fromKeyboard: boolean) => void;
  onClose: () => void;
  /** The collapsed sheet hides the finder from focus and touch. */
  inert?: boolean;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const focusedRow = useRef<HTMLButtonElement | null>(null);
  const rows = useMemo(
    () => createObjectFinderRows(entities, groups),
    [entities, groups],
  );
  const results = useMemo(
    () => filterObjectFinderRows(rows, query),
    [rows, query],
  );
  useLayoutEffect(() => {
    const row = focusedRow.current;
    if (!row || row.ownerDocument.activeElement !== row.ownerDocument.body)
      return;

    // A world update can move or remove the focused button.
    focusedRow.current = null;
    (list.current?.contains(row) ? row : input.current)?.focus();
  }, [results]);

  const updateQuery = (value: string) => {
    setQuery(value);
    if (list.current) list.current.scrollTop = 0;
  };
  const clearQuery = () => {
    updateQuery("");
    input.current?.focus();
  };

  return (
    <section
      id="object-finder"
      className="object-finder"
      aria-label="Objects"
      inert={inert}
      onKeyDown={(event) => {
        const { key, target, nativeEvent } = event;
        // Some browsers report the final IME keydown with keyCode 229.
        if (
          event.defaultPrevented ||
          nativeEvent.isComposing ||
          nativeEvent.keyCode === 229
        )
          return;
        if (key === "Escape") {
          event.preventDefault();
          if (query) clearQuery();
          else onClose();
          return;
        }
        if (key !== "ArrowDown" && key !== "ArrowUp") return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
          return;

        if (target === input.current) {
          const first = list.current?.firstElementChild;
          if (key === "ArrowDown" && first instanceof HTMLButtonElement) {
            event.preventDefault();
            first.focus();
          }
          return;
        }
        if (
          !(target instanceof HTMLButtonElement) ||
          target.parentElement !== list.current
        )
          return;

        event.preventDefault();
        event.stopPropagation();
        const next =
          key === "ArrowDown"
            ? target.nextElementSibling
            : target.previousElementSibling;
        if (next instanceof HTMLButtonElement) next.focus();
      }}
    >
      <label htmlFor="object-search">Search objects</label>
      <div className="object-finder-search">
        <input
          id="object-search"
          ref={input}
          type="search"
          placeholder={groups?.length ? "Name, ID or group" : "Name or ID"}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={query}
          onChange={(event) => updateQuery(event.target.value)}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear object search"
            className="icon-button"
            onClick={clearQuery}
          >
            <X size={16} />
          </button>
        )}
      </div>
      <p className="object-finder-status" role="status">
        {query.trim()
          ? results.length
            ? `${results.length} of ${entities.length} objects`
            : "No matching objects"
          : entities.length === 0
            ? "No objects yet"
            : ""}
      </p>
      <div
        className="object-list"
        ref={list}
        tabIndex={-1}
        onFocus={(event) => {
          if (event.target instanceof HTMLButtonElement) {
            focusedRow.current = event.target;
          }
        }}
        onBlur={(event) => {
          const row = event.target;
          if (!(row instanceof HTMLButtonElement) || focusedRow.current !== row)
            return;
          if (event.relatedTarget) {
            focusedRow.current = null;
            return;
          }
          // Let the layout effect recover focus if the blur came from a DOM change.
          queueMicrotask(() => {
            if (
              focusedRow.current === row &&
              row.ownerDocument.activeElement !== row
            ) {
              focusedRow.current = null;
            }
          });
        }}
      >
        {results.map(({ entity, groupPath }) => (
          <button
            key={entity.id}
            type="button"
            aria-label={
              groupPath
                ? `${entity.label}, in ${groupPath.names.join(", ")}, ${entity.stage}`
                : undefined
            }
            aria-current={entity.id === selected ? "true" : undefined}
            // A keyboard activation reports no clicks (detail 0).
            onClick={(event) => onSelect(entity.id, event.detail === 0)}
          >
            <span className="object-finder-row-text">
              {entity.label}
              {groupPath && (
                <span className="object-finder-group-path">
                  {groupPath.names.join(" › ")}
                </span>
              )}
            </span>
            <span className="object-finder-stage">{entity.stage}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function CampaignBuildProgress({
  ready,
  total,
  partial,
  detail,
  startedAt,
  inHud,
  onResume,
  onStop,
}: {
  ready: number;
  total: number;
  partial: boolean;
  detail?: string;
  startedAt?: number;
  inHud?: boolean;
  onResume?: () => void;
  onStop?: () => void;
}) {
  return (
    <div
      className={`campaign-build-progress${inHud ? " game-hud" : ""}`}
      data-campaign-build-progress
    >
      <div
        role="status"
        aria-atomic="true"
        aria-label="Campaign build progress"
      >
        <span>
          {partial && "Partial campaign · "}
          {ready} of {total} levels playable
        </span>
        {detail && <span>{detail}</span>}
      </div>
      {startedAt !== undefined && (
        <AuthoringWaitTime
          key={startedAt}
          since={startedAt - performance.timeOrigin}
        />
      )}
      {onResume && (
        <button
          type="button"
          className="primary campaign-build-action"
          onClick={onResume}
        >
          Build remaining levels
        </button>
      )}
      {onStop && (
        <button
          type="button"
          className="stop-build-button campaign-build-action"
          onClick={onStop}
        >
          <Square size={13} />
          Stop building
        </button>
      )}
    </div>
  );
}

/**
 * The world, given the editor toolbar's camera controls host. The toolbar
 * mounts the host when the workspace opens, which re-renders only this.
 */
function ShellWorld({
  cameraControls,
  ...props
}: Omit<
  NonNullable<ComponentProps<(typeof import("./world"))["default"]>>,
  "cameraControlsHost"
> & {
  cameraControls?: ElementSlot<HTMLDivElement>;
}) {
  const host = useElementSlot(cameraControls ?? noCameraControls);
  return (
    <World {...props} cameraControlsHost={cameraControls ? host : undefined} />
  );
}
const noCameraControls = createElementSlot<HTMLDivElement>();

/**
 * Leave editor Play for Edit. A finished round's result closes with it, so
 * its card does not stay over Edit; campaigns clear theirs in the store.
 */
function leavePlayForEdit(hud: PlayHud) {
  const state = useOrb.getState();
  const finished = (state.won || state.lost) && !state.campaignPlayback;
  if (finished) hud.update();
  state.set({
    playing: false,
    ...(finished && {
      score: [],
      gameScore: 0,
      won: false,
      lost: false,
      reset: state.reset + 1,
    }),
  });
}

export default function Orbsie() {
  // Streamed scene operations re-render the world and the sections that show
  // them, not this shell. Read anything else from the store when it is used.
  const s = useOrb(useShallow(selectShellState));
  useEffect(() => {
    readGenerationDiagnostics();
  }, []);
  const [countdownHud] = useState(createPlayHud);
  const [cameraControlsSlot] = useState(createElementSlot<HTMLDivElement>);
  // The software renderer draws the world without the in-world win burst.
  const [rendererMode, setRendererMode] = useState<
    "webgl" | "software" | "unknown"
  >("unknown");
  // Play HUD values; they are shown only while playing or after a result.
  const playProject = useOrb((state) =>
    state.playing || state.won || state.lost
      ? renderedProject(state)
      : undefined,
  );
  const playingProject = useOrb((state) =>
    state.playing ? state.project : undefined,
  );
  // useCampaignPlayback reads the project only while playing (and plays from
  // the store's project), so the project from mount stands in when idle. If
  // the hook starts reading it while idle, pass the store's project instead.
  const [idlePlaybackProject] = useState(() => useOrb.getState().project);
  const campaign = useCampaignPlayback(
    playingProject ?? idlePlaybackProject,
    s.playing,
    "editor",
  );
  const campaignProgress = campaign.progress;
  const activeGuidance = useOrb(useShallow(activeCampaignGuidance));
  const campaignGuidance =
    activeGuidance ??
    (!campaignProgress && playProject?.game?.instructions
      ? [playProject.game.instructions]
      : undefined);
  const intermission = campaignProgress?.status === "intermission";
  const campaignComplete = campaignProgress?.status === "completed";
  const nextLevel = campaignProgress?.nextLevel;
  const spaceControl = playProject && playerSpaceControl(playProject);
  const lossCountdownName = useStore(
    countdownHud,
    (state) => state.lossCountdownName,
  );
  const playResultOpen =
    intermission ||
    campaignComplete ||
    s.lost ||
    (s.won && !campaignProgress);
  // A win's card waits for the win burst to play out around the avatar;
  // a loss shows its card at once.
  const playResultVisible = useResultCardVisible({
    open: playResultOpen,
    lost: s.lost,
    burst: rendererMode !== "software",
    result: `${s.reset}:${s.won}:${s.lost}:${campaignProgress?.status ?? ""}`,
  });
  // A finished round's card replaces the controls; campaigns keep theirs.
  const playControlsHidden = playResultOpen && !campaignProgress;
  const playResultAction = useRef<HTMLButtonElement>(null);
  // Move focus to the result's primary action unless someone is typing.
  useEffect(() => {
    if (!playResultVisible) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (active.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName))
    )
      return;
    playResultAction.current?.focus({ preventScroll: true });
  }, [playResultVisible, intermission, nextLevel?.ready]);
  const editProjectId = useOrb((state) => editProjectOf(state).id);
  const editSharedSourceId = useOrb(
    (state) => activeCampaignEditView(state)?.sharedSourceId,
  );
  const campaignDefinition = s.projectCampaign;
  const readyCampaignLevels =
    campaignDefinition?.manifest.levels.filter(({ id }) =>
      id === campaignDefinition.manifest.startLevelId
        ? s.projectHasGame
        : campaignDefinition.levels.some((level) => level.id === id),
    ) ?? [];
  const activeCampaignScope = useOrb(
    useShallow((state) => activeCampaignEditView(state)?.scope),
  );
  const selectCampaignEditScope = (
    scope: CampaignFollowUpScope,
    {
      selected,
      leavePlay = false,
    }: { selected?: string | null; leavePlay?: boolean } = {},
  ) => {
    const current = useOrb.getState();
    if (
      current.project.id !== s.projectId ||
      (current.playing && !leavePlay) ||
      current.building ||
      current.readOnly
    )
      return false;
    const view = campaignEditView(current.project, scope);
    if (!view) return false;
    const selection = { projectId: current.project.id, scope };
    rememberCampaignEditSelection(selection);
    current.set({
      ...(leavePlay && { playing: false }),
      campaignEditSelection: selection,
      selected:
        selected === undefined ? view.sharedSourceId : (selected ?? undefined),
    });
    return true;
  };
  const sharedEditModel =
    activeCampaignScope?.kind === "shared-asset"
      ? campaignDefinition?.sharedModels?.find(
          ({ id }) => id === activeCampaignScope.id,
        )
      : undefined;
  // The draft lives outside React state so typing re-renders the composer
  // only. Handlers read it with promptStore.get() when they run.
  const [promptStore] = useState(createPromptStore);
  const setPrompt = promptStore.set;
  const [catalogOpen, setCatalogOpen] = useState(false);
  const catalogDraft = useRef<{
    scopeKey: string;
    text: string;
    mode: CatalogDraftMode;
    visualReference?: CatalogVisualReference;
  }>(null);
  const [followUp, setFollowUpState] = useState<FollowUp | null>(null);
  const followUpRef = useRef<FollowUp | null>(null);
  const setFollowUp = useCallback((entry: FollowUp | null) => {
    writeFollowUpDraft(
      entry && {
        projectId: entry.projectId,
        accountId: entry.accountId,
        text: entry.text,
        selected: entry.selected,
        targetLabel: entry.targetLabel,
        campaignScope: entry.campaignScope,
        attempt: entry.attempt,
      },
    );
    followUpRef.current = entry;
    setFollowUpState(entry);
  }, []);
  const [rendererAvailability, setRendererAvailability] =
    useState<RendererAvailability>("initializing");
  const [graphicsError, setGraphicsError] = useState("");
  const [graphicsAdvisory, setGraphicsAdvisory] = useState(false);
  const [graphicsHelpVisible, setGraphicsHelpVisible] = useState(false);
  const [rendererRetryToken, setRendererRetryToken] = useState(0);
  const rendererAvailabilityRef = useRef<RendererAvailability>("initializing");
  const submittedPrompt = useRef<string | null>(null);
  // The composer can hold a kept build's own request in place of the
  // instruction that continues it. Sending that request, as it is or edited,
  // still continues from the kept objects; clearing the composer or a newer
  // recovery forgets it.
  const keptRequestDraft = useRef<{
    projectId: string;
    continuation: string;
    /**
     * Its recovery was cleared on purpose (Edit request), so no live
     * recovery has to match it.
     */
    withoutRecovery?: true;
  } | null>(null);
  const rememberKeptRequest = useCallback(() => {
    const { generationRecovery: recovery, project } = useOrb.getState();
    const kept = recovery && splitKeptDraftContinuation(recovery.prompt);
    keptRequestDraft.current =
      recovery &&
      kept?.continuation &&
      recovery.projectId === project.id &&
      promptStore.get().trim() === kept.request
        ? { projectId: recovery.projectId, continuation: recovery.prompt }
        : null;
  }, [promptStore]);
  useEffect(
    () =>
      promptStore.subscribe(() => {
        if (!promptStore.get().trim()) keptRequestDraft.current = null;
      }),
    [promptStore],
  );
  const setRendererState = useCallback((next: RendererAvailability) => {
    rendererAvailabilityRef.current = next;
    setRendererAvailability(next);
  }, []);
  const handleRendererReady = useCallback(
    (renderer: "webgl" | "software" = "webgl") => {
      if (rendererAvailabilityRef.current === "unavailable") return;
      setRendererMode(renderer);
      if (renderer === "webgl") {
        setGraphicsError("");
        setGraphicsAdvisory(false);
        setGraphicsHelpVisible(false);
      } else {
        setGraphicsAdvisory(true);
        setGraphicsHelpVisible(true);
      }
      setRendererState("ready");
    },
    [setRendererState],
  );
  const handleRendererFallback = useCallback((message: string) => {
    setGraphicsError(message);
    setGraphicsAdvisory(true);
    setGraphicsHelpVisible(true);
  }, []);
  const handleRendererError = useCallback(
    (message: string) => {
      const current = useOrb.getState();
      const wasBuilding = current.building;
      const interruptedPrompt = wasBuilding ? submittedPrompt.current : null;
      setRendererState("unavailable");
      setGraphicsError(message);
      setGraphicsAdvisory(false);
      setGraphicsHelpVisible(true);
      parcelTransitionController.markRendererUnavailable();
      if (wasBuilding) current.stop();
      // The user's own request, never the instruction that continues a
      // kept build.
      if (wasBuilding && !promptStore.get().trim()) {
        setPrompt(splitKeptDraftContinuation(interruptedPrompt ?? "").request);
        rememberKeptRequest();
      }
      useOrb.getState().set({ notice: "" });
      if (useOrb.getState().phase === "descending")
        useOrb.getState().set({ phase: "editing" });
    },
    [promptStore, rememberKeptRequest, setPrompt, setRendererState],
  );
  const retryRenderer = useCallback(() => {
    if (rendererAvailabilityRef.current !== "unavailable" && !graphicsAdvisory)
      return;
    setGraphicsError("");
    setGraphicsAdvisory(false);
    setGraphicsHelpVisible(false);
    setRendererState("initializing");
    setRendererRetryToken((token) => token + 1);
  }, [graphicsAdvisory, setRendererState]);
  // The composer owns dictation; the shell can still stop it.
  const cancelDictation = useRef<() => void>(() => undefined);
  const [modal, setModal] = useState<"settings" | "share" | "account" | null>(
    null,
  );
  const [pendingConnectionSubmission, setPendingConnectionSubmission] =
    useState<PendingConnectionSubmission | null>(null);
  const closeDialog = () => {
    setPendingConnectionSubmission(null);
    setModal(null);
  };
  const importFile = useRef<HTMLInputElement>(null);
  const importRequest = useRef<AbortController | null>(null);
  const [connection, setConnectionState] = useState<Connection>({
    provider: "openai",
    model: "",
    key: "",
  });
  const activeProvider = useRef(connection.provider);
  const [explicitOpenAI, setExplicitOpenAI] = useState(false);
  const [openAIKeyDraft, setOpenAIKeyDraft] = useState("");
  const openAIValidationRequest = useRef<AbortController | null>(null);
  const connectionVersion = useRef(0);
  const [backgroundReview, setBackgroundReview] = useState(false);
  const [disconnectingProvider, setDisconnectingProvider] = useState(false);
  const setConnection = useCallback((next: Connection, restoring = false) => {
    if (next.provider !== "openai" && next.provider !== "openrouter")
      next = { provider: "openai", model: "", key: "" };
    const providerChanged = activeProvider.current !== next.provider;
    if (providerChanged || (next.provider === "openai" && !next.key)) {
      openAIValidationRequest.current?.abort();
      openAIValidationRequest.current = null;
      modelCatalogRequest.current?.abort();
      modelCatalogRequest.current = null;
      setModels([]);
      setModelsProvider("");
      setModelCatalogLoading(false);
      setModelCatalogError(false);
      if (providerChanged) setOpenAIKeyDraft("");
    }
    activeProvider.current = next.provider;
    connectionVersion.current++;
    if (!restoring) {
      chatGPTRestoreRequest.current?.abort();
      chatGPTRestoreRequest.current = null;
      chatGPTStartupSessionRequest.current?.abort();
      chatGPTStartupSessionRequest.current = null;
      chatGPTStartupConfigRequest.current?.abort();
      chatGPTStartupConfigRequest.current = null;
      setChatGPTStartupNeedsSession(false);
      setChatGPTStartupNeedsConfig(false);
      setChatGPTRestoreStatus("idle");
    }
    setConnectionState(next);
    if (next.provider !== "openrouter" || !next.key) setBackgroundReview(false);
    if (next.provider !== "chatgpt-hosted") clearChatGPTStartupPreference();
  }, []);
  const [oauthBusy, setOAuthBusy] = useState(false);
  const [oauthMessage, setOAuthMessage] = useState("");
  const oauthCompletion = useRef<Promise<string> | null>(null);
  const oauthDraft = useRef<OAuthDraft | null>(null);
  const oauthController = useRef<AbortController | null>(null);
  const oauthEffectInstance = useRef(0);
  async function connectOpenRouter(): Promise<boolean> {
    setOAuthBusy(true);
    setOAuthMessage("");
    try {
      const current = useOrb.getState();
      if (current.building)
        throw Error("Finish or stop generation before connecting.");
      if (current.project.entities.length) {
        current.set({ saved: false });
        await current.save();
        if (!useOrb.getState().saved)
          throw Error("Save your world before connecting.");
      }
      const { authorizationUrl, transaction } = await startOpenRouterOAuth(
        location.origin,
      );
      sessionStorage.setItem(
        OAUTH_DRAFT_KEY,
        encodeOAuthDraft({
          version: 1,
          state: transaction.state,
          createdAt: transaction.createdAt,
          prompt: promptStore.get(),
          projectId: current.project.id,
          selectedId: current.selected,
        }),
      );
      sessionStorage.setItem(OAUTH_PENDING_KEY, JSON.stringify(transaction));
      location.assign(authorizationUrl);
      return true;
    } catch {
      setOAuthBusy(false);
      setOAuthMessage(
        "Could not start sign-in. Check that your world can be saved and try again.",
      );
      return false;
    }
  }
  useEffect(() => {
    if (modal !== "account") {
      setProviderHint("");
      setResetArmed(false);
      return;
    }
    void s.loadDrafts();
    navigator.storage
      ?.estimate?.()
      .then(({ usage }) =>
        setStorageUsage(
          usage && usage > 0
            ? usage >= 1048576
              ? `${Math.round(usage / 1048576)} MB`
              : `${Math.max(1, Math.round(usage / 1024))} KB`
            : "",
        ),
      )
      .catch(() => undefined);
  }, [modal, s.loadDrafts]);
  useEffect(() => {
    const continuation = s.interruptedReviewContinuation;
    if (!continuation || s.building) return;
    const expire = () => {
      const current = useOrb.getState();
      if (
        !current.building &&
        current.interruptedReviewContinuation === continuation &&
        continuation.expiresAt <= Date.now()
      )
        current.set({ interruptedReviewContinuation: undefined });
    };
    const delay = continuation.expiresAt - Date.now();
    if (delay <= 0) {
      expire();
      return;
    }
    const timer = window.setTimeout(expire, delay);
    return () => window.clearTimeout(timer);
  }, [s.building, s.interruptedReviewContinuation]);
  useEffect(() => {
    let current = true;
    const effectInstance = ++oauthEffectInstance.current;
    const version = connectionVersion.current;
    const callbackUrl = new URL(location.href);
    let pendingForCallback: string | null = null;
    let callbackStorageBlocked = false;
    let callbackDisposition = classifyOpenRouterOAuthCallback(
      callbackUrl,
      false,
    );
    if (callbackDisposition === "strip") {
      try {
        pendingForCallback = sessionStorage.getItem(OAUTH_PENDING_KEY);
      } catch {
        pendingForCallback = null;
        callbackStorageBlocked = true;
      }
      callbackDisposition = callbackStorageBlocked
        ? "process"
        : classifyOpenRouterOAuthCallback(
            callbackUrl,
            Boolean(pendingForCallback),
          );
    }
    if (!oauthCompletion.current && callbackDisposition !== "ignore") {
      const original = callbackUrl.href;
      for (const key of [
        "orbsie_oauth",
        "state",
        "code",
        "error",
        "error_description",
      ])
        callbackUrl.searchParams.delete(key);
      history.replaceState(
        history.state,
        "",
        callbackUrl.pathname + callbackUrl.search + callbackUrl.hash,
      );

      if (callbackDisposition === "process") {
        // Consume the same-tab transaction before validation so no callback
        // can exchange it twice, even after a reload or Strict Mode rehearsal.
        let pending: string | null = pendingForCallback;
        let draft: string | null = null;
        let storageBlocked = callbackStorageBlocked;
        if (!storageBlocked) {
          try {
            if (pending === null)
              pending = sessionStorage.getItem(OAUTH_PENDING_KEY);
            sessionStorage.removeItem(OAUTH_PENDING_KEY);
            draft = sessionStorage.getItem(OAUTH_DRAFT_KEY);
            sessionStorage.removeItem(OAUTH_DRAFT_KEY);
          } catch {
            storageBlocked = true;
          }
        }

        let callback: ReturnType<typeof consumeOpenRouterOAuthCallback> | null =
          null;
        let callbackError: unknown;
        if (!storageBlocked) {
          let transaction:
            Parameters<typeof consumeOpenRouterOAuthCallback>[1] | null = null;
          try {
            if (!pending) throw Error("Missing sign-in attempt.");
            transaction = JSON.parse(pending);
          } catch (error) {
            callbackError = error;
          }
          if (transaction) {
            const receivedAt = Date.now();
            try {
              const binding = validateOpenRouterOAuthDraftCallback(
                original,
                transaction,
                receivedAt,
              );
              oauthDraft.current = decodeOAuthDraft(draft, binding, receivedAt);
              if (oauthDraft.current) setPrompt(oauthDraft.current.prompt);
            } catch {
              // Invalid or mismatched callbacks must not restore another draft.
            }
            try {
              callback = consumeOpenRouterOAuthCallback(
                original,
                transaction,
                receivedAt,
              );
            } catch (error) {
              callbackError = error;
            }
          }
        }
        if (storageBlocked)
          oauthCompletion.current = Promise.reject(
            Error(OAUTH_STORAGE_MESSAGE),
          );
        else {
          const controller = new AbortController();
          oauthController.current = controller;
          oauthCompletion.current = Promise.resolve().then(() => {
            if (callbackError) throw callbackError;
            if (!callback) throw Error("Missing sign-in attempt.");
            return exchangeOpenRouterCode({
              callback,
              signal: controller.signal,
            });
          });
        }
      }
    }
    if (oauthCompletion.current) {
      setOAuthBusy(true);
      void oauthCompletion.current
        .then((key) => {
          if (!current || connectionVersion.current !== version) return;
          setConnection({ provider: "openrouter", key, model: "" });
          setOAuthMessage("OpenRouter connected.");
          setModal("settings");
        })
        .catch((error) => {
          if (!current) return;
          setOAuthMessage(
            error instanceof Error && error.message === OAUTH_STORAGE_MESSAGE
              ? OAUTH_STORAGE_MESSAGE
              : "OpenRouter sign-in expired or could not be completed. Try connecting again.",
          );
          setModal("settings");
        })
        .finally(() => {
          if (current) {
            setOAuthBusy(false);
            oauthController.current = null;
            oauthCompletion.current = null;
          }
        });
    }
    const abortOnPageHide = () => {
      current = false;
      oauthController.current?.abort();
    };
    const recoverFromPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !oauthController.current) return;
      // A callback has already been consumed before this exchange began. If
      // the page entered BFCache, let the user start a fresh transaction
      // rather than leaving the controls locked or retrying the old code.
      current = false;
      oauthController.current?.abort();
      oauthController.current = null;
      oauthCompletion.current = null;
      setOAuthBusy(false);
      setOAuthMessage("OpenRouter sign-in was interrupted. Try again.");
      setModal("settings");
    };
    window.addEventListener("pagehide", abortOnPageHide);
    window.addEventListener("pageshow", recoverFromPageShow);
    return () => {
      current = false;
      window.removeEventListener("pagehide", abortOnPageHide);
      window.removeEventListener("pageshow", recoverFromPageShow);
      // Strict Mode rehearses an effect with cleanup followed immediately by
      // a second setup. Defer cancellation so rehearsal does not abort the
      // consumed callback; a real unmount has no replacement setup.
      queueMicrotask(() => {
        if (oauthEffectInstance.current === effectInstance)
          oauthController.current?.abort();
      });
    };
  }, []);
  useEffect(() => {
    const draft = oauthDraft.current;
    if (!draft || draft.projectId !== s.projectId) return;
    if (
      draft.selectedId &&
      editProjectOf(useOrb.getState()).entities.some(
        (entity) => entity.id === draft.selectedId,
      )
    )
      s.set({ selected: draft.selectedId });
    oauthDraft.current = null;
  }, [s.projectId]);
  const [trial, setTrial] = useState({
    enabled: false,
    remaining: 0,
    limit: 0,
    // The shared daily pool, not this visitor's allowance, is empty.
    capacity: false,
  });
  // False until the free allowance has been checked once.
  const trialChecked = useRef(false);
  const freeAllowancePercent =
    trial.limit > 0
      ? Math.min(100, Math.round((trial.remaining / trial.limit) * 100))
      : 0;
  const refreshTrial = async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/trial", { cache: "no-store", signal });
      if (!response.ok) throw Error("Allowance unavailable");
      const data = await response.json();
      const next = {
        enabled: data.enabled === true,
        remaining: Number.isInteger(data.remaining)
          ? Math.max(0, data.remaining)
          : 0,
        limit: Number.isInteger(data.limit) && data.limit > 0 ? data.limit : 0,
        capacity: data.capacity === true,
        offline: false,
      };
      trialChecked.current = true;
      // A build checks the allowance as it starts and ends; an unchanged
      // allowance does not re-render the shell.
      setTrial((current) => keepUnchanged(current, next));
      return next;
    } catch {
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      const unavailable = {
        enabled: false,
        remaining: 0,
        limit: 0,
        capacity: false,
        offline,
      };
      // A cancelled or timed-out check says nothing about the allowance.
      if (signal?.aborted) return { ...unavailable, aborted: true };
      trialChecked.current = true;
      setTrial((current) => keepUnchanged(current, unavailable));
      return unavailable;
    }
  };
  const [sheet, setSheet] = useState(true);
  const [shareLink, setShareLink] = useState<ProjectValue<{
    revision: number;
    url: string;
  }> | null>(null);
  const projectShareLink = scopedValue(shareLink, s.projectId);
  const shareLinkCurrent = useOrb(
    (state) => projectShareLink?.revision === state.project.revision,
  );
  const shareUrl =
    shareLinkCurrent && projectShareLink ? projectShareLink.url : "";
  const [modalError, setModalError] = useState("");
  const [modalNotice, setModalNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [modelsProvider, setModelsProvider] = useState("");
  const [modelCatalogCache, setModelCatalogCache] = useState<
    Record<string, CatalogModel[]>
  >({});
  const [modelCatalogLoading, setModelCatalogLoading] = useState(false);
  const [modelCatalogError, setModelCatalogError] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const visibleModels = (
    modelsProvider === connection.provider ? models : []
  ).filter((model) =>
    `${model.name} ${model.id}`
      .toLowerCase()
      .includes(modelSearch.trim().toLowerCase()),
  );
  const [capabilities, setCapabilities] = useState({
    accounts: false,
    publishing: false,
    google: false,
    isAdmin: false,
    chatgptHosted: false,
    chatgptGeneration: false,
    authoringReview: false,
    extendedAuthoring: false,
    durableBackgroundReview: false,
    groundedAuthoringProgress: false,
    authoringPlan: false,
    authoringCheckpoints: false,
    freeGenerationProvider: null as string | null,
    freeGenerationModel: null as string | null,
  });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [extendedAuthoring, setExtendedAuthoring] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [signup, setSignup] = useState(false);
  const [providerHint, setProviderHint] = useState("");
  const [chatGPTStartRequest, setChatGPTStartRequest] = useState(0);
  const [chatGPTModels, setChatGPTModels] = useState<ChatGPTModelOption[]>([]);
  const [chatGPTModelsStatus, setChatGPTModelsStatus] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const chatGPTModelsRequest = useRef<AbortController | null>(null);
  const [chatGPTRestoreStatus, setChatGPTRestoreStatus] =
    useState<ChatGPTRestoreStatus>("idle");
  const [chatGPTPreferredTier, setChatGPTPreferredTier] =
    useState<ChatGPTPresetLabel | null>(null);
  const chatGPTRestoreRequest = useRef<AbortController | null>(null);
  const chatGPTStartupSessionRequest = useRef<AbortController | null>(null);
  const chatGPTStartupConfigRequest = useRef<AbortController | null>(null);
  const [chatGPTStartupNeedsSession, setChatGPTStartupNeedsSession] =
    useState(false);
  const [chatGPTStartupNeedsConfig, setChatGPTStartupNeedsConfig] =
    useState(false);
  const previousConnectionProvider = useRef(connection.provider);
  const modelCatalogRequest = useRef<AbortController | null>(null);
  const [storageUsage, setStorageUsage] = useState("");
  const [resetArmed, setResetArmed] = useState(false);
  const [user, setUser] = useState<AccountUser | null>(null);
  const providerSession = useRef<Promise<ProviderSessionUser> | null>(null);
  const providerSessionController = useRef<AbortController | null>(null);
  const [cloudBaseline, setCloudBaseline] = useState<ProjectValue<{
    revision: number;
    snapshotToken: string;
  }> | null>(null);
  const cloudVersion = scopedValue(cloudBaseline, s.projectId);
  const cloudRevision = cloudVersion?.revision ?? null;
  const [cloudProjects, setCloudProjects] = useState<CloudProject[]>([]);
  const [conflict, setConflict] = useState<CloudProject | null>(null);
  const [publicationRecord, setPublicationRecord] =
    useState<ProjectValue<Publication | null> | null>(null);
  const [publicationPhase, setPublicationPhase] = useState<
    "saving" | "publishing" | null
  >(null);
  const [publicationError, setPublicationError] = useState("");
  const publicationRequest = useRef<{
    controller: AbortController;
    savingInCloud: boolean;
    submitted: boolean;
  } | null>(null);
  const cancelPublication = useCallback(() => {
    const request = publicationRequest.current;
    if (!request) return;
    publicationRequest.current = null;
    request.controller.abort();
    setPublicationPhase(null);
  }, []);
  const publishing = publicationPhase !== null;
  const publicationRequestVersion = useRef(0);
  const publication = scopedValue(publicationRecord, s.projectId);
  const publicationChecked = publicationRecord?.projectId === s.projectId;
  const publicationNeedsPolling =
    publication != null && publicationPending(publication);
  const publicationInProgress =
    publicationNeedsPolling && !publication?.retryable;
  const releaseRevisionCurrent = useOrb(
    (state) => publication?.release?.revision === state.project.revision,
  );
  const releaseCandidate =
    !s.building && publication?.state === "READY" && releaseRevisionCurrent
      ? publication.release
      : undefined;
  const servedSnapshotToken = releaseCandidate?.snapshotToken;
  const [releaseCheck, setReleaseCheck] = useState<{
    project: Project;
    servedSnapshotToken: string;
    matches: boolean;
  } | null>(null);
  const releaseCheckCurrent = useOrb(
    (state) => releaseCheck?.project === state.project,
  );
  const checkedRelease =
    releaseCheckCurrent &&
    releaseCheck?.servedSnapshotToken === servedSnapshotToken
      ? releaseCheck
      : null;
  const checkingRelease = Boolean(servedSnapshotToken && !checkedRelease);
  const currentRelease = checkedRelease?.matches ? releaseCandidate : undefined;
  // The world to compare with the release, while the share dialog shows it.
  const releaseProject = useOrb((state) =>
    modal === "share" && servedSnapshotToken ? state.project : undefined,
  );
  useEffect(() => {
    const project = releaseProject;
    if (!project || !servedSnapshotToken) return;
    let active = true;
    void (async () => {
      let matches = false;
      try {
        const publicSnapshot = { ...committed(project), messages: [] };
        matches =
          (await serializedProjectToken(publicSnapshot)) ===
          servedSnapshotToken;
      } catch {
        // Keep the existing release link and let the creator publish this draft.
      }
      if (active) setReleaseCheck({ project, servedSnapshotToken, matches });
    })();
    return () => {
      active = false;
    };
  }, [releaseProject, servedSnapshotToken]);
  let publishLabel = "Publish Orb";
  if (publication?.state === "READY") publishLabel = "Publish updated Orb";
  else if (publication) publishLabel = "Retry publication";
  if (!user) publishLabel = "Sign in to publish";
  else if (!publicationChecked || checkingRelease)
    publishLabel = "Checking publication…";
  else if (publicationPhase === "saving")
    publishLabel = "Saving to your account…";
  else if (publicationPhase === "publishing") publishLabel = "Publishing…";
  else if (publicationInProgress) publishLabel = "Publication in progress";
  const rememberPublication = useCallback(
    (projectId: string, value: Publication | null) => {
      setPublicationRecord((previous) => {
        const release =
          value?.release ?? scopedValue(previous, projectId)?.release;
        return { projectId, value: value && { ...value, release } };
      });
    },
    [],
  );
  const projectScope = useRef(createProjectScope(s.projectId));
  const accountGeneration = useRef(0);
  useEffect(() => {
    const providerChanged =
      previousConnectionProvider.current !== connection.provider;
    previousConnectionProvider.current = connection.provider;
    activeProvider.current = connection.provider;
    modelCatalogRequest.current?.abort();
    modelCatalogRequest.current = null;
    setModelCatalogLoading(false);
    if (connection.provider !== "chatgpt-hosted") {
      chatGPTModelsRequest.current?.abort();
      chatGPTModelsRequest.current = null;
      setChatGPTModels([]);
      setChatGPTModelsStatus("idle");
      if (providerChanged) {
        chatGPTRestoreRequest.current?.abort();
        chatGPTRestoreRequest.current = null;
        setChatGPTRestoreStatus("idle");
      }
    }
  }, [connection.provider]);
  useEffect(
    () => () => {
      modelCatalogRequest.current?.abort();
      openAIValidationRequest.current?.abort();
      chatGPTModelsRequest.current?.abort();
      chatGPTRestoreRequest.current?.abort();
      chatGPTStartupSessionRequest.current?.abort();
      chatGPTStartupConfigRequest.current?.abort();
    },
    [],
  );
  const captureCloudRequest = () => {
    const inProject = projectScope.current.capture();
    const generation = accountGeneration.current;
    return () => inProject() && generation === accountGeneration.current;
  };
  const persistCloudSaveAcknowledgement = async (
    project: Project,
    accountId: string,
    { revision, snapshotToken }: CloudBaseline,
    shouldPersist: () => boolean,
  ) => {
    try {
      await resolveEditorCatalogForProjects([project]);
      if (!shouldPersist()) return;
      const acknowledgement = await createCloudSaveAcknowledgement(
        project,
        accountId,
        revision,
        snapshotToken,
      );
      if (shouldPersist())
        writeCloudSaveAcknowledgement(window.localStorage, acknowledgement);
    } catch {
      // When storage or hashing is unavailable, local history can still prove
      // ancestry for a first cloud save.
    }
  };
  const rememberCloudBaseline = async (
    project: Project,
    accountId: string,
    revision: number,
    snapshotToken: string,
    isCurrent: () => boolean,
  ) => {
    const value = { revision, snapshotToken };
    if (!isCurrent()) return false;
    setCloudBaseline({ projectId: project.id, value });
    await persistCloudSaveAcknowledgement(project, accountId, value, isCurrent);
    return isCurrent();
  };
  const resolveCloudJournalBaseline = async (
    project: Project,
    accountId: string,
    accountVersion: number,
    options: {
      allowMissing?: boolean;
      buildResume?: CloudBuildResume;
      pendingAccountSave?: PendingAccountBuildSave;
      continuation?: NonNullable<
        ReturnType<typeof useOrb.getState>["interruptedReviewContinuation"]
      >;
      signal?: AbortSignal;
    } = {},
  ): Promise<CloudBaseline | null> => {
    const stillCurrent = () => {
      const state = useOrb.getState();
      return (
        accountGeneration.current === accountVersion &&
        state.project.id === project.id &&
        state.project.revision === project.revision &&
        (!options.buildResume ||
          state.generationRecovery?.cloudBuildResume === options.buildResume) &&
        (!options.pendingAccountSave ||
          (state.project === project &&
            state.generationRecovery?.pendingAccountSave ===
              options.pendingAccountSave)) &&
        (!options.continuation ||
          state.interruptedReviewContinuation === options.continuation)
      );
    };
    const assertCurrentScene = async (expectedDigest?: string) => {
      if (!stillCurrent())
        throw Error(
          "The account or saved scene changed during cloud recovery.",
        );
      let binding: Awaited<ReturnType<typeof createSceneBinding>>;
      try {
        binding = await createSceneBinding(
          committed(useOrb.getState().project),
        );
      } catch {
        throw Error(
          "The saved scene could not be verified for cloud recovery.",
        );
      }
      if (!stillCurrent())
        throw Error(
          "The account or saved scene changed during cloud recovery.",
        );
      if (expectedDigest && binding.digest !== expectedDigest)
        throw Error("The saved scene changed during cloud recovery.");
      return binding;
    };

    const localBinding = await assertCurrentScene();
    const savedProject = committed(project);
    if (options.pendingAccountSave)
      await assertPendingAccountBuildSnapshot(
        options.pendingAccountSave,
        savedProject,
        accountId,
      );
    const current = useOrb.getState();
    if (
      options.allowMissing &&
      !options.pendingAccountSave &&
      !current.saved &&
      project.revision === 0 &&
      project.entities.length === 0 &&
      project.messages.length === 0
    ) {
      await assertCurrentScene(localBinding.digest);
      return null;
    }
    // Before a build, each request gets its own time budget and Cancel stops
    // any step, so a slow chain of quick checks never fails as a whole.
    const requestSignal = () =>
      options.signal ? preflightRequestSignal(options.signal) : undefined;
    const tooSlow = (signal: AbortSignal | undefined) =>
      preflightTimedOut(signal, options.signal)
        ? Error(
            "Checking your cloud save took too long. Your prompt is still here, so try again.",
          )
        : undefined;
    const cancellable = <T,>(promise: Promise<T>) =>
      options.signal ? untilAborted(promise, options.signal) : promise;
    const projectSignal = requestSignal();
    let response: Response;
    try {
      response = await fetch(
        `/api/projects?id=${encodeURIComponent(project.id)}`,
        {
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          headers: { [ORBSIE_ACCOUNT_HEADER]: accountId },
          signal: projectSignal,
        },
      );
    } catch {
      throw (
        tooSlow(projectSignal) ??
        Error("Cloud recovery could not verify the saved world.")
      );
    }
    if (!stillCurrent())
      throw Error("The account or saved scene changed during cloud recovery.");
    if (
      response.status === 404 &&
      options.allowMissing &&
      !options.buildResume &&
      !options.pendingAccountSave
    ) {
      await assertCurrentScene(localBinding.digest);
      return null;
    }
    if (response.status === 404)
      throw Error("The saved world has no available cloud checkpoint.");
    if (!response.ok)
      throw Error("Cloud recovery could not verify the saved world.");
    const data = (await response.json().catch(() => null)) as {
      project?: {
        id?: unknown;
        revision?: unknown;
        snapshotToken?: unknown;
        snapshot?: unknown;
      };
    } | null;
    const slowSnapshot = data === null ? tooSlow(projectSignal) : undefined;
    if (slowSnapshot) throw slowSnapshot;
    if (!stillCurrent())
      throw Error("The account or saved scene changed during cloud recovery.");
    const remote = data?.project;
    const catalogSignal = requestSignal();
    try {
      await resolveEditorCatalogForProjects([remote?.snapshot], catalogSignal);
    } catch (error) {
      throw tooSlow(catalogSignal) ?? error;
    }
    if (!stillCurrent())
      throw Error("The account or saved scene changed during cloud recovery.");
    const parsedSnapshot = projectSchema.safeParse(remote?.snapshot);
    if (
      !remote ||
      remote.id !== project.id ||
      !Number.isInteger(remote.revision) ||
      typeof remote.snapshotToken !== "string" ||
      !/^[a-f0-9]{64}$/.test(remote.snapshotToken) ||
      !parsedSnapshot.success ||
      parsedSnapshot.data.id !== project.id ||
      parsedSnapshot.data.revision !== remote.revision
    )
      throw Error("Cloud recovery returned an invalid saved-world checkpoint.");
    const baseline = {
      revision: remote.revision as number,
      snapshotToken: remote.snapshotToken,
    };
    if (sameSnapshot(parsedSnapshot.data, savedProject)) {
      await assertCurrentScene(localBinding.digest);
      await rememberCloudBaseline(
        parsedSnapshot.data,
        accountId,
        baseline.revision,
        baseline.snapshotToken,
        stillCurrent,
      );
      return baseline;
    }

    let run: Awaited<ReturnType<typeof latestCloudGenerationRun>>;
    const runSignal = requestSignal();
    try {
      run = await latestCloudGenerationRun(project.id, runSignal);
    } catch {
      throw (
        tooSlow(runSignal) ??
        Error("The cloud recovery checkpoint could not be verified.")
      );
    }
    await assertCurrentScene(localBinding.digest);
    if (options.pendingAccountSave) {
      assertPendingAccountBuildBase(
        options.pendingAccountSave,
        savedProject,
        baseline,
        run,
      );
      return baseline;
    }
    if (options.buildResume) {
      const resume = options.buildResume;
      assertCloudBuildResume(resume, project, accountId, baseline, run);
      // Resuming a build can read several checkpoints; only Cancel stops it.
      await cancellable(
        cloudBuildRecoveryProject(
          resume,
          savedProject,
          run,
          readCloudGenerationCheckpoint,
        ),
      );
      if (!stillCurrent())
        throw Error(
          "The account or saved scene changed during cloud recovery.",
        );
      const settled = await cancellable(settleCloudGenerationRecovery(run));
      assertCloudBuildResume(resume, project, accountId, baseline, settled);
      await assertCurrentScene(localBinding.digest);
      return baseline;
    }
    const keptBase = matchingKeptCloudBase(
      useOrb.getState().draftHistory[project.id],
      savedProject,
    );
    if (keptBase) {
      // Objects kept from an interrupted run are acknowledged operations on
      // top of the save that run started from, so they continue from it. Only
      // that run (which this tab already stopped) is ever settled here.
      const settled =
        run.state === "running" && run.id === keptBase.runId
          ? await cancellable(settleCloudGenerationRecovery(run))
          : run;
      assertKeptDraftCloudBase(
        keptBase,
        savedProject,
        accountId,
        baseline,
        settled,
      );
      await assertCurrentScene(localBinding.digest);
      return baseline;
    }
    if (
      run.state !== "complete" ||
      run.projectId !== project.id ||
      run.checkpoint.id !== project.id ||
      !run.cloudBaselineCurrent ||
      run.baseRevision !== baseline.revision
    )
      throw Error(
        "A newer cloud save exists or the recovery checkpoint is no longer current. Open the latest account world before continuing.",
      );
    let checkpointBinding: Awaited<ReturnType<typeof createSceneBinding>>;
    try {
      checkpointBinding = await createSceneBinding(run.checkpoint);
    } catch {
      throw Error("The cloud recovery checkpoint could not be verified.");
    }
    const latestLocalBinding = await assertCurrentScene(localBinding.digest);
    if (checkpointBinding.digest !== latestLocalBinding.digest)
      throw Error(
        "The saved scene no longer matches its cloud recovery checkpoint. Open the latest account world before continuing.",
      );
    await rememberCloudBaseline(
      parsedSnapshot.data,
      accountId,
      baseline.revision,
      baseline.snapshotToken,
      stillCurrent,
    );
    return baseline;
  };
  const clearAccountState = () => {
    providerSessionController.current?.abort();
    providerSessionController.current = null;
    providerSession.current = null;
    chatGPTRestoreRequest.current?.abort();
    chatGPTRestoreRequest.current = null;
    chatGPTStartupSessionRequest.current?.abort();
    chatGPTStartupSessionRequest.current = null;
    chatGPTStartupConfigRequest.current?.abort();
    chatGPTStartupConfigRequest.current = null;
    setChatGPTStartupNeedsSession(false);
    setChatGPTStartupNeedsConfig(false);
    setChatGPTRestoreStatus("idle");
    setChatGPTPreferredTier(null);
    clearChatGPTStartupPreference();
    connectionVersion.current++;
    accountGeneration.current++;
    if (
      connection.provider === "openai" ||
      connection.provider === "chatgpt-hosted"
    ) {
      if (connection.provider === "openai" && useOrb.getState().building)
        s.stop();
      setOpenAIKeyDraft("");
      setConnection({ provider: "openai", model: "", key: "" });
    }
    setCloudBaseline(null);
    setCloudProjects([]);
    setConflict(null);
    setPublicationRecord(null);
    cancelPublication();
    setPublicationError("");
    setShareLink(null);
    setModalError("");
  };

  const ensureProviderSession = useCallback(() => {
    if (providerSession.current) return providerSession.current;
    const generation = accountGeneration.current;
    const controller = new AbortController();
    providerSessionController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    const promise = (async () => {
      const response = await fetch("/api/provider-session", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        throw Error("Could not start a private Orbsie session.");
      }
      if (!response.ok)
        throw Error("Could not start a private Orbsie session.");
      const user = parseProviderSessionUser(
        data && typeof data === "object"
          ? (data as { user?: unknown }).user
          : undefined,
      );
      if (!user) throw Error("Could not start a private Orbsie session.");
      if (generation !== accountGeneration.current)
        throw Error("Could not start a private Orbsie session.");
      setUser(user);
      return user;
    })();
    providerSession.current = promise;
    void promise.then(
      () => {
        window.clearTimeout(timeout);
        if (providerSessionController.current === controller)
          providerSessionController.current = null;
        if (providerSession.current === promise) providerSession.current = null;
      },
      () => {
        window.clearTimeout(timeout);
        if (providerSessionController.current === controller)
          providerSessionController.current = null;
        if (providerSession.current === promise) providerSession.current = null;
      },
    );
    return promise;
  }, []);
  const consumeChatGPTStartRequest = useCallback(
    () => setChatGPTStartRequest(0),
    [],
  );

  const loadProviderModels = useCallback(
    (provider: string, force = false) => {
      if (provider !== "openrouter") return;
      const showCatalog = (catalog: CatalogModel[]) => {
        setModelsProvider(provider);
        setModels(catalog);
        setConnectionState((current) => {
          if (current.provider !== provider) return current;
          const model = modelForCatalog(provider, current.model, catalog);
          return model === current.model ? current : { ...current, model };
        });
      };
      const cached = modelCatalogCache[provider];
      if (!force && cached) {
        modelCatalogRequest.current?.abort();
        modelCatalogRequest.current = null;
        showCatalog(cached);
        setModelCatalogLoading(false);
        setModelCatalogError(false);
        return;
      }
      modelCatalogRequest.current?.abort();
      modelCatalogRequest.current = null;
      const controller = new AbortController();
      modelCatalogRequest.current = controller;
      const generation = accountGeneration.current;
      setModelsProvider(provider);
      setModels([]);
      setModelCatalogLoading(true);
      setModelCatalogError(false);
      void fetch(`/api/models?provider=${provider}`, {
        signal: controller.signal,
        credentials: "same-origin",
        cache: "no-store",
      })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw Error(data.error);
          return data;
        })
        .then((data) => {
          if (
            !isCurrentCatalogRequest(
              controller,
              modelCatalogRequest.current,
              generation,
              accountGeneration.current,
              provider,
              activeProvider.current,
            )
          )
            return;
          const next = parseCatalogModels(data.models);
          if (!next) throw Error("Model catalog invalid");
          setModelCatalogCache((current) => ({ ...current, [provider]: next }));
          showCatalog(next);
        })
        .catch(() => {
          if (
            isCurrentCatalogRequest(
              controller,
              modelCatalogRequest.current,
              generation,
              accountGeneration.current,
              provider,
              activeProvider.current,
            )
          )
            setModelCatalogError(true);
        })
        .finally(() => {
          if (
            isCurrentCatalogRequest(
              controller,
              modelCatalogRequest.current,
              generation,
              accountGeneration.current,
              provider,
              activeProvider.current,
            )
          ) {
            modelCatalogRequest.current = null;
            setModelCatalogLoading(false);
          }
        });
    },
    [modelCatalogCache],
  );

  const validateOpenAIConnection = async () => {
    if (activeProvider.current !== "openai" || s.building) return;
    const key = openAIKeyDraft.trim();
    const controller = new AbortController();
    openAIValidationRequest.current?.abort();
    openAIValidationRequest.current = controller;
    const generation = accountGeneration.current;
    const current = () =>
      isCurrentCatalogRequest(
        controller,
        openAIValidationRequest.current,
        generation,
        accountGeneration.current,
        "openai",
        activeProvider.current,
      );
    setExplicitOpenAI(true);
    setModalNotice("");
    setModelCatalogLoading(true);
    setModelCatalogError(false);
    try {
      const response = await fetch(
        "/api/models",
        openAIModelCatalogRequest(key, controller.signal),
      );
      if (!response.ok) throw Error("Key verification failed.");
      const result = await response.json();
      if (!current()) return;
      const catalog = parseOpenAIModelCatalog(result?.models);
      if (!catalog) throw Error("Model catalog invalid.");
      if (!catalog.length) {
        setModalNotice("This OpenAI API key has no available Orbsie models.");
        return;
      }
      const model = modelForCatalog("openai", "", catalog);
      setConnection({ provider: "openai", model, key, effort: "low" });
      setOpenAIKeyDraft("");
      setModelsProvider("openai");
      setModels(catalog);
      setModalNotice(
        model
          ? "OpenAI API key verified."
          : "OpenAI API key verified. Choose an available model.",
      );
    } catch {
      if (!current()) return;
      setModelCatalogError(true);
      setModalNotice(
        "Could not verify the OpenAI API key. Check your key and API access, then try again.",
      );
    } finally {
      if (current()) {
        openAIValidationRequest.current = null;
        setModelCatalogLoading(false);
      }
    }
  };
  const chooseOpenAI = () => {
    setExplicitOpenAI(true);
    if (connection.provider !== "openai") {
      setModalNotice("");
      setConnection({ provider: "openai", model: "", key: "" });
    }
  };

  const loadChatGPTModels = useCallback(
    (force = false) => {
      if (!force && chatGPTModelsStatus === "ready") return;
      chatGPTModelsRequest.current?.abort();
      const controller = new AbortController();
      chatGPTModelsRequest.current = controller;
      const generation = accountGeneration.current;
      setChatGPTModelsStatus("loading");
      void fetch("/api/chatgpt/models", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw Error("ChatGPT model catalog unavailable");
          return data;
        })
        .then((data) => {
          if (
            controller.signal.aborted ||
            generation !== accountGeneration.current ||
            activeProvider.current !== "chatgpt-hosted" ||
            chatGPTModelsRequest.current !== controller
          )
            return;
          const next = parseChatGPTModels(data);
          if (!next) throw Error("ChatGPT model catalog invalid");
          setChatGPTModels(next);
          setChatGPTModelsStatus("ready");
        })
        .catch(() => {
          if (
            !controller.signal.aborted &&
            generation === accountGeneration.current &&
            activeProvider.current === "chatgpt-hosted" &&
            chatGPTModelsRequest.current === controller
          )
            setChatGPTModelsStatus("error");
        });
    },
    [chatGPTModelsStatus],
  );

  const beginChatGPTStartupRestore = useCallback(
    (
      preference: ChatGPTStartupPreference,
      expectedVersion = connectionVersion.current,
      expectedProvider = activeProvider.current,
    ) => {
      chatGPTRestoreRequest.current?.abort();
      const controller = new AbortController();
      chatGPTRestoreRequest.current = controller;
      const generation = accountGeneration.current;
      setChatGPTPreferredTier(preference.tier);
      setChatGPTStartupNeedsSession(false);
      setChatGPTStartupNeedsConfig(false);
      setChatGPTRestoreStatus("restoring");
      const startedAt = performance.now();
      const stageDurations: Partial<Record<"status" | "models", number>> = {};
      const isCurrent = () =>
        !controller.signal.aborted &&
        chatGPTRestoreRequest.current === controller &&
        generation === accountGeneration.current &&
        expectedVersion === connectionVersion.current &&
        expectedProvider === activeProvider.current;
      void restoreChatGPTStartup({
        preference,
        fetcher: async (input, init) => {
          const stage = input.endsWith("/models") ? "models" : "status";
          const stageStartedAt = performance.now();
          try {
            return await fetch(input, init);
          } finally {
            stageDurations[stage] = performance.now() - stageStartedAt;
          }
        },
        signal: controller.signal,
        isCurrent,
        parseStatus: (value) => {
          const snapshot = parseChatGPTSnapshot(value);
          return snapshot ? { authStatus: snapshot.authStatus } : null;
        },
        parseModels: (value) => parseChatGPTModels(value),
      })
        .then((result: ChatGPTStartupRestoreResult) => {
          if (!isCurrent() || result.kind === "stale") return;
          const durationMs = performance.now() - startedAt;
          const stageDuration = (stage: "status" | "models") =>
            Math.max(0, Math.floor(stageDurations[stage] ?? durationMs));
          if (result.kind === "transient") {
            recordStartupDiagnostic({
              stage: result.stage === "models" ? "catalog" : "status",
              outcome: "transient",
              tier: preference.tier,
              durationMs: stageDuration(result.stage),
            });
          } else if (result.kind === "reconnect") {
            recordStartupDiagnostic({
              stage: result.stage === "models" ? "catalog" : "status",
              outcome: "reconnect",
              tier: preference.tier,
              durationMs: stageDuration(result.stage),
            });
          } else {
            recordStartupDiagnostic({
              stage: "status",
              outcome: "ready",
              tier: preference.tier,
              durationMs: stageDuration("status"),
            });
            recordStartupDiagnostic({
              stage: "catalog",
              outcome:
                result.kind === "selection-required"
                  ? "selection-required"
                  : "ready",
              tier: preference.tier,
              durationMs: stageDuration("models"),
            });
          }
          chatGPTRestoreRequest.current = null;
          if (result.kind === "restored") {
            setChatGPTModels(result.models as ChatGPTModelOption[]);
            setChatGPTModelsStatus("ready");
            setChatGPTRestoreStatus("idle");
            setConnection(
              {
                provider: "chatgpt-hosted",
                model: result.model,
                effort: result.effort,
                quality: result.tier,
                key: "",
              },
              true,
            );
            return;
          }
          if (result.kind === "selection-required") {
            setChatGPTModels(result.models as ChatGPTModelOption[]);
            setChatGPTModelsStatus("ready");
            setConnection(
              {
                provider: "chatgpt-hosted",
                model: "",
                quality: result.tier,
                key: "",
              },
              true,
            );
            setChatGPTRestoreStatus("selection-required");
            return;
          }
          setChatGPTRestoreStatus(
            result.kind === "transient" ? "transient" : "reconnect",
          );
        })
        .catch(() => {
          if (!isCurrent()) return;
          chatGPTRestoreRequest.current = null;
          recordStartupDiagnostic({
            stage: "status",
            outcome: "transient",
            tier: preference.tier,
            durationMs: performance.now() - startedAt,
          });
          setChatGPTRestoreStatus("transient");
        });
    },
    [setConnection],
  );

  const restoreChatGPTStartupSession = useCallback(
    (
      preference: ChatGPTStartupPreference,
      expectedVersion = connectionVersion.current,
      expectedProvider = activeProvider.current,
    ) => {
      chatGPTStartupSessionRequest.current?.abort();
      chatGPTRestoreRequest.current?.abort();
      const controller = new AbortController();
      chatGPTStartupSessionRequest.current = controller;
      const generation = accountGeneration.current;
      setChatGPTPreferredTier(preference.tier);
      setChatGPTStartupNeedsConfig(false);
      setChatGPTRestoreStatus("restoring");
      setChatGPTStartupNeedsSession(true);
      const startedAt = performance.now();
      const isCurrent = () =>
        !controller.signal.aborted &&
        chatGPTStartupSessionRequest.current === controller &&
        generation === accountGeneration.current &&
        expectedVersion === connectionVersion.current &&
        expectedProvider === activeProvider.current;
      void fetch("/api/auth/get-session", {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw Error("Session unavailable");
          return response.json();
        })
        .then((data) => {
          if (!isCurrent()) return;
          chatGPTStartupSessionRequest.current = null;
          // Better Auth returns JSON null when the session cookie is missing.
          if (data === null) {
            recordStartupDiagnostic({
              stage: "session",
              outcome: "reconnect",
              tier: preference.tier,
              durationMs: performance.now() - startedAt,
            });
            setChatGPTStartupNeedsSession(true);
            setChatGPTRestoreStatus("reconnect");
            return;
          }
          if (
            !data ||
            typeof data !== "object" ||
            !Object.prototype.hasOwnProperty.call(data, "user")
          ) {
            recordStartupDiagnostic({
              stage: "session",
              outcome: "transient",
              tier: preference.tier,
              durationMs: performance.now() - startedAt,
            });
            setChatGPTStartupNeedsSession(true);
            setChatGPTRestoreStatus("transient");
            return;
          }
          if (data.user === null) {
            recordStartupDiagnostic({
              stage: "session",
              outcome: "reconnect",
              tier: preference.tier,
              durationMs: performance.now() - startedAt,
            });
            setChatGPTStartupNeedsSession(true);
            setChatGPTRestoreStatus("reconnect");
            return;
          }
          const sessionUser = parseAccountUser(data.user);
          if (!sessionUser) {
            recordStartupDiagnostic({
              stage: "session",
              outcome: "transient",
              tier: preference.tier,
              durationMs: performance.now() - startedAt,
            });
            setChatGPTStartupNeedsSession(true);
            setChatGPTRestoreStatus("transient");
            return;
          }
          recordStartupDiagnostic({
            stage: "session",
            outcome: "ready",
            tier: preference.tier,
            durationMs: performance.now() - startedAt,
          });
          // The server refuses cloud features for guest sessions, so a guest
          // stays signed out here instead of starting a cloud journal.
          if (data.user.isAnonymous !== true) {
            setUser(sessionUser);
            void refreshCloud(sessionUser.id);
          }
          setChatGPTStartupNeedsSession(false);
          beginChatGPTStartupRestore(
            preference,
            expectedVersion,
            expectedProvider,
          );
        })
        .catch(() => {
          if (!isCurrent()) return;
          chatGPTStartupSessionRequest.current = null;
          recordStartupDiagnostic({
            stage: "session",
            outcome: "transient",
            tier: preference.tier,
            durationMs: performance.now() - startedAt,
          });
          setChatGPTStartupNeedsSession(true);
          setChatGPTRestoreStatus("transient");
        });
    },
    [beginChatGPTStartupRestore],
  );

  const restoreChatGPTStartupConfig = useCallback(
    (
      preference: ChatGPTStartupPreference,
      expectedVersion = connectionVersion.current,
      expectedProvider = activeProvider.current,
    ) => {
      chatGPTStartupConfigRequest.current?.abort();
      chatGPTStartupSessionRequest.current?.abort();
      chatGPTRestoreRequest.current?.abort();
      const controller = new AbortController();
      chatGPTStartupConfigRequest.current = controller;
      const generation = accountGeneration.current;
      setChatGPTPreferredTier(preference.tier);
      setChatGPTStartupNeedsSession(false);
      setChatGPTStartupNeedsConfig(true);
      setChatGPTRestoreStatus("restoring");
      const startedAt = performance.now();
      const isCurrent = () =>
        !controller.signal.aborted &&
        chatGPTStartupConfigRequest.current === controller &&
        generation === accountGeneration.current &&
        expectedVersion === connectionVersion.current &&
        expectedProvider === activeProvider.current;
      void fetch("/api/config", {
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw Error("Configuration unavailable");
          const value: unknown = await response.json();
          if (!value || typeof value !== "object")
            throw Error("Configuration invalid");
          return value as typeof capabilities;
        })
        .then((nextCapabilities) => {
          if (!isCurrent()) return;
          chatGPTStartupConfigRequest.current = null;
          recordStartupDiagnostic({
            stage: "configuration",
            outcome: "ready",
            tier: preference.tier,
            durationMs: performance.now() - startedAt,
          });
          setCapabilities(nextCapabilities);
          setConfigLoaded(true);
          setChatGPTStartupNeedsConfig(false);
          if (!nextCapabilities.accounts || !nextCapabilities.chatgptHosted) {
            setChatGPTStartupNeedsSession(true);
            setChatGPTRestoreStatus("reconnect");
            return;
          }
          restoreChatGPTStartupSession(
            preference,
            expectedVersion,
            expectedProvider,
          );
        })
        .catch(() => {
          if (!isCurrent()) return;
          chatGPTStartupConfigRequest.current = null;
          recordStartupDiagnostic({
            stage: "configuration",
            outcome: "transient",
            tier: preference.tier,
            durationMs: performance.now() - startedAt,
          });
          setChatGPTStartupNeedsConfig(true);
          setChatGPTStartupNeedsSession(false);
          setChatGPTRestoreStatus("transient");
        });
    },
    [restoreChatGPTStartupSession],
  );

  const retryChatGPTStartupRestore = useCallback(() => {
    // Historical restore UI cannot reactivate a suspended connector.
    setChatGPTRestoreStatus("idle");
  }, []);

  const useChatGPT = (
    model: string,
    effort: string,
    preset?: ChatGPTPresetLabel | null,
  ) => {
    if (preset) {
      setChatGPTPreferredTier(preset);
      writeChatGPTStartupPreference(preset);
    } else {
      setChatGPTPreferredTier(null);
      clearChatGPTStartupPreference();
    }
    setChatGPTRestoreStatus("idle");
    setConnection({
      provider: "chatgpt-hosted",
      model,
      effort,
      quality: preset ?? undefined,
      key: "",
    });
    setModal(null);
  };
  const disconnectChatGPT = useCallback(
    (explicit = false) => {
      if (connection.provider === "chatgpt-hosted") {
        chatGPTModelsRequest.current?.abort();
        chatGPTModelsRequest.current = null;
        setChatGPTModels([]);
        setChatGPTModelsStatus("idle");
        setConnection({ provider: "chatgpt-hosted", model: "", key: "" });
      }
      if (explicit) {
        setChatGPTPreferredTier(null);
        clearChatGPTStartupPreference();
        setChatGPTRestoreStatus("idle");
      }
    },
    [connection.provider, setConnection],
  );
  useEffect(
    () =>
      useOrb.subscribe((state) => {
        if (projectScope.current.select(state.project.id)) {
          setCloudBaseline(null);
          setPublicationRecord(null);
          cancelPublication();
          setPublicationError("");
          setConflict(null);
          setShareLink(null);
          setModalError("");
          setBusy(false);
        }
      }),
    [cancelPublication],
  );
  const [objectList, setObjectList] = useState(false);
  // A request that needs the user to point at an object: "Make this…" with
  // nothing selected, or a name that several objects share.
  const [scopeHint, setScopeHint] = useState<{
    projectId: string;
    message: string;
    candidateIds: readonly string[];
    needsSelection: boolean;
  } | null>(null);
  // A "this" or "it" request the user chose to send as a whole-world change.
  const worldScopeChoice = useRef<{ sceneId: string; text: string } | null>(
    null,
  );
  const requiresSelectedObject = (text: string, sceneId: string) =>
    worldScopeChoice.current?.sceneId !== sceneId ||
    worldScopeChoice.current.text !== text;
  const objectListToggle = useRef<HTMLButtonElement>(null);
  const closeObjectList = () => {
    setObjectList(false);
    objectListToggle.current?.focus({ preventScroll: true });
  };
  // Selections apply only to the edit scope the list or chat rendered.
  const selectListedObject = (
    id: string,
    rendered: EditScope,
    fromKeyboard = false,
  ) => {
    const current = useOrb.getState();
    const view = activeCampaignEditView(current);
    if (
      current.project.id !== s.projectId ||
      current.phase === "landing" ||
      (view?.project ?? current.project) !== rendered.project ||
      (view?.sharedSourceId && view.sharedSourceId !== id) ||
      !scopeEntities(rendered).some((entity) => entity.id === id)
    )
      return;
    current.set({ selected: id, playing: false });
    closeObjectList();
    // A keyboard pick goes on to say the change; a tap keeps the on-screen
    // keyboard closed.
    if (fromKeyboard) textarea.current?.focus({ preventScroll: true });
  };
  /** Reselect an object named in the chat or offered as a scope choice. */
  const selectMessageEntity = (id: string, rendered: EditScope) => {
    const current = useOrb.getState();
    const view = activeCampaignEditView(current);
    if (
      current.project.id !== s.projectId ||
      current.phase === "landing" ||
      (view?.project ?? current.project) !== rendered.project ||
      (view?.sharedSourceId && view.sharedSourceId !== id) ||
      !scopeEntities(rendered).some((entity) => entity.id === id)
    )
      return;
    setScopeHint(null);
    current.set({ selected: id, playing: false });
  };
  const [publicView, setPublicView] = useState(false);
  // Play links open on a title card and pause on Escape.
  const [playCard, setPlayCard] = useState<PlayCardMode | null>(null);
  // Escape leaves Play for Edit; a play link pauses instead.
  useEffect(() => {
    const leavePlay = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.repeat)
        return;
      const state = useOrb.getState();
      if (
        !state.playing ||
        state.phase !== "editing" ||
        isTypingTarget(event.target) ||
        document.querySelector("dialog[open], [aria-modal='true']")
      )
        return;
      if (publicView) {
        if (
          state.won ||
          state.lost ||
          usesObjectInspection(renderedProject(state))
        )
          return;
        event.preventDefault();
        state.set({ playing: false });
        setPlayCard("paused");
        return;
      }
      event.preventDefault();
      leavePlayForEdit(countdownHud);
      setSheet(true);
    };
    window.addEventListener("keydown", leavePlay);
    return () => window.removeEventListener("keydown", leavePlay);
  }, [publicView, countdownHud]);
  const [coarsePointer] = useState(
    () =>
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(any-pointer: coarse)").matches),
  );
  const playCardObjective = useOrb((state) => {
    if (!publicView || !playCard) return undefined;
    const project = renderedProject(state);
    return project.game?.instructions ?? derivedObjective(project);
  });
  const playCardControls = useOrb((state) =>
    publicView && playCard
      ? playerControlsHelp(renderedProject(state), coarsePointer)
      : "",
  );
  const playCardCampaign = useOrb((state) => Boolean(state.project.campaign));
  // Read-only play cannot build the missing level, so it ends the campaign.
  const campaignEndsEarly = Boolean(
    intermission &&
    nextLevel &&
    !nextLevel.ready &&
    (publicView || s.readOnly),
  );
  const chat = useRef<HTMLDivElement>(null);
  const chatFollowsLatest = useRef(true);
  const chatAutoScroll = useRef(false);
  const chatUserScrollIntent = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // Keep a prompt typed into the server-rendered composer before hydration;
  // the controlled field would otherwise clear it on its next render.
  useLayoutEffect(() => {
    adoptPrehydrationDraft(textarea.current, promptStore);
  }, [promptStore]);
  const composer = useRef<HTMLElement>(null);
  const gameplayRegion = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const focusGameplayRegion = useCallback(() => {
    gameplayRegion.current?.focus({ preventScroll: true });
  }, []);
  const scrollChatToLatest = useCallback(() => {
    const element = chat.current;
    if (!element) return;
    chatAutoScroll.current = true;
    element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
    window.requestAnimationFrame(() => {
      chatAutoScroll.current = false;
      chatFollowsLatest.current = true;
    });
  }, []);
  const landing = s.phase === "landing";
  // A build from the planet first turns the composer into the chat panel,
  // with its prompt, while the world still shows the planet. The workspace
  // and the descent follow in the next task, so the press paints at once.
  const [departure, setDeparture] = useState<string | null>(null);
  const composerLanding = landing && departure === null;
  const compactSheet = useCompactSheet();
  // Off screen below the fold, the collapsed sheet must not take focus.
  const sheetCollapsed = !landing && !sheet && compactSheet;
  // The selection's id and label, so streamed changes to the selected object
  // do not re-render the shell.
  const selected = useOrb(
    useShallow((state) => {
      const entity = selectedEntityOf(state);
      return entity && { id: entity.id, label: entity.label };
    }),
  );
  const reviewAvailable = useOrb(
    (state) => state.reviewAvailableRevision === state.project.revision,
  );
  // Dialogs follow the edited project while they are open.
  const modalEditProject = useOrb((state) =>
    modal ? editProjectOf(state) : undefined,
  );
  const catalogEditScope = useOrb(
    useShallow((state) => (catalogOpen ? editScopeOf(state) : undefined)),
  );
  const catalogSelected = useOrb((state) =>
    catalogOpen ? selectedEntityOf(state) : undefined,
  );
  // The edited project while no build streams into it. Suggestions are
  // hidden while building, so streamed operations do not re-derive them.
  const idleEditProject = useOrb((state) =>
    state.building ? undefined : editProjectOf(state),
  );
  const suggestions = useMemo(
    () =>
      idleEditProject ? editSuggestions(idleEditProject, selected?.id) : [],
    [idleEditProject, selected?.id],
  );
  const visibleScopeHint =
    scopeHint &&
    !landing &&
    !selected &&
    !s.playing &&
    scopeHint.projectId === editProjectId
      ? scopeHint
      : null;
  // The scope the hint's choices were rendered for, while it is visible.
  const scopeHintEditScope = useOrb(
    useShallow((state) => (visibleScopeHint ? editScopeOf(state) : undefined)),
  );
  const scopeCandidates = (visibleScopeHint?.candidateIds ?? []).flatMap(
    (id) =>
      (scopeHintEditScope ? scopeEntities(scopeHintEditScope) : []).find(
        (entity) => entity.id === id,
      ) ?? [],
  );
  // A catalog draft belongs to the world revision and selection it was made
  // for; streamed operations change the revision without rendering the shell.
  // There is rarely a draft, so most store changes return at once.
  useLayoutEffect(() => {
    const check = (state: OrbState) => {
      const draft = catalogDraft.current;
      if (!draft) return;
      if (draft.scopeKey === catalogScopeKeyOf(state)) {
        if (!promptStore.get().includes(draft.text.trimStart()))
          catalogDraft.current = null;
        return;
      }
      catalogDraft.current = null;
      setPrompt((current) => removeCatalogDraft(current, draft.text));
    };
    check(useOrb.getState());
    return useOrb.subscribe(check);
  }, [promptStore, setPrompt]);
  // Editing the catalog instruction out of the draft forgets it.
  useEffect(
    () =>
      promptStore.subscribe(() => {
        const draft = catalogDraft.current;
        if (draft && !promptStore.get().includes(draft.text.trimStart()))
          catalogDraft.current = null;
      }),
    [promptStore],
  );
  const scopedCatalogDraftFor = (text: string) =>
    catalogDraft.current?.scopeKey === catalogScopeKeyOf(useOrb.getState()) &&
    text.includes(catalogDraft.current.text.trimStart())
      ? catalogDraft.current
      : undefined;
  const openRouterImageCatalog =
    modelsProvider === "openrouter" ? models : modelCatalogCache.openrouter;
  const canSendCatalogImages = (candidate: Connection) =>
    candidate.provider === "free"
      ? supportsCatalogReferenceImages(
          capabilities.freeGenerationProvider,
          capabilities.freeGenerationModel,
          openRouterImageCatalog,
        )
      : supportsCatalogReferenceImages(
          candidate.provider,
          candidate.model,
          openRouterImageCatalog,
        );
  const catalogCampaignFor = (text: string) =>
    Boolean(campaignDefinition) || classifyBuildScope(text) === "campaign";
  const catalogPreviewStatusFor = (text: string) => {
    const scopedCatalogDraft = scopedCatalogDraftFor(text);
    if (scopedCatalogDraft?.mode !== "reference") return;
    const displayedConnection =
      !isGenerationReady(connection) &&
      canUseImplicitFree(connection.provider, explicitOpenAI) &&
      trial.enabled
        ? { provider: "free", model: "", key: "" }
        : connection;
    if (catalogCampaignFor(text) || s.building)
      return "Catalog description added for this draft.";
    if (!scopedCatalogDraft.visualReference)
      return "Catalog description added. Preview views were unavailable.";
    if (canSendCatalogImages(displayedConnection))
      return "Catalog preview views attached to this draft.";
    return "Catalog description added. Preview views require a supported model.";
  };
  const total = (playProject?.entities ?? []).filter(
    (e) => e.stage === "ready" && e.behavior?.type === "collect",
  ).length;
  const collected = useOrb(
    (state) =>
      (playProject?.entities ?? []).filter(
        (e) =>
          e.stage === "ready" &&
          e.behavior?.type === "collect" &&
          state.score.includes(e.id),
      ).length,
  );
  const collectible = collectibleNoun(playProject?.entities ?? []);
  const qualityOptions = modelQualityOptions(
    connection.provider,
    modelsProvider === connection.provider ? models : [],
    chatGPTModels,
  );
  const selectedQuality =
    selectedModelQuality(
      connection.provider,
      connection.model,
      connection.effort,
      qualityOptions,
    ) ??
    (connection.provider === "chatgpt-hosted" &&
    chatGPTRestoreStatus === "selection-required"
      ? chatGPTPreferredTier
      : null);
  const qualityCatalogStatus =
    connection.provider === "chatgpt-hosted"
      ? chatGPTModelsStatus
      : modelsProvider !== connection.provider
        ? "idle"
        : modelCatalogLoading
          ? "loading"
          : modelCatalogError
            ? "error"
            : "ready";
  const qualityProviderLabel =
    connection.provider === "chatgpt-hosted"
      ? "ChatGPT"
      : connection.provider === "openai"
        ? "OpenAI API"
        : connection.provider === "openrouter"
          ? "OpenRouter"
          : "AI Gateway";
  const reviewAllowanceAvailable = trial.enabled && trial.remaining > 0;
  const selectQuality = (
    option: ReturnType<typeof modelQualityOptions>[number],
  ) => {
    if (!option.available || !option.model) return;
    if (connection.provider === "chatgpt-hosted") {
      const tier = option.label as ChatGPTPresetLabel;
      setChatGPTPreferredTier(tier);
      writeChatGPTStartupPreference(tier);
      setChatGPTRestoreStatus("idle");
    }
    setConnection({
      ...connection,
      model: option.model,
      quality: option.label,
      ...(connection.provider === "chatgpt-hosted" && option.effort
        ? { effort: option.effort }
        : {}),
    });
  };
  // The latest update once a run has ended; it does not change while building.
  const settledActivity = useOrb(settledActivityOf);
  const hasActivity = useOrb((state) => state.authoringActivity.length > 0);
  // A campaign build's progress follows each of its updates.
  const campaignActivity = useOrb(
    useShallow((state) => {
      if (!state.project.campaign && state.campaignResumeRun === undefined)
        return undefined;
      const latest = state.authoringActivity.at(-1);
      return {
        latest,
        current:
          latest?.projectId === state.project.id &&
          latest.revision === state.project.revision,
      };
    }),
  );
  const latestActivity = campaignActivity?.latest;
  const buildingCampaign = campaignDefinition?.status === "building";
  const resumingCampaign =
    s.building &&
    s.campaignResumeRun !== undefined &&
    s.campaignResumeRun === latestActivity?.runId;
  const canResumeCampaign = useOrb(
    (state) =>
      !publicView &&
      state.saved &&
      !state.building &&
      !state.readOnly &&
      rendererAvailability === "ready" &&
      hasCampaignResumePrefix(state.project),
  );
  const partialCampaign =
    !resumingCampaign &&
    (campaignDefinition?.status === "partial" ||
      (buildingCampaign && !s.building));
  const nextUnbuiltLevel = campaignDefinition?.plan?.levels.find(
    ({ id }) => !readyCampaignLevels.some((level) => level.id === id),
  );
  const buildingLevel =
    (buildingCampaign || resumingCampaign) &&
    s.building &&
    nextUnbuiltLevel &&
    latestActivity?.kind === "constructing" &&
    campaignActivity?.current
      ? { label: nextUnbuiltLevel.label, activity: latestActivity }
      : undefined;
  const resumePlanning =
    resumingCampaign && latestActivity.kind === "planning"
      ? latestActivity
      : undefined;
  const pendingLevelLabel =
    (intermission && !nextLevel?.ready ? nextLevel?.label : undefined) ??
    nextUnbuiltLevel?.label;
  const campaignBuild =
    campaignDefinition &&
    campaignDefinition.status !== "verified" &&
    (buildingCampaign || partialCampaign || resumingCampaign)
      ? {
          ready: readyCampaignLevels.length,
          total: campaignDefinition.manifest.levels.length,
          partial: partialCampaign,
          detail: buildingLevel
            ? `Building ${buildingLevel.label}`
            : (resumePlanning?.message ??
              (partialCampaign && pendingLevelLabel
                ? `${pendingLevelLabel} is unavailable.`
                : resumingCampaign &&
                    !nextUnbuiltLevel &&
                    latestActivity.kind === "applied"
                  ? "Verifying the complete campaign…"
                  : undefined)),
          startedAt: buildingLevel?.activity.at ?? resumePlanning?.at,
        }
      : undefined;
  const failedAttempt = s.failedAuthoringAttempt;
  const failedCheckpointCurrent = useOrb(
    (state) =>
      state.failedAuthoringAttempt?.recovery.checkpoint === state.project,
  );
  const rolledBackPrompt =
    settledActivity?.kind === "failed" &&
    failedAttempt?.runId === settledActivity.runId &&
    failedCheckpointCurrent
      ? failedAttempt.recovery
      : undefined;
  // A stopped prompt stays visible until the world changes. When nothing was
  // kept it is not part of the saved conversation, so it is shown after it.
  const stoppedAttemptCurrent = useOrb(
    (state) => state.stoppedAttempt?.project === state.project,
  );
  const stoppedAttempt =
    !s.building &&
    s.stoppedAttempt &&
    stoppedAttemptCurrent &&
    settledActivity?.kind === "cancelled" &&
    settledActivity.runId === s.stoppedAttempt.runId
      ? s.stoppedAttempt
      : undefined;
  const stoppedPrompt =
    stoppedAttempt?.messageIndex === undefined ? stoppedAttempt : undefined;
  const lastUserMessageIndex =
    hasActivity && !rolledBackPrompt && !stoppedPrompt
      ? s.projectMessages.reduce(
          (last, message, index) => (message.role === "user" ? index : last),
          -1,
        )
      : -1;
  const messagesBeforeActivity =
    lastUserMessageIndex >= 0
      ? s.projectMessages.slice(0, lastUserMessageIndex + 1)
      : s.projectMessages;
  const messagesAfterActivity =
    lastUserMessageIndex >= 0
      ? s.projectMessages.slice(lastUserMessageIndex + 1)
      : [];
  const latestTerminalActivity = useOrb(latestTerminalActivityOf);
  const terminalRevisionCurrent = useOrb(
    (state) =>
      latestTerminalActivityOf(state)?.revision === state.project.revision,
  );
  // A world built from nothing hands over to Play with its first build's
  // reply as a card. The run's persisted outcome line may follow the reply;
  // it is not one.
  const launchBuild = useOrb(idleLaunchBuildOf);
  const lastReply = messagesAfterActivity.findLast(
    ({ text }) => text !== latestTerminalActivity?.message,
  );
  const completionReply =
    !s.building &&
    launchBuild &&
    latestTerminalActivity?.kind === "completed" &&
    latestTerminalActivity.projectId === s.projectId &&
    lastReply?.role === "assistant" &&
    !historyNoteKind(lastReply)
      ? lastReply
      : undefined;
  const interruptedReviewCanResume =
    s.interruptedReviewContinuation?.backgroundConfirmation === true ||
    !hasActivity ||
    (latestTerminalActivity?.kind === "failed" &&
      latestTerminalActivity.projectId === s.projectId &&
      terminalRevisionCurrent);
  const reviewRevisionCurrent = useOrb(
    (state) => state.reviewContinuation?.revision === state.project.revision,
  );
  const reviewContinuation =
    s.reviewContinuation?.projectId === s.projectId &&
    reviewRevisionCurrent &&
    latestTerminalActivity?.kind === "failed" &&
    latestTerminalActivity.projectId === s.projectId &&
    terminalRevisionCurrent
      ? s.reviewContinuation
      : undefined;
  const interruptedRevisionCurrent = useOrb(
    (state) =>
      state.interruptedReviewContinuation?.revision === state.project.revision,
  );
  const savedWhenIdle = useOrb(savedWhenIdleOf);
  const interruptedReviewContinuation =
    s.interruptedReviewContinuation?.projectId === s.projectId &&
    interruptedRevisionCurrent &&
    s.interruptedReviewContinuation.expiresAt > Date.now() &&
    savedWhenIdle &&
    interruptedReviewCanResume
      ? s.interruptedReviewContinuation
      : undefined;
  // Stop returns the prompt to an empty composer at once, even while the
  // aborted stream is still settling. The composer shows the user's own
  // request, never the instruction that continues a kept draft.
  const refilledStop = useRef(s.stoppedAttempt);
  useEffect(() => {
    const attempt = s.stoppedAttempt;
    if (!attempt || refilledStop.current === attempt) return;
    refilledStop.current = attempt;
    const current = useOrb.getState();
    if (
      current.phase === "landing" ||
      current.project.id !== attempt.projectId ||
      textarea.current?.value.trim()
    )
      return;
    setPrompt(splitKeptDraftContinuation(attempt.prompt).request);
    rememberKeptRequest();
  }, [s.stoppedAttempt, rememberKeptRequest]);
  const editStoppedPrompt = () => {
    const current = useOrb.getState();
    const attempt = current.stoppedAttempt;
    if (!attempt || attempt.projectId !== current.project.id) return;
    if (
      attempt.selected &&
      current.project.entities.some(({ id }) => id === attempt.selected)
    )
      current.set({ selected: attempt.selected });
    setPrompt(splitKeptDraftContinuation(attempt.prompt).request);
    rememberKeptRequest();
    window.requestAnimationFrame(() => {
      const field = textarea.current;
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    });
  };
  // The completion card's way back to the composer.
  const editAfterBuild = () => {
    setSheet(true);
    window.requestAnimationFrame(() => textarea.current?.focus());
  };
  // Whether a request asks again for the user's request before a position
  // in the transcript (the end, for a pending one).
  const repeatsEarlierRequest = (request: string, index: number) => {
    const earlier = (
      index < 0 ? s.projectMessages : s.projectMessages.slice(0, index)
    ).findLast(({ role }) => role === "user");
    return (
      earlier !== undefined &&
      splitKeptDraftContinuation(earlier.text).request === request
    );
  };
  const renderProjectMessage = (
    m: (typeof s.projectMessages)[number],
    index: number,
    stopped = stoppedAttempt?.messageIndex === index,
    // An Undo or Redo note; the latest one offers Redo while it can apply.
    historyStep = index >= 0 ? historyNoteKind(m) : undefined,
    // A turn that continues a kept draft carries an instruction, not the
    // user's words: it reads as a short marker when it asks again for the
    // request it continues, and as the user's words when they edited the
    // request or when it is the stopped prompt.
    continued = m.role === "user"
      ? splitKeptDraftContinuation(m.text)
      : undefined,
    continuation = continued?.continuation === true &&
      !stopped &&
      repeatsEarlierRequest(continued.request, index),
  ) => (
    <div
      key={`message-${index}`}
      className={`message ${m.role}${stopped ? " is-stopped" : ""}${index < 0 ? " is-pending" : ""}${historyStep ? " history-marker" : ""}${continuation ? " is-continuation" : ""}`}
      data-testid={
        stopped
          ? "stopped-prompt"
          : index < 0
            ? "pending-prompt"
            : continuation
              ? "continuation-marker"
              : historyStep
                ? "history-marker"
                : undefined
      }
    >
      {m.role === "assistant" &&
        (historyStep ? (
          <span className="assistant-icon" aria-hidden="true">
            {historyStep === "undo" ? <Undo2 size={12} /> : <Redo2 size={12} />}
          </span>
        ) : (
          <span className="assistant-icon">✧</span>
        ))}
      <div>
        {m.entityId && (
          // The chip follows the object's label through streamed changes.
          <OrbSlice select={editScopeOf}>
            {(scope) =>
              scopeEntities(scope).some(
                (entity) => entity.id === m.entityId,
              ) ? (
                <button
                  type="button"
                  className="entity-chip"
                  title="Select this object"
                  onClick={() => selectMessageEntity(m.entityId!, scope)}
                >
                  <Leaf size={12} />
                  {scopeEntities(scope).find(
                    (entity) => entity.id === m.entityId,
                  )?.label ?? "Selected object"}
                </button>
              ) : (
                <span className="entity-chip">
                  <Leaf size={12} />
                  <OrbSlice
                    select={(state) =>
                      state.project.entities.find(
                        (entity) => entity.id === m.entityId,
                      )?.label
                    }
                  >
                    {(label) => label ?? "Removed object"}
                  </OrbSlice>
                </span>
              )
            }
          </OrbSlice>
        )}
        <p>
          {continuation
            ? "Continuing your build…"
            : (continued?.request ?? m.text)}
        </p>
        {historyStep && index === s.projectMessages.length - 1 && s.canRedo && (
          <button
            type="button"
            className="history-marker-redo"
            title={redoTitle}
            disabled={s.building || s.playing || s.readOnly}
            onClick={s.redo}
          >
            <Redo2 size={12} /> Redo
          </button>
        )}
        {stopped && (
          <span className="stopped-prompt-actions">
            <span className="stopped-marker">Stopped</span>
            <button type="button" onClick={editStoppedPrompt}>
              Edit &amp; resend
            </button>
          </span>
        )}
      </div>
    </div>
  );
  const renderAuthoringActivity = (
    activity: AuthoringActivity,
    latest: boolean,
    wait?: OrbState["initialAuthoringWait"],
    run?: AuthoringRunState,
  ) => {
    if (activity === buildingLevel?.activity || activity === resumePlanning)
      return null;
    return (
      <div
        key={activity.id}
        className={`message assistant authoring-activity-message${latest ? " authoring-activity-latest" : ""} is-${activity.kind}`}
        data-project-id={activity.projectId}
        data-run-id={activity.runId}
      >
        <span className="assistant-icon" aria-hidden="true">
          {latest && s.building ? <span className="pulse-orb" /> : "✧"}
        </span>
        {/* The shell's status region announces updates (ShellAnnouncer). */}
        <div className="authoring-activity-copy">
          <p>
            {authoringActivityCopy(
              activity,
              isInitialAuthoringWait(activity) &&
                isLaunchWait(activity, useOrb.getState()),
              run,
            )}
          </p>
          {latest &&
            activity.kind === "waiting" &&
            s.building &&
            wait?.runId === activity.runId && (
              <AuthoringWaitTime since={wait.startedAt} />
            )}
        </div>
      </div>
    );
  };
  useLayoutEffect(
    () =>
      parcelTransitionController.attachUi(publicView ? null : composer.current),
    [publicView],
  );
  useLayoutEffect(() => {
    parcelTransitionController.setTarget(landing ? 0 : 1);
    parcelTransitionController.setUiLayout(composerLanding);
  }, [landing, composerLanding, publicView]);
  // The workspace that follows a departure can move the chat panel's resting
  // box; re-measuring keeps the composer's motion heading for it.
  useLayoutEffect(() => {
    if (!composerLanding) parcelTransitionController.refreshUi();
  }, [composerLanding, landing, sheet]);
  const readOnlyHint =
    "This world is open in another tab. Choose Edit here instead to make changes.";
  // Tooltips name the request each step reverses or repeats.
  const undoLabel = useOrb(undoStepLabel);
  const redoLabel = useOrb(redoStepLabel);
  const undoesFirstBuild = useOrb(undoEmptiesWorld);
  // After the first build is undone the parcel stays, with a hint.
  const emptyWorldHint = useOrb((state) =>
    state.phase === "editing" &&
    !state.building &&
    state.project.entities.length === 0
      ? state.future.length
        ? "This world is empty. Redo brings your build back, or describe something new."
        : "This world is empty. Describe something to build."
      : undefined,
  );
  const undoTitle = s.readOnly
    ? readOnlyHint
    : undoesFirstBuild
      ? "Undo the first build"
      : undoLabel
        ? `Undo ${requestQuote(undoLabel)}`
        : "Undo last change";
  const redoTitle = s.readOnly
    ? readOnlyHint
    : redoLabel
      ? `Redo ${requestQuote(redoLabel)}`
      : "Redo last change";
  const [takingOver, setTakingOver] = useState(false);
  const takeoverInFlight = useRef(false);
  const takeOverWorld = async () => {
    if (takeoverInFlight.current) return;
    takeoverInFlight.current = true;
    setTakingOver(true);
    try {
      // A world that is already editable here needs no second take-over.
      if (
        !(await useOrb
          .getState()
          .takeOverWorld()
          .catch(() => false)) &&
        useOrb.getState().readOnly
      )
        useOrb.getState().set({
          notice: "This world could not be opened for editing here. Try again.",
        });
    } finally {
      takeoverInFlight.current = false;
      setTakingOver(false);
    }
  };
  const historyPhase = useRef(s.phase);
  /** Whether this document pushed the current workspace history entry. */
  const pushedWorkspaceEntry = useRef(false);
  const returnToPlanet = (resetReadOnly = false) => {
    parcelTransitionController.refreshUi();
    setSheet(true);
    s.set({
      phase: "landing",
      playing: false,
      ...(resetReadOnly ? { readOnly: false } : {}),
    });
  };
  // Leaving during a build asks first, whether from Back to planet, the
  // wordmark, or the browser's Back; the choice remembers which one.
  const [leaveBuildChoice, setLeaveBuildChoice] = useState<
    false | "planet" | "home"
  >(false);
  /** Leave the workspace entry this document pushed, or clean the URL. */
  const leaveWorkspaceHistory = () => {
    if (pushedWorkspaceEntry.current && isWorkspaceHistoryEntry(history.state))
      history.back();
    else replaceWithPlanetUrl();
  };
  const stopAndReturnToPlanet = () => {
    setLeaveBuildChoice(false);
    s.stop();
    returnToPlanet();
    leaveWorkspaceHistory();
  };
  const goHome = () => {
    setLeaveBuildChoice(false);
    if (useOrb.getState().building) useOrb.getState().stop();
    returnToPlanet(true);
    setPublicView(false);
    if (location.hash.startsWith("#orb=")) {
      const url = new URL(location.href);
      url.searchParams.delete(ORB_SESSION_PARAMETER);
      url.hash = "";
      history.replaceState(history.state, "", url.href);
    } else leaveWorkspaceHistory();
  };
  const confirmLeaveBuild = () =>
    leaveBuildChoice === "home" ? goHome() : stopAndReturnToPlanet();
  const keepBuilding = () => {
    setLeaveBuildChoice(false);
    // If stepping forward did not restore the workspace entry, this choice
    // is a user action, so adding it back keeps the planet entry reachable.
    if (!isWorkspaceHistoryEntry(history.state)) {
      pushWorkspaceEntry(useOrb.getState().project.id);
      pushedWorkspaceEntry.current = true;
    }
  };
  const reopenWorkspaceFromHistory = async (projectId: string) => {
    const current = useOrb.getState();
    const project =
      current.recovered?.id === projectId
        ? current.recovered
        : current.project.id === projectId
          ? current.project
          : undefined;
    try {
      parcelTransitionController.refreshUi();
      if (project && (await current.load(project))) return;
      if (!project && (await current.openLocalOrb(projectId, () => true)))
        return;
    } catch {
      // Fall through to the planet below.
    }
    if (useOrb.getState().phase !== "landing") return;
    replaceWithPlanetUrl();
    s.set({ notice: "That world is not saved on this device." });
  };
  const onHistoryPop = useEffectEvent((event: PopStateEvent) => {
    const current = useOrb.getState();
    if (isWorkspaceHistoryEntry(event.state)) {
      // Forward from the planet reopens the same project explicitly.
      if (current.phase === "landing") {
        pushedWorkspaceEntry.current = true;
        void reopenWorkspaceFromHistory(event.state.projectId);
      }
      return;
    }
    if (current.phase === "landing") {
      replaceWithPlanetUrl();
      return;
    }
    // Sharing belongs to the workspace being left.
    if (modal === "share") closeDialog();
    if (current.building && !leaveBuildChoice) {
      // Ask first, and step forward onto the workspace entry this Back just
      // left instead of pushing a new one: an entry pushed here has no user
      // activation, so Chromium would let the next browser Back skip the
      // planet and leave Orbsie. A second Back then confirms leaving.
      setLeaveBuildChoice("planet");
      history.forward();
      return;
    }
    setLeaveBuildChoice(false);
    if (current.building) current.stop();
    returnToPlanet();
    replaceWithPlanetUrl();
  });
  useEffect(() => {
    if (publicView) return;
    const listener = (event: PopStateEvent) => onHistoryPop(event);
    window.addEventListener("popstate", listener);
    return () => window.removeEventListener("popstate", listener);
  }, [publicView]);
  useEffect(() => {
    // The choice only applies while this workspace is still building.
    if (leaveBuildChoice && (!s.building || s.phase === "landing"))
      setLeaveBuildChoice(false);
  }, [leaveBuildChoice, s.building, s.phase]);
  // Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z (or Ctrl+Y) undo and redo world changes.
  // Text fields keep their own undo, and nothing changes while playing.
  useEffect(() => {
    if (publicView) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.metaKey === event.ctrlKey
      )
        return;
      const key = event.key.toLowerCase();
      const redo =
        (key === "z" && event.shiftKey) ||
        (key === "y" && event.ctrlKey && !event.shiftKey);
      if (!redo && (key !== "z" || event.shiftKey)) return;
      const target = event.target;
      if (
        (target instanceof Element &&
          target.closest(
            "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
          )) ||
        document.querySelector("dialog[open], [aria-modal='true']")
      )
        return;
      const current = useOrb.getState();
      if (
        current.phase !== "editing" ||
        current.playing ||
        current.building ||
        current.readOnly ||
        !(redo ? current.future : current.history).length
      )
        return;
      event.preventDefault();
      if (redo) current.redo();
      else current.undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [publicView]);
  // Selecting an object while editing brings the composer into view on a
  // phone. It does not focus the field, which would open the keyboard.
  const previousSelection = useRef(s.selected);
  useEffect(() => {
    const previous = previousSelection.current;
    previousSelection.current = s.selected;
    if (previous === undefined && s.selected !== undefined) {
      // A pointed-at object answers the "which object?" hint.
      setScopeHint(null);
      if (s.phase === "editing" && !s.playing) setSheet(true);
    }
  }, [s.selected, s.phase, s.playing]);
  useEffect(() => {
    const panel = composer.current;
    const field = textarea.current;
    const viewport = window.visualViewport;
    if (publicView || !panel || !field || !viewport) return;

    const touch = window.matchMedia("(pointer: coarse)");
    let frame = 0;
    const clear = () => {
      if (!panel.hasAttribute("data-keyboard-open")) return;
      panel.removeAttribute("data-keyboard-open");
      panel.style.removeProperty("--composer-visual-bottom");
      panel.style.removeProperty("--composer-visual-height");
      parcelTransitionController.refreshUi();
    };
    const update = () => {
      frame = 0;
      const active = document.activeElement;
      const editing =
        active === field ||
        (panel.hasAttribute("data-keyboard-open") && panel.contains(active));
      // The layout viewport stays full-height on mobile browsers that resize
      // only their visible area for the keyboard. Ignore pinch zoom and small
      // changes from browser chrome.
      if (
        !editing ||
        !touch.matches ||
        viewport.scale !== 1 ||
        window.innerHeight - viewport.height < 100
      ) {
        clear();
        return;
      }
      panel.style.setProperty(
        "--composer-visual-bottom",
        `${Math.floor(viewport.offsetTop + viewport.height)}px`,
      );
      panel.style.setProperty(
        "--composer-visual-height",
        `${Math.floor(viewport.height)}px`,
      );
      panel.setAttribute("data-keyboard-open", "");
      parcelTransitionController.refreshUi();
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    panel.addEventListener("focusin", schedule);
    panel.addEventListener("focusout", schedule);
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    touch.addEventListener("change", schedule);
    schedule();
    return () => {
      window.cancelAnimationFrame(frame);
      panel.removeEventListener("focusin", schedule);
      panel.removeEventListener("focusout", schedule);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      touch.removeEventListener("change", schedule);
      clear();
    };
  }, [publicView]);
  useEffect(() => {
    const refresh = () => {
      parcelTransitionController.refreshUi();
      if (chatFollowsLatest.current) scrollChatToLatest();
    };
    window.addEventListener("resize", refresh);
    return () => window.removeEventListener("resize", refresh);
  }, [scrollChatToLatest]);
  const refreshCloud = async (accountId = user?.id) => {
    if (!accountId) return;
    const isCurrent = captureCloudRequest();
    const projectAtStart = useOrb.getState().project;
    const storedToken = () => {
      try {
        return readCloudSaveAcknowledgement(
          window.localStorage,
          accountId,
          projectAtStart.id,
        )?.snapshotToken;
      } catch {
        return undefined;
      }
    };
    const tokenAtStart = storedToken();
    try {
      const response = await fetch("/api/projects", {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { [ORBSIE_ACCOUNT_HEADER]: accountId },
      });
      if (!response.ok) return;
      const data = await response.json();
      const current = data.projects?.find(
        (project: CloudProject) => project.id === projectAtStart.id,
      );
      const isCurrentVersion = () => {
        if (!isCurrent() || useOrb.getState().project !== projectAtStart)
          return false;
        const token = storedToken();
        return (
          token === tokenAtStart ||
          (token !== undefined && token === current?.snapshotToken)
        );
      };
      if (!isCurrentVersion()) return;
      setCloudProjects(data.projects ?? []);
      if (
        current &&
        sameSnapshot(current.snapshot, committed(projectAtStart)) &&
        current.revision === projectAtStart.revision &&
        typeof current.snapshotToken === "string"
      ) {
        await rememberCloudBaseline(
          current.snapshot,
          accountId,
          current.revision,
          current.snapshotToken,
          isCurrentVersion,
        );
      } else setCloudBaseline(null);
    } catch {
      // Account listing is advisory; Save verifies its base just in time.
    }
  };
  useEffect(() => {
    const initialAccountGeneration = accountGeneration.current;
    const initialConnectionVersion = connectionVersion.current;
    const initialProvider = activeProvider.current;
    // Retire the old preference without touching saved worlds or conversations.
    clearChatGPTStartupPreference();
    // Keep legacy restore machinery dormant while the connector is deferred.
    const startupPreference = null as ChatGPTStartupPreference | null;
    if (startupPreference) {
      setChatGPTPreferredTier(startupPreference.tier);
      setChatGPTStartupNeedsConfig(true);
      setChatGPTRestoreStatus("restoring");
    }
    const startupStillCurrent = () =>
      Boolean(
        startupPreference &&
        initialAccountGeneration === accountGeneration.current &&
        initialConnectionVersion === connectionVersion.current &&
        initialProvider === activeProvider.current,
      );
    void refreshTrial();
    const sessionRequest = new AbortController();
    const startProject = useOrb.getState().project;
    const sessionStillCurrent = () =>
      !sessionRequest.signal.aborted &&
      useOrb.getState().project === startProject;
    const session = new URL(location.href).searchParams.get(
      ORB_SESSION_PARAMETER,
    );
    const sessionProject = projectIdForOrbSession(session);
    if (location.hash.startsWith("#orb=")) {
      void (async () => {
        try {
          const project = await decodeWorldForEditor(
            location.hash.slice(5),
            sessionRequest.signal,
          );
          if (!sessionStillCurrent()) return;
          if (session && project.id !== sessionProject)
            throw Error("The play link does not match this session.");
          const opened = await s.load(project, true, sessionStillCurrent);
          if (!opened || sessionRequest.signal.aborted) return;
          // Nothing runs, countdowns included, until the visitor presses Play.
          const titleCard =
            !autoplayRequested() && !usesObjectInspection(project);
          s.set({ readOnly: true, ...(titleCard && { playing: false }) });
          setPlayCard(titleCard ? "start" : null);
          setPublicView(true);
        } catch {
          if (sessionStillCurrent())
            s.set({ error: "This shared world could not be opened." });
        }
      })();
    } else if (sessionProject) {
      // A build this device started and a reload or closed tab interrupted
      // comes back from its in-flight record, with Continue building.
      const restoreStillCurrent = () =>
        !sessionRequest.signal.aborted &&
        (useOrb.getState().project === startProject ||
          useOrb.getState().project.id === sessionProject);
      const restoreInFlight = async () => {
        const restored = await useOrb
          .getState()
          .restoreInFlightBuild(sessionProject, restoreStillCurrent)
          .catch(() => undefined);
        if (!restored || !restoreStillCurrent()) return restored;
        if (restored.request) {
          setPrompt(restored.request);
          rememberKeptRequest();
        }
        return restored;
      };
      void (async () => {
        try {
          if (
            await s
              .openLocalOrb(sessionProject, sessionStillCurrent)
              .catch(() => false)
          ) {
            await restoreInFlight();
            return;
          }
          if (!sessionStillCurrent()) return;
          const restored = await restoreInFlight();
          if (restored) {
            // The record stays for a reload, so the session link does too.
            if (restored.kind === "retry") void s.recover();
            else if (restored.kind !== "world") {
              // Nothing of the world was built here, or it still builds in
              // another tab: start from the planet.
              replaceWithPlanetUrl();
              if (restored.kind === "interrupted")
                s.set({
                  notice:
                    "Your last build was interrupted before it could be saved on this device.",
                });
              void s.recover();
            }
            return;
          }
          if (!sessionStillCurrent()) return;
          const requestOptions = {
            cache: "no-store",
            signal: sessionRequest.signal,
          } as const;
          const cloud = await fetch(
            `/api/projects?id=${encodeURIComponent(sessionProject)}`,
            requestOptions,
          );
          if (cloud.ok && sessionStillCurrent()) {
            const { project } = await cloud.json();
            await resolveEditorCatalogForProjects(
              [project?.snapshot],
              sessionRequest.signal,
            );
            if (!sessionStillCurrent()) return;
            const saved = projectSchema.safeParse(project?.snapshot);
            if (
              saved.success &&
              saved.data.id === sessionProject &&
              (await s.loadCloud(
                saved.data,
                sessionStillCurrent,
                () => !sessionRequest.signal.aborted,
              ))
            )
              return;
          }
          if (!sessionStillCurrent()) return;
          const query = new URLSearchParams({
            [ORB_SESSION_PARAMETER]: session!,
          });
          const published = await fetch(
            `/api/orb-session?${query}`,
            requestOptions,
          );
          if (!sessionStillCurrent()) return;
          if (published.status === 204) {
            location.replace(
              `/o/${encodeURIComponent(sessionProject)}?${query}`,
            );
            return;
          }
          s.set({
            error:
              "This Orb is unavailable here. Open it on the device where it was saved, or ask the creator for a play link.",
          });
        } catch {
          if (sessionStillCurrent())
            s.set({
              error:
                "This Orb could not be opened. Try again from Your worlds.",
            });
        }
        if (sessionStillCurrent()) void s.recover();
      })();
    } else {
      if (session) s.set({ error: "This Orb session link is invalid." });
      void s.recover().then(async () => {
        // The planet offers a build a reload or closed tab interrupted.
        if (session || !sessionStillCurrent()) return;
        const pending = await useOrb
          .getState()
          .offerPendingInFlightBuild(sessionStillCurrent)
          .catch(() => undefined);
        if (
          pending?.kind === "prompt" &&
          pending.request &&
          sessionStillCurrent()
        )
          setPrompt(pending.request);
      });
    }
    const configStartedAt = performance.now();
    fetch("/api/config", { credentials: "same-origin", cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error("Configuration unavailable");
        const value: unknown = await r.json();
        if (!value || typeof value !== "object")
          throw Error("Configuration invalid");
        return value as typeof capabilities;
      })
      .then((c) => {
        const startupCurrent = startupStillCurrent();
        if (startupCurrent)
          recordStartupDiagnostic({
            stage: "configuration",
            outcome: "ready",
            tier: startupPreference!.tier,
            durationMs: performance.now() - configStartedAt,
          });
        setCapabilities({
          ...c,
          chatgptHosted: false,
          chatgptGeneration: false,
        });
        setConfigLoaded(true);
        if (startupCurrent && (!c.accounts || !c.chatgptHosted)) {
          setChatGPTStartupNeedsConfig(false);
          setChatGPTStartupNeedsSession(true);
          setChatGPTRestoreStatus("reconnect");
        }
        if (
          c.accounts &&
          initialAccountGeneration === accountGeneration.current
        ) {
          if (
            startupPreference &&
            c.chatgptHosted &&
            initialConnectionVersion === connectionVersion.current &&
            initialProvider === activeProvider.current
          ) {
            setChatGPTStartupNeedsConfig(false);
            restoreChatGPTStartupSession(
              startupPreference,
              initialConnectionVersion,
              initialProvider,
            );
            return;
          }
          const sessionStartedAt = performance.now();
          fetch("/api/auth/get-session", {
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
          })
            .then(async (r) => {
              if (!r.ok) throw Error("Session unavailable");
              return r.json();
            })
            .then((d) => {
              if (startupStillCurrent()) {
                const sessionUser = parseProviderSessionUser(d?.user);
                const sessionOutcome =
                  d === null || d?.user === null
                    ? "reconnect"
                    : sessionUser
                      ? "ready"
                      : "transient";
                recordStartupDiagnostic({
                  stage: "session",
                  outcome: sessionOutcome,
                  tier: startupPreference!.tier,
                  durationMs: performance.now() - sessionStartedAt,
                });
              }
              const sessionUser = parseProviderSessionUser(d?.user);
              if (
                sessionUser &&
                // Guest sessions cannot save, upload or publish: stay signed out.
                !sessionUser.isAnonymous &&
                initialAccountGeneration === accountGeneration.current &&
                (!startupPreference || startupStillCurrent())
              ) {
                setUser(sessionUser);
                void refreshCloud(sessionUser.id);
              }
            })
            .catch(() => {
              if (startupStillCurrent())
                recordStartupDiagnostic({
                  stage: "session",
                  outcome: "transient",
                  tier: startupPreference!.tier,
                  durationMs: performance.now() - sessionStartedAt,
                });
              if (startupStillCurrent()) {
                setChatGPTPreferredTier(startupPreference!.tier);
                setChatGPTStartupNeedsSession(true);
                setChatGPTRestoreStatus("transient");
              }
            });
        }
      })
      .catch(() => {
        if (startupStillCurrent())
          recordStartupDiagnostic({
            stage: "configuration",
            outcome: "transient",
            tier: startupPreference!.tier,
            durationMs: performance.now() - configStartedAt,
          });
        if (startupStillCurrent()) {
          setChatGPTPreferredTier(startupPreference!.tier);
          setChatGPTStartupNeedsSession(false);
          setChatGPTStartupNeedsConfig(true);
          setChatGPTRestoreStatus("transient");
        }
      });
    return () => sessionRequest.abort();
  }, [restoreChatGPTStartupSession]);
  // Entering a workspace from the planet adds one history entry, so the
  // browser or Android Back gesture returns to the planet instead of
  // leaving Orbsie. Shared play links never add entries.
  useEffect(() => {
    const previous = historyPhase.current;
    historyPhase.current = s.phase;
    if (previous !== "landing" || s.phase === "landing") return;
    if (publicView || location.hash.startsWith("#orb=")) return;
    if (isWorkspaceHistoryEntry(history.state)) return;
    pushWorkspaceEntry(s.projectId);
    pushedWorkspaceEntry.current = true;
  }, [s.phase, s.projectId, publicView]);
  useEffect(() => {
    if (s.phase === "landing") return;
    const url = setOrbSession(new URL(location.href), s.projectId);
    const state: unknown = history.state;
    const staleEntry =
      isWorkspaceHistoryEntry(state) && state.projectId !== s.projectId;
    if (url.href !== location.href || staleEntry)
      history.replaceState(
        staleEntry ? { ...state, projectId: s.projectId } : state,
        "",
        url.href,
      );
  }, [s.phase, s.projectId]);
  useEffect(() => {
    const element = chat.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (chatFollowsLatest.current) scrollChatToLatest();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [landing, scrollChatToLatest]);
  useEffect(() => {
    if (modal !== "account") importRequest.current?.abort();
    if (modal) {
      dialog.current?.showModal();
      setModalError("");
    } else {
      dialog.current?.close();
      setModalNotice("");
    }
  }, [modal]);
  useLayoutEffect(() => {
    const request = publicationRequest.current;
    if (modal === "share" || !request || request.submitted) return;
    if (request.savingInCloud) request.controller.abort();
    else cancelPublication();
  }, [cancelPublication, modal]);
  useEffect(() => {
    window.addEventListener("pagehide", cancelPublication);
    return () => {
      window.removeEventListener("pagehide", cancelPublication);
      cancelPublication();
    };
  }, [cancelPublication]);
  useEffect(() => () => importRequest.current?.abort(), []);
  useEffect(() => {
    if (modal !== "settings" || connection.provider === "chatgpt-hosted")
      return;
    setModelSearch("");
    loadProviderModels(connection.provider);
  }, [connection.provider, loadProviderModels, modal]);
  useEffect(() => {
    if (
      !user ||
      !capabilities.publishing ||
      publishing ||
      (modal !== "share" && !publicationNeedsPolling)
    )
      return;
    const projectId = s.projectId;
    const origin = location.origin;
    const inProject = captureCloudRequest();
    const version = publicationRequestVersion.current;
    const controller = new AbortController();
    const isCurrent = () =>
      !controller.signal.aborted &&
      inProject() &&
      version === publicationRequestVersion.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const response = await fetch(
        `/api/publish?projectId=${encodeURIComponent(projectId)}`,
        {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: { [ORBSIE_ACCOUNT_HEADER]: user.id },
          signal: controller.signal,
        },
      );
      const data = await readPublication(response, isCurrent, {
        projectId,
        origin,
      });
      if (data === undefined) return;
      rememberPublication(projectId, data);
      if (modal === "share")
        setModalError((error) =>
          error === publicationStatusError ? "" : error,
        );
      if (!data) return;
      if (
        data.state === "READY" &&
        data.release?.revision === useOrb.getState().project.revision
      )
        markExperience(projectId, "publishReady");
      if (publicationPending(data)) timer = setTimeout(() => void poll(), 2500);
    };
    const poll = () =>
      check().catch(() => {
        if (isCurrent() && modal === "share")
          setModalError(publicationStatusError);
        if (isCurrent() && (modal === "share" || publicationNeedsPolling))
          timer = setTimeout(() => void poll(), 2500);
      });
    void poll();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [
    modal,
    user,
    capabilities.publishing,
    s.projectId,
    publicationNeedsPolling,
    publishing,
    rememberPublication,
  ]);
  useEffect(() => {
    cancelDictation.current();
  }, [modal, s.phase, s.selected, s.playing]);
  const submission = useRef({ checking: false, sequence: 0 });
  // The prompt being checked before its build starts, for the pending state.
  const [submitting, setSubmitting] = useState<string | null>(null);
  const submitPreflight = useRef<AbortController | null>(null);
  const followUpAccountId = user?.id ?? null;
  // The follow-up check waits for a build to end, so it skips its revisions.
  const idleRevision = useOrb((state) =>
    state.building ? undefined : state.project.revision,
  );
  const visibleFollowUp =
    !landing &&
    followUp?.projectId === s.projectId &&
    followUp.accountId === followUpAccountId
      ? followUp
      : null;
  useEffect(() => {
    const current = followUpRef.current;
    if (current && current.accountId !== followUpAccountId) setFollowUp(null);
    if (
      landing ||
      !savedWhenIdle ||
      s.readOnly ||
      s.building ||
      followUpRef.current
    )
      return;
    const draft = readFollowUpDraft({
      projectId: s.projectId,
      accountId: followUpAccountId,
    });
    if (draft && wasFollowUpApplied(draft, useOrb.getState().project))
      setFollowUp(null);
    else if (draft)
      setFollowUp({
        ...draft,
        status: "paused",
        after: submission.current.sequence,
        connectionVersion: connectionVersion.current,
        accountVersion: accountGeneration.current,
      });
  }, [
    followUpAccountId,
    landing,
    s.building,
    s.projectId,
    idleRevision,
    s.readOnly,
    savedWhenIdle,
    setFollowUp,
  ]);
  useEffect(
    () =>
      useOrb.subscribe((state) => {
        const entry = followUpRef.current;
        if (!entry) return;
        if (entry.projectId !== state.project.id || state.phase === "landing")
          setFollowUp(null);
        else if (state.readOnly && entry.status !== "paused")
          setFollowUp({ ...entry, status: "paused" });
      }),
    [setFollowUp],
  );
  const createGenerationJournal = (
    originProjectId: string,
    accountVersion: number,
    baselineOverride?: CloudBaseline | null,
  ) => {
    const originBaseline =
      baselineOverride === undefined ? cloudVersion : baselineOverride;
    return user
      ? createCloudGenerationJournal({
          accountId: user.id,
          originProjectId,
          originBaseline,
          isAccountCurrent: () => accountGeneration.current === accountVersion,
          setConflict,
          rememberCloudBaseline,
        })
      : undefined;
  };
  const canApplyFollowUp = (entry: FollowUp) => {
    const current = useOrb.getState();
    const view = entry.campaignScope
      ? campaignEditView(current.project, entry.campaignScope)
      : activeCampaignEditView(current);
    if (
      followUpRef.current !== entry ||
      !current.saved ||
      current.building ||
      current.readOnly ||
      current.phase === "landing" ||
      current.project.id !== entry.projectId ||
      entry.accountId !== followUpAccountId ||
      rendererAvailabilityRef.current !== "ready" ||
      (entry.campaignScope && !view)
    )
      return false;
    const scene = view?.project ?? current.project;
    if (
      entry.selected &&
      !scene.entities.some(
        (entity) => entity.id === entry.selected && entity.stage === "ready",
      )
    )
      return false;
    try {
      const scope = deriveAuthoringEditScope(
        entry.text,
        entry.selected ?? undefined,
        scene,
      );
      return (
        (scope.kind === "selected" ? scope.targetId : null) === entry.selected
      );
    } catch {
      return false;
    }
  };
  const canSendFollowUp = (entry: FollowUp) =>
    (entry.status === "ready" || entry.status === "sending") &&
    useOrb.getState().project.revision === entry.revision &&
    connectionVersion.current === entry.connectionVersion &&
    accountGeneration.current === entry.accountVersion &&
    canApplyFollowUp(entry);
  /**
   * With nothing selected, ask the user to point at the object instead of
   * failing the request. The prompt stays in the composer.
   */
  const askForObject = (
    error: unknown,
    selectedId: string | undefined,
    scene: Project,
  ) => {
    if (
      !(error instanceof AuthoringEditScopeError) ||
      selectedId ||
      (error.code !== "needs-selection" && !error.candidateIds.length)
    )
      return false;
    setScopeHint({
      projectId: scene.id,
      message: error.message,
      candidateIds: error.candidateIds,
      needsSelection: error.code === "needs-selection",
    });
    return true;
  };
  const submit = async (
    text = promptStore.get(),
    {
      selectedOverride,
      retrying = false,
      queued,
      campaignResume = false,
      useFreeAccess = false,
    }: {
      selectedOverride?: string | null;
      retrying?: boolean;
      queued?: FollowUp;
      campaignResume?: boolean;
      useFreeAccess?: boolean;
    } = {},
  ) => {
    const submittedAt = performance.now();
    const current = useOrb.getState();
    if (submission.current.checking || current.building || current.readOnly)
      return;
    if (queued && (queued.status !== "ready" || !canSendFollowUp(queued)))
      return;
    if (
      !queued &&
      followUpRef.current &&
      followUpRef.current.status !== "paused"
    )
      return;
    if (
      campaignResume &&
      (publicView ||
        current.phase === "landing" ||
        !current.saved ||
        !campaignResumePrefix(current.project))
    )
      return;
    if (!queued && !campaignResume) cancelDictation.current();
    const typed = text.trim();
    if (!typed) return;
    // The composer shows a kept build's own request; sending it unchanged
    // continues from the kept objects, as Continue building does.
    const recovery = current.generationRecovery;
    const continuedBuild =
      recovery &&
      (recovery.prompt === typed ||
        (recovery.projectId === current.project.id &&
          splitKeptDraftContinuation(recovery.prompt).continuation &&
          splitKeptDraftContinuation(recovery.prompt).request === typed))
        ? recovery
        : undefined;
    // An edit of that request still continues from the kept objects, with
    // the user's new words, so they are not built again beside them.
    const keptRequest = keptRequestDraft.current;
    const editsKeptRequest =
      !continuedBuild &&
      !queued &&
      !campaignResume &&
      keptRequest !== null &&
      keptRequest.projectId === current.project.id &&
      (recovery
        ? recovery.projectId === current.project.id &&
          recovery.prompt === keptRequest.continuation
        : keptRequest.withoutRecovery === true);
    const instruction =
      continuedBuild?.prompt ??
      (editsKeptRequest
        ? keptDraftRequestEdit(keptRequest.continuation, typed)
        : typed);
    // A request that does not start gives the user's words back, still
    // continuing the kept build they belong to.
    const giveBack = () => {
      setPrompt(typed);
      if (editsKeptRequest) keptRequestDraft.current = keptRequest;
      else rememberKeptRequest();
    };
    const localCloudResume = continuedBuild?.cloudBuildResume;
    const pendingAccountSave = continuedBuild?.pendingAccountSave;
    const buildOwner =
      localCloudResume?.cloud.accountId ?? pendingAccountSave?.cloud.accountId;
    if (buildOwner && user?.id !== buildOwner) {
      current.set({
        error: "Sign in to the account that started this build to continue.",
      });
      return;
    }
    const requestScope = campaignResume
      ? undefined
      : queued
        ? queued.campaignScope
        : activeCampaignEditView(current)?.scope;
    const wantsCampaign =
      campaignResume ||
      Boolean(current.project.campaign?.plan) ||
      classifyBuildScope(instruction) === "campaign";
    const freeCampaignSupported =
      (!configLoaded ||
        isFreeCampaignSupported(
          capabilities.freeGenerationProvider,
          capabilities.freeGenerationModel,
        )) &&
      s.generationErrorCode !== "FREE_PROVIDER_UNAVAILABLE";
    const requestedConnection = useFreeAccess
      ? { provider: "free", model: "", key: "" }
      : connection;
    const canTryFreeForCampaign =
      wantsCampaign &&
      freeCampaignSupported &&
      (useFreeAccess ||
        (!isGenerationReady(requestedConnection) &&
          canUseImplicitFree(requestedConnection.provider, explicitOpenAI)));
    if (
      wantsCampaign &&
      !canTryFreeForCampaign &&
      !isCampaignConnectionReady(requestedConnection, {
        freeSupported: freeCampaignSupported,
      })
    ) {
      const paused = queued && { ...queued, status: "paused" as const };
      if (paused) setFollowUp(paused);
      const savedWorld = captureCloudRequest();
      const startProject = current.project;
      const startPhase = current.phase;
      const startSelected = current.selected;
      setPendingConnectionSubmission({
        kind: "campaign",
        text,
        selected:
          selectedOverride === undefined
            ? (current.selected ?? null)
            : selectedOverride,
        retrying,
        queued: paused,
        campaignResume,
        isCurrent: () => {
          const latest = useOrb.getState();
          return (
            savedWorld() &&
            latest.project === startProject &&
            latest.phase === startPhase &&
            (Boolean(paused) || latest.selected === startSelected)
          );
        },
      });
      setModalNotice(
        "Connect the OpenAI API or DeepSeek through OpenRouter to build or revise a multi-level game.",
      );
      setModal("settings");
      return;
    }
    if (
      chatGPTPreferredTier &&
      chatGPTRestoreStatus !== "idle" &&
      connection.provider !== "chatgpt-hosted"
    )
      return;
    submission.current.checking = true;
    const sequence = ++submission.current.sequence;
    // Show the pending state at once. Network checks before the build are
    // bounded and can be cancelled without losing the prompt.
    submitPreflight.current?.abort();
    const preflight = new AbortController();
    submitPreflight.current = preflight;
    const preflightSignal = () =>
      AbortSignal.any([
        AbortSignal.timeout(SUBMIT_PREFLIGHT_TIMEOUT_MS),
        preflight.signal,
      ]);
    setSubmitting(instruction);
    const startedOnLanding = current.phase === "landing";
    const originalWorld = captureCloudRequest();
    const selectedConnectionVersion = connectionVersion.current;
    let sending =
      queued?.status === "ready"
        ? { ...queued, status: "sending" as const }
        : undefined;
    const composerChanged = () =>
      (!retrying || useFreeAccess) &&
      !sending &&
      !campaignResume &&
      textarea.current?.value !== text;
    const editContextChanged = () => {
      const latest = useOrb.getState();
      return (
        latest.project !== current.project ||
        latest.phase !== current.phase ||
        (!queued && latest.selected !== current.selected)
      );
    };
    const rememberFreeSubmission = () => {
      const paused = queued && { ...queued, status: "paused" as const };
      if (paused) setFollowUp(paused);
      setPendingConnectionSubmission({
        kind: "free",
        text,
        selected:
          selectedOverride === undefined
            ? (current.selected ?? null)
            : selectedOverride,
        retrying,
        queued: paused,
        isCurrent: () =>
          originalWorld() &&
          !editContextChanged() &&
          (paused
            ? followUpRef.current === paused && canApplyFollowUp(paused)
            : textarea.current?.value === text),
      });
    };
    if (sending) setFollowUp(sending);
    let saved: Awaited<ReturnType<typeof current.run>> = undefined;
    try {
      if (rendererAvailabilityRef.current !== "ready") return;
      let selectedConnection: Connection & { authoringReview?: boolean } = {
        ...requestedConnection,
        renderer: rendererMode,
      };
      let authoringReview = authoringReviewEligibleForConnection(
        capabilities.authoringReview,
        requestedConnection,
        reviewAllowanceAvailable,
      );
      if (useFreeAccess || !isGenerationReady(requestedConnection)) {
        if (
          !useFreeAccess &&
          !canUseImplicitFree(requestedConnection.provider, explicitOpenAI)
        ) {
          rememberFreeSubmission();
          if (requestedConnection.provider === "openai")
            setModalNotice(connectionNoticeCopy("openai-key-unverified"));
          setModal("settings");
          return;
        }
        const offline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        // The server enforces the allowance, so an unchecked or available
        // cached allowance starts the build now and refreshes in the
        // background. A known empty allowance is checked again, briefly.
        let allowance: {
          enabled: boolean;
          remaining: number;
          capacity?: boolean;
          offline?: boolean;
        };
        if (!offline && (!trialChecked.current || trial.remaining > 0)) {
          void refreshTrial(AbortSignal.timeout(SUBMIT_PREFLIGHT_TIMEOUT_MS));
          allowance = {
            enabled: !trialChecked.current || trial.enabled,
            remaining: Math.max(1, trial.remaining),
          };
        } else {
          const checked = await refreshTrial(preflightSignal());
          if (preflight.signal.aborted) return;
          allowance = "aborted" in checked ? { ...trial, offline } : checked;
        }
        if (
          rendererAvailabilityRef.current !== "ready" ||
          !originalWorld() ||
          composerChanged() ||
          (useFreeAccess && editContextChanged()) ||
          connectionVersion.current !== selectedConnectionVersion
        )
          return;
        if (!allowance.enabled || allowance.remaining < 1) {
          if (!sending && !textarea.current?.value) giveBack();
          if (allowance.offline) {
            useOrb.getState().set({
              error: connectionNoticeCopy("offline", {
                hasWorld: useOrb.getState().project.entities.length > 0,
              }),
            });
            return;
          }
          setModalNotice(
            connectionNoticeCopy(
              !allowance.enabled
                ? "free-unavailable"
                : allowance.capacity
                  ? "free-capacity"
                  : "free-exhausted",
              {
                signedIn: Boolean(user),
                hasWorld: useOrb.getState().project.entities.length > 0,
              },
            ),
          );
          // Signing in grants no free prompts; connecting a provider does.
          rememberFreeSubmission();
          setModal("settings");
          return;
        }
        selectedConnection = {
          provider: "free",
          model: "",
          key: "",
          renderer: rendererMode,
        };
        authoringReview = authoringReviewEligibleForConnection(
          capabilities.authoringReview,
          selectedConnection,
          allowance.enabled && allowance.remaining > 0,
        );
      }
      if (rendererAvailabilityRef.current !== "ready") return;
      selectedConnection = {
        ...selectedConnection,
        authoringReview,
        ...(authoringReview &&
        capabilities.extendedAuthoring &&
        extendedAuthoring &&
        isExtendedAuthoringProvider(selectedConnection.provider)
          ? {
              authoringReviewProfile: "extended" as const,
              durableBackgroundReview:
                selectedConnection.provider === "openrouter" &&
                capabilities.durableBackgroundReview === true &&
                backgroundReview,
            }
          : {}),
        authoringPlan: capabilities.authoringPlan === true,
        ...(wantsCampaign && requestScope && { campaignScope: requestScope }),
        authoringCheckpoints: capabilities.authoringCheckpoints === true,
        groundedAuthoringProgress:
          capabilities.groundedAuthoringProgress === true,
      };
      const accountVersion = accountGeneration.current;
      const originProjectId = current.project.id;
      const requestProject = useOrb.getState().project;
      const requestView = requestScope
        ? campaignEditView(requestProject, requestScope)
        : undefined;
      if (requestScope && !requestView) {
        useOrb
          .getState()
          .set({ notice: "This edit’s level or shared model is unavailable." });
        return;
      }
      const requestScene = requestView?.project ?? requestProject;
      const selectedCandidate =
        selectedOverride !== undefined ? selectedOverride : current.selected;
      const selectedId =
        requestProject.id === originProjectId &&
        selectedCandidate &&
        requestScene.entities.some((entity) => entity.id === selectedCandidate)
          ? selectedCandidate
          : undefined;
      let baselineOverride: CloudBaseline | null | undefined;
      // A build from the planet always starts a new world, so the cloud copy
      // of the world left open behind it is not its baseline.
      const startsNewWorld =
        startedOnLanding &&
        !campaignResume &&
        !localCloudResume &&
        !pendingAccountSave;
      if (user && selectedConnection.authoringReview && startsNewWorld)
        baselineOverride = null;
      else if (
        user &&
        (selectedConnection.authoringReview ||
          localCloudResume ||
          pendingAccountSave)
      ) {
        // Cancel stops the check at once; each request in it has its own
        // time budget.
        try {
          baselineOverride = await untilAborted(
            resolveCloudJournalBaseline(
              requestProject,
              user.id,
              accountVersion,
              {
                allowMissing: true,
                buildResume: localCloudResume,
                pendingAccountSave,
                signal: preflight.signal,
              },
            ),
            preflight.signal,
          );
        } catch (error) {
          if (preflight.signal.aborted) return;
          if (originalWorld() && sequence === submission.current.sequence) {
            setCloudBaseline(null);
            useOrb.getState().set({
              error:
                error instanceof Error
                  ? error.message
                  : "Cloud recovery could not verify the saved world.",
            });
          }
          return;
        }
        if (
          !originalWorld() ||
          sequence !== submission.current.sequence ||
          connectionVersion.current !== selectedConnectionVersion ||
          rendererAvailabilityRef.current !== "ready" ||
          composerChanged() ||
          (useFreeAccess && editContextChanged()) ||
          (campaignResume && useOrb.getState().project !== requestProject)
        )
          return;
        setCloudBaseline(
          baselineOverride
            ? { projectId: originProjectId, value: baselineOverride }
            : null,
        );
      }
      if (sending && !canSendFollowUp(sending)) return;
      const activeScope = activeCampaignEditView(useOrb.getState())?.scope;
      if (
        requestScope &&
        (requestScope.kind !== activeScope?.kind ||
          requestScope.id !== activeScope.id)
      )
        selectCampaignEditScope(requestScope, { selected: selectedId ?? null });
      const activeCatalogDraft = catalogDraft.current;
      const catalogVisualReference = activeCatalogDraft?.visualReference;
      const latest = useOrb.getState();
      const attachCatalogReference =
        activeCatalogDraft &&
        catalogVisualReference &&
        !wantsCampaign &&
        !requestScope &&
        !latest.project.campaign &&
        !sending &&
        !retrying &&
        latest.project.id === catalogVisualReference.projectId &&
        latest.project.revision === catalogVisualReference.revision &&
        latest.selected === catalogVisualReference.selectedId &&
        selectedId === catalogVisualReference.selectedId &&
        instruction.includes(activeCatalogDraft.text.trimStart()) &&
        textarea.current?.value.includes(activeCatalogDraft.text.trimStart()) &&
        canSendCatalogImages(selectedConnection);
      // Refuse an edit that cannot be scoped before the composer is cleared.
      // An edit of a kept build's request finishes the kept objects, as the
      // unchanged request does, whatever is selected.
      if (
        !sending &&
        !campaignResume &&
        !startedOnLanding &&
        !wantsCampaign &&
        !requestScope &&
        !continuedBuild &&
        !(editsKeptRequest && recovery?.keptFinished !== undefined)
      ) {
        try {
          deriveAuthoringEditScope(
            instruction,
            selectedId,
            committed(requestScene),
            {
              requireSelectedObject: requiresSelectedObject(
                instruction,
                requestScene.id,
              ),
            },
          );
          setScopeHint(null);
        } catch (error) {
          if (askForObject(error, selectedId, requestScene)) return;
          const stale = useOrb.getState().generationRecovery;
          useOrb.getState().set({
            error:
              error instanceof AuthoringEditScopeError
                ? error.message
                : "This edit could not be scoped safely.",
            ...(stale && stale.prompt !== instruction
              ? { generationRecovery: undefined }
              : {}),
          });
          return;
        }
      }
      submittedPrompt.current = instruction;
      if (sending) {
        sending = {
          ...sending,
          attempt: {
            revision: requestProject.revision,
            // run() folds an old transcript before appending this request.
            messageIndex:
              compactProjectMessages(requestProject).messages.length,
          },
        };
        setFollowUp(sending);
      } else if (!campaignResume) {
        if (composer.current?.hasAttribute("data-keyboard-open"))
          textarea.current?.blur();
        setPrompt("");
      }
      const journal = createGenerationJournal(
        originProjectId,
        accountVersion,
        baselineOverride,
      );
      if (!sending && !campaignResume)
        useOrb.getState().set({ selected: selectedId });
      const retryFeedback =
        retrying && current.generationRecovery?.projectId === originProjectId
          ? current.generationRecovery.feedback
          : undefined;
      if (current.phase === "landing") parcelTransitionController.refreshUi();
      const departing = useOrb.getState();
      if (departing.phase === "landing") {
        // Paint the prompt in the chat panel first; the workspace, the world
        // and the run start after that frame, in a task of their own.
        setDeparture(instruction);
        await yieldToNextFrame();
        const latest = useOrb.getState();
        if (
          preflight.signal.aborted ||
          sequence !== submission.current.sequence ||
          rendererAvailabilityRef.current !== "ready" ||
          !originalWorld() ||
          connectionVersion.current !== selectedConnectionVersion ||
          latest.phase !== "landing" ||
          latest.project !== departing.project ||
          latest.building
        ) {
          if (!textarea.current?.value) setPrompt(instruction);
          return;
        }
      }
      const generation = useOrb
        .getState()
        .run(
          instruction,
          campaignResume
            ? { ...selectedConnection, campaignResume }
            : attachCatalogReference
              ? { ...selectedConnection, catalogVisualReference }
              : selectedConnection,
          journal,
          retryFeedback,
          sending ? (selectedId ?? null) : undefined,
          { submittedAt },
        );
      const generationWorld = captureCloudRequest();
      submission.current.checking = false;
      if (submitPreflight.current === preflight) setSubmitting(null);
      setDeparture(null);
      const outcome = await generation;
      if (isRunRejection(outcome)) {
        // A refused prompt never reached the conversation; give it back.
        if (!sending && !campaignResume && !textarea.current?.value) giveBack();
        return;
      }
      saved = outcome;
      const failedRecovery = useOrb.getState().generationRecovery;
      // A kept draft keeps the prompt in its conversation, and Continue
      // building finishes it. A continuation that failed before it finished
      // anything new was rolled back, so its request comes back here and
      // still continues the kept objects.
      if (
        !campaignResume &&
        failedRecovery &&
        (failedRecovery.keptFinished === undefined ||
          useOrb.getState().failedAuthoringAttempt?.recovery ===
            failedRecovery) &&
        (failedRecovery.projectId === originProjectId || startedOnLanding) &&
        failedRecovery.projectId === useOrb.getState().project.id &&
        generationWorld() &&
        followUpRef.current?.after !== sequence &&
        !textarea.current?.value
      ) {
        setPrompt(splitKeptDraftContinuation(failedRecovery.prompt).request);
        rememberKeptRequest();
      }
      const providerFailure = useOrb.getState().generationErrorCode;
      // A campaign the busy free service refused leaves no recovery to
      // refill from: its request comes back here, and the toast offers a
      // provider connection.
      if (
        providerFailure === "FREE_PROVIDER_UNAVAILABLE" &&
        !failedRecovery &&
        !campaignResume &&
        !sending &&
        generationWorld() &&
        connectionVersion.current === selectedConnectionVersion &&
        submission.current.sequence === sequence &&
        !textarea.current?.value
      )
        giveBack();
      if (
        selectedConnection.provider === "chatgpt-hosted" &&
        (providerFailure === "CHATGPT_CONNECTION_REQUIRED" ||
          providerFailure === CHATGPT_STALE_CONNECTION_CODE) &&
        generationWorld() &&
        connectionVersion.current === selectedConnectionVersion &&
        submission.current.sequence === sequence
      ) {
        setConnection({
          ...selectedConnection,
          model: "",
          effort: undefined,
          key: "",
        });
        if (!campaignResume && !textarea.current?.value) giveBack();
        setModal("settings");
      }
      if (
        selectedConnection.provider !== "free" &&
        (providerFailure === "PROVIDER_AUTH_REJECTED" ||
          providerFailure === "PROVIDER_ACCESS_DENIED") &&
        generationWorld() &&
        connectionVersion.current === selectedConnectionVersion &&
        submission.current.sequence === sequence
      ) {
        setConnection({
          ...selectedConnection,
          ...(providerFailure === "PROVIDER_AUTH_REJECTED" ? { key: "" } : {}),
        });
        if (selectedConnection.provider === "openrouter")
          setOAuthMessage(useOrb.getState().error);
        setModalNotice(
          connectionNoticeCopy(
            providerFailure === "PROVIDER_AUTH_REJECTED"
              ? "provider-key-rejected"
              : "provider-access-denied",
            { signedIn: Boolean(user) },
          ),
        );
        if (!campaignResume && !textarea.current?.value) giveBack();
        setModal("settings");
      }
      const freeCode = useOrb.getState().generationErrorCode;
      const quotaExceeded =
        freeCode === "FREE_LIMIT_REACHED" ||
        freeCode === "FREE_POOL_AT_CAPACITY";
      // A busy free service (FREE_PROVIDER_UNAVAILABLE) keeps its toast and
      // Try again; only a spent allowance needs the connection dialog.
      if (selectedConnection.provider === "free") {
        await refreshTrial();
        if (
          quotaExceeded &&
          generationWorld() &&
          connectionVersion.current === selectedConnectionVersion &&
          submission.current.sequence === sequence
        ) {
          if (!textarea.current?.value) giveBack();
          setModalNotice(
            connectionNoticeCopy(
              freeCode === "FREE_POOL_AT_CAPACITY"
                ? "free-capacity"
                : "free-exhausted",
              {
                signedIn: Boolean(user),
                hasWorld: useOrb.getState().project.entities.length > 0,
              },
            ),
          );
          setModal("settings");
        }
      }
    } finally {
      if (submission.current.sequence === sequence) {
        submission.current.checking = false;
        submittedPrompt.current = null;
        setDeparture(null);
      }
      if (submitPreflight.current === preflight) {
        submitPreflight.current = null;
        setSubmitting(null);
      }
      const next = followUpRef.current;
      if (next && next === sending) {
        const current = useOrb.getState();
        if (
          saved ||
          (current.saved && wasFollowUpApplied(next, current.project))
        )
          setFollowUp(null);
        else setFollowUp({ ...next, status: "paused" });
      } else if (next?.status === "waiting" && next.after === sequence) {
        const current = useOrb.getState();
        if (
          current.phase === "landing" ||
          current.project.id !== next.projectId
        )
          setFollowUp(null);
        else if (saved?.projectId === next.projectId)
          setFollowUp({ ...next, status: "ready", revision: saved.revision });
        else setFollowUp({ ...next, status: "paused" });
      }
    }
  };
  const chooseFreeAccess = () => {
    if (submission.current.checking) return;
    const pending = pendingConnectionSubmission;
    const canSubmitPending =
      pending !== null &&
      typeof pending.text === "string" &&
      (pending.kind === "free" ||
        (pending.kind === "campaign" &&
          isFreeCampaignSupported(
            capabilities.freeGenerationProvider,
            capabilities.freeGenerationModel,
          ))) &&
      (pending.isCurrent ? pending.isCurrent() : true);
    setExplicitOpenAI(false);
    setOpenAIKeyDraft("");
    setConnection({ provider: "openai", model: "", key: "" });
    closeDialog();
    if (!canSubmitPending || !pending?.text) return;

    const queued = pending.queued && {
      ...pending.queued,
      status: "ready" as const,
      revision: useOrb.getState().project.revision,
      connectionVersion: connectionVersion.current,
    };
    if (queued) setFollowUp(queued);
    void submit(pending.text, {
      selectedOverride: pending.selected,
      retrying: Boolean(pending.retrying),
      queued,
      campaignResume: pending.kind === "campaign" ? pending.campaignResume : undefined,
      useFreeAccess: true,
    });
  };
  const resumeCampaign = () => {
    const { project } = useOrb.getState();
    const originalPrompt = project.messages
      .find(
        ({ role, text }) =>
          role === "user" && classifyBuildScope(text) === "campaign",
      )
      ?.text.trim()
      .slice(0, 4000);
    void submit(
      originalPrompt ?? `Continue the saved campaign for ${project.title}.`,
      { campaignResume: true },
    );
  };
  const sendReadyFollowUp = useEffectEvent((entry: FollowUp) => {
    if (followUpRef.current !== entry) return;
    if (
      !canSendFollowUp(entry) ||
      submission.current.checking ||
      (chatGPTPreferredTier &&
        chatGPTRestoreStatus !== "idle" &&
        connection.provider !== "chatgpt-hosted")
    ) {
      setFollowUp({ ...entry, status: "paused" });
      return;
    }
    void submit(entry.text, {
      selectedOverride: entry.selected,
      queued: entry,
    });
  });
  useEffect(() => {
    if (followUp?.status === "ready") sendReadyFollowUp(followUp);
  }, [followUp]);

  const submitComposer = (event?: FormEvent) => {
    event?.preventDefault();
    const current = useOrb.getState();
    if (current.readOnly && current.phase !== "landing") {
      current.set({ notice: readOnlyHint });
      return;
    }
    if (!current.building) {
      void submit();
      return;
    }
    const text = promptStore.get().trim();
    if (
      !text ||
      current.readOnly ||
      !submittedPrompt.current ||
      followUpRef.current
    )
      return;
    const view = activeCampaignEditView(current);
    const scene = view?.project ?? current.project;
    let target: (typeof scene.entities)[number] | undefined;
    try {
      const scope = deriveAuthoringEditScope(text, current.selected, scene, {
        requireSelectedObject: requiresSelectedObject(text, scene.id),
      });
      if (scope.kind === "selected")
        target = scene.entities.find(({ id }) => id === scope.targetId);
    } catch (error) {
      if (askForObject(error, current.selected, scene)) return;
      current.set({
        error:
          error instanceof Error
            ? error.message
            : "This edit could not be scoped safely.",
      });
      return;
    }
    setFollowUp({
      status: "waiting",
      projectId: current.project.id,
      accountId: followUpAccountId,
      after: submission.current.sequence,
      text,
      selected: target?.id ?? null,
      targetLabel: target?.label,
      campaignScope: view?.scope,
      connectionVersion: connectionVersion.current,
      accountVersion: accountGeneration.current,
    });
    cancelDictation.current();
    if (composer.current?.hasAttribute("data-keyboard-open"))
      textarea.current?.blur();
    setPrompt("");
  };
  const applyPausedFollowUp = () => {
    const entry = followUpRef.current;
    if (entry?.status !== "paused" || !canApplyFollowUp(entry)) return;
    setFollowUp({
      ...entry,
      status: "ready",
      revision: useOrb.getState().project.revision,
      connectionVersion: connectionVersion.current,
      accountVersion: accountGeneration.current,
    });
  };
  const editFollowUp = () => {
    const entry = followUpRef.current;
    const current = useOrb.getState();
    if (
      entry?.status !== "paused" ||
      entry.projectId !== current.project.id ||
      current.building ||
      current.readOnly ||
      promptStore.get().trim()
    )
      return;
    const view = entry.campaignScope
      ? campaignEditView(current.project, entry.campaignScope)
      : activeCampaignEditView(current);
    if (entry.campaignScope && !view) {
      current.set({
        notice: "This follow-up’s level or shared model is unavailable.",
      });
      return;
    }
    const target = (view?.project ?? current.project).entities.find(
      ({ id, stage }) => id === entry.selected && stage === "ready",
    );
    if (
      entry.campaignScope &&
      !selectCampaignEditScope(entry.campaignScope, {
        selected: target?.id ?? null,
        leavePlay: true,
      })
    )
      return;
    current.set({
      selected: target?.id,
      ...(entry.selected && !target
        ? {
            notice: "Choose a new object or apply this follow-up to the world.",
          }
        : {}),
    });
    setPrompt(entry.text);
    setFollowUp(null);
    window.requestAnimationFrame(() => textarea.current?.focus());
  };
  const generationRecovery =
    s.generationRecovery?.projectId === s.projectId
      ? s.generationRecovery
      : undefined;
  const recoveryCheckpointCurrent = useOrb(
    (state) => state.generationRecovery?.checkpoint === state.project,
  );
  const keptFinished = generationRecovery?.keptFinished;
  const canContinueBuild =
    generationRecovery?.localBuildCheckpoint ||
    generationRecovery?.pausedAtOutputLimit ||
    keptFinished !== undefined;
  // The free service refused before changing anything; it may stay
  // unavailable, so the toast offers a connection.
  const connectProviderAction = (
    <button
      type="button"
      className="toast-action"
      onClick={() => setModal("settings")}
    >
      Connect provider
    </button>
  );
  // A server that asked us to wait keeps Try again disabled, with the time
  // left on the button, until the wait ends.
  const retryAt = generationRecovery?.retryAt;
  const [retryClock, setRetryClock] = useState(() => Date.now());
  useEffect(() => {
    if (retryAt === undefined) return;
    let timer: number | undefined;
    // Tick on each whole second left, so the label changes once a second.
    const tick = () => {
      const now = Date.now();
      setRetryClock(now);
      const left = retryAt - now;
      if (left > 0) timer = window.setTimeout(tick, left % 1000 || 1000);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [retryAt]);
  const retryWait =
    retryAt === undefined
      ? 0
      : Math.max(0, Math.ceil((retryAt - retryClock) / 1000));
  // A request that never reached Orbsie waits for the browser to report a
  // connection before Try again.
  const [online, setOnline] = useState(
    () => typeof navigator === "undefined" || navigator.onLine !== false,
  );
  useEffect(() => {
    const connected = () => setOnline(true);
    const disconnected = () => setOnline(false);
    window.addEventListener("online", connected);
    window.addEventListener("offline", disconnected);
    return () => {
      window.removeEventListener("online", connected);
      window.removeEventListener("offline", disconnected);
    };
  }, []);
  const retryBlocked =
    retryWait > 0 || Boolean(generationRecovery?.unreachable && !online);
  // Notices without actions leave after about four seconds unless the
  // pointer or focus is on them, or the user expanded them with More.
  // Errors stay until dismissed.
  const [toastHeld, setToastHeld] = useState("");
  const [toastExpanded, setToastExpanded] = useState("");
  // The error whose Details disclosure is open; a new error starts closed.
  const [toastDetailsFor, setToastDetailsFor] = useState("");
  useEffect(() => {
    // A closed toast cannot report the pointer leaving it.
    if (!s.notice && !s.error) setToastHeld("");
    if (
      !s.notice ||
      s.error ||
      canContinueBuild ||
      toastHeld === s.notice ||
      toastExpanded === s.notice
    )
      return;
    const notice = s.notice;
    const timer = window.setTimeout(() => {
      const current = useOrb.getState();
      if (current.notice === notice && !current.error)
        current.set({ notice: "" });
    }, TOAST_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [s.notice, s.error, canContinueBuild, toastHeld, toastExpanded]);
  const checkedBuild =
    s.checkedBuild?.id === s.projectId ? s.checkedBuild : undefined;
  const newerCheckedBuild =
    checkedBuild &&
    s.roundProject &&
    checkedBuild.revision > s.roundProject.revision;
  const firstSectionReady = checkedBuild && (s.building || canContinueBuild);
  const checkpointResume = useOrb(
    (state) => state.draftHistory[state.project.id]?.buildResume,
  );
  const nextBuildStep =
    s.building && firstSectionReady
      ? checkpointResume?.plan.steps.find(
          ({ id }) => !checkpointResume.completedStepIds.includes(id),
        )
      : undefined;
  // Play, from the toolbar or a finished build's card.
  const playDisabled =
    (s.awaitingCheckedBuild && !checkedBuild) ||
    ((s.awaitingCheckedBuild || checkedBuild !== undefined) &&
      rendererAvailability !== "ready");
  const startPlaying = () => {
    if (!s.playCheckedBuild()) campaign.play();
    setSheet(false);
    focusGameplayRegion();
  };
  // A completed build makes Play the primary action until the world is
  // played once in this tab; Share returns to primary after that. Leaving
  // Play renders the shell, so marking the play needs no render of its own.
  useEffect(() => {
    if (s.playing && !landing && !publicView) markPlayedInSession(s.projectId);
  }, [s.playing, landing, publicView, s.projectId]);
  const idleWorldHasObjects = useOrb(
    (state) => !state.building && state.project.entities.length > 0,
  );
  const playInvited =
    !landing &&
    !publicView &&
    !s.playing &&
    !playDisabled &&
    idleWorldHasObjects &&
    latestTerminalActivity?.kind === "completed" &&
    latestTerminalActivity.projectId === s.projectId &&
    !playedInSession(s.projectId);
  // Dismissing clears the message. A kept build stays ready to continue
  // from the chat.
  const dismissGenerationFailure = () => {
    setToastHeld("");
    s.set({
      error: "",
      notice: "",
      generationErrorCode: undefined,
      ...(canContinueBuild ? {} : { generationRecovery: undefined }),
    });
  };
  const restoreLastWorking = () => {
    const current = useOrb.getState();
    const recovery = current.generationRecovery;
    if (!recovery || recovery.projectId !== current.project.id) return;
    const selectedId =
      recovery.selected &&
      recovery.checkpoint.entities.some(
        (entity) => entity.id === recovery.selected,
      )
        ? recovery.selected
        : undefined;
    current.set({
      project: recovery.checkpoint,
      selected: selectedId,
      error: "",
      notice: "Last working world restored.",
      generationErrorCode: undefined,
      generationRecovery: undefined,
    });
    void useOrb.getState().save();
  };
  // One Undo returns a kept draft to the world before the request.
  const undoKeptDraft = () => {
    const current = useOrb.getState();
    const recovery = current.generationRecovery;
    if (
      current.building ||
      current.playing ||
      recovery?.keptFinished === undefined ||
      recovery.projectId !== current.project.id ||
      recovery.checkpoint !== current.project
    )
      return;
    const request = recovery.checkpoint.messages.findLast(
      ({ role }) => role === "user",
    )?.text;
    current.undo();
    useOrb.getState().set({
      error: "",
      notice: "",
      generationErrorCode: undefined,
      generationRecovery: undefined,
    });
    // Without the kept objects, a refilled continuation asks for the request.
    if (request && textarea.current?.value.trim() === recovery.prompt)
      setPrompt(request);
  };
  const retryFailedGeneration = () => {
    const current = useOrb.getState();
    const recovery = current.generationRecovery;
    if (
      !recovery ||
      recovery.projectId !== current.project.id ||
      (recovery.retryAt !== undefined && recovery.retryAt > Date.now()) ||
      (recovery.unreachable && !online) ||
      current.building ||
      submission.current.checking ||
      rendererAvailabilityRef.current !== "ready"
    )
      return;
    const selectedId =
      recovery.selected &&
      current.project.entities.some((entity) => entity.id === recovery.selected)
        ? recovery.selected
        : undefined;
    current.set({ selected: selectedId, error: "", notice: "" });
    // The composer shows the user's request; submit() sends the recovery's
    // full continuation for it.
    const request = splitKeptDraftContinuation(recovery.prompt).request;
    setPrompt(request);
    void submit(request, {
      selectedOverride: selectedId ?? null,
      retrying: true,
    });
  };
  // A request that cannot succeed as written goes back to the composer.
  const editFailedRequest = () => {
    const current = useOrb.getState();
    const recovery = current.generationRecovery;
    if (!recovery || recovery.projectId !== current.project.id) return;
    const selectedId =
      recovery.selected &&
      current.project.entities.some((entity) => entity.id === recovery.selected)
        ? recovery.selected
        : undefined;
    setToastHeld("");
    current.set({
      selected: selectedId,
      error: "",
      notice: "",
      generationErrorCode: undefined,
      generationRecovery: undefined,
    });
    // The composer shows the user's own request. Sending it, as it is or
    // edited, still continues the build its instruction continued.
    const { continuation, request } = splitKeptDraftContinuation(
      recovery.prompt,
    );
    setPrompt(request);
    keptRequestDraft.current = continuation
      ? {
          projectId: recovery.projectId,
          continuation: recovery.prompt,
          withoutRecovery: true,
        }
      : null;
    window.requestAnimationFrame(() => textarea.current?.focus());
  };
  const draftReviewContinuation = () => {
    const current = useOrb.getState();
    const continuation = current.reviewContinuation;
    if (!continuation) return;
    if (
      continuation.projectId !== current.project.id ||
      continuation.revision !== current.project.revision
    ) {
      current.set({ reviewContinuation: undefined });
      return;
    }
    current.set({ selected: undefined });
    setPrompt(
      `Continue improving the scene and address this remaining review finding: ${continuation.issue}`,
    );
    window.requestAnimationFrame(() => textarea.current?.focus());
  };
  const draftInterruptedReviewContinuation = () => {
    const current = useOrb.getState();
    const continuation = current.interruptedReviewContinuation;
    if (!continuation) return;
    if (
      continuation.projectId !== current.project.id ||
      continuation.revision !== current.project.revision ||
      !current.saved
    ) {
      current.set({ interruptedReviewContinuation: undefined });
      return;
    }
    current.set({ selected: undefined });
    setPrompt(
      `Continue improving the saved scene based on the original request: ${continuation.prompt}`,
    );
    window.requestAnimationFrame(() => textarea.current?.focus());
  };
  const resumeInterruptedReview = async () => {
    if (submission.current.checking) return;
    const current = useOrb.getState();
    const continuation = current.interruptedReviewContinuation;
    if (
      !continuation ||
      current.building ||
      current.readOnly ||
      !current.saved ||
      continuation.expiresAt <= Date.now() ||
      current.project.id !== continuation.projectId ||
      current.project.revision !== continuation.revision ||
      rendererAvailabilityRef.current !== "ready"
    )
      return;

    submission.current.checking = true;
    const sequence = ++submission.current.sequence;
    let accountVersion: number | undefined;
    try {
      let resumeConnection: Connection;
      if (continuation.provider === "free") {
        resumeConnection = {
          provider: "free",
          model: "",
          key: "",
          renderer: rendererMode,
        };
      } else {
        const originalConnectionReady =
          connection.provider === continuation.provider &&
          connection.model === continuation.model &&
          connection.effort === continuation.effort &&
          isGenerationReady(connection) &&
          (continuation.provider !== "chatgpt-hosted" ||
            chatGPTRestoreStatus === "idle");
        if (originalConnectionReady) {
          resumeConnection = { ...connection, renderer: rendererMode };
        } else if (
          continuation.provider === "openrouter" &&
          continuation.reviewProfile === "extended" &&
          !continuation.restartReview
        ) {
          resumeConnection = {
            provider: continuation.provider,
            model: continuation.model,
            key: "",
            renderer: rendererMode,
            restoreFinishedReviewOnly: true,
          };
        } else {
          const providerName =
            continuation.provider === "gateway"
              ? "AI Gateway"
              : continuation.provider === "chatgpt-hosted"
                ? "ChatGPT"
                : continuation.provider === "openai"
                  ? "OpenAI API"
                  : "OpenRouter";
          current.set({
            error: `Reconnect ${providerName} with the original model and settings to resume this review.`,
          });
          setModal("settings");
          return;
        }
      }
      current.set({ error: "", notice: "" });
      accountVersion = accountGeneration.current;
      let baselineOverride: CloudBaseline | null | undefined;
      if (user) {
        baselineOverride = await resolveCloudJournalBaseline(
          current.project,
          user.id,
          accountVersion,
          { continuation },
        );
        if (!baselineOverride)
          throw Error("The saved review's cloud checkpoint is unavailable.");
        setCloudBaseline({
          projectId: current.project.id,
          value: baselineOverride,
        });
      }
      const journal = createGenerationJournal(
        current.project.id,
        accountVersion,
        baselineOverride,
      );
      await current.resumeInterruptedReview(resumeConnection, journal);
    } catch (error) {
      const latest = useOrb.getState();
      if (
        accountVersion !== undefined &&
        accountGeneration.current === accountVersion &&
        latest.project.id === current.project.id &&
        latest.project.revision === current.project.revision &&
        latest.interruptedReviewContinuation === continuation
      )
        latest.set({
          error:
            error instanceof Error
              ? error.message
              : "Cloud recovery could not verify the saved review.",
        });
    } finally {
      if (continuation.provider === "free") await refreshTrial();
      if (submission.current.sequence === sequence)
        submission.current.checking = false;
    }
  };
  const resumesExtendedBuild =
    interruptedReviewContinuation?.reviewProfile === "extended";
  const interruptedReviewResumeLabel = resumesExtendedBuild
    ? "Resume build"
    : "Resume review";
  const interruptedReviewResumeButton = {
    "aria-label": resumesExtendedBuild
      ? "Resume the extended build"
      : "Resume the saved scene review",
    disabled:
      s.building ||
      submission.current.checking ||
      s.readOnly ||
      !savedWhenIdle ||
      rendererAvailability !== "ready",
    onClick: () => void resumeInterruptedReview(),
  };
  const reset = () => {
    countdownHud.update();
    if (campaign.restart()) {
      focusGameplayRegion();
      return;
    }
    s.set({
      score: [],
      gameScore: 0,
      won: false,
      lost: false,
      reset: s.reset + 1,
    });
    focusGameplayRegion();
  };
  /** Leave a finished round for Edit, with the composer ready to type. */
  const leavePlayToEdit = () => {
    countdownHud.update();
    s.set({
      playing: false,
      score: [],
      gameScore: 0,
      won: false,
      lost: false,
      reset: s.reset + 1,
    });
    setSheet(true);
    // The composer is enabled once the sheet renders for Edit.
    window.requestAnimationFrame(() =>
      document.getElementById("prompt")?.focus({ preventScroll: true }),
    );
  };
  const startPublicPlay = () => {
    setPlayCard(null);
    campaign.play();
    focusGameplayRegion();
  };
  const restartPublicPlay = () => {
    setPlayCard(null);
    campaign.play();
    reset();
  };
  const continueCampaign = () => {
    if (!campaign.continueLevel()) return;
    countdownHud.update();
    focusGameplayRegion();
  };
  const download = async () => {
    setBusy(true);
    try {
      await exportWorld(useOrb.getState().project);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  };
  const importOrb = async (file: File) => {
    if (importRequest.current || useOrb.getState().building) return;
    const controller = new AbortController();
    importRequest.current = controller;
    const startingProject = useOrb.getState().project;
    const isCurrent = () =>
      !controller.signal.aborted &&
      useOrb.getState().project === startingProject &&
      !useOrb.getState().building;
    setBusy(true);
    setModalError("");
    setModalNotice("Opening Orb…");
    try {
      const { MAX_ORB_ARCHIVE_BYTES, readOrbArchive } =
        await import("@/lib/orb-archive");
      if (file.size > MAX_ORB_ARCHIVE_BYTES)
        throw Error("This ZIP is too large to open as an Orb.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isCurrent()) return;
      const archive = await readOrbArchive(bytes, controller.signal);
      if (!isCurrent()) return;
      const { persistImportedOrb } = await import("@/lib/local-orb-import");
      const project = await persistImportedOrb(
        archive,
        controller.signal,
        isCurrent,
      );
      if (!project || !isCurrent()) return;
      await useOrb.getState().loadDrafts();
      if (await useOrb.getState().load(project, false, isCurrent)) {
        setModal(null);
        setPublicView(false);
        s.set({ notice: "Orb imported and saved on this device." });
      }
    } catch (error) {
      if (isCurrent())
        setModalError(
          error instanceof Error
            ? error.message
            : "This ZIP could not be opened as an Orb.",
        );
    } finally {
      if (importRequest.current === controller) {
        importRequest.current = null;
        setBusy(false);
        setModalNotice("");
      }
    }
  };
  const downloadModel = async (entityId?: string, animated = false) => {
    const state = useOrb.getState();
    const project = activeCampaignEditView(state)?.project ?? state.project;
    const canExport = animated ? canExportAnimatedModel : canExportStaticModel;
    if (state.building || !canExport(project, entityId)) return;
    const isCurrent = projectScope.current.capture();
    const label = entityId
      ? project.entities.find(({ id }) => id === entityId)?.label
      : project.title;
    const name = label
      ?.normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    setBusy(true);
    setModalError("");
    try {
      const { exportAnimatedModel, exportStaticModel } =
        await import("@/lib/static-model-export");
      const data = await (animated ? exportAnimatedModel : exportStaticModel)(
        project,
        entityId,
      );
      if (!isCurrent()) return;
      const url = URL.createObjectURL(
        new Blob([data], { type: "model/gltf-binary" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${name || `orbsie-${project.id.slice(0, 8)}`}${animated ? "-animated" : ""}.glb`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (isCurrent())
        setModalError(
          error instanceof Error
            ? error.message
            : "The 3D model could not be downloaded.",
        );
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
  const selectedModel =
    modal === "share" &&
    modalEditProject &&
    modalEditProject.entities.length > 1
      ? selected
      : undefined;
  const downloadDiagnostics = () => {
    try {
      const blob = new Blob([exportGenerationDiagnostics()], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "orbsie-generation-diagnostics.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch {
      setModalError("Diagnostics could not be downloaded.");
    }
  };
  const share = async () => {
    if (checkingRelease) return;
    setBusy(true);
    setModalError("");
    setShareLink(null);
    try {
      const { project } = useOrb.getState();
      const url = currentRelease?.href ?? shareWorld(project);
      setShareLink({
        projectId: s.projectId,
        value: { revision: project.revision, url },
      });
      await navigator.clipboard.writeText(url);
      s.set({ notice: "Play link copied." });
    } catch (error) {
      setModalError(
        error instanceof Error
          ? error.message
          : "Could not copy the play link. Use the displayed link or download the world.",
      );
    } finally {
      setBusy(false);
    }
  };
  const recoverGeneration = async () => {
    const isCurrent = captureCloudRequest();
    const projectId = s.projectId;
    setBusy(true);
    setModalError("");
    try {
      let run = await latestCloudGenerationRun(projectId);
      const response = await fetch(
        `/api/projects?id=${encodeURIComponent(projectId)}`,
        {
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          ...(user ? { headers: { [ORBSIE_ACCOUNT_HEADER]: user.id } } : {}),
        },
      );
      const data = await response.json();
      if (!isCurrent()) return;
      if (!response.ok)
        throw Error(data.error ?? "Cloud world is unavailable.");
      if (
        !run.cloudBaselineCurrent ||
        data.project.revision !== run.baseRevision
      )
        throw Error(
          "A newer cloud save exists. Open that version before recovering generation.",
        );
      if (useOrb.getState().project.revision > run.checkpoint.revision)
        throw Error(
          "Your local world is newer than this checkpoint. Export or save it before opening an older recovery.",
        );
      run = await settleCloudGenerationRecovery(run);
      if (useOrb.getState().project.revision > run.checkpoint.revision)
        throw Error(
          "Your local world is newer than this checkpoint. Export or save it before opening an older recovery.",
        );
      if (!isCurrent()) return;
      const recovered = recoveredGenerationProject(run);
      if (
        !(await useOrb.getState().loadCloud(recovered, isCurrent, isCurrent))
      ) {
        if (isCurrent())
          throw Error(
            "Your local world changed during recovery. Try again after saving your edits.",
          );
        return;
      }
      if (!isCurrent()) return;
      if (user)
        await rememberCloudBaseline(
          data.project.snapshot,
          user.id,
          data.project.revision,
          data.project.snapshotToken,
          isCurrent,
        );
      setModal(null);
      const recoveryInput = recoveredGenerationInput(run);
      setPrompt(recoveryInput.prompt);
      useOrb.getState().set({
        selected: recoveryInput.selected,
        notice:
          run.state === "complete"
            ? "Recovered the completed generation. Save it to your account when ready."
            : "Recovered finished work. Send the continuation to start a new generation request.",
      });
    } catch (error) {
      if (isCurrent())
        setModalError(
          error instanceof Error
            ? error.message
            : "Could not recover generation.",
        );
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
  const saveCloudProject = async (
    originalProject: Project,
    accountId: string,
    isCurrent: () => boolean,
    options: {
      signal?: AbortSignal;
      accountSaveStarted?: () => void;
      reuseExactSave?: boolean;
    } = {},
  ) => {
    const { signal } = options;
    let saveProject = originalProject;
    const projectId = originalProject.id;
    const remainsSameSnapshot = () =>
      isCurrent() &&
      sameSnapshot(
        committed(useOrb.getState().project),
        committed(saveProject),
      );
    const assertCurrentSnapshot = () => {
      if (!remainsSameSnapshot()) throw Error(cloudSaveSnapshotChanged);
    };
    let baseline: CloudBaseline | null = null;
    let storedAcknowledgement: ReturnType<typeof readCloudSaveAcknowledgement> =
      null;
    try {
      storedAcknowledgement = readCloudSaveAcknowledgement(
        window.localStorage,
        accountId,
        projectId,
      );
    } catch {
      // The fetched snapshot and local history can still prove ancestry.
    }
    const recordVerifiedSave = async (
      snapshot: Project,
      snapshotToken: string,
      expectedPreviousToken?: string,
    ) => {
      const receipt = { revision: snapshot.revision, snapshotToken };
      // A successful PUT establishes ancestry even if its editor moved on.
      // Retain a receipt from a subsequent save if it has already won.
      await persistCloudSaveAcknowledgement(
        snapshot,
        accountId,
        receipt,
        () => {
          const previous = readCloudSaveAcknowledgement(
            window.localStorage,
            accountId,
            projectId,
          );
          return (
            !previous ||
            previous.snapshotToken === snapshotToken ||
            previous.snapshotToken === expectedPreviousToken
          );
        },
      );
      assertCurrentSnapshot();
      setCloudBaseline({ projectId, value: receipt });
      setConflict(null);
    };
    const cloudReadResponse = await fetch(
      `/api/projects?id=${encodeURIComponent(projectId)}`,
      {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { [ORBSIE_ACCOUNT_HEADER]: accountId },
        signal,
      },
    );
    assertCurrentSnapshot();
    if (cloudReadResponse.status === 404) {
      if (scopedValue(cloudBaseline, projectId) || storedAcknowledgement) {
        setCloudBaseline(null);
        throw Error(
          "The previously saved cloud copy is no longer available. Your local draft remains on this device; export it before continuing.",
        );
      }
    } else {
      const data = (await cloudReadResponse.json().catch(() => null)) as {
        project?: unknown;
        error?: unknown;
      } | null;
      assertCurrentSnapshot();
      if (!cloudReadResponse.ok || !data?.project)
        throw Error(
          typeof data?.error === "string"
            ? data.error
            : "Could not read the saved cloud copy. Your local draft remains on this device.",
        );
      const remote = data.project as CloudProject;
      await resolveEditorCatalogForProjects([remote.snapshot], signal);
      assertCurrentSnapshot();
      const localSnapshot = committed(originalProject);
      if (
        options.reuseExactSave &&
        remote.id === projectId &&
        remote.revision === localSnapshot.revision &&
        /^[a-f0-9]{64}$/.test(remote.snapshotToken) &&
        remote.snapshotToken ===
          (await serializedProjectToken(localSnapshot)) &&
        remote.snapshotToken ===
          (await computeProjectSnapshotToken(remote.snapshot))
      ) {
        assertCurrentSnapshot();
        await recordVerifiedSave(
          localSnapshot,
          remote.snapshotToken,
          storedAcknowledgement?.snapshotToken,
        );
        return {
          project: localSnapshot,
          snapshotToken: remote.snapshotToken,
          archivePending: false,
        };
      }
      assertCurrentSnapshot();
      const currentState = useOrb.getState();
      const historyResult = await currentState.readHistoryFor(localSnapshot);
      assertCurrentSnapshot();
      const prepared = await prepareCloudSaveContinuation({
        accountId,
        project: localSnapshot,
        history: historyResult?.history ?? currentState.history,
        acknowledgement: storedAcknowledgement,
        remote,
      });
      assertCurrentSnapshot();
      if (prepared.status === "blocked") {
        const safeRemoteSnapshot = projectSchema.safeParse(remote.snapshot);
        if (
          prepared.reason !== "invalid-cloud-snapshot" &&
          prepared.reason !== "remote-project-mismatch" &&
          safeRemoteSnapshot.success
        )
          setConflict(remote);
        setCloudBaseline(null);
        throw Error(
          prepared.reason === "cloud-version-changed" ||
            prepared.reason === "local-revision-behind"
            ? "The cloud copy changed since this device's saved checkpoint. Your local draft remains on this device; open the cloud copy or export your draft before continuing."
            : prepared.reason === "transcript-order-unproven"
              ? "The local and cloud conversation histories cannot be safely joined. Your local draft remains on this device; open the cloud copy or export your draft before continuing."
              : prepared.reason === "invalid-cloud-snapshot" ||
                  prepared.reason === "remote-project-mismatch"
                ? "The cloud checkpoint could not be verified. Your local draft remains on this device; export it before continuing."
                : "The local draft has no verified cloud ancestor. Your local draft remains on this device; open the cloud copy or export your draft before continuing.",
        );
      }
      baseline = prepared.baseline;
      saveProject = prepared.project;
      if (prepared.messagesMerged) {
        useOrb.getState().set({ project: saveProject, error: "" });
        await useOrb.getState().save();
        assertCurrentSnapshot();
        const persistedState = useOrb.getState();
        if (
          persistedState.readOnly ||
          !persistedState.saved ||
          persistedState.error
        )
          throw Error(
            "The merged account conversation could not be saved on this device. Your local draft remains open; retry after resolving local storage access.",
          );
      }
    }
    assertCurrentSnapshot();
    if (
      !(await uploadCloudGeneratedModels(saveProject, remainsSameSnapshot, {
        accountId,
        signal,
      }))
    )
      throw Error(cloudSaveSnapshotChanged);
    assertCurrentSnapshot();
    const savedSnapshot = committed(saveProject);
    const snapshotToken = await serializedProjectToken(savedSnapshot);
    assertCurrentSnapshot();
    options.accountSaveStarted?.();
    const saveResponse = await fetch("/api/projects", {
      method: "PUT",
      credentials: "same-origin",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        [ORBSIE_ACCOUNT_HEADER]: accountId,
      },
      body: JSON.stringify({
        project: saveProject,
        baseRevision: baseline?.revision ?? null,
        baseSnapshotToken: baseline?.snapshotToken ?? null,
      }),
    });
    const data = await saveResponse.json().catch(() => null);
    if (!saveResponse.ok) {
      if (
        remainsSameSnapshot() &&
        saveResponse.status === 409 &&
        data?.conflict
      )
        setConflict(data.conflict);
      throw Error(
        typeof data?.error === "string" ? data.error : "Cloud save failed.",
      );
    }
    if (
      data?.revision !== savedSnapshot.revision ||
      data?.snapshotToken !== snapshotToken
    )
      throw Error(
        "The cloud save completed, but its acknowledgement could not be verified. Reload the account copy before publishing.",
      );
    await recordVerifiedSave(
      savedSnapshot,
      snapshotToken,
      baseline?.snapshotToken,
    );
    return {
      project: savedSnapshot,
      snapshotToken,
      archivePending: data.archivePending === true,
    };
  };
  const cloudSave = async () => {
    if (!user || busy || publishing) return;
    const isCurrent = captureCloudRequest();
    setBusy(true);
    try {
      const { archivePending, project } = await saveCloudProject(
        useOrb.getState().project,
        user.id,
        isCurrent,
      );
      await refreshCloud(user.id);
      if (
        isCurrent() &&
        sameSnapshot(committed(useOrb.getState().project), project)
      )
        s.set({
          notice: archivePending
            ? "Saved to your account. The backup archive will be retried later."
            : "Saved to your account.",
        });
    } catch (error) {
      if (isCurrent())
        s.set({
          error: error instanceof Error ? error.message : "Cloud save failed.",
        });
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
  const publish = async () => {
    const state = useOrb.getState();
    if (
      !user ||
      busy ||
      state.building ||
      publicationRequest.current ||
      !publicationChecked ||
      checkingRelease ||
      currentRelease ||
      publicationInProgress
    )
      return;
    const controller = new AbortController();
    const request = { controller, savingInCloud: false, submitted: false };
    publicationRequest.current = request;
    const inScope = captureCloudRequest();
    const isCurrent = () => inScope() && !controller.signal.aborted;
    publicationRequestVersion.current++;
    setPublicationPhase("saving");
    setPublicationError("");
    setModalError("");
    try {
      const project = committed(state.project);
      const thumbnail = capturePublicationThumbnail();
      const isCurrentDraft = () => isCurrent() && !useOrb.getState().building;
      const saved = await saveCloudProject(project, user.id, isCurrentDraft, {
        signal: controller.signal,
        reuseExactSave: true,
        accountSaveStarted: () => {
          request.savingInCloud = true;
        },
      });
      if (!isCurrent()) return;
      if (
        !isCurrentDraft() ||
        !sameSnapshot(committed(useOrb.getState().project), saved.project)
      )
        throw Error(cloudSaveSnapshotChanged);
      const { id: projectId, revision } = saved.project;
      request.submitted = true;
      setPublicationPhase("publishing");
      const response = await fetch("/api/publish", {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          [ORBSIE_ACCOUNT_HEADER]: user.id,
        },
        body: JSON.stringify({
          projectId,
          revision,
          snapshotToken: saved.snapshotToken,
          thumbnail,
        }),
      });
      const data = await readPublication(response, isCurrent, {
        projectId,
        origin: location.origin,
        method: "POST",
      });
      if (data) rememberPublication(projectId, data);
      if (isCurrent()) void refreshCloud(user.id);
    } catch (error) {
      if (isCurrent())
        setPublicationError(
          error instanceof Error ? error.message : "Publishing failed.",
        );
    } finally {
      if (publicationRequest.current === request) {
        publicationRequest.current = null;
        setPublicationPhase(null);
      }
    }
  };
  const adminReset = async () => {
    setBusy(true);
    setModalError("");
    try {
      const response = await fetch("/api/trial/reset-recent", {
        method: "POST",
        credentials: "same-origin",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          ...(user ? { [ORBSIE_ACCOUNT_HEADER]: user.id } : {}),
        },
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error ?? "Reset unavailable.");
      setModalError(
        `Cleared ${data.cleared} visitor limit rows. Visitors active in the last 5 minutes can claim free prompts again.`,
      );
      await refreshTrial();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Reset failed.");
    } finally {
      setBusy(false);
    }
  };
  const authenticate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setModalError("");
    try {
      const response = await fetch(
        `/api/auth/${signup ? "sign-up" : "sign-in"}/email`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password,
            ...(signup ? { name } : {}),
          }),
        },
      );
      const data = await response.json();
      if (!response.ok) throw Error(data.message ?? "Sign-in failed.");
      const accountUser = parseAccountUser(data.user);
      if (!accountUser) throw Error("Sign-in returned an invalid account.");
      clearAccountState();
      setUser(accountUser);
      await refreshCloud(accountUser.id);
      setPassword("");
      setModal(null);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main
      className={`app ${landing ? "is-landing" : "is-workspace"} ${publicView ? "is-public" : ""} ${sheet ? "sheet-open" : "sheet-closed"}`}
      data-renderer-availability={rendererAvailability}
    >
      <div className="sky-texture" aria-hidden="true" />
      <div className="cosmic-backdrop" aria-hidden="true" />
      <div
        ref={gameplayRegion}
        className="scene gameplay-region"
        role="region"
        aria-label="Gameplay area"
        data-playing={s.playing && !landing ? "" : undefined}
        // While editing, the world is a tab stop whose keys move the camera
        // (world.tsx); Play focuses it itself.
        tabIndex={!landing && !publicView && !s.playing ? 0 : -1}
        aria-keyshortcuts={
          !landing && !publicView && !s.playing
            ? WORLD_NAVIGATION_KEY_SHORTCUTS
            : undefined
        }
      >
        <ShellWorld
          key={rendererRetryToken}
          countdownHud={countdownHud}
          cameraControls={publicView ? undefined : cameraControlsSlot}
          rendererRetryToken={rendererRetryToken}
          onRendererReady={handleRendererReady}
          onRendererFallback={handleRendererFallback}
          onError={handleRendererError}
        />
      </div>
      {(rendererAvailability === "unavailable" ||
        (graphicsAdvisory && graphicsHelpVisible)) && (
        <div
          className={`graphics-error ${graphicsAdvisory ? "is-advisory" : ""}`.trim()}
          role={graphicsAdvisory ? "status" : "alert"}
          aria-live={graphicsAdvisory ? "polite" : "assertive"}
        >
          <GraphicsGuidance
            advisory={graphicsAdvisory}
            detail={graphicsError}
            onRetry={retryRenderer}
            onDismiss={
              graphicsAdvisory ? () => setGraphicsHelpVisible(false) : undefined
            }
            onDownload={!publicView ? download : undefined}
          />
        </div>
      )}
      {landing && (
        <div className="orbital-lines" aria-hidden="true">
          <i />
          <i />
        </div>
      )}
      <header className="topbar">
        <button
          className="wordmark"
          aria-label="Orbsie home"
          onClick={() => {
            if (useOrb.getState().building && !landing) {
              setLeaveBuildChoice("home");
              return;
            }
            goHome();
          }}
        >
          <span className="brand-orb" />
        </button>
        <div className="header-actions">
          {!landing && !publicView && (
            <>
              <span className={`saved${s.readOnly ? " is-read-only" : ""}`}>
                <span />
                {s.readOnly ? (
                  "Open in another tab"
                ) : (
                  // A build saves several times as it ends; only this follows.
                  <OrbSlice select={(state) => state.saved}>
                    {(saved) =>
                      saved ? "Saved on this device" : "Local draft"
                    }
                  </OrbSlice>
                )}
              </span>
              <button
                className="icon-button"
                aria-label="Connections"
                onClick={() => setModal("settings")}
              >
                <Settings2 size={17} />
              </button>
              <button
                className="icon-button"
                aria-label="Your account and cloud worlds"
                onClick={() => setModal("account")}
              >
                <Globe2 size={17} />
              </button>
              <button
                className={`primary small${playInvited ? " is-quiet" : ""}`}
                onClick={() => setModal("share")}
              >
                <ArrowUpRight size={16} />
                Share Orb
              </button>
            </>
          )}
          {landing && (
            <>
              <button
                className="icon-button"
                aria-label="Your worlds"
                onClick={() => setModal("account")}
              >
                <Globe2 size={19} />
              </button>
              <button
                className="icon-button"
                aria-label="Connections"
                onClick={() => setModal("settings")}
              >
                <Settings2 size={19} />
              </button>
            </>
          )}
          {publicView && (
            <a className="primary small" href="/">
              Make your own <ArrowUpRight size={15} />
            </a>
          )}
        </div>
      </header>
      <h1 className="sr-only">Create a world</h1>
      {!landing && !publicView && (
        <>
          <div className="workspace-heading">
            <button
              className="back-button"
              onClick={() => {
                if (useOrb.getState().building) {
                  setLeaveBuildChoice("planet");
                  return;
                }
                stopAndReturnToPlanet();
              }}
            >
              <ChevronLeft size={14} />
              Back to planet
            </button>
            <h2>{s.projectTitle}</h2>
          </div>
          {leaveBuildChoice && (
            <div
              className="leave-build-choice"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="leave-build-title"
              aria-describedby="leave-build-detail"
              onKeyDown={(event) => {
                if (event.key === "Escape") keepBuilding();
              }}
            >
              <h2 id="leave-build-title">Your world is still building</h2>
              <p id="leave-build-detail">
                Keep building here, or stop now and go back to the planet.
                Finished objects stay saved.
              </p>
              <div>
                <button type="button" onClick={confirmLeaveBuild}>
                  Stop and go back
                </button>
                <button
                  type="button"
                  className="primary"
                  autoFocus
                  onClick={keepBuilding}
                >
                  Keep building
                </button>
              </div>
            </div>
          )}
          <div className="play-toolbar">
            <button
              className={!s.playing ? "active" : ""}
              aria-pressed={!s.playing}
              onClick={() => {
                leavePlayForEdit(countdownHud);
                setSheet(true);
              }}
            >
              <MousePointer2 size={14} />
              Edit
            </button>
            <button
              className={s.playing ? "active" : ""}
              aria-pressed={s.playing}
              data-invited={playInvited || undefined}
              disabled={playDisabled}
              onClick={startPlaying}
            >
              <Play size={14} fill="currentColor" />
              Play
              {/* The compact phone Play bar keeps only "Play" on screen. */}
              {newerCheckedBuild ? (
                <span className="play-label-detail"> newer version</span>
              ) : firstSectionReady ? (
                <span className="play-label-detail"> first section</span>
              ) : null}
            </button>
            <span />
            <button
              aria-label="Undo last change"
              aria-keyshortcuts="Control+Z Meta+Z"
              disabled={!s.canUndo || s.building || s.playing}
              aria-disabled={s.readOnly || undefined}
              title={undoTitle}
              onClick={s.undo}
            >
              <Undo2 size={16} />
            </button>
            <button
              aria-label="Redo last change"
              aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
              disabled={!s.canRedo || s.building || s.playing}
              aria-disabled={s.readOnly || undefined}
              title={redoTitle}
              onClick={s.redo}
            >
              <Redo2 size={16} />
            </button>
            <div className="editor-camera-slot" ref={cameraControlsSlot.set} />
          </div>
        </>
      )}
      {!publicView && (
        <section
          ref={composer}
          className={`composer-shell ${composerLanding ? "landing-composer" : "chat-panel"}`}
          aria-label={landing ? "Create a world" : "World conversation"}
        >
          {landing && departure !== null && (
            // Only the prompt, until the workspace replaces it.
            <div className="chat-messages">
              {renderProjectMessage({ role: "user", text: departure }, -1)}
            </div>
          )}
          {!landing && (
            <>
              <button
                type="button"
                className="sheet-handle"
                onClick={() => {
                  if (sheet) setObjectList(false);
                  setSheet(!sheet);
                }}
                aria-label={sheet ? "Collapse chat" : "Expand chat"}
                aria-expanded={sheet}
                aria-controls="world-chat world-composer"
              >
                <span />
                <ChevronDown size={15} />
                <SheetPeek chat={chat} active={sheetCollapsed} />
              </button>
              {objectList && (
                // The list follows streamed objects on its own subscription.
                <OrbSlice select={editScopeOf}>
                  {(editScope) => (
                    <ObjectFinder
                      key={`${editScope.project.id}:${activeCampaignScope?.kind ?? ""}:${sheet}`}
                      entities={scopeEntities(editScope)}
                      groups={editScope.project.groups}
                      selected={s.selected}
                      onSelect={(id, fromKeyboard) =>
                        selectListedObject(id, editScope, fromKeyboard)
                      }
                      onClose={closeObjectList}
                      inert={sheetCollapsed}
                    />
                  )}
                </OrbSlice>
              )}
              <div
                id="world-chat"
                className="chat-messages"
                // The shell's status region speaks new updates and replies,
                // so the conversation log itself stays quiet.
                role="log"
                aria-label="Conversation"
                aria-live="off"
                inert={sheetCollapsed}
                ref={chat}
                tabIndex={0}
                onWheel={() => {
                  chatUserScrollIntent.current = true;
                }}
                onTouchMove={() => {
                  chatUserScrollIntent.current = true;
                }}
                onPointerDown={() => {
                  chatUserScrollIntent.current = true;
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "ArrowUp" ||
                    event.key === "ArrowDown" ||
                    event.key === "PageUp" ||
                    event.key === "PageDown" ||
                    event.key === "Home" ||
                    event.key === "End" ||
                    event.key === " "
                  )
                    chatUserScrollIntent.current = true;
                }}
                onScroll={(event) => {
                  if (chatAutoScroll.current || !chatUserScrollIntent.current)
                    return;
                  chatUserScrollIntent.current = false;
                  const element = event.currentTarget;
                  chatFollowsLatest.current =
                    element.scrollHeight -
                      element.scrollTop -
                      element.clientHeight <
                    32;
                }}
              >
                {messagesBeforeActivity.map((message, index) =>
                  renderProjectMessage(message, index),
                )}
                {rolledBackPrompt &&
                  renderProjectMessage(
                    {
                      role: "user",
                      text: rolledBackPrompt.prompt,
                      entityId: rolledBackPrompt.selected,
                    },
                    messagesBeforeActivity.length,
                  )}
                {stoppedPrompt &&
                  renderProjectMessage(
                    {
                      role: "user",
                      text: stoppedPrompt.prompt,
                      entityId: stoppedPrompt.selected,
                    },
                    messagesBeforeActivity.length,
                    true,
                  )}
                <OrbSlice select={authoringActivityOf}>
                  {({ activity, wait }) => {
                    // The initial wait gives way to the run's first update,
                    // a line that repeats the next one is shown once, and
                    // only the latest progress lines stay in view: a current
                    // summary, not a log.
                    const nonterminalActivity = activity
                      .filter(
                        (entry, index) =>
                          !isTerminalActivity(entry) &&
                          !(
                            isInitialAuthoringWait(entry) &&
                            activity
                              .slice(index + 1)
                              .some(({ runId }) => runId === entry.runId)
                          ),
                      )
                      .filter(
                        (entry, index, progress) =>
                          progress[index + 1]?.runId !== entry.runId ||
                          progress[index + 1]?.message !== entry.message,
                      )
                      .slice(-VISIBLE_PROGRESS_LINES);
                    const terminalCount =
                      activity.filter(isTerminalActivity).length;
                    // A line stays in progress while its run builds; once
                    // the run has an outcome or the build is over, it reads
                    // as a finished step.
                    const outcomes = new Map(
                      activity
                        .filter(isTerminalActivity)
                        .map(({ runId, kind }) => [runId, kind]),
                    );
                    return nonterminalActivity.map((entry, index) =>
                      renderAuthoringActivity(
                        entry,
                        terminalCount === 0 &&
                          index === nonterminalActivity.length - 1,
                        wait,
                        outcomes.get(entry.runId) === "completed"
                          ? "completed"
                          : outcomes.has(entry.runId) || !s.building
                            ? "ended"
                            : "building",
                      ),
                    );
                  }}
                </OrbSlice>
                {messagesAfterActivity.map((message, index) => {
                  // Keep persisted verification in reopened threads and use
                  // the live status for its announcement during this turn.
                  if (
                    index === messagesAfterActivity.length - 1 &&
                    message.role === "assistant" &&
                    message.text === latestTerminalActivity?.message &&
                    terminalRevisionCurrent
                  )
                    return null;
                  // The first build's reply closes the turn as its card.
                  if (message === completionReply) return null;
                  return renderProjectMessage(
                    message,
                    messagesBeforeActivity.length + index,
                  );
                })}
                <OrbSlice select={(state) => state.authoringActivity}>
                  {(activity) => {
                    const terminalActivity =
                      activity.filter(isTerminalActivity);
                    return terminalActivity.map((entry, index) =>
                      renderAuthoringActivity(
                        entry,
                        index === terminalActivity.length - 1,
                      ),
                    );
                  }}
                </OrbSlice>
                {completionReply && (
                  <div
                    className="message assistant completion-card"
                    data-testid="completion-card"
                  >
                    <span className="completion-mark" aria-hidden="true">
                      <Check size={14} strokeWidth={2.5} />
                    </span>
                    <div>
                      <p>{completionReply.text}</p>
                      <div className="completion-actions">
                        <button
                          type="button"
                          className="primary"
                          disabled={playDisabled}
                          onClick={startPlaying}
                        >
                          <Play size={13} fill="currentColor" />
                          Play now
                        </button>
                        <button type="button" onClick={editAfterBuild}>
                          Change something
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {submitting !== null &&
                  !s.building &&
                  renderProjectMessage({ role: "user", text: submitting }, -1)}
                {reviewContinuation && (
                  <div className="review-continuation">
                    <button
                      type="button"
                      aria-label={`Draft a follow-up prompt to address: ${reviewContinuation.issue}`}
                      data-testid="authoring-review-continuation"
                      onClick={draftReviewContinuation}
                    >
                      Address the remaining issue <ArrowUpRight size={12} />
                    </button>
                  </div>
                )}
                {interruptedReviewContinuation && (
                  <div className="review-continuation">
                    <button
                      type="button"
                      data-testid="interrupted-review-resume"
                      {...interruptedReviewResumeButton}
                    >
                      {interruptedReviewResumeLabel} <ArrowUpRight size={12} />
                    </button>
                    <p className="review-continuation-cost">
                      {interruptedReviewContinuation.reviewProfile ===
                      "extended"
                        ? interruptedReviewContinuation.backgroundConfirmation
                          ? "Restore completed work or use the calls left in this build."
                          : "Uses the calls left in this build."
                        : interruptedReviewContinuation.provider === "free"
                          ? "Uses your free allowance."
                          : `Uses up to three model calls through the original ${
                              interruptedReviewContinuation.provider ===
                              "gateway"
                                ? "AI Gateway"
                                : interruptedReviewContinuation.provider ===
                                    "chatgpt-hosted"
                                  ? "ChatGPT"
                                  : "OpenRouter"
                            } connection.`}
                    </p>
                    {interruptedReviewContinuation.backgroundConfirmation && (
                      <button
                        type="button"
                        disabled={s.building || s.readOnly}
                        onClick={() => void s.stopBackgroundReview()}
                      >
                        Stop background refinement
                      </button>
                    )}
                    {interruptedReviewContinuation.reviewProfile !==
                      "extended" && (
                      <button
                        type="button"
                        aria-label="Draft a prompt to continue improving the saved scene"
                        data-testid="interrupted-review-continuation"
                        onClick={draftInterruptedReviewContinuation}
                      >
                        Continue improving <ArrowUpRight size={12} />
                      </button>
                    )}
                  </div>
                )}
                {canContinueBuild && !s.building && !(s.error || s.notice) && (
                  <div className="review-continuation">
                    <button
                      type="button"
                      data-testid="chat-continue-building"
                      disabled={rendererAvailability !== "ready"}
                      onClick={retryFailedGeneration}
                    >
                      Continue building <ArrowUpRight size={12} />
                    </button>
                  </div>
                )}
                {!s.building && !s.playing && suggestions.length > 0 && (
                  // Ideas for the next change while the composer is empty.
                  <PromptHasText store={promptStore}>
                    {(hasText) =>
                      !hasText && (
                        <div
                          className="suggested-edits"
                          role="group"
                          aria-label="Ideas to try"
                        >
                          {suggestions.map(({ label, prompt: suggestion }) => (
                            <button
                              key={suggestion}
                              type="button"
                              onClick={() => {
                                setPrompt(suggestion);
                                textarea.current?.focus();
                              }}
                            >
                              {label} <Plus size={12} aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      )
                    }
                  </PromptHasText>
                )}
              </div>
            </>
          )}
          <form
            id={landing ? undefined : "world-composer"}
            className="prompt-form"
            inert={sheetCollapsed}
            onSubmit={submitComposer}
            aria-busy={(submitting !== null && !s.building) || undefined}
          >
            {s.readOnly && !landing && (
              <div
                className="setup-note read-only-note"
                role="status"
                data-testid="read-only-banner"
              >
                <span>This world is open in another tab.</span>
                <button
                  type="button"
                  disabled={s.building || takingOver}
                  onClick={() => void takeOverWorld()}
                >
                  Edit here instead
                </button>
              </div>
            )}
            {chatGPTRestoreStatus !== "idle" && (
              <div
                className="setup-note"
                role={
                  chatGPTRestoreStatus === "transient" ||
                  chatGPTRestoreStatus === "reconnect"
                    ? "alert"
                    : "status"
                }
                data-testid="chatgpt-startup-restore"
              >
                {chatGPTRestoreStatus === "restoring" &&
                  "Restoring your ChatGPT connection…"}
                {chatGPTRestoreStatus === "transient" && (
                  <>
                    ChatGPT is temporarily unavailable. Your saved choice is
                    still here.
                    <button
                      type="button"
                      className="text-button"
                      onClick={retryChatGPTStartupRestore}
                    >
                      Retry
                    </button>
                  </>
                )}
                {chatGPTRestoreStatus === "reconnect" && (
                  <>
                    ChatGPT needs to be connected again. Your saved quality
                    choice is still here.
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setModal("settings")}
                    >
                      Reconnect ChatGPT
                    </button>
                  </>
                )}
                {chatGPTRestoreStatus === "selection-required" && (
                  <>
                    Saved ChatGPT quality “{chatGPTPreferredTier}” is not
                    available in this catalog. Choose another quality.
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setModal("settings")}
                    >
                      Choose quality
                    </button>
                  </>
                )}
              </div>
            )}
            {selected && !landing && (
              <div className="selection-chip">
                <Leaf size={13} />
                {selected.label}
                {!editSharedSourceId && (
                  <button
                    type="button"
                    aria-label="Clear selected object"
                    onClick={() => s.set({ selected: undefined })}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}
            {visibleScopeHint && (
              <div className="scope-hint" role="status">
                <p>{visibleScopeHint.message}</p>
                <div className="scope-hint-choices">
                  {scopeCandidates.map((entity, index) => (
                    <button
                      type="button"
                      key={entity.id}
                      onClick={() =>
                        scopeHintEditScope &&
                        selectMessageEntity(entity.id, scopeHintEditScope)
                      }
                    >
                      <Leaf size={12} />
                      {scopeCandidates.length > 1 &&
                      scopeCandidates.some(
                        (other) =>
                          other !== entity && other.label === entity.label,
                      )
                        ? `${entity.label} ${index + 1}`
                        : entity.label}
                    </button>
                  ))}
                  {!scopeCandidates.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setSheet(true);
                        setObjectList(true);
                      }}
                    >
                      <Box size={12} /> Find it in the list
                    </button>
                  )}
                  {visibleScopeHint.needsSelection && (
                    <PromptHasText store={promptStore}>
                      {(hasText) => (
                        <button
                          type="button"
                          data-testid="scope-hint-whole-world"
                          disabled={!hasText}
                          onClick={() => {
                            worldScopeChoice.current = {
                              sceneId: visibleScopeHint.projectId,
                              text: promptStore.get().trim(),
                            };
                            setScopeHint(null);
                            submitComposer();
                          }}
                        >
                          <Globe2 size={12} /> Send as a whole-world change
                        </button>
                      )}
                    </PromptHasText>
                  )}
                  <button
                    type="button"
                    aria-label="Dismiss hint"
                    onClick={() => setScopeHint(null)}
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
            )}
            {visibleFollowUp && (
              <div className="prompt-follow-up">
                <div className="prompt-follow-up-copy" role="status">
                  <strong>
                    {visibleFollowUp.status === "paused"
                      ? "Follow-up paused"
                      : visibleFollowUp.status === "sending"
                        ? "Checking follow-up"
                        : "Queued follow-up"}
                  </strong>
                  <span title={visibleFollowUp.text}>
                    {visibleFollowUp.targetLabel
                      ? `${visibleFollowUp.targetLabel} · `
                      : ""}
                    {visibleFollowUp.text}
                  </span>
                </div>
                {visibleFollowUp.status === "paused" && (
                  <button
                    type="button"
                    aria-label="Apply paused follow-up"
                    disabled={
                      !canApplyFollowUp(visibleFollowUp) ||
                      submission.current.checking
                    }
                    onClick={applyPausedFollowUp}
                  >
                    Apply
                  </button>
                )}
                {visibleFollowUp.status === "paused" && (
                  <PromptHasText store={promptStore}>
                    {(hasText) => (
                      <button
                        type="button"
                        aria-label="Edit paused follow-up"
                        title={
                          hasText
                            ? "Finish your current prompt first"
                            : undefined
                        }
                        disabled={hasText || s.building || s.readOnly}
                        onClick={editFollowUp}
                      >
                        Edit
                      </button>
                    )}
                  </PromptHasText>
                )}
                <button
                  type="button"
                  aria-label="Remove follow-up"
                  onClick={() => setFollowUp(null)}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            {campaignDefinition?.plan && activeCampaignScope && (
              <div className="campaign-edit-scope">
                <label htmlFor="campaign-edit-scope">Edit scope</label>
                <select
                  id="campaign-edit-scope"
                  value={`${activeCampaignScope.kind}:${activeCampaignScope.id}`}
                  disabled={s.playing || s.building || s.readOnly}
                  onChange={(event) => {
                    const [kind, id] = event.target.value.split(":");
                    if ((kind === "level" || kind === "shared-asset") && id)
                      selectCampaignEditScope({ kind, id });
                  }}
                >
                  {readyCampaignLevels.map(({ id, label }) => (
                    <option key={id} value={`level:${id}`}>
                      {label}
                    </option>
                  ))}
                  {(campaignDefinition.sharedModels ?? []).map(({ id }) => (
                    <option key={id} value={`shared-asset:${id}`}>
                      {campaignDefinition.plan?.sharedAssets.find(
                        (asset) => asset.id === id,
                      )?.label ?? id}{" "}
                      (shared)
                    </option>
                  ))}
                </select>
                {sharedEditModel && (
                  <small>
                    Source in{" "}
                    {
                      campaignDefinition.manifest.levels.find(
                        ({ id }) => id === sharedEditModel.source.levelId,
                      )?.label
                    }
                    . Updates{" "}
                    {campaignDefinition.manifest.levels
                      .filter(
                        ({ id }) =>
                          id === sharedEditModel.source.levelId ||
                          sharedEditModel.instances.some(
                            ({ levelId }) => levelId === id,
                          ),
                      )
                      .map(({ label }) => label)
                      .join(", ")}
                    .
                  </small>
                )}
              </div>
            )}
            <label className="sr-only" htmlFor="prompt">
              {selected
                ? "Change this object"
                : landing
                  ? "What experience to build?"
                  : "Describe a change"}
            </label>
            <ComposerPrompt
              store={promptStore}
              textareaRef={textarea}
              cancelDictation={cancelDictation}
              onDictationError={(message) => s.set({ error: message })}
              placeholder={
                selected
                  ? "What would you like to change?"
                  : composerLanding
                    ? "What experience to build?"
                    : "A little taller? A little more magical?"
              }
              rows={composerLanding ? 2 : 3}
              focusOnFinePointer={
                composerLanding &&
                !publicView &&
                !modal &&
                !catalogOpen &&
                rendererAvailability === "ready"
              }
              onSubmitShortcut={submitComposer}
              referenceStatus={catalogPreviewStatusFor}
              leading={
                isGenerationReady(connection) &&
                connection.provider !== "free" ? (
                  <ModelQualitySelector
                    providerLabel={qualityProviderLabel}
                    leading={
                      providerLogoKind(connection.provider) ? (
                        <ProviderLogo
                          provider={providerLogoKind(connection.provider)!}
                          className="provider-logo-inline"
                        />
                      ) : undefined
                    }
                    selected={selectedQuality}
                    options={qualityOptions}
                    status={qualityCatalogStatus}
                    onOpen={() =>
                      connection.provider === "chatgpt-hosted"
                        ? loadChatGPTModels()
                        : loadProviderModels(connection.provider)
                    }
                    onRetry={() =>
                      connection.provider === "chatgpt-hosted"
                        ? loadChatGPTModels(true)
                        : loadProviderModels(connection.provider, true)
                    }
                    onSelect={selectQuality}
                  />
                ) : (
                  <button
                    type="button"
                    className="mode-button"
                    onClick={() => setModal("settings")}
                  >
                    {providerLogoKind(connection.provider) ? (
                      <ProviderLogo
                        provider={providerLogoKind(connection.provider)!}
                        className="provider-logo-inline"
                      />
                    ) : (
                      <span className="mode-dot" />
                    )}
                    <span className="mode-label">
                      {connection.provider === "chatgpt-hosted"
                        ? "Choose ChatGPT model"
                        : connection.provider === "openai" && explicitOpenAI
                          ? "Connect OpenAI API"
                          : trial.enabled
                            ? `Free · ${freeAllowancePercent}% left`
                            : "Connect provider"}
                    </span>
                    <ChevronDown size={12} />
                  </button>
                )
              }
              tools={
                <>
                  <button
                    type="button"
                    className="dictation-button"
                    aria-label="Browse model catalog"
                    aria-haspopup="dialog"
                    title="Browse model catalog"
                    onClick={() => setCatalogOpen(true)}
                  >
                    <LibraryBig size={17} />
                  </button>
                  {!landing && (
                    <button
                      type="button"
                      ref={objectListToggle}
                      className="dictation-button object-list-toggle"
                      aria-label="Show objects"
                      title="Find an object"
                      aria-expanded={objectList}
                      aria-controls={objectList ? "object-finder" : undefined}
                      onKeyDown={(event) => {
                        if (
                          !objectList ||
                          event.key !== "Tab" ||
                          event.shiftKey
                        )
                          return;
                        const search =
                          event.currentTarget.ownerDocument.getElementById(
                            "object-search",
                          );
                        if (!search) return;
                        event.preventDefault();
                        search.focus();
                      }}
                      onClick={() => {
                        if (objectList) closeObjectList();
                        else {
                          setSheet(true);
                          setObjectList(true);
                        }
                      }}
                    >
                      <Box size={17} />
                    </button>
                  )}
                </>
              }
              actions={(promptText) =>
                s.building ? (
                  <>
                    <button
                      type="button"
                      className="stop-build-button"
                      onClick={() => s.stop()}
                    >
                      <Square size={13} />
                      Stop
                    </button>
                    {reviewAvailable && (
                      <button
                        type="button"
                        className="stop-build-button"
                        onClick={() => s.stop("use-version")}
                      >
                        Use this version
                      </button>
                    )}
                    {submittedPrompt.current &&
                      !visibleFollowUp &&
                      promptText.trim() && (
                        <button
                          type="submit"
                          className="create-button"
                          aria-label="Queue follow-up"
                        >
                          Queue <ArrowUp size={14} />
                        </button>
                      )}
                  </>
                ) : (
                  <>
                    {submitting !== null && (
                      <button
                        type="button"
                        className="stop-build-button"
                        onClick={() => submitPreflight.current?.abort()}
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      className={`create-button${submitting !== null ? " is-pending" : ""}`}
                      type="submit"
                      disabled={
                        !promptText.trim() ||
                        rendererAvailability !== "ready" ||
                        (visibleFollowUp !== null &&
                          visibleFollowUp.status !== "paused")
                      }
                      aria-disabled={
                        (s.readOnly && !landing) ||
                        submitting !== null ||
                        undefined
                      }
                      title={s.readOnly && !landing ? readOnlyHint : undefined}
                    >
                      {landing ? "Create" : selected ? "Change this" : "Send"}
                      {submitting !== null ? (
                        <span className="pending-orb" aria-hidden="true" />
                      ) : (
                        <ArrowUp size={16} />
                      )}
                    </button>
                  </>
                )
              }
            />
          </form>
        </section>
      )}
      {composerLanding && (
        <>
          <OrbSlice select={(state) => Boolean(state.recovered)}>
            {(recovered) =>
              recovered && (
                <button
                  className="resume-pill"
                  aria-label="Continue your saved world"
                  onClick={() => {
                    const draft = useOrb.getState().recovered;
                    if (!draft) return;
                    parcelTransitionController.refreshUi();
                    parcelTransitionController.requestArrival();
                    void s
                      .load(draft)
                      .then(async (opened) => {
                        // An interrupted build offers Continue building.
                        if (!opened) return;
                        const restored = await useOrb
                          .getState()
                          .restoreInFlightBuild(
                            draft.id,
                            () => useOrb.getState().project.id === draft.id,
                          )
                          .catch(() => undefined);
                        if (restored?.request) {
                          setPrompt(restored.request);
                          rememberKeptRequest();
                        }
                      })
                      .catch((error: unknown) => {
                        s.set({
                          error:
                            error instanceof Error
                              ? error.message
                              : "Could not open the saved world.",
                        });
                      });
                  }}
                >
                  <RotateCcw size={14} />
                  Resume <ArrowUpRight size={14} />
                </button>
              )
            }
          </OrbSlice>
        </>
      )}
      {!landing && (
        <>
          {(!s.playing || !campaignProgress) && (
            <div
              className="scene-caption"
              data-building={nextBuildStep ? "true" : undefined}
              // The hint waits for any toast, which sits in the same place.
              data-empty-world={
                emptyWorldHint &&
                !s.playing &&
                s.phase === "editing" &&
                !s.notice &&
                !s.error
                  ? "true"
                  : undefined
              }
              // Progress is announced by the shell's status region, which
              // speaks whether the chat sheet is open or collapsed.
            >
              <Sun size={15} />
              {nextBuildStep
                ? `Still building: ${authoringEntityLabel(nextBuildStep.summary)}`
                : s.phase === "descending"
                  ? "Finding a place for your imagination…"
                  : s.playing
                    ? "Your world. Your little adventure."
                    : (emptyWorldHint ??
                      "Click an object to make it your own.")}
            </div>
          )}
          {!s.playing && campaignBuild && (
            <div className="game-hud-stack">
              <CampaignBuildProgress
                {...campaignBuild}
                inHud
                onResume={canResumeCampaign ? resumeCampaign : undefined}
              />
            </div>
          )}
          {s.playing && (
            <>
              <div
                className="game-hud-stack"
                hidden={intermission && !nextLevel?.ready}
              >
                {campaignGuidance && !s.lost && (
                  <CampaignObjectives
                    key={playProject?.id}
                    guidance={campaignGuidance}
                    editor
                    advisory={graphicsAdvisory && graphicsHelpVisible}
                    chatOpen={sheet}
                    initiallyOpen
                    autoCollapseMs={OBJECTIVES_OPEN_MS}
                  />
                )}
                {campaignProgress && !intermission && (
                  <span
                    className="game-hud"
                    data-campaign-level
                    style={{
                      pointerEvents: "none",
                      maxWidth: "min(15rem, 52vw)",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {campaignProgress.label}
                  </span>
                )}
                {playProject && (
                  <EditorGameHud
                    hud={countdownHud}
                    project={playProject}
                    gameScore={s.gameScore}
                    collected={collected}
                    total={total}
                    noun={collectible.many}
                  >
                    <button
                      className="icon-button"
                      aria-label="Restart game"
                      onClick={reset}
                    >
                      <RotateCcw size={16} />
                    </button>
                  </EditorGameHud>
                )}
                <GameCountdownHud store={countdownHud} />
                {campaignProgress?.status === "replay" && nextLevel?.ready && (
                  <button
                    className="game-hud campaign-next-action"
                    onClick={continueCampaign}
                  >
                    Continue to {nextLevel.label}
                  </button>
                )}
                {campaignBuild && !intermission && (
                  <CampaignBuildProgress {...campaignBuild} inHud />
                )}
              </div>
              <PortalHint placement="editor" />
              {!playControlsHidden && (
                <div className="keyboard-hint">
                  <kbd>W</kbd>
                  <kbd>A</kbd>
                  <kbd>S</kbd>
                  <kbd>D</kbd>{" "}
                  {playProject?.game?.controller?.type === "grid"
                    ? "Step"
                    : "Move"}
                  {spaceControl && (
                    <>
                      {" "}
                      <span>·</span>
                      <kbd>space</kbd> {spaceControl}
                    </>
                  )}
                </div>
              )}
              <TouchControls
                // Mounted throughout play: phone layouts key off it.
                className={`touch-controls${playControlsHidden ? ` ${resultCardStyles.hiddenControls}` : ""}`}
                controller={
                  playProject?.game?.controller?.type === "grid"
                    ? "dpad"
                    : "stick"
                }
                action={spaceControl}
                labels={EDITOR_TOUCH_LABELS}
              />
            </>
          )}
          {publicView && playCard && (
            <PlayStartCard
              mode={playCard}
              title={s.projectTitle}
              objective={playCardObjective}
              controls={playCardControls}
              note={
                playCard === "paused" && playCardCampaign
                  ? "Resuming starts this level again from its last checkpoint."
                  : undefined
              }
              onPlay={startPublicPlay}
              onRestart={restartPublicPlay}
            />
          )}
          {playResultVisible && (
            <div
              className="win-card"
              role="alertdialog"
              aria-labelledby="play-result-title"
              aria-describedby="play-result-detail"
            >
              <span aria-hidden="true">✧</span>
              <h2 id="play-result-title">
                {campaignEndsEarly
                  ? "Campaign complete — more levels coming"
                  : intermission
                    ? `${campaignProgress.label} complete`
                    : campaignComplete
                      ? "Campaign complete"
                      : s.lost
                        ? lossCountdownName
                          ? "Out of time — try again?"
                          : "So close! Try again?"
                        : "Adventure complete"}
              </h2>
              {s.lost && (
                <GameCountdownLossReason
                  store={countdownHud}
                  program={playProject?.game}
                />
              )}
              {campaignProgress || !playProject ? (
                <p id="play-result-detail">
                  {playProject?.game || campaignProgress
                    ? `Final score: ${s.gameScore}`
                    : `You found every ${collectible.one} and made it home.`}
                </p>
              ) : (
                <PlayResultDetail
                  id="play-result-detail"
                  hud={countdownHud}
                  project={playProject}
                  gameScore={s.gameScore}
                  won={s.won}
                  legacy={`You found every ${collectible.one} and made it home.`}
                />
              )}
              {intermission && campaignBuild && (
                <CampaignBuildProgress
                  {...campaignBuild}
                  onResume={
                    canResumeCampaign && nextLevel && !nextLevel.ready
                      ? resumeCampaign
                      : undefined
                  }
                  onStop={
                    resumingCampaign && nextLevel && !nextLevel.ready
                      ? () => s.stop()
                      : undefined
                  }
                />
              )}
              {intermission && nextLevel?.ready && (
                <button
                  ref={playResultAction}
                  className="primary"
                  onKeyDown={ignoreHeldKey}
                  onClick={continueCampaign}
                >
                  Continue to {nextLevel.label}
                </button>
              )}
              {intermission &&
                nextLevel &&
                !nextLevel.ready &&
                !campaignEndsEarly &&
                !campaignBuild?.detail && (
                  <p role="status">{nextLevel.label} is pending.</p>
                )}
              {(!intermission || !nextLevel?.ready) && (
                <button
                  ref={playResultAction}
                  className="primary"
                  onKeyDown={ignoreHeldKey}
                  onClick={reset}
                >
                  <RotateCcw size={15} />
                  {intermission
                    ? `Replay ${campaignProgress.label}`
                    : campaignComplete
                      ? "Play campaign again"
                      : campaignProgress
                        ? "Restart level"
                        : "Play again"}
                </button>
              )}
              {!campaignProgress && (
                <div className={resultCardStyles.actions}>
                  {publicView ? (
                    <a className={resultCardStyles.secondary} href="/">
                      Make your own <ArrowUpRight size={14} />
                    </a>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={resultCardStyles.secondary}
                        onKeyDown={ignoreHeldKey}
                        onClick={leavePlayToEdit}
                      >
                        <MousePointer2 size={14} />
                        Change something
                      </button>
                      <button
                        type="button"
                        className={resultCardStyles.secondary}
                        onKeyDown={ignoreHeldKey}
                        onClick={() => setModal("share")}
                      >
                        <ArrowUpRight size={14} />
                        Share
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
      {(s.error || s.notice) && (
        <div
          className={`toast ${s.error ? "error" : ""}`}
          role={s.error ? "alert" : "status"}
          onPointerEnter={() => setToastHeld(s.notice)}
          onPointerLeave={(event) => {
            if (!event.currentTarget.contains(document.activeElement))
              setToastHeld("");
          }}
          onFocus={() => setToastHeld(s.notice)}
          onBlur={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget as Node | null)
            )
              setToastHeld("");
          }}
        >
          <NoticeCopy
            key={s.error || s.notice}
            text={s.error || s.notice}
            clampable={!s.error && !canContinueBuild}
            onExpandedChange={(expanded) =>
              setToastExpanded(expanded ? s.notice : "")
            }
          />
          {(s.error || canContinueBuild) && (
            <div className="toast-actions">
              {s.error && interruptedReviewContinuation ? (
                <button
                  type="button"
                  className="toast-action retry"
                  {...interruptedReviewResumeButton}
                >
                  {interruptedReviewResumeLabel}
                </button>
              ) : generationRecovery?.editRequest ? (
                <>
                  <button
                    type="button"
                    className="toast-action retry"
                    disabled={s.building}
                    onClick={editFailedRequest}
                  >
                    Edit request
                  </button>
                  {/* The model added the movement itself, so another try
                      may leave it alone. */}
                  <button
                    type="button"
                    className="toast-action"
                    disabled={
                      s.building ||
                      rendererAvailability !== "ready" ||
                      retryBlocked
                    }
                    onClick={retryFailedGeneration}
                  >
                    Try again
                  </button>
                </>
              ) : generationRecovery ? (
                <>
                  <button
                    type="button"
                    className="toast-action retry"
                    disabled={
                      s.building ||
                      rendererAvailability !== "ready" ||
                      retryBlocked
                    }
                    onClick={retryFailedGeneration}
                  >
                    {retryWait > 0
                      ? `Try again in ${formatWait(retryWait)}`
                      : canContinueBuild
                        ? "Continue building"
                        : "Try again"}
                  </button>
                  {keptFinished !== undefined ? (
                    <button
                      type="button"
                      className="toast-action"
                      disabled={
                        s.building || s.playing || !recoveryCheckpointCurrent
                      }
                      onClick={undoKeptDraft}
                    >
                      Undo
                    </button>
                  ) : s.generationErrorCode === "FREE_PROVIDER_UNAVAILABLE" ? (
                    connectProviderAction
                  ) : (
                    // Nothing to go back to before the first world exists.
                    !canContinueBuild &&
                    s.phase !== "landing" &&
                    generationRecovery.checkpoint.entities.length > 0 && (
                      <button
                        type="button"
                        className="toast-action"
                        onClick={restoreLastWorking}
                      >
                        Use last working
                      </button>
                    )
                  )}
                </>
              ) : s.generationErrorCode === "FREE_PROVIDER_UNAVAILABLE" ? (
                // A refused campaign keeps no recovery to try again from;
                // its request is back in the composer.
                connectProviderAction
              ) : null}
              {s.error && (
                // Troubleshooting stays behind Details: the next step is
                // the action above, not the file.
                <button
                  type="button"
                  className="toast-action toast-details-toggle"
                  aria-expanded={toastDetailsFor === s.error}
                  aria-controls="toast-details"
                  onClick={() =>
                    setToastDetailsFor(
                      toastDetailsFor === s.error ? "" : s.error,
                    )
                  }
                >
                  Details
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
              )}
              {s.error && toastDetailsFor === s.error && (
                <div id="toast-details" className="toast-details">
                  <button
                    type="button"
                    className="toast-action"
                    onClick={downloadDiagnostics}
                  >
                    Download diagnostics
                  </button>
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={dismissGenerationFailure}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {catalogOpen && catalogEditScope && !publicView && (
        <PromptText store={promptStore}>
          {(promptText) => (
            <CatalogDialog
              selectedLabel={catalogSelected?.label}
              allowReferenceCapture={
                !catalogCampaignFor(promptText) && !s.building
              }
              canScalePart={(asset) =>
                canTransformCatalogPart(
                  {
                    id: catalogSelected?.id ?? "catalog-preview",
                    behavior: catalogSelected?.behavior,
                    geometry: {
                      kind: "asset",
                      assetId: asset.id,
                      detail: "refined",
                    },
                  },
                  catalogSelected ? catalogEditScope.project.game : undefined,
                  asset,
                )
              }
              allowReuse={
                deriveAssetPolicy(
                  catalogDraft.current
                    ? removeCatalogDraft(promptText, catalogDraft.current.text)
                    : promptText,
                  catalogSelected?.id,
                  { entities: scopeEntities(catalogEditScope) },
                ).requestAssetPolicy !== "new-only"
              }
              onClose={() => setCatalogOpen(false)}
              onDraft={(reference, choice) => {
                const { mode } = choice;
                const previous = catalogDraft.current;
                const draft = promptStore.get();
                const promptBeforeCatalog = previous
                  ? removeCatalogDraft(draft, previous.text)
                  : draft;
                if (
                  mode !== "reference" &&
                  deriveAssetPolicy(promptBeforeCatalog, catalogSelected?.id, {
                    entities: scopeEntities(catalogEditScope),
                  }).requestAssetPolicy === "new-only"
                )
                  return "This draft requires original geometry.";
                const modelDraft =
                  mode === "parts"
                    ? catalogPartDraftInstruction(
                        reference,
                        choice.patch,
                        catalogSelected && {
                          id: catalogSelected.id,
                          assetId:
                            catalogSelected.geometry?.kind === "asset"
                              ? catalogSelected.geometry.assetId
                              : undefined,
                          linkedCopy: Boolean(catalogSelected.geometrySourceId),
                        },
                      )
                    : catalogDraftInstruction(
                        reference,
                        mode,
                        catalogSelected?.id,
                      );
                if (!modelDraft)
                  return "Choose an editable model part and change.";
                const text = (promptBeforeCatalog ? "\n\n" : "") + modelDraft;
                if (promptBeforeCatalog.length + text.length > 4000)
                  return "Shorten your draft to make room for the model instruction.";
                let visualReference: CatalogVisualReference | undefined;
                if (mode === "reference" && choice.capture) {
                  const scope = {
                    projectId: s.projectId,
                    revision: useOrb.getState().project.revision,
                    selectedId: catalogSelected?.id,
                  };
                  try {
                    visualReference = validateCatalogVisualReference(
                      { version: 1, ...scope, ...choice.capture },
                      {
                        ...scope,
                        assetId: reference.variant.assetId,
                        sha256: reference.variant.sha256,
                      },
                    );
                  } catch {
                    // Keep the catalog description when a captured view fails validation.
                  }
                }
                cancelDictation.current();
                catalogDraft.current = {
                  scopeKey: catalogScopeKeyOf(useOrb.getState()),
                  text,
                  mode,
                  visualReference,
                };
                setPrompt(promptBeforeCatalog + text);
                setCatalogOpen(false);
                window.requestAnimationFrame(() => textarea.current?.focus());
              }}
            />
          )}
        </PromptText>
      )}
      <dialog
        ref={dialog}
        className={modal === "share" ? "modal share-modal" : "modal"}
        aria-label={modal === "share" ? "Share Orb" : undefined}
        aria-labelledby={
          modal === "settings"
            ? "settings-dialog-title"
            : modal === "account"
              ? "account-dialog-title"
              : undefined
        }
        onCancel={closeDialog}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDialog();
        }}
      >
        <div className="modal-inner">
          <button
            className="modal-close icon-button"
            aria-label="Close dialog"
            onClick={closeDialog}
          >
            <X size={19} />
          </button>
          {modal === "settings" && (
            <>
              <span className="modal-symbol">
                {providerLogoKind(connection.provider) ? (
                  <ProviderLogo
                    provider={providerLogoKind(connection.provider)!}
                    className="provider-logo-modal"
                  />
                ) : (
                  <Sparkles />
                )}
              </span>
              <h2 id="settings-dialog-title">A little creative power</h2>
              <p>
                {connection.provider === "chatgpt-hosted"
                  ? "Your ChatGPT account is connected for this browser session."
                  : "Connect your AI account or API key to create and edit your world."}
              </p>
              {modalNotice && (
                <div className="setup-note" role="status">
                  {modalNotice}
                </div>
              )}
              {capabilities.extendedAuthoring &&
                isExtendedAuthoringProvider(connection.provider) &&
                isGenerationReady(connection) && (
                  <label className="setup-note">
                    <input
                      type="checkbox"
                      checked={extendedAuthoring}
                      onChange={(event) =>
                        setExtendedAuthoring(event.target.checked)
                      }
                    />{" "}
                    <strong>Extended builds</strong>
                    <span className="fine-print">
                      {" "}
                      Run up to 10 model calls or 15 minutes through your
                      connected provider.
                    </span>
                  </label>
                )}
              {capabilities.durableBackgroundReview &&
                extendedAuthoring &&
                connection.provider === "openrouter" &&
                isGenerationReady(connection) && (
                  <label className="setup-note">
                    <input
                      type="checkbox"
                      checked={backgroundReview}
                      onChange={(event) =>
                        setBackgroundReview(event.target.checked)
                      }
                    />{" "}
                    <strong>Continue refining after I close this tab</strong>
                    <span className="fine-print">
                      {" "}
                      Orbsie encrypts your OpenRouter key for each background
                      build. Access ends when the build finishes, you
                      disconnect, or 15 minutes pass.
                    </span>
                  </label>
                )}
              {(pendingConnectionSubmission?.kind !== "campaign" ||
                isFreeCampaignSupported(
                  capabilities.freeGenerationProvider,
                  capabilities.freeGenerationModel,
                )) &&
                trial.enabled &&
                trial.remaining > 0 &&
                s.generationErrorCode !== "FREE_PROVIDER_UNAVAILABLE" && (
                  <button
                    className="primary full"
                    disabled={oauthBusy}
                    onClick={chooseFreeAccess}
                  >
                    Use free access · {freeAllowancePercent}% left
                  </button>
                )}
              {capabilities.isAdmin && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => void adminReset()}
                >
                  Reset free-prompt limits for visitors active in the last 5
                  minutes
                </button>
              )}
              {connection.provider === "chatgpt-hosted" ? (
                <div className="setup-note">
                  <strong>
                    ChatGPT · {connection.model} · {connection.effort} reasoning
                  </strong>
                  <button
                    className="text-button"
                    onClick={() =>
                      setConnection({
                        provider: "openrouter",
                        model: "",
                        key: "",
                      })
                    }
                  >
                    Choose another provider
                  </button>
                </div>
              ) : (
                <>
                  <div
                    className="model-modes"
                    role="group"
                    aria-label="AI provider"
                  >
                    <button
                      type="button"
                      aria-pressed={connection.provider === "openai"}
                      disabled={oauthBusy || s.building}
                      onClick={chooseOpenAI}
                    >
                      <strong>OpenAI API</strong>
                    </button>
                    <button
                      type="button"
                      aria-pressed={connection.provider === "openrouter"}
                      disabled={oauthBusy || s.building}
                      onClick={() => {
                        if (connection.provider !== "openrouter") {
                          setModalNotice("");
                          setConnection({
                            provider: "openrouter",
                            model: "",
                            key: "",
                          });
                        }
                      }}
                    >
                      <strong>OpenRouter</strong>
                    </button>
                  </div>
                  {connection.provider === "openai" && (
                    <>
                      <p className="fine-print">
                        Requests use your OpenAI API account. Available API
                        credits apply to eligible requests. Usage follows OpenAI
                        API billing.
                      </p>
                      <label>
                        OpenAI API key
                        <input
                          type="password"
                          autoComplete="off"
                          maxLength={512}
                          value={openAIKeyDraft}
                          disabled={s.building}
                          placeholder={
                            connection.key
                              ? "Enter a replacement key"
                              : "Kept in memory for this tab only"
                          }
                          onChange={(event) => {
                            setExplicitOpenAI(true);
                            setOpenAIKeyDraft(event.target.value);
                            setModalNotice("");
                            setConnection({
                              provider: "openai",
                              model: "",
                              key: "",
                            });
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="text-button"
                        disabled={
                          modelCatalogLoading ||
                          s.building ||
                          openAIKeyDraft.trim().length < 10
                        }
                        onClick={() => void validateOpenAIConnection()}
                      >
                        {modelCatalogLoading
                          ? "Checking API key…"
                          : "Check API key"}
                      </button>
                      <p className="fine-print">
                        Orbsie keeps your key in tab memory and sends it through
                        its server to OpenAI for API requests.
                      </p>
                    </>
                  )}
                  {connection.provider === "openrouter" && (
                    <button
                      type="button"
                      className="primary full"
                      disabled={oauthBusy || s.building}
                      onClick={() => void connectOpenRouter()}
                    >
                      <ProviderLogo provider="openrouter" />
                      {oauthBusy ? "Connecting…" : "Connect with OpenRouter"}
                    </button>
                  )}
                  {connection.provider === "openrouter" && oauthMessage && (
                    <p className="fine-print" role="status">
                      {oauthMessage}
                    </p>
                  )}
                  <div
                    className="model-modes"
                    role="group"
                    aria-label="Creation quality"
                  >
                    {modelModesForProvider(connection.provider).map((mode) => {
                      const available =
                        modelsProvider === connection.provider &&
                        models.some((model) => model.id === mode.id);
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          aria-pressed={connection.model === mode.id}
                          disabled={!available || oauthBusy}
                          title={
                            available
                              ? mode.description
                              : "Unavailable in this provider's catalog"
                          }
                          onClick={() =>
                            setConnection({ ...connection, model: mode.id })
                          }
                        >
                          <strong>{mode.label}</strong>
                        </button>
                      );
                    })}
                  </div>
                  <details className="advanced-models">
                    <summary>Advanced</summary>
                    <p className="fine-print" id="model-ranking-note">
                      Estimated 3D suitability, highest first; unranked models
                      lack comparable evidence.{" "}
                      <a
                        className="model-ranking-source"
                        href={modelRankingMetadata.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Ranking source
                      </a>{" "}
                      · {modelRankingMetadata.snapshotDate}
                    </p>
                    <label>
                      Find a model
                      <input
                        type="search"
                        value={modelSearch}
                        disabled={oauthBusy}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="Search models"
                      />
                    </label>
                    <p className="fine-print" id="model-pricing-note">
                      Estimated USD / 1M tokens. — means unavailable. Actual
                      provider charges can vary.
                    </p>
                    <div className="model-catalog-heading" aria-hidden="true">
                      <span>Model</span>
                      <span>Input</span>
                      <span>Cached input</span>
                      <span>Output</span>
                    </div>
                    <div
                      className="model-catalog"
                      role="group"
                      aria-label="Advanced models"
                      aria-describedby="model-ranking-note model-pricing-note"
                    >
                      {visibleModels.map((model) => (
                        <button
                          key={model.id}
                          type="button"
                          className="model-catalog-row"
                          aria-pressed={connection.model === model.id}
                          disabled={oauthBusy}
                          data-model-id={model.id}
                          onClick={() =>
                            setConnection({ ...connection, model: model.id })
                          }
                        >
                          <span className="model-catalog-name">
                            <span className="model-rank">
                              {model.qualityRank == null
                                ? "—"
                                : model.qualityRank}
                            </span>
                            <span>
                              <strong>{model.name}</strong>
                              {model.qualityRank == null && (
                                <small>Unranked</small>
                              )}
                            </span>
                          </span>
                          <span className="model-token-price">
                            <span>Input</span>
                            <strong>{tokenPrice(model.inputPrice)}</strong>
                          </span>
                          <span className="model-token-price">
                            <span>Cached input</span>
                            <strong>
                              {tokenPrice(model.cachedInputPrice)}
                            </strong>
                          </span>
                          <span className="model-token-price">
                            <span>Output</span>
                            <strong>{tokenPrice(model.outputPrice)}</strong>
                          </span>
                        </button>
                      ))}
                      {models.length > 0 && visibleModels.length === 0 && (
                        <p className="fine-print" role="status">
                          No models match your search.
                        </p>
                      )}
                      {models.length === 0 && (
                        <p className="fine-print" role="status">
                          {connection.provider === "openai" && !connection.key
                            ? "Enter and check your OpenAI API key above to load available models."
                            : "No models available yet."}
                        </p>
                      )}
                    </div>
                  </details>
                  {connection.provider === "openrouter" && (
                    <label>
                      API key
                      <input
                        type="password"
                        autoComplete="off"
                        value={connection.key}
                        disabled={oauthBusy}
                        onChange={(e) =>
                          setConnection({ ...connection, key: e.target.value })
                        }
                        placeholder="Kept in memory for this tab only"
                      />
                    </label>
                  )}
                  {connection.provider === "openrouter" && (
                    <p className="fine-print">
                      {capabilities.durableBackgroundReview
                        ? "Your key stays in this tab unless you enable background refinement. Orbsie sends it to OpenRouter for model calls."
                        : "Your key stays in this tab and is sent through Orbsie to your provider."}
                    </p>
                  )}
                </>
              )}
              {connection.provider !== "chatgpt-hosted" && (
                <button
                  className="primary full"
                  disabled={
                    oauthBusy ||
                    (pendingConnectionSubmission?.kind === "campaign"
                      ? !isCampaignConnectionReady(connection)
                      : !isGenerationReady(connection))
                  }
                  onClick={closeDialog}
                >
                  Continue with this connection
                  <ArrowUpRight size={16} />
                </button>
              )}
              {(connection.key ||
                (connection.provider === "openai" && openAIKeyDraft)) &&
                connection.provider !== "chatgpt-hosted" && (
                  <button
                    className="text-button"
                    disabled={oauthBusy || disconnectingProvider}
                    onClick={async () => {
                      setDisconnectingProvider(true);
                      setModalNotice("");
                      try {
                        if (
                          connection.provider === "openrouter" &&
                          capabilities.durableBackgroundReview
                        ) {
                          const response = await fetch("/api/generate/review", {
                            method: "DELETE",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              disconnectOpenRouter: true,
                            }),
                            keepalive: true,
                            signal: AbortSignal.timeout(5_000),
                          });
                          if (!response.ok) throw Error();
                        }
                        s.stop();
                        setOpenAIKeyDraft("");
                        setConnection({
                          provider: connection.provider,
                          model: "",
                          key: "",
                        });
                      } catch {
                        setModalNotice(
                          "Background builds could not be stopped. Try disconnecting again.",
                        );
                      } finally {
                        setDisconnectingProvider(false);
                      }
                    }}
                  >
                    Disconnect and clear key
                  </button>
                )}
              <div className="local-data-row">
                <span className="fine-print">
                  Content-free troubleshooting history stays on this device.
                </span>
                <button
                  type="button"
                  className="text-button diagnostics-download"
                  onClick={downloadDiagnostics}
                >
                  Download diagnostics
                </button>
                {resetArmed ? (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setResetArmed(false);
                      void (async () => {
                        setBusy(true);
                        try {
                          setFollowUp(null);
                          await s.resetLocalData();
                          location.reload();
                        } finally {
                          setBusy(false);
                        }
                      })();
                    }}
                  >
                    Really delete? Tap again to erase local drafts
                  </button>
                ) : (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => setResetArmed(true)}
                  >
                    Reset saved data on this device
                  </button>
                )}
              </div>
            </>
          )}
          {modal === "share" && (
            <>
              <span className="modal-symbol">
                <Globe2 />
              </span>
              <h2>Let your little world out.</h2>
              <p>
                Share this playable revision, or take your world with you as a
                standalone game.
              </p>
              <button
                className="share-option"
                onClick={share}
                disabled={busy || checkingRelease}
              >
                <Link2 />
                <div>
                  <strong>Copy a play link</strong>
                  <span>Anyone with the link can play. No account needed.</span>
                </div>
                <ArrowUpRight size={18} />
              </button>
              {shareUrl && (
                <label>
                  Play URL
                  <input
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              )}
              <button
                className="share-option"
                onClick={download}
                disabled={busy}
              >
                <Download />
                <div>
                  <strong>Download your world</strong>
                  <span>
                    Independent game, source, and project data as a ZIP.
                  </span>
                </div>
                {busy ? (
                  <LoaderCircle size={18} className="spin" />
                ) : (
                  <ArrowUpRight size={18} />
                )}
              </button>
              {modalEditProject && canExportStaticModel(modalEditProject) && (
                <button
                  className="share-option"
                  onClick={() => void downloadModel()}
                  disabled={busy || s.building}
                >
                  <Box />
                  <div>
                    <strong>Download 3D model</strong>
                    <span>
                      All objects with their colors and textures in a GLB file.
                    </span>
                  </div>
                  <ArrowUpRight size={18} />
                </button>
              )}
              {selectedModel &&
                modalEditProject &&
                canExportStaticModel(modalEditProject, selectedModel.id) && (
                  <button
                    className="share-option"
                    onClick={() => void downloadModel(selectedModel.id)}
                    disabled={busy || s.building}
                  >
                    <Box />
                    <div>
                      <strong>Download selected model</strong>
                      <span>{selectedModel.label} · GLB</span>
                    </div>
                    <ArrowUpRight size={18} />
                  </button>
                )}
              {modalEditProject && canExportAnimatedModel(modalEditProject) && (
                <button
                  className="share-option"
                  onClick={() => void downloadModel(undefined, true)}
                  disabled={busy || s.building}
                >
                  <Play />
                  <div>
                    <strong>Download animated 3D model</strong>
                    <span>
                      Scene and editable animation clips in a GLB file.
                    </span>
                  </div>
                  <ArrowUpRight size={18} />
                </button>
              )}
              {selectedModel &&
                modalEditProject &&
                canExportAnimatedModel(modalEditProject, selectedModel.id) && (
                  <button
                    className="share-option"
                    onClick={() => void downloadModel(selectedModel.id, true)}
                    disabled={busy || s.building}
                  >
                    <Play />
                    <div>
                      <strong>Download selected animated model</strong>
                      <span>{selectedModel.label} · Animated GLB</span>
                    </div>
                    <ArrowUpRight size={18} />
                  </button>
                )}
              <div className="publish-box">
                <strong>A home of its own</strong>
                <p>
                  Publish to a dedicated Vercel project with a permanent URL.
                </p>
                {!capabilities.publishing ? (
                  <span className="setup-note">
                    Dedicated publishing needs cloud storage and deployment
                    credentials. Play links and downloads work now.
                  </span>
                ) : (
                  <>
                    {publication && (
                      <div className="setup-note" role="status">
                        Publication: {publication.state.toLowerCase()}
                        {publication.error ? ` — ${publication.error}` : ""}
                      </div>
                    )}
                    {publication?.release ? (
                      <>
                        <div className="setup-note">
                          Published revision {publication.release.revision}
                        </div>
                        <a
                          className="primary full"
                          href={publication.release.href}
                        >
                          Open published Orb
                        </a>
                      </>
                    ) : null}
                    {!currentRelease ? (
                      <button
                        className="primary full"
                        aria-live="polite"
                        disabled={
                          busy ||
                          s.building ||
                          publishing ||
                          publicationInProgress ||
                          Boolean(
                            user && (!publicationChecked || checkingRelease),
                          )
                        }
                        onClick={() =>
                          user ? void publish() : setModal("account")
                        }
                      >
                        {publishLabel}
                      </button>
                    ) : null}
                    {publicationError && (
                      <div className="setup-note" role="alert">
                        {publicationError}
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          )}
          {modal === "account" && (
            <>
              <span className="modal-symbol">
                <Globe2 />
              </span>
              <h2 id="account-dialog-title">
                {user ? `Hello, ${user.name}.` : "A home for your worlds."}
              </h2>
              <p>
                Your draft is saved on this device. An account adds cloud saving
                and ownership.
              </p>
              {modalNotice && (
                <div className="setup-note" role="status">
                  {modalNotice}
                </div>
              )}
              <input
                hidden
                ref={importFile}
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void importOrb(file);
                }}
              />
              <button
                className="share-option"
                disabled={busy || s.building}
                onClick={() => importFile.current?.click()}
              >
                <Upload />
                <div>
                  <strong>Import an Orb</strong>
                  <span>Open a downloaded Orbsie ZIP as an editable copy.</span>
                </div>
                <ArrowUpRight size={18} />
              </button>
              <OrbSlice select={(state) => state.drafts}>
                {(drafts) =>
                  drafts.map((draft) => (
                    <button
                      key={draft.id}
                      className="share-option"
                      onClick={() => {
                        const isCurrent = captureCloudRequest();
                        parcelTransitionController.requestArrival();
                        void s
                          .load(draft, false, isCurrent)
                          .then((opened) => {
                            if (opened) setModal(null);
                          })
                          .catch((error: unknown) => {
                            if (isCurrent())
                              setModalError(
                                error instanceof Error
                                  ? error.message
                                  : "Could not open the saved world.",
                              );
                          });
                      }}
                    >
                      <Sun />
                      <div>
                        <strong>{draft.title}</strong>
                        <span>
                          {draft.entities.length} objects · On this device
                        </span>
                      </div>
                      <ArrowUpRight size={18} />
                    </button>
                  ))
                }
              </OrbSlice>
              {user && cloudProjects.length > 0 && (
                <>
                  <p className="fine-print">Saved to your account</p>
                  {cloudProjects.map((cloud) => (
                    <button
                      key={`cloud-${cloud.id}`}
                      className="share-option"
                      onClick={() => {
                        const generation = accountGeneration.current;
                        const isCurrent = captureCloudRequest();
                        parcelTransitionController.requestArrival();
                        void s
                          .loadCloud(cloud.snapshot, isCurrent)
                          .then(async (opened) => {
                            if (
                              !opened ||
                              generation !== accountGeneration.current ||
                              useOrb.getState().project.id !== cloud.id
                            )
                              return;
                            const openedCurrent = () =>
                              generation === accountGeneration.current &&
                              useOrb.getState().project.id === cloud.id;
                            if (user)
                              await rememberCloudBaseline(
                                cloud.snapshot,
                                user.id,
                                cloud.revision,
                                cloud.snapshotToken,
                                openedCurrent,
                              );
                            setConflict(null);
                            setModal(null);
                          })
                          .catch((error: unknown) => {
                            if (isCurrent())
                              setModalError(
                                error instanceof Error
                                  ? error.message
                                  : "Could not open the cloud world. Your current draft is retained.",
                              );
                          });
                      }}
                    >
                      <Globe2 />
                      <div>
                        <strong>{cloud.title}</strong>
                        <span>Revision {cloud.revision} · Cloud</span>
                      </div>
                      <ArrowUpRight size={18} />
                    </button>
                  ))}
                </>
              )}
              {!capabilities.accounts ? (
                <div className="setup-note">
                  Cloud accounts are not connected yet. You can create, play,
                  save locally, and export your world today.
                </div>
              ) : user ? (
                <>
                  <button
                    className="primary full"
                    disabled={busy || publishing}
                    onClick={cloudSave}
                  >
                    Save current world to cloud
                  </button>
                  <button
                    className="share-option"
                    disabled={busy || s.building}
                    onClick={() => void recoverGeneration()}
                  >
                    <RotateCcw size={18} /> Recover latest generation
                  </button>
                  {capabilities.isAdmin && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void adminReset()}
                    >
                      Reset free-prompt limits for visitors active in the last 5
                      minutes
                    </button>
                  )}
                  {conflict && (
                    <div className="setup-note" role="alert">
                      The cloud copy at revision {conflict.revision} could not
                      be used as a verified base. Your local draft remains on
                      this device.
                      <button
                        className="text-button"
                        onClick={() => {
                          const generation = accountGeneration.current;
                          const isCurrent = captureCloudRequest();
                          void s
                            .loadCloud(conflict.snapshot, isCurrent)
                            .then(async (opened) => {
                              if (
                                !opened ||
                                generation !== accountGeneration.current ||
                                useOrb.getState().project.id !== conflict.id
                              )
                                return;
                              const openedCurrent = () =>
                                generation === accountGeneration.current &&
                                useOrb.getState().project.id === conflict.id;
                              if (user)
                                await rememberCloudBaseline(
                                  conflict.snapshot,
                                  user.id,
                                  conflict.revision,
                                  conflict.snapshotToken,
                                  openedCurrent,
                                );
                              setConflict(null);
                              setModal(null);
                            })
                            .catch((error: unknown) => {
                              if (isCurrent())
                                setModalError(
                                  error instanceof Error
                                    ? error.message
                                    : "Could not open the cloud world. Your current draft is retained.",
                                );
                            });
                        }}
                      >
                        Open cloud copy
                      </button>
                    </div>
                  )}
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const response = await fetch("/api/auth/sign-out", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: "{}",
                        });
                        if (!response.ok)
                          throw Error("Sign-out failed. Please try again.");
                        clearAccountState();
                        setUser(null);
                        setExplicitOpenAI(false);
                        setConnection({
                          provider: "openai",
                          model: "",
                          key: "",
                        });
                      } catch (e) {
                        setModalError(
                          e instanceof Error
                            ? e.message
                            : "Sign-out failed. Please try again.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <form onSubmit={authenticate}>
                  {signup && (
                    <label>
                      Your name
                      <input
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    Email
                    <input
                      id="account-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                    />
                  </label>
                  <label>
                    Password
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={
                        signup ? "new-password" : "current-password"
                      }
                    />
                  </label>
                  <button className="primary full" disabled={busy}>
                    {signup ? "Create account" : "Sign in"}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setSignup(!signup)}
                  >
                    {signup
                      ? "Already have an account? Sign in"
                      : "New here? Create an account"}
                  </button>
                </form>
              )}
              {!user && (
                <>
                  <p className="fine-print">
                    Connect an AI provider to keep creating
                  </p>
                  <div className="connection-choice">
                    <button
                      type="button"
                      disabled={busy || s.building}
                      onClick={() => {
                        chooseOpenAI();
                        setModal("settings");
                      }}
                    >
                      <ProviderLogo provider="openai" />
                      <strong>Connect OpenAI API</strong>
                      <span>
                        Use your OpenAI API account and eligible API credits.
                      </span>
                      <ArrowUpRight />
                    </button>
                    <button
                      type="button"
                      disabled={oauthBusy || busy}
                      onClick={() => {
                        void connectOpenRouter().then((started) => {
                          if (!started)
                            setProviderHint(
                              "Could not start sign-in. Check that your world can be saved and try again.",
                            );
                        });
                      }}
                    >
                      <ProviderLogo provider="openrouter" />
                      <strong>Connect with OpenRouter</strong>
                      <span>OpenRouter OAuth — their billing.</span>
                      <ArrowUpRight />
                    </button>
                  </div>
                  {providerHint && (
                    <p className="fine-print" role="status">
                      {providerHint}
                    </p>
                  )}
                </>
              )}
              <div className="local-data-row">
                {storageUsage && (
                  <span className="fine-print">
                    Saved data: ~{storageUsage}
                  </span>
                )}
                <button
                  type="button"
                  className="text-button diagnostics-download"
                  onClick={downloadDiagnostics}
                >
                  Download diagnostics
                </button>
                {resetArmed ? (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setResetArmed(false);
                      void (async () => {
                        setBusy(true);
                        try {
                          setFollowUp(null);
                          await s.resetLocalData();
                          location.reload();
                        } finally {
                          setBusy(false);
                        }
                      })();
                    }}
                  >
                    Really delete? Tap again to erase local drafts
                  </button>
                ) : (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => setResetArmed(true)}
                  >
                    Reset saved data on this device
                  </button>
                )}
              </div>
            </>
          )}
          {modalError && (
            <div className="setup-note" role="alert">
              {modalError}
            </div>
          )}
        </div>
      </dialog>
      <ChatFollowLatest
        follows={chatFollowsLatest}
        scroll={scrollChatToLatest}
      />
      <ShellAnnouncer />
    </main>
  );
}
