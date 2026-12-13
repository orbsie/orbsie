import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { MAX_BROWSER_MODEL_MATERIAL_SLOTS } from "../lib/browser-modeling-materials";
import World from "../components/world";
import { useOrb } from "../lib/store";
import { projectSchema } from "../lib/protocol";
import "./player.css";
import { configureGeneratedGeometryResolver } from "../lib/use-generated-geometry";
import {
  beginPlayerPointerInput,
  endPlayerPointerInput,
} from "../lib/player-input";
import {
  generatedModelPath,
  MAX_GENERATED_MODEL_BYTES,
} from "../lib/generated-models";
import { playerControlsHelp, playerSpaceControl } from "../lib/player-controls";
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
import { createGameCountdownHud } from "../lib/game-countdown-hud";
import { installWorldPlaybackAssets } from "../lib/asset-playback-catalog";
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
const MAX_PROJECT_BYTES = 4 * 1024 * 1024;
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
  const [countdownHud] = useState(createGameCountdownHud);
  const playProject = renderedProject(s);
  const objectInspection = usesObjectInspection(s.project);
  const campaign = useCampaignPlayback(s.project, s.playing, "player");
  const campaignProgress = campaign.progress;
  const campaignGuidance = activeCampaignGuidance(s);
  const intermission = campaignProgress?.status === "intermission";
  const campaignComplete = campaignProgress?.status === "completed";
  const nextLevel = campaignProgress?.nextLevel;
  const spaceControl = playerSpaceControl(playProject);
  const [error, setError] = useState("");
  const [graphicsError, setGraphicsError] = useState("");
  const [graphicsHelpVisible, setGraphicsHelpVisible] = useState(false);
  const [softwareRenderer, setSoftwareRenderer] = useState(false);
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
  const ready = rendererReady && sceneReady;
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
    const controller = new AbortController();
    loadStandaloneProject(controller.signal)
      .then(async (project) => {
        const opened = await s.load(
          project,
          true,
          () => !controller.signal.aborted,
        );
        if (!opened || controller.signal.aborted) return;
        s.set({ readOnly: true, playing: !usesObjectInspection(project) });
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
        <a href="https://orbsie.com">◉ orbsie</a>
        <span>{s.project.title}</span>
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
          <div className="message">{error || "Opening your little world…"}</div>
        )
      )}
      {showHud && (
        <div className="player-hud">
          {campaignGuidance && !s.lost && (
            <CampaignObjectives
              key={playProject.id}
              guidance={campaignGuidance}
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
            <div className="score">
              {playProject.game ? (
                `Score: ${s.gameScore}`
              ) : (
                <>
                  ◆ {collectibles.filter((e) => s.score.includes(e.id)).length}{" "}
                  / {collectibles.length}
                </>
              )}
            </div>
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
      {!objectInspection && (
        <>
          <footer>{playerControlsHelp(playProject, touchDevice)}</footer>
          <div className="controls">
            {["w", "a", "s", "d", " "]
              .filter((key) => key !== " " || spaceControl)
              .map((key, i) => (
                <button
                  key={key}
                  aria-label={
                    key === " "
                      ? spaceControl
                      : ["Forward", "Left", "Back", "Right"][i]
                  }
                  data-player-action={key === " " ? "" : undefined}
                  onPointerDown={(e) => beginPlayerPointerInput(e, key)}
                  onPointerUp={(e) => endPlayerPointerInput(e, key)}
                  onPointerCancel={(e) => endPlayerPointerInput(e, key)}
                  onLostPointerCapture={(e) => endPlayerPointerInput(e, key)}
                >
                  {
                    ["↑", "←", "↓", "→", spaceControl === "Action" ? "✦" : "↗"][
                      i
                    ]
                  }
                </button>
              ))}
          </div>
        </>
      )}
      {(intermission ||
        campaignComplete ||
        s.lost ||
        (s.won && !campaignProgress)) && (
        <div className="win">
          <h1>
            {intermission
              ? `${campaignProgress.label} complete`
              : campaignComplete
                ? "Campaign complete"
                : s.lost
                  ? "Try another adventure"
                  : "Adventure complete"}
          </h1>
          {s.lost && (
            <GameCountdownLossReason
              store={countdownHud}
              program={playProject.game}
            />
          )}
          <p>
            {playProject.game
              ? `Final score: ${s.gameScore}`
              : "You found every crystal and made it home."}
          </p>
          {intermission &&
            nextLevel &&
            (nextLevel.ready ? (
              <button onClick={continueCampaign}>
                Continue to {nextLevel.label}
              </button>
            ) : (
              <p role="status">{nextLevel.label} is pending.</p>
            ))}
          {(!intermission || !nextLevel?.ready) && (
            <button onClick={resetGame}>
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
