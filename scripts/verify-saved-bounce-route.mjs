#!/usr/bin/env node
// Desktop-only acceptance for a saved moving-bounce world.
// The ZIP is served byte-for-byte from a local read-only HTTP snapshot (or
// with SAVED_BOUNCE_ROUTE_RUNTIME_DIR, with only its runtime files replaced).
// The driver uses real keyboard events and rendered Three.js telemetry from
// every animation frame; it never writes project/player state or calls a
// provider/model.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { posix as posixPath, resolve, join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import {
  EXPORTED_RUNTIME_FILES,
  readExportedRuntimeOverride,
} from "./lib/exported-runtime.mjs";
import {
  runtimeHasPlayStartCard,
  startStandalonePlay,
} from "./lib/play-start-card.mjs";
import {
  GRAVITY,
  PLAYER_HALF_HEIGHT,
  renderedDimensionsMatchSource,
  sourceLandingEvidence,
  sourcePlatformContact,
} from "./lib/flagship-platforms-verifier.mjs";
import {
  bounceHandoffReady,
  bounceStageTransition,
  observedLoopMode,
  predictTwoPointLoopCenter,
  RUNTIME_MAX_FRAME_MS,
  secondsUntilDescendingTo,
  groundSamplesAfter,
  jumpDownEventsAfter,
  platformFootprintSteeringNeeded,
  sequentialRouteAnalysis,
  runtimePlayerCenter,
  withGameTime,
} from "./lib/saved-bounce-route.mjs";
import { validateProjectGame } from "./lib/winning-traversal-contract.mjs";

// Bouncing in place on a looping platform until the next one comes within
// reach can take several path periods.
const HANDOFF_WAIT_SAMPLES = 700;
// Flight and first-bounce budgets are in gameplay time (frame `gameMs`): on a
// loaded host the runtime renders below 25 fps and simulates at most 40 ms
// per frame, so wall-clock budgets would end a flight before it lands.
const HANDOFF_FLIGHT_LIMIT_GAME_MS = 2500;
const FIRST_BOUNCE_LIMIT_GAME_MS = 4000;
const FIRST_BOUNCE_MAX_POLLS = 1000;
const HANDOFF_INPUT_LATENCY_SECONDS = 0.03;
// Faster rendered motion than this is a looping path jumping back to start.
const HANDOFF_MAX_PLATFORM_SPEED = 2.5;
// While waiting, bounce near the hold platform's edge that faces the target.
const HOLD_EDGE_INSET = 0.3;
const HOLD_POSITION_TOLERANCE = 0.12;
const PLATFORM_TRACKING_MARGIN = 0.15;
const PLAYER_VELOCITY_WINDOW_SECONDS = 0.06;
// Release movement this long before a predicted touchdown that is already
// inside the footprint by this margin.
const LANDING_QUIET_SECONDS = 0.16;
const LANDING_QUIET_MARGIN = 0.06;

const sourceName = process.env.SAVED_BOUNCE_ROUTE_SOURCE ?? "openrouter";
const sourceContracts = {
  openrouter: {
    label: "OpenRouter moving-bounce world",
    zip: "docs/evidence/provider-e2e/openrouter-moving-bounce-guidance/openrouter/world.zip",
    zipSha256:
      "70595a54bb59116fd4e7519e2d47e18190361d3fc9e161fc499b70e6f5f112b4",
    projectId: null,
    revision: null,
    platformIds: ["platform1", "platform2", "platform3"],
    preRouteCollectibleIds: ["crystal1", "crystal2", "crystal3", "crystal4"],
    preRouteJumpCollectibleIds: new Set(["crystal4"]),
    postBounceCollectibleId: "crystal5",
    expectedCollectibleCount: 5,
  },
  "gateway-current-seven": {
    label: "Gateway current seven collectible moving-bounce world",
    zip: "docs/evidence/provider-e2e/gateway-captured-offline/gateway/world-goal-7.zip",
    zipSha256:
      "33ed9d40916776583a1246701901d40247fd5712358d4c4a790cbeaff8e0668a",
    projectId: "d8d48be6-dae2-4531-a7cb-77e8906b4c75",
    revision: 37,
    platformIds: ["platform-1", "platform-2", "platform-3"],
    // Ground crystals and the two low elevated pickups are collected before
    // the bounce route. Crystal-3 is high enough to require the route.
    preRouteCollectibleIds: [
      "crystal-1",
      "crystal-2",
      "crystal-4",
      "crystal-5",
      "crystal-6",
      "crystal-7",
    ],
    preRouteJumpCollectibleIds: new Set(["crystal-2", "crystal-4"]),
    postBounceCollectibleId: "crystal-3",
    expectedCollectibleCount: 7,
  },
};
const source = sourceContracts[sourceName];
if (!source) {
  throw Error(
    `Unknown SAVED_BOUNCE_ROUTE_SOURCE ${sourceName}; expected ${Object.keys(sourceContracts).join(", ")}.`,
  );
}
const zipPath = resolve(process.env.SAVED_BOUNCE_ROUTE_ZIP ?? source.zip);
const requiredZipSha256 = source.zipSha256;
const output = resolve(
  process.argv[2] ?? "docs/evidence/saved-bounce-route-desktop",
);
const appSourceCommit = process.env.ORBSIE_APP_SOURCE_COMMIT?.trim() || null;
const desktopViewport = { width: 1440, height: 1000 };
const platformIds = source.platformIds;
const worldCatalogPath = "assets/catalog/used-assets.json";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const rootHead = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();

const zipBytes = await readFile(zipPath);
const zipSha256 = sha256(zipBytes);
assert.equal(
  zipSha256,
  requiredZipSha256,
  `Saved route ZIP changed: expected ${requiredZipSha256}, got ${zipSha256}.`,
);
const files = unzipSync(zipBytes);
const projectBytes = files["project.json"];
const runtimeBytes = files["runtime.js"];
const runtimeCssBytes = files["runtime.css"];
const indexBytes = files["index.html"];
assert(projectBytes && runtimeBytes && runtimeCssBytes && indexBytes);
// Optional: replay the pinned saved world with another player build, such as
// SAVED_BOUNCE_ROUTE_RUNTIME_DIR=public/player after scripts/build-player.mjs.
// The saved project, page and models stay byte-for-byte; only the runtime
// files are replaced, under the names an export gives them.
const runtimeDir = process.env.SAVED_BOUNCE_ROUTE_RUNTIME_DIR?.trim() || null;
const runtimeOverrides = runtimeDir
  ? await readExportedRuntimeOverride(runtimeDir)
  : {};
