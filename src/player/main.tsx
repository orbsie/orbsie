import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "zustand";
import { z } from "zod";
import { MAX_BROWSER_MODEL_MATERIAL_SLOTS } from "../lib/browser-modeling-materials";
import World from "../components/world";
import { useOrb } from "../lib/store";
import { projectSchema } from "../lib/protocol";
import "./player.css";
import { configureGeneratedGeometryResolver } from "../lib/use-generated-geometry";
import {
  TouchControls,
  type TouchMovementLabels,
} from "../components/touch-controls";
import {
  generatedModelPath,
  MAX_GENERATED_MODEL_BYTES,
} from "../lib/generated-models";
import {
  collectibleNoun,
  playerControlsHelp,
  playerSpaceControl,
} from "../lib/player-controls";
import { activeCampaignGuidance, renderedProject } from "../lib/campaign-world";
import { CampaignObjectives } from "../components/campaign-objectives";
import { useCampaignPlayback } from "../lib/use-campaign-playback";
import {
  usesObjectInspection,
  WORLD_NAVIGATION_PLAY_MIN_DISTANCE,
} from "../lib/world-navigation";
import { GraphicsGuidance } from "../components/graphics-guidance";
import {
  GameCountdownHud,
  GameCountdownLossReason,
} from "../components/game-countdown-hud";
import { createPlayHud, derivedObjective } from "../lib/game-progress";
import {
  PlayerScore,
  PlayResultDetail,
  PortalHint,
} from "../components/game-progress-hud";
import {
  autoplayRequested,
  PlayStartCard,
  type PlayCardMode,
} from "../components/play-start-card";
import { installWorldPlaybackAssets } from "../lib/asset-playback-catalog";
import { useResultCardVisible } from "../lib/use-result-card-reveal";
import {
  installWorldSurfaceMaterials,
  referencedSurfaceMaterialIds,
  surfaceMaterialIdSchema,
} from "../lib/surface-materials";

const playbackEntityReferences = z
  .array(
    z.object({
      geometry: z
        .object({ kind: z.string(), assetId: z.unknown().optional() })
        .optional(),
      surface: z.object({ id: surfaceMaterialIdSchema }).optional(),
      surfaceSlots: z
        .array(z.object({ surface: z.object({ id: surfaceMaterialIdSchema }) }))
        .max(MAX_BROWSER_MODEL_MATERIAL_SLOTS)
        .optional(),
    }),
  )
  .max(160);
const projectReferencesSchema = z.object({
  entities: playbackEntityReferences,
  campaign: z
    .object({
      levels: z
        .array(
          z.object({
            scene: z.object({ entities: playbackEntityReferences }),
          }),
        )
        .max(5),
    })
    .optional(),
  surfaceMaterialIndex: z.unknown().optional(),
});
/** A key still held from gameplay must not activate a newly focused button. */
function ignoreHeldKey(event: React.KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}
/** How long a level's objectives stay open after play starts. */
const OBJECTIVES_OPEN_MS = 4000;
const PLAYER_TOUCH_LABELS: TouchMovementLabels = {
  up: "Forward",
  left: "Left",
  down: "Back",
  right: "Right",
};
const MAX_PROJECT_BYTES = 4 * 1024 * 1024;
const FILE_PROTOCOL_MESSAGE =
  "This game must be served over http. Open a terminal in this folder, run npx serve, and open the address it prints.";