const servedFiles = { ...files, ...runtimeOverrides };
const project = JSON.parse(strFromU8(projectBytes));
// The standalone player installs the world's own catalog data
// (src/player/main.tsx installWorldPlaybackAssets), so contact heights come
// from the saved bounds, which can differ from today's repository manifest.
const worldCatalogBytes = files[worldCatalogPath];
assert(worldCatalogBytes, `Saved world is missing ${worldCatalogPath}.`);
const catalogManifest = JSON.parse(strFromU8(worldCatalogBytes));
const catalogAssets = new Map(
  catalogManifest.assets.map((asset) => [asset.id, asset]),
);
const contract = validateProjectGame(project, {
  expectedCollectibleCount: source.expectedCollectibleCount,
  portalComparison: "gte",
});
assert.equal(project.id, source.projectId ?? project.id);
assert.equal(project.revision, source.revision ?? project.revision);
const platforms = platformIds.map((id) => {
  const entity = project.entities.find((candidate) => candidate.id === id);
  assert(entity, `Missing saved route entity ${id}.`);
  assert.equal(
    entity.behavior?.type,
    "bounce",
    `${id} must remain a bounce platform.`,
  );
  assert.equal(entity.geometry?.kind, "asset");
  assert(catalogAssets.has(entity.geometry.assetId));
  return entity;
});
// Saved looping two-point paths, used to predict where a platform will be.
const loopPaths = new Map();
for (const rule of project.game?.rules ?? [])
  for (const action of rule.actions ?? [])
    if (
      action.type === "move_path" &&
      action.loop === true &&
      action.points?.length === 2 &&
      platformIds.includes(action.entityId)
    )
      loopPaths.set(action.entityId, { points: action.points });
for (const id of platformIds) {
  const pathRules = project.game.rules.filter((rule) =>
    rule.actions?.some(
      (action) => action.type === "move_path" && action.entityId === id,
    ),
  );
  assert.equal(
    pathRules.length,
    1,
    `${id} must have one start move_path rule.`,
  );
  assert.equal(pathRules[0].trigger?.type, "start");
}

function contentType(pathname) {
  return (
    {
      css: "text/css",
      glb: "model/gltf-binary",
      html: "text/html",
      js: "text/javascript",
      json: "application/json",
      mjs: "text/javascript",
      png: "image/png",
      wasm: "application/wasm",
    }[pathname.split(".").pop()] ?? "application/octet-stream"
  );
}

function localBounds(geometry) {
  const box = geometry.boundingBox;
  if (
    box &&
    [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(
      Number.isFinite,
    )
  )
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    };
  const position = geometry.getAttribute?.("position");
  if (!position || !position.count) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < position.count; index++) {
    const point = [
      position.getX(index),
      position.getY(index),
      position.getZ(index),
    ];
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], point[axis]);
      max[axis] = Math.max(max[axis], point[axis]);
    }
  }
  return { min, max };
}