/** Bytes of world files read so far, for the loading status. */
let loadedWorldBytes = 0;
const loadedBytesListeners = new Set<() => void>();
function addLoadedWorldBytes(bytes: number) {
  loadedWorldBytes += bytes;
  for (const listener of loadedBytesListeners) listener();
}
function formatBytes(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

async function readWorldFile(
  path: string,
  maxBytes: number,
  message: string,
  signal: AbortSignal,
) {
  const response = await fetch(`./${path}`, {
    signal,
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok || !response.body) throw Error(message);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes)
        throw Error("A file in this world exceeds its size limit.");
      chunks.push(value);
      addLoadedWorldBytes(value.byteLength);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

configureGeneratedGeometryResolver((hash, signal) =>
  readWorldFile(
    generatedModelPath(hash),
    MAX_GENERATED_MODEL_BYTES,
    "This world's generated model is missing.",
    signal,
  ),
);

async function loadStandaloneProject(signal: AbortSignal) {
  const decoder = new TextDecoder();
  const readJson = async (
    path: string,
    limit: number,
    message: string,
  ): Promise<unknown> => {
    const bytes = await readWorldFile(path, limit, message, signal);
    try {
      return JSON.parse(decoder.decode(bytes));
    } catch {
      throw Error(message);
    }
  };
  const project = await readJson(
    "project.json",
    MAX_PROJECT_BYTES,
    "Could not open this world.",
  );
  const { entities, campaign, surfaceMaterialIndex } =
    projectReferencesSchema.parse(project);
  const allEntities = [
    ...entities,
    ...(campaign?.levels.flatMap(({ scene }) => scene.entities) ?? []),
  ];
  const references = new Set(
    allEntities.flatMap(({ geometry }) => {
      if (geometry?.kind !== "asset") return [];
      if (typeof geometry.assetId !== "string")
        throw Error("This world has an invalid catalog model reference.");
      return [geometry.assetId];
    }),
  );
  if (references.size)
    installWorldPlaybackAssets(
      await readJson(
        "assets/catalog/used-assets.json",
        MAX_CATALOG_BYTES,
        "This world is missing valid catalog data.",
      ),
      [...references],
    );
  installWorldSurfaceMaterials(
    surfaceMaterialIndex,
    referencedSurfaceMaterialIds(allEntities),
  );
  return projectSchema.parse(project);
}

function PlayerApp() {
  const s = useOrb();
  const [countdownHud] = useState(createPlayHud);
  // A title card before play, and the pause card on Escape.
  const [card, setCard] = useState<PlayCardMode | null>(null);
  const playProject = renderedProject(s);
  const objectInspection = usesObjectInspection(s.project);
  const campaign = useCampaignPlayback(s.project, s.playing, "player");
  const campaignProgress = campaign.progress;
  const campaignGuidance = activeCampaignGuidance(s);
  const intermission = campaignProgress?.status === "intermission";
  const campaignComplete = campaignProgress?.status === "completed";
  const nextLevel = campaignProgress?.nextLevel;
  const spaceControl = playerSpaceControl(playProject);
  const collectible = collectibleNoun(playProject.entities);
  const lossCountdownName = useStore(
    countdownHud,
    (state) => state.lossCountdownName,
  );
  // Standalone players cannot build missing levels; a partial campaign ends.
  const campaignEndsEarly = Boolean(
    intermission && nextLevel && !nextLevel.ready,
  );
  const resultOpen =
    intermission || campaignComplete || s.lost || (s.won && !campaignProgress);
  // A finished round's card replaces the controls; campaigns keep theirs.
  const controlsHidden = Boolean(card) || (resultOpen && !campaignProgress);
  const resultAction = useRef<HTMLButtonElement>(null);
  const [framed] = useState(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  });
  const [loadedBytes, setLoadedBytes] = useState(loadedWorldBytes);
  const [error, setError] = useState("");
  const [graphicsError, setGraphicsError] = useState("");
  const [graphicsHelpVisible, setGraphicsHelpVisible] = useState(false);
  // The software renderer draws the world without the in-world win burst.
  const [softwareRenderer, setSoftwareRenderer] = useState(false);
  // A win's card waits for the win burst to play out around the avatar;
  // a loss shows its card at once.
  const resultVisible = useResultCardVisible({
    open: resultOpen,
    lost: s.lost,
    burst: !softwareRenderer,
    result: `${s.reset}:${s.won}:${s.lost}:${campaignProgress?.status ?? ""}`,
  });
  const [rendererRetryToken, setRendererRetryToken] = useState(0);
  const [rendererReady, setRendererReady] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [touchDevice, setTouchDevice] = useState(false);
  const gameplayRegion = useRef<HTMLDivElement>(null);
  const focusGameplayRegion = () =>
    gameplayRegion.current?.focus({ preventScroll: true });
  const resetGame = () => {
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
  const continueCampaign = () => {
    if (!campaign.continueLevel()) return;
    countdownHud.update();
    focusGameplayRegion();
  };
  const startPlay = () => {
    setCard(null);
    // The world reports ready on its first gameplay frame. The renderer is
    // already up behind the card, so do not flash the loading message in
    // between.
    setSceneReady(true);
    campaign.play();
    focusGameplayRegion();
  };
  const restartFromPause = () => {
    startPlay();
    resetGame();
  };
  // With a start or pause card, ready (and main[data-ready]) means the
  // renderer is up and the card can be pressed; objects may still be forming
  // behind it. Without a card, play waits for its first gameplay frame.
  const ready = rendererReady && (sceneReady || card !== null);
  const showHud =
    ready &&
    !objectInspection &&
    !error &&
    (softwareRenderer || !graphicsError);
  const retryRenderer = () => {
    if (!graphicsError) return;
    setGraphicsError("");
    setGraphicsHelpVisible(false);
    setSoftwareRenderer(false);
    setRendererReady(false);
    setSceneReady(false);
    setRendererRetryToken((token) => token + 1);
  };
  const collectibles = playProject.entities.filter(
    (e) => e.stage === "ready" && e.behavior?.type === "collect",
  );
  useEffect(() => {
    // Progress shows only while the world opens. Later on-demand model loads
    // must not re-render the whole player for every network chunk, so listen
    // until ready and show at most one update per frame.
    if (ready) return;
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setLoadedBytes(loadedWorldBytes);
      });
    };
    update();
    loadedBytesListeners.add(update);
    return () => {
      loadedBytesListeners.delete(update);
      cancelAnimationFrame(frame);
    };
  }, [ready]);
  useEffect(() => {
    if (!resultVisible) return;
    resultAction.current?.focus({ preventScroll: true });
  }, [resultVisible, intermission, nextLevel?.ready]);
  useEffect(() => {
    if (s.project.title) document.title = `${s.project.title} — Orbsie`;
  }, [s.project.title]);
  useEffect(() => {
    const controller = new AbortController();
    if (location.protocol === "file:") {
      setError(FILE_PROTOCOL_MESSAGE);
      return;
    }
    loadStandaloneProject(controller.signal)
      .then(async (project) => {
        const opened = await s.load(
          project,
          true,
          () => !controller.signal.aborted,
        );
        if (!opened || controller.signal.aborted) return;
        // Nothing runs, countdowns included, until the visitor presses Play.
        // ?autoplay=1 skips the card for verification harnesses.
        const inspection = usesObjectInspection(project);
        const titleCard = !inspection && !autoplayRequested();
        s.set({ readOnly: true, playing: !inspection && !titleCard });
        setCard(titleCard ? "start" : null);
        setLoaded(true);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : "Could not open this world.",
          );
      });
    return () => controller.abort();
  }, []);
  // Escape pauses a running game and resumes a paused one. Pausing leaves
  // Play (playing=false), as a hidden tab does: the veiled world shows its
  // idle view, and legacy moving platforms keep their clock, so the avatar
  // can land somewhere else on Resume. A session-level freeze would fix that.
  const escape = useRef<(event: KeyboardEvent) => void>(undefined);
  escape.current = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.repeat)
      return;
    if (card === "paused") {
      event.preventDefault();
      startPlay();
      return;
    }
    if (card || objectInspection || resultOpen || !s.playing || !ready) return;
    event.preventDefault();
    s.set({ playing: false });
    setCard("paused");
  };
  useEffect(() => {
    const pause = (event: KeyboardEvent) => escape.current?.(event);
    window.addEventListener("keydown", pause);
    return () => window.removeEventListener("keydown", pause);
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(any-pointer: coarse)");
    const update = () =>
      setTouchDevice(media.matches || navigator.maxTouchPoints > 0);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return (
    <main
      className={touchDevice ? "touch-layout" : undefined}
      data-ready={ready && !error}
    >
      <div
        ref={gameplayRegion}
        className="canvas gameplay-region"
        role="region"
        aria-label={objectInspection ? "Model view" : "Gameplay area"}
        data-playing={s.playing && !objectInspection ? "" : undefined}
        tabIndex={-1}
      >
        {loaded && (
          <World
            key={rendererRetryToken}
            countdownHud={countdownHud}
            initialNavigationDistance={
              objectInspection ? undefined : WORLD_NAVIGATION_PLAY_MIN_DISTANCE
            }
            rendererRetryToken={rendererRetryToken}
            onReady={() => setSceneReady(true)}
            onRendererReady={(renderer) => {
              setRendererReady(true);
              if (renderer === "webgl") {
                setGraphicsError("");
                setGraphicsHelpVisible(false);
                setSoftwareRenderer(false);
              }
            }}
            onRendererFallback={(message) => {
              setGraphicsError(message);
              setGraphicsHelpVisible(true);
              setSoftwareRenderer(true);
            }}
            onError={(message) => {
              setGraphicsError(message);
              setGraphicsHelpVisible(true);
              setSoftwareRenderer(false);
              setRendererReady(false);
              setSceneReady(false);
            }}
          />
        )}
      </div>
      <header>
        {/* A share page frames the game with its own title and brand. */}
        {!framed && (
          <>
            <a href="https://orbsie.com">◉ orbsie</a>
            <span>{s.project.title}</span>
          </>
        )}
        {!objectInspection && <button onClick={resetGame}>↻ Restart</button>}
      </header>
      {graphicsError && graphicsHelpVisible ? (
        <div className="message graphics-player-error" role="status">
          <GraphicsGuidance
            standalone
            advisory={softwareRenderer}
            detail={graphicsError}
            onRetry={retryRenderer}
            onDismiss={
              softwareRenderer ? () => setGraphicsHelpVisible(false) : undefined
            }
          />
        </div>
      ) : (
        (!ready || error) && (
          <div className="message" role={error ? "alert" : "status"}>
            {error || (
              <>
                Opening your little world…
                {loadedBytes > 0 && (
                  // Visual progress only, so screen readers are not flooded.
                  <span className="message-progress" aria-hidden="true">
                    {formatBytes(loadedBytes)} loaded
                  </span>
                )}
              </>
            )}
          </div>
        )
      )}
      {showHud && card !== "start" && (
        <div className="player-hud">
          {campaignGuidance && !s.lost && (
            <CampaignObjectives
              key={playProject.id}
              guidance={campaignGuidance}
              initiallyOpen
              autoCollapseMs={OBJECTIVES_OPEN_MS}
            />
          )}
          {!campaignProgress && playProject.game?.instructions && (
            <p className="player-instructions">
              {playProject.game.instructions}
            </p>
          )}
          <div className="player-scoreboard">
            {campaignProgress && (
              <span className="player-instructions" data-campaign-level>
                {campaignProgress.label}
              </span>
            )}
            <PlayerScore
              hud={countdownHud}
              project={playProject}
              gameScore={s.gameScore}
              collected={
                collectibles.filter((e) => s.score.includes(e.id)).length
              }
              total={collectibles.length}
              noun={collectible.many}
            />
            <GameCountdownHud store={countdownHud} />
            {campaignProgress?.status === "replay" && nextLevel?.ready && (
              <button
                style={{ pointerEvents: "auto" }}
                onClick={continueCampaign}
              >
                Continue to {nextLevel.label}
              </button>
            )}
          </div>
        </div>
      )}
      {showHud && <PortalHint placement="player" />}
      {!objectInspection && !controlsHidden && (
        <>
          <footer>{playerControlsHelp(playProject, touchDevice)}</footer>
          {touchDevice && (
            <TouchControls
              className="controls"
              controller={
                playProject.game?.controller?.type === "grid"
                  ? "dpad"
                  : "stick"
              }
              action={spaceControl}
              labels={PLAYER_TOUCH_LABELS}
            />
          )}
        </>
      )}
      {card && ready && !error && (softwareRenderer || !graphicsError) && (
        <PlayStartCard
          mode={card}
          title={s.project.title}
          objective={
            playProject.game?.instructions ?? derivedObjective(playProject)
          }
          controls={playerControlsHelp(playProject, touchDevice)}
          note={
            card === "paused" && s.project.campaign
              ? "Resuming starts this level again from its last checkpoint."
              : undefined
          }
          onPlay={startPlay}
          onRestart={restartFromPause}
        />
      )}
      {resultVisible && (
        <div
          className="win"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="player-result-title"
          aria-describedby="player-result-detail"
        >
          <h1 id="player-result-title">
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
          </h1>
          {s.lost && (
            <GameCountdownLossReason
              store={countdownHud}
              program={playProject.game}
            />
          )}
          {campaignProgress ? (
            <p id="player-result-detail">{`Final score: ${s.gameScore}`}</p>
          ) : (
            <PlayResultDetail
              id="player-result-detail"
              hud={countdownHud}
              project={playProject}
              gameScore={s.gameScore}
              won={s.won}
              legacy={`You found every ${collectible.one} and made it home.`}
            />
          )}
          {intermission && nextLevel?.ready && (
            <button
              ref={resultAction}
              onKeyDown={ignoreHeldKey}
              onClick={continueCampaign}
            >
              Continue to {nextLevel.label}
            </button>
          )}
          {(!intermission || !nextLevel?.ready) && (
            <button
              ref={resultAction}
              onKeyDown={ignoreHeldKey}
              onClick={resetGame}
            >
              {intermission
                ? `Replay ${campaignProgress.label}`
                : campaignComplete
                  ? "Play campaign again"
                  : campaignProgress
                    ? "Restart level"
                    : "Play again"}
            </button>
          )}
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<PlayerApp />);