function makeTelemetryInitScript() {
  return () => {
    const observed = [];
    const seenScenes = new WeakSet();
    const keyEvents = [];
    const inputEvents = [];
    window.__THREE_DEVTOOLS__ = new EventTarget();
    window.__THREE_DEVTOOLS__.addEventListener("observe", (event) => {
      const scene = event.detail;
      if (scene?.isScene && !seenScenes.has(scene)) {
        seenScenes.add(scene);
        observed.push(scene);
      }
    });
    window.addEventListener("keydown", (event) => {
      if (keyEvents.length < 512)
        keyEvents.push({
          type: "down",
          key: event.key,
          atPerformanceMs: performance.now(),
        });
    });
    window.addEventListener("keyup", (event) => {
      if (keyEvents.length < 512)
        keyEvents.push({
          type: "up",
          key: event.key,
          atPerformanceMs: performance.now(),
        });
    });
    window.addEventListener("orbsie-input", (event) => {
      if (inputEvents.length < 512)
        inputEvents.push({
          key: event.detail?.key,
          down: Boolean(event.detail?.down),
          pointerId: event.detail?.pointerId,
          atPerformanceMs: performance.now(),
        });
    });

    const transform = (elements, point) => {
      const [x, y, z] = point;
      const w =
        elements[3] * x + elements[7] * y + elements[11] * z + elements[15];
      return [
        (elements[0] * x + elements[4] * y + elements[8] * z + elements[12]) /
          (w || 1),
        (elements[1] * x + elements[5] * y + elements[9] * z + elements[13]) /
          (w || 1),
        (elements[2] * x + elements[6] * y + elements[10] * z + elements[14]) /
          (w || 1),
      ];
    };
    const worldBounds = (elements, bounds) => {
      const points = [];
      for (const x of [bounds.min[0], bounds.max[0]])
        for (const y of [bounds.min[1], bounds.max[1]])
          for (const z of [bounds.min[2], bounds.max[2]])
            points.push(transform(elements, [x, y, z]));
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const point of points)
        for (let axis = 0; axis < 3; axis++) {
          min[axis] = Math.min(min[axis], point[axis]);
          max[axis] = Math.max(max[axis], point[axis]);
        }
      return { min, max };
    };
    const center = (bounds) =>
      bounds.min.map((value, axis) => (value + bounds.max[axis]) / 2);
    const scaleFromMatrix = (elements) => [
      Math.hypot(elements[0], elements[1], elements[2]),
      Math.hypot(elements[4], elements[5], elements[6]),
      Math.hypot(elements[8], elements[9], elements[10]),
    ];

    window.__orbReadWorld = () => {
      let playerMesh;
      const groups = new Map();
      for (const scene of observed)
        scene.traverse((object) => {
          if (object.geometry?.type === "CapsuleGeometry") playerMesh = object;
          if (!object.isMesh || !object.parent || !object.geometry) return;
          const bounds = (() => {
            const box = object.geometry.boundingBox;
            if (
              box &&
              [
                box.min.x,
                box.min.y,
                box.min.z,
                box.max.x,
                box.max.y,
                box.max.z,
              ].every(Number.isFinite)
            )
              return {
                min: [box.min.x, box.min.y, box.min.z],
                max: [box.max.x, box.max.y, box.max.z],
              };
            const position = object.geometry.getAttribute?.("position");
            if (!position || !position.count) return null;
            const min = [Infinity, Infinity, Infinity];
            const max = [-Infinity, -Infinity, -Infinity];
            for (let index = 0; index < position.count; index++) {
              const point = [
                position.getX(index),
                position.getY(index),
                position.getZ(index),
              ];
              for (let axis = 0; axis < 3; axis++) {
                min[axis] = Math.min(min[axis], point[axis]);
                max[axis] = Math.max(max[axis], point[axis]);
              }
            }
            return { min, max };
          })();
          if (!bounds) return;
          const parent = object.parent;
          const key = parent.uuid;
          if (!groups.has(key)) {
            const matrix = parent.matrixWorld.elements;
            groups.set(key, {
              uuid: key,
              runtimeMatrix: Array.from(parent.matrix.elements),
              worldMatrix: Array.from(matrix),
              worldBounds: worldBounds(matrix, bounds),
              localBounds: bounds,
              scale: scaleFromMatrix(parent.matrix.elements),
              childCount: parent.children.length,
            });
          }
        });
      const playerBounds = playerMesh
        ? (() => {
            const bounds = (() => {
              const box = playerMesh.geometry.boundingBox;
              if (!box) playerMesh.geometry.computeBoundingBox();
              const next = playerMesh.geometry.boundingBox;
              return next
                ? {
                    min: [next.min.x, next.min.y, next.min.z],
                    max: [next.max.x, next.max.y, next.max.z],
                  }
                : null;
            })();
            return bounds
              ? worldBounds(playerMesh.matrixWorld.elements, bounds)
              : null;
          })()
        : null;
      const playerRuntimeBounds = playerMesh?.parent
        ? (() => {
            const bounds = (() => {
              const box = playerMesh.geometry.boundingBox;
              if (!box) playerMesh.geometry.computeBoundingBox();
              const next = playerMesh.geometry.boundingBox;
              return next
                ? {
                    min: [next.min.x, next.min.y, next.min.z],
                    max: [next.max.x, next.max.y, next.max.z],
                  }
                : null;
            })();
            return bounds
              ? worldBounds(playerMesh.parent.matrix.elements, bounds)
              : null;
          })()
        : null;
      return {
        observedScenes: observed.length,
        atPerformanceMs: performance.now(),
        player: playerBounds
          ? {
              visible: Boolean(
                playerMesh.parent?.visible && playerMesh.visible,
              ),
              bounds: playerBounds,
              center: center(playerBounds),
              runtimeBounds: playerRuntimeBounds,
              runtimeCenter: playerRuntimeBounds
                ? center(playerRuntimeBounds)
                : null,
            }
          : null,
        groups: [...groups.values()],
        keyEvents: [...keyEvents],
        inputEvents: [...inputEvents],
      };
    };

    // A bounce touches its platform for exactly one gameplay step, so the
    // route reads every rendered frame from a bounded ring instead of
    // polling. Each record is captured by one requestAnimationFrame callback.
    const meshBounds = (geometry) => {
      if (!geometry.boundingBox) geometry.computeBoundingBox?.();
      const box = geometry.boundingBox;
      return box &&
        [
          box.min.x,
          box.min.y,
          box.min.z,
          box.max.x,
          box.max.y,
          box.max.z,
        ].every(Number.isFinite)
        ? {
            min: [box.min.x, box.min.y, box.min.z],
            max: [box.max.x, box.max.y, box.max.z],
          }
        : null;
    };
    window.__orbStartFrameTelemetry = (mapping, capacity = 4096) => {
      const ids = Object.entries(mapping ?? {});
      if (
        ids.length === 0 ||
        new Set(ids.map(([, uuid]) => uuid)).size !== ids.length
      )
        throw new Error("Frame telemetry needs distinct mapped platforms.");
      let playerMesh;
      const platformMeshes = new Map();
      const wanted = new Set(ids.map(([, uuid]) => uuid));
      for (const scene of observed)
        scene.traverse((object) => {
          if (object.geometry?.type === "CapsuleGeometry") playerMesh = object;
          if (
            object.isMesh &&
            object.parent &&
            wanted.has(object.parent.uuid) &&
            !platformMeshes.has(object.parent.uuid) &&
            object.geometry &&
            meshBounds(object.geometry)
          )
            platformMeshes.set(object.parent.uuid, object);
        });
      if (!playerMesh?.parent || !meshBounds(playerMesh.geometry))
        throw new Error("Frame telemetry could not bind the player.");
      for (const [id, uuid] of ids)
        if (!platformMeshes.has(uuid))
          throw new Error(`Frame telemetry could not bind ${id}.`);
      const playerParent = playerMesh.parent;
      const platformRefs = ids.map(([id, uuid]) => {
        const mesh = platformMeshes.get(uuid);
        return { id, mesh, parent: mesh.parent };
      });
      const ring = new Array(capacity);
      let ringStart = 0;
      let ringCount = 0;
      let nextFrameId = 0;
      let lastDrainedFrameId = -1;
      let issue = null;
      let running = true;
      const attached = (object, parent) => {
        if (object.parent !== parent) return false;
        let root = object;
        while (root.parent) root = root.parent;
        return Boolean(root.isScene && observed.includes(root));
      };
      const tick = (frameTimestampMs) => {
        if (!running) return;
        if (!attached(playerMesh, playerParent)) {
          issue = "player-detached";
          running = false;
          return;
        }
        const local = meshBounds(playerMesh.geometry);
        const world = worldBounds(playerParent.matrixWorld.elements, local);
        const runtime = worldBounds(playerParent.matrix.elements, local);
        const platformSamples = {};
        for (const { id, mesh, parent } of platformRefs) {
          if (!attached(mesh, parent)) {
            issue = `${id}-detached`;
            running = false;
            return;
          }
          const bounds = worldBounds(
            parent.matrixWorld.elements,
            meshBounds(mesh.geometry),
          );
          platformSamples[id] = {
            runtimeMatrix: Array.from(parent.matrix.elements),
            worldMatrix: Array.from(parent.matrixWorld.elements),
            center: center(bounds),
            size: bounds.max.map((value, axis) => value - bounds.min[axis]),
            bounds,
            top: bounds.max[1],
          };
        }
        const record = {
          frameId: nextFrameId++,
          frameTimestampMs,
          atPerformanceMs: performance.now(),
          player: {
            visible: Boolean(playerParent.visible && playerMesh.visible),
            center: center(world),
            bounds: world,
            runtimeCenter: center(runtime),
            runtimeBounds: runtime,
          },
          platforms: platformSamples,
        };
        if (ringCount < capacity) {
          ring[(ringStart + ringCount) % capacity] = record;
          ringCount++;
        } else {
          ring[ringStart] = record;
          ringStart = (ringStart + 1) % capacity;
        }
        requestAnimationFrame(tick);
      };
      window.__orbDrainFrameTelemetry = () => {
        const samples = [];
        let droppedSinceLastDrain = 0;
        if (ringCount > 0) {
          droppedSinceLastDrain = Math.max(
            0,
            ring[ringStart].frameId - (lastDrainedFrameId + 1),
          );
          for (let index = 0; index < ringCount; index++) {
            const record = ring[(ringStart + index) % capacity];
            if (record.frameId > lastDrainedFrameId) samples.push(record);
          }
          if (samples.length) lastDrainedFrameId = samples.at(-1).frameId;
        }
        return {
          samples,
          droppedSinceLastDrain,
          issue,
          drainedAtPerformanceMs: performance.now(),
        };
      };
      requestAnimationFrame(tick);
      return { capacity, platformIds: ids.map(([id]) => id) };
    };
  };
}

function dimensions(bounds) {
  return bounds.max.map((value, axis) => value - bounds.min[axis]);
}

function chooseMapping(telemetry) {
  const candidates = telemetry.groups
    .filter((candidate) => candidate.childCount >= 2)
    .map((candidate) => ({
      ...candidate,
      size: dimensions(candidate.worldBounds),
    }));
  const remaining = new Set(candidates.map((candidate) => candidate.uuid));
  const mapping = {};
  for (const entity of platforms) {
    const asset = catalogAssets.get(entity.geometry.assetId);
    const ranked = [...remaining]
      .map((uuid) => candidates.find((candidate) => candidate.uuid === uuid))
      .filter(Boolean)
      .filter((candidate) =>
        renderedDimensionsMatchSource(candidate, entity, asset),
      )
      .map((candidate) => {
        const center = candidate.worldBounds.min.map(
          (value, axis) => (value + candidate.worldBounds.max[axis]) / 2,
        );
        return {
          candidate,
          score: Math.hypot(
            center[0] - entity.position[0],
            center[2] - entity.position[2],
          ),
        };
      })
      .sort((a, b) => a.score - b.score);
    if (!ranked[0]) return null;
    mapping[entity.id] = ranked[0].candidate.uuid;
    remaining.delete(ranked[0].candidate.uuid);
  }
  return mapping;
}

const choices = [
  { x: 1, z: 0, keys: ["d"] },
  { x: -1, z: 0, keys: ["a"] },
  { x: 0, z: 1, keys: ["s"] },
  { x: 0, z: -1, keys: ["w"] },
  { x: Math.SQRT1_2, z: Math.SQRT1_2, keys: ["d", "s"] },
  { x: Math.SQRT1_2, z: -Math.SQRT1_2, keys: ["d", "w"] },
  { x: -Math.SQRT1_2, z: Math.SQRT1_2, keys: ["a", "s"] },
  { x: -Math.SQRT1_2, z: -Math.SQRT1_2, keys: ["a", "w"] },
];

function movementKeys(dx, dz) {
  const inputX = Math.cos(0.5) * dx - Math.sin(0.5) * dz;
  const inputZ = Math.sin(0.5) * dx + Math.cos(0.5) * dz;
  return choices.reduce((best, candidate) =>
    best.x * inputX + best.z * inputZ >
    candidate.x * inputX + candidate.z * inputZ
      ? best
      : candidate,
  ).keys;
}

function targetPosition(entity) {
  return [entity.position[0], entity.position[2]];
}

const report = {
  status: "running",
  scope: `Saved ${source.label}, desktop keyboard only; pre-route collectibles followed by moving bounce ${platformIds.join(" → ")}, ${source.postBounceCollectibleId}, portal win, and reset when physically reached.`,
  startedAt: new Date().toISOString(),
  finishedAt: null,
  repoHead: rootHead,
  source: sourceName,
  appSourceCommit,
  sourceCommits: {
    repoHead: rootHead,
    appSourceAssumedFromRepoHead: appSourceCommit === null,
  },
  zip: {
    path: zipPath,
    sha256: zipSha256,
    requiredSha256: requiredZipSha256,
    bytes: zipBytes.byteLength,
    projectSha256: sha256(projectBytes),
    runtimeSha256: sha256(runtimeBytes),
    runtimeCssSha256: sha256(runtimeCssBytes),
    projectId: project.id,
    projectRevision: project.revision,
    title: project.title,
  },
  runtime: {
    source: runtimeDir ? "override" : "saved",
    directory: runtimeDir ? resolve(runtimeDir) : null,
    files: Object.fromEntries(
      Object.keys(EXPORTED_RUNTIME_FILES).map((name) => [
        name,
        servedFiles[name] ? sha256(servedFiles[name]) : null,
      ]),
    ),
  },
  contract: {
    ...contract,
    expectedScore: contract.expectedScore,
  },
  platforms: platforms.map((entity) => ({
    id: entity.id,
    label: entity.label,
    position: entity.position,
    scale: entity.scale,
    geometry: entity.geometry,
    behavior: entity.behavior,
    sourceContact: {
      gameplay: "src/lib/gameplay.ts platformTop/isInsidePlatform",
      runtimePose:
        "Formation group local runtime matrix; Player local runtime center",
      playerHalfHeight: PLAYER_HALF_HEIGHT,
      catalogBounds: catalogAssets.get(entity.geometry.assetId).bounds,
    },
  })),
  inputMethod: "desktop keyboard",
  attemptedBrowserSessions: 1,
  modelCalls: 0,
  inferenceCalls: 0,
  externalRequests: [],
  serverRequests: [],
  blockedRequests: [],
  mutatingRequests: [],
  pageErrors: [],
  checks: {
    savedZipHash: true,
    projectGameContract: true,
    exactlyThreeMovingBouncePlatforms: true,
    focusedHelperRegressions: true,
  },
  runs: [],
  output,
};

await mkdir(output, { recursive: false });
const browser = await chromium.launch({
  headless: true,
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const standaloneServer = createServer((request, response) => {
  const normalized = posixPath.normalize(
    new URL(request.url ?? "/", "http://saved-route.local").pathname.slice(1),
  );
  const pathname = normalized === "." ? "index.html" : normalized;
  if (pathname.startsWith("../") || pathname === "..") {
    response.writeHead(400).end();
    return;
  }
  const bytes = servedFiles[pathname];
  report.serverRequests.push({ method: request.method, pathname });
  if (!bytes) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": contentType(pathname),
    "Cache-Control": "no-store",
  });
  if (request.method === "HEAD") response.end();
  else response.end(bytes);
});
await new Promise((resolveServer, rejectServer) => {
  standaloneServer.once("error", rejectServer);
  standaloneServer.listen(0, "127.0.0.1", resolveServer);
});
const standaloneOrigin = `http://127.0.0.1:${standaloneServer.address().port}`;
report.url = standaloneOrigin;

let context;
let page;
let mapping;
let allSamples = [];
let held = new Set();
let inputLog = [];
let firstTakeoffAt = null;
let failure;
const releaseHeld = async () => {
  if (!page) return;
  for (const key of held) await page.keyboard.up(key).catch(() => {});
  held.clear();
};

try {
  context = await browser.newContext({
    viewport: desktopViewport,
    reducedMotion: "reduce",
    recordVideo: { dir: output, size: desktopViewport },
  });
  await context.route("**/*", async (route) => {
    const target = new URL(route.request().url());
    if (target.origin === standaloneOrigin || target.protocol === "data:")
      return route.fallback();
    report.externalRequests.push(target.href);
    report.blockedRequests.push({
      url: target.href,
      method: route.request().method(),
    });
    return route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  await page.addInitScript(makeTelemetryInitScript());
  await page.goto(standaloneOrigin);
  // Today's runtime opens on its start card and Enter on the focused Play
  // starts the round; the pinned saved runtime predates the card and starts
  // on load.
  report.checks.standaloneStart = await startStandalonePlay(page, {
    input: "enter",
    card: runtimeHasPlayStartCard(servedFiles["runtime.js"])
      ? "required"
      : "absent",
    timeout: 30000,
  });
  report.checks.standaloneReady = true;

  const read = () => page.evaluate(() => window.__orbReadWorld?.());
  const score = async () => {
    // The score pill carries the raw score (a goal shows "◆ 2 / 5 Crystals");
    // runtimes without it print "Score: N".
    const body = await page.evaluate(() => {
      const pill = document.querySelector(".score[data-game-score]");
      return pill
        ? `Score: ${pill.getAttribute("data-game-score")}`
        : document.body.innerText;
    });
    const match = body.match(/Score:\s*(\d+)/);
    return match ? Number(match[1]) : null;
  };
  let lastDrainAt = null;
  // Every rendered frame since the previous drain, oldest first.
  const sampleFrames = async (phase) => {
    const drain = await page.evaluate(() => window.__orbDrainFrameTelemetry());
    if (drain.issue) throw Error(`Frame telemetry stopped: ${drain.issue}.`);
    if (drain.droppedSinceLastDrain > 0)
      throw Error(
        `Frame telemetry overflowed by ${drain.droppedSinceLastDrain} frames.`,
      );
    const currentScore = await score();
    const frames = withGameTime(drain.samples, allSamples.at(-1)).map(
      (frame) => ({
        ...frame,
        phase,
        score: currentScore,
      }),
    );
    report.frameTelemetry.drains += 1;
    report.frameTelemetry.frames += frames.length;
    lastDrainAt = drain.drainedAtPerformanceMs;
    allSamples.push(...frames);
    return frames;
  };
  // The latest rendered frame, waiting for one when none is new.
  const sample = async (phase) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      const frames = await sampleFrames(phase);
      if (frames.length) return frames.at(-1);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    throw Error(`${phase}: no new rendered frame.`);
  };
  await expect
    .poll(
      async () => {
        const raw = await read();
        mapping = raw ? chooseMapping(raw) : null;
        return mapping ? 3 : 0;
      },
      { timeout: 30000 },
    )
    .toBe(3);
  report.checks.telemetryReady = true;
  report.mapping = mapping;
  report.frameTelemetry = {
    method:
      "one record per requestAnimationFrame callback, drained in order from a bounded ring; an overflow or a detached object fails the run",
    ...(await page.evaluate(
      (mapped) => window.__orbStartFrameTelemetry(mapped),
      mapping,
    )),
    drains: 0,
    frames: 0,
  };
  await page.mouse.click(1100, 850);

  const setKeys = async (keys, phase) => {
    const next = new Set(keys);
    for (const key of held)
      if (!next.has(key)) {
        await page.keyboard.up(key);
        held.delete(key);
      }
    for (const key of next)
      if (!held.has(key)) {
        await page.keyboard.down(key);
        held.add(key);
      }
    inputLog.push({
      atPerformanceMs: await page.evaluate(() => performance.now()),
      phase,
      keys: [...held],
    });
  };
  const release = (phase) => setKeys([], phase);
  const positionForPlatform = (current, id) =>
    current.platforms[id]?.center
      ? [current.platforms[id].center[0], current.platforms[id].center[2]]
      : null;
  const horizontalDistance = (current, x, z) => {
    const center = runtimePlayerCenter(current);
    return center ? Math.hypot(center[0] - x, center[2] - z) : Infinity;
  };

  async function moveOnGroundTo(x, z, phase, maxSteps = 180) {
    let last;
    for (let step = 0; step < maxSteps; step++) {
      last = await sample(phase);
      if (horizontalDistance(last, x, z) <= 0.24) {
        await release(`${phase}-arrived`);
        await page.waitForTimeout(65);
        return await sample(`${phase}-ready`);
      }
      const center = runtimePlayerCenter(last);
      await setKeys(movementKeys(x - center[0], z - center[2]), phase);
      await page.waitForTimeout(50);
    }
    throw Error(`${phase}: bounded ground approach did not reach target.`);
  }

  async function collectGroundCrystal(entity, shouldJump = false) {
    const [x, z] = targetPosition(entity);
    const before = await moveOnGroundTo(x, z, `ground-${entity.id}`);
    if (!shouldJump) {
      for (let index = 0; index < 8; index++) {
        await page.waitForTimeout(45);
        await sample(`collect-${entity.id}`);
      }
      return before;
    }
    const direction = movementKeys(
      x - runtimePlayerCenter(before)[0],
      z - runtimePlayerCenter(before)[2],
    );
    const jumpAt = await page.evaluate(() => performance.now());
    await setKeys([" ", ...direction], `jump-${entity.id}`);
    await page.waitForTimeout(80);
    await setKeys(direction, `jump-release-${entity.id}`);
    for (let index = 0; index < 34; index++) {
      await page.waitForTimeout(45);
      const current = await sample(`jump-${entity.id}`);
      if ((current.score ?? 0) >= 40) break;
    }
    return { before, jumpAt };
  }

  const crystals = project.entities.filter(
    (entity) => entity.behavior?.type === "collect",
  );
  for (const id of source.preRouteCollectibleIds) {
    const entity = crystals.find((candidate) => candidate.id === id);
    assert(entity, `Missing pre-route collectible ${id}.`);
    await collectGroundCrystal(
      entity,
      source.preRouteJumpCollectibleIds.has(id),
    );
  }
  report.checks.groundCollectionApproach = true;

  const routeRun = {
    label: `desktop-keyboard-${platformIds.join("-")}-${source.postBounceCollectibleId}-portal`,
    viewport: desktopViewport,
    inputMethod: "desktop keyboard",
    platformIds,
    mappingUuid: mapping,
    status: "running",
    stages: [],
    samples: allSamples,
    inputLog,
    groundContactSampling: {
      method: "rendered Player local runtime center sampled during route",
      threshold: 0.5,
      limitation:
        "No sampled telemetry can prove absence of ground contact between rendered frames.",
    },
    sourceContactModel: platforms.map((entity) => ({
      id: entity.id,
      gameplay: "src/lib/gameplay.ts platformTop/isInsidePlatform",
      runtimePose:
        "Formation local runtime matrix; Player local runtime center",
      assetId: entity.geometry.assetId,
      catalogBounds: catalogAssets.get(entity.geometry.assetId).bounds,
      entityPosition: entity.position,
      entityScale: entity.scale,
      playerHalfHeight: PLAYER_HALF_HEIGHT,
    })),
  };
  report.runs.push(routeRun);

  const recordStage = (stage, current) => {
    stage.samples.push(current);
    if (firstTakeoffAt !== null && runtimePlayerCenter(current)?.[1] <= 0.5)
      routeRun.groundContactSamples = [
        ...(routeRun.groundContactSamples ?? []),
        current,
      ];
  };
  const stageContact = (stage, entity) => {
    const asset = catalogAssets.get(entity.geometry.assetId);
    return bounceStageTransition(stage.samples, entity, asset, {
      startAt: stage.startAt,
    });
  };
  // Mean rendered platform velocity per gameplay second over the last ~0.2 s,
  // or null when the window is too short or contains a looping path's jump
  // back to its start.
  const platformVelocity = (id) => {
    const latest = allSamples.at(-1);
    const end = latest?.platforms?.[id]?.center;
    if (!end) return null;
    for (let index = allSamples.length - 2; index >= 0; index--) {
      const earlier = allSamples[index];
      const seconds = (latest.gameMs - earlier.gameMs) / 1000;
      if (seconds < 0.2) continue;
      const start = earlier.platforms?.[id]?.center;
      if (!start) return null;
      const velocity = end.map(
        (value, axis) => (value - start[axis]) / seconds,
      );
      return Math.hypot(velocity[0], velocity[2]) <= HANDOFF_MAX_PLATFORM_SPEED
        ? velocity
        : null;
    }
    return null;
  };
  // The player's vertical velocity at the latest frame, assuming gravity.
  const playerVerticalVelocity = () => {
    const latest = allSamples.at(-1);
    const latestY = runtimePlayerCenter(latest)?.[1];
    for (let index = allSamples.length - 2; index >= 0; index--) {
      const earlier = allSamples[index];
      const seconds = (latest.gameMs - earlier.gameMs) / 1000;
      if (seconds < PLAYER_VELOCITY_WINDOW_SECONDS) continue;
      const earlierY = runtimePlayerCenter(earlier)?.[1];
      if (!Number.isFinite(earlierY) || !Number.isFinite(latestY)) return null;
      return (latestY - earlierY) / seconds - (GRAVITY * seconds) / 2;
    }
    return null;
  };
  // A saved looping two-point path in rendered-center coordinates.
  const renderedLoopPath = (sample, id) => {
    const path = loopPaths.get(id);
    const platform = sample?.platforms?.[id];
    if (!path || !platform?.center || platform.runtimeMatrix?.length !== 16)
      return null;
    const offset = platform.center.map(
      (value, axis) => value - platform.runtimeMatrix[12 + axis],
    );
    return {
      start: path.points[0].map((value, axis) => value + offset[axis]),
      end: path.points[1].map((value, axis) => value + offset[axis]),
    };
  };
  const loopModes = new Map();
  const loopMode = (id) => {
    if (loopModes.has(id)) return loopModes.get(id);
    const fractions = [];
    for (const sample of allSamples) {
      const path = renderedLoopPath(sample, id);
      if (!path) continue;
      const axis = path.end.map((value, index) => value - path.start[index]);
      const lengthSquared = axis.reduce((sum, value) => sum + value * value, 0);
      fractions.push(
        axis.reduce(
          (sum, value, index) =>
            sum +
            value * (sample.platforms[id].center[index] - path.start[index]),
          0,
        ) / lengthSquared,
      );
    }
    const mode = observedLoopMode(fractions);
    if (mode) loopModes.set(id, mode);
    return mode;
  };
  // Where a moving platform's rendered center will be `seconds` from now.
  const predictPlatformCenter = (sample, id, seconds) => {
    const center = sample?.platforms?.[id]?.center;
    if (!center) return null;
    const velocity = platformVelocity(id);
    if (!velocity || !(seconds > 0)) return [...center];
    const path = renderedLoopPath(sample, id);
    return path
      ? predictTwoPointLoopCenter({
          ...path,
          center,
          velocity,
          mode: loopMode(id),
          seconds,
        })
      : center.map((value, axis) => value + velocity[axis] * seconds);
  };

  // Steer onto where `entity` will be when the player next falls through its
  // top. With `toward`, stand near the edge that faces that point instead of
  // only staying inside the footprint. Movement keys are released just before
  // touchdown: the runtime adds a cosmetic walking bob (up to 0.045 m) to the
  // rendered avatar while a movement key is held, which would hide the exact
  // contact height on the contact frame.
  const steerOnto = async (current, entity, phase, toward = null) => {
    const player = runtimePlayerCenter(current);
    const now = sourcePlatformContact(
      entity,
      current.platforms[entity.id],
      catalogAssets.get(entity.geometry.assetId),
    );
    if (
      !player ||
      !now ||
      ![now.halfX, now.halfZ, now.contactY].every(Number.isFinite)
    ) {
      await setKeys([], `${phase}-source-contact-unavailable`);
      return;
    }
    const landingIn = secondsUntilDescendingTo(
      player[1],
      playerVerticalVelocity(),
      now.contactY,
    );
    const center =
      predictPlatformCenter(
        current,
        entity.id,
        (landingIn ?? 0) + HANDOFF_INPUT_LATENCY_SECONDS,
      ) ?? now.center;
    if (
      landingIn !== null &&
      landingIn < LANDING_QUIET_SECONDS &&
      Math.abs(player[0] - center[0]) <= now.halfX - LANDING_QUIET_MARGIN &&
      Math.abs(player[2] - center[2]) <= now.halfZ - LANDING_QUIET_MARGIN
    ) {
      await setKeys([], `${phase}-quiet-landing`);
      return;
    }
    let target = center;
    let needsSteering;
    if (toward) {
      const edge = (axis, half) => {
        const limit = Math.max(0, half - HOLD_EDGE_INSET);
        const offset = toward[axis] - center[axis];
        return center[axis] + Math.max(-limit, Math.min(limit, offset));
      };
      target = [edge(0, now.halfX), center[1], edge(2, now.halfZ)];
      needsSteering =
        Math.hypot(target[0] - player[0], target[2] - player[2]) >
        HOLD_POSITION_TOLERANCE;
    } else
      needsSteering = platformFootprintSteeringNeeded({
        playerCenter: player,
        target,
        halfX: now.halfX,
        halfZ: now.halfZ,
        margin: PLATFORM_TRACKING_MARGIN,
      });
    await setKeys(
      needsSteering
        ? movementKeys(target[0] - player[0], target[2] - player[2])
        : [],
      phase,
    );
  };

  const firstPlatform = platforms[0];
  let beforeJump = await sample(`before-${firstPlatform.id}-jump`);
  let firstTarget = positionForPlatform(beforeJump, firstPlatform.id);
  if (!firstTarget)
    throw Error(
      `${firstPlatform.id}: rendered moving platform position unavailable.`,
    );
  // Move under the current platform pose, then start one real keyboard jump.
  if (horizontalDistance(beforeJump, firstTarget[0], firstTarget[1]) > 0.24)
    beforeJump = await moveOnGroundTo(
      firstTarget[0],
      firstTarget[1],
      `approach-${firstPlatform.id}`,
    );
  await release("pre-route-jump-release");
  const platform1Stage = {
    id: firstPlatform.id,
    label: firstPlatform.label,
    samples: [beforeJump],
    startAt: null,
    transition: null,
    jumpInputReleasedAt: null,
  };
  routeRun.stages.push(platform1Stage);
  await setKeys([" "], `jump-${firstPlatform.id}`);
  await page.waitForTimeout(80);
  await release(`jump-${firstPlatform.id}-release`);
  platform1Stage.jumpInputReleasedAt = await page.evaluate(() =>
    performance.now(),
  );
  firstTakeoffAt = platform1Stage.jumpInputReleasedAt;
  platform1Stage.startAt = platform1Stage.jumpInputReleasedAt;
  routeRun.firstTakeoffAt = firstTakeoffAt;

  const runFirstStage = async () => {
    const startGameMs = platform1Stage.samples.at(-1).gameMs;
    for (let index = 0; index < FIRST_BOUNCE_MAX_POLLS; index++) {
      await page.waitForTimeout(38);
      for (const frame of await sampleFrames(`jump-to-${firstPlatform.id}`))
        recordStage(platform1Stage, frame);
      const current = platform1Stage.samples.at(-1);
      const transition = stageContact(platform1Stage, firstPlatform);
      await steerOnto(current, firstPlatform, `steer-${firstPlatform.id}`);
      if (transition) {
        platform1Stage.transition = transition;
        platform1Stage.contactSample =
          platform1Stage.samples[transition.contactIndex];
        platform1Stage.ascentSamples = platform1Stage.samples.slice(
          transition.minimumIndex,
          transition.ascentIndex + 1,
        );
        return;
      }
      if (current.gameMs - startGameMs > FIRST_BOUNCE_LIMIT_GAME_MS) break;
    }
    throw Error(
      `${firstPlatform.id}: no descending contact followed by bounce ascent.`,
    );
  };
  await runFirstStage();

  // Keep bouncing on the previous platform until a launch from it can reach
  // the moving target, then steer to the target. Leaving greedily from any
  // bounce sends the player toward a platform that is out of reach.
  const runAutoStage = async (entity, previousStage, previousEntity) => {
    const stage = {
      id: entity.id,
      label: entity.label,
      samples: [previousStage.samples.at(-1)],
      startAt: previousStage.samples.at(-1).atPerformanceMs,
      transition: null,
      jumpInputReleasedAt: firstTakeoffAt,
      holdPlatformId: previousEntity.id,
      launchesFromHoldPlatform: 0,
      handoff: null,
    };
    routeRun.stages.push(stage);
    const asset = catalogAssets.get(entity.geometry.assetId);
    const previousAsset = catalogAssets.get(previousEntity.geometry.assetId);
    // The previous stage ended on a bounce from the hold platform.
    let launch = previousStage.contactSample
      ? {
          frame: previousStage.contactSample,
          contactY: previousStage.transition.contact.source.contactY,
        }
      : null;
    for (let index = 0; index < HANDOFF_WAIT_SAMPLES; index++) {
      await page.waitForTimeout(38);
      for (const frame of await sampleFrames(`bounce-to-${entity.id}`)) {
        const earlier = stage.samples.at(-2);
        const before = stage.samples.at(-1);
        recordStage(stage, frame);
        const evidence = sourceLandingEvidence(
          before,
          frame,
          previousEntity,
          previousAsset,
          earlier,
        );
        if (evidence.accepted) {
          launch = { frame, contactY: evidence.source.contactY };
          stage.launchesFromHoldPlatform += 1;
        }
      }
      const current = stage.samples.at(-1);
      const transition = stageContact(stage, entity);
      if (transition) {
        stage.transition = transition;
        stage.contactSample = stage.samples[transition.contactIndex];
        stage.ascentSamples = stage.samples.slice(
          transition.minimumIndex,
          transition.ascentIndex + 1,
        );
        return stage;
      }
      if (!stage.handoff && launch) {
        const player = runtimePlayerCenter(current);
        const target = sourcePlatformContact(
          entity,
          current.platforms[entity.id],
          asset,
        );
        const decision = bounceHandoffReady({
          playerCenter: player,
          launchContactY: launch.contactY,
          targetContactY: target?.contactY,
          // Gameplay time since the launch, plus what the next frame can
          // still simulate of the wait since the latest one.
          secondsSinceLaunch:
            (current.gameMs -
              launch.frame.gameMs +
              Math.min(
                Math.max(lastDrainAt - current.atPerformanceMs, 0),
                RUNTIME_MAX_FRAME_MS,
              )) /
              1000 +
            HANDOFF_INPUT_LATENCY_SECONDS,
          predictTargetCenter: (seconds) =>
            predictPlatformCenter(current, entity.id, seconds),
          halfX: target?.halfX,
          halfZ: target?.halfZ,
        });
        if (decision.ready)
          stage.handoff = {
            ...decision,
            launchFrameId: launch.frame.frameId,
            decidedAtFrameId: current.frameId,
            decidedAtPerformanceMs: current.atPerformanceMs,
            decidedAtGameMs: current.gameMs,
            launchesFromHoldPlatform: stage.launchesFromHoldPlatform,
          };
      }
      if (stage.handoff) {
        await steerOnto(current, entity, `steer-${entity.id}`);
        if (
          current.gameMs - stage.handoff.decidedAtGameMs >
          HANDOFF_FLIGHT_LIMIT_GAME_MS
        )
          break;
      } else
        await steerOnto(
          current,
          previousEntity,
          `hold-${previousEntity.id}`,
          current.platforms[entity.id]?.center ?? null,
        );
    }
    throw Error(
      `${entity.id}: no descending contact followed by bounce ascent` +
        (stage.handoff
          ? ` after leaving ${previousEntity.id}.`
          : `; no reachable handoff from ${previousEntity.id}.`),
    );
  };
  const platform2Stage = await runAutoStage(
    platforms[1],
    platform1Stage,
    platforms[0],
  );
  const platform3Stage = await runAutoStage(
    platforms[2],
    platform2Stage,
    platforms[1],
  );

  const postBounceCollectible = crystals.find(
    (entity) => entity.id === source.postBounceCollectibleId,
  );
  assert(
    postBounceCollectible,
    `Missing post-route collectible ${source.postBounceCollectibleId}.`,
  );
  const portal = project.entities.find(
    (entity) => entity.behavior?.type === "portal",
  );
  const postBounce = {
    phase: `post-${platformIds.at(-1)}-${source.postBounceCollectibleId}-portal`,
    samples: [],
    scoreAtStart: allSamples.at(-1)?.score ?? null,
    collectible: {
      id: source.postBounceCollectibleId,
      reached: false,
      scoreAtContact: null,
    },
    portal: { reached: false, won: false },
  };
  routeRun.postBounce = postBounce;
  for (let index = 0; index < 110; index++) {
    const current = await sample(postBounce.phase);
    postBounce.samples.push(current);
    const player = runtimePlayerCenter(current);
    const target = postBounce.collectible.reached
      ? portal?.position
      : postBounceCollectible.position;
    if (target && player)
      await setKeys(
        movementKeys(target[0] - player[0], target[2] - player[2]),
        postBounce.collectible.reached
          ? "steer-portal"
          : `steer-${postBounce.collectible.id}`,
      );
    if (
      !postBounce.collectible.reached &&
      current.score >= contract.expectedScore
    ) {
      postBounce.collectible.reached = true;
      postBounce.collectible.scoreAtContact = current.score;
      postBounce.collectible.sample = current;
    }
    const bodyText = await page.locator("body").innerText();
    if (/Play again|Final score:/i.test(bodyText)) {
      postBounce.portal.reached = true;
      postBounce.portal.won = current.score >= contract.expectedScore;
      postBounce.portal.sample = current;
      break;
    }
    await page.waitForTimeout(38);
  }
  await release("route-end-release");
  const finalBounceAscentAt =
    routeRun.stages.at(-1)?.transition?.ascentAtPerformanceMs;
  routeRun.groundContactSamples = groundSamplesAfter(
    allSamples,
    firstTakeoffAt,
  );
  routeRun.postRouteGroundContactSamples = Number.isFinite(finalBounceAscentAt)
    ? routeRun.groundContactSamples.filter(
        (sample) => sample.atPerformanceMs > finalBounceAscentAt,
      )
    : [];
  routeRun.noGroundInterval = {
    fromTakeoffAt: firstTakeoffAt,
    throughFinalBounceAscentAt: finalBounceAscentAt ?? null,
    meaning:
      "No sampled ground reset is required from the first jump release through the third bounce ascent; later ground travel to the portal is recorded separately.",
  };
  routeRun.postReleaseJumpEvents = jumpDownEventsAfter(
    (await read()).keyEvents,
    firstTakeoffAt,
  );
  routeRun.routeAnalysis = sequentialRouteAnalysis(
    routeRun.stages,
    allSamples,
    {
      firstTakeoffAt,
      groundObservationEndAt: finalBounceAscentAt ?? Infinity,
      expectedStageIds: platformIds,
      jumpEvents: (await read()).keyEvents,
    },
  );
  routeRun.noGroundContactObserved =
    routeRun.routeAnalysis.noGroundResetObserved;
  routeRun.finalScore = allSamples.at(-1)?.score ?? null;
  routeRun.status =
    routeRun.routeAnalysis.passed &&
    routeRun.postReleaseJumpEvents.length === 0 &&
    postBounce.collectible.reached &&
    postBounce.portal.won
      ? "passed"
      : "failed";
  if (routeRun.status === "passed") {
    await expect(
      page.getByText("Adventure complete", { exact: true }),
    ).toBeVisible({
      timeout: 5000,
    });
    await page.getByRole("button", { name: "Play again", exact: true }).click();
    await expect.poll(score, { timeout: 5000 }).toBe(0);
    const winVisible = await page
      .getByText("Adventure complete", { exact: true })
      .isVisible()
      .catch(() => false);
    routeRun.reset = { score: await score(), winStatusVisible: winVisible };
    routeRun.status =
      routeRun.reset.score === 0 && !winVisible ? "passed" : "failed";
  }
  if (routeRun.status !== "passed")
    routeRun.failure = `The bounded desktop route did not prove all three bounce transitions, ${source.postBounceCollectibleId} collection (score ${contract.expectedScore}), portal victory, and reset. The no-ground assertion covers only the interval from the first jump release through the third bounce ascent; later ground travel is recorded separately.`;
  await page.screenshot({ path: join(output, "desktop-route-final.png") });
  if (routeRun.status !== "passed")
    await page.screenshot({ path: join(output, "desktop-route-failure.png") });
} catch (error) {
  failure = String(error).slice(0, 3000);
  report.failure = failure;
  if (page)
    await page
      .screenshot({ path: join(output, "desktop-route-failure.png") })
      .catch(() => {});
} finally {
  await releaseHeld().catch(() => {});
  report.finishedAt = new Date().toISOString();
  report.failure = report.failure ?? null;
  if (failure && report.runs[0]?.status === "running") {
    report.runs[0].status = "failed";
    report.runs[0].failure = failure;
  }
  report.finalTelemetrySampleCount = allSamples.length;
  report.status =
    !failure &&
    report.runs.length === 1 &&
    report.runs[0].status === "passed" &&
    report.externalRequests.length === 0 &&
    report.mutatingRequests.length === 0 &&
    report.blockedRequests.length === 0 &&
    report.pageErrors.length === 0
      ? "passed"
      : "failed";
  if (context) await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await new Promise((resolveServer) => standaloneServer.close(resolveServer));
  await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
}

console.log(JSON.stringify(report, null, 2));
if (report.status !== "passed") process.exitCode = 1;
