#!/usr/bin/env node
/**
 * Local browser fixture for the fresh-world gameplay driver.
 *
 * This uses the real Orbsie editor, renderer components, physics loop, input
 * handlers, and observation bridge. Only the generation transport is the
 * shared deterministic fixture (scripts/fixture-generation.mjs, streaming this
 * script's course and its two scripted edits); no provider, model,
 * credential, or external network request is used. The report is
 * intentionally separate from provider E2E.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import {
  observeFlagshipMovementDuringGeneration,
  runFreshFlagshipGameplay,
} from "./provider-browser-e2e.mjs";
import {
  FRESH_GAMEPLAY_LIMITS,
  enterFreshGameplayLayoutMode,
  waitForFreshGameplayObservation,
} from "./lib/fresh-flagship-gameplay.mjs";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const appUrl = process.env.TEST_URL ?? "http://localhost:3040";
const appOrigin = new URL(appUrl).origin;
const evidenceDir = resolve(
  process.env.ORBSIE_FRESH_GAMEPLAY_FIXTURE_EVIDENCE ??
    "docs/evidence/fresh-flagship-gameplay-fixture",
);
const requestedRenderer = process.env.ORBSIE_FRESH_GAMEPLAY_RENDERER ?? "all";
const layoutOnly = process.env.ORBSIE_FRESH_GAMEPLAY_LAYOUT_ONLY === "1";
const coarsePointerFixture =
  process.env.ORBSIE_FRESH_GAMEPLAY_COARSE_POINTER === "1";
const focusOnly = process.env.ORBSIE_FRESH_GAMEPLAY_FOCUS_ONLY === "1";
assert(
  requestedRenderer === "all" ||
    requestedRenderer === "webgl" ||
    requestedRenderer === "software",
  "ORBSIE_FRESH_GAMEPLAY_RENDERER must be all, webgl, or software.",
);
if (layoutOnly)
  assert.equal(
    requestedRenderer,
    "software",
    "Layout-only fixture validation requires the forced software renderer.",
  );
if (focusOnly)
  assert(
    requestedRenderer === "webgl" || requestedRenderer === "software",
    "Focus-only fixture validation requires webgl or software renderer.",
  );
assert(
  !(layoutOnly && focusOnly),
  "Layout-only and focus-only fixture modes cannot be combined.",
);

// The course this verifier plays: three moving platforms (the last one a
// bounce pad riding a looping path), five crystals, a portal win rule and a
// "Friendly mushroom" tree. The shared fixture transport
// (scripts/fixture-generation.mjs) streams it object by object like a real
// build, then streams the two scripted edits: the selected tree becomes a
// pink mushroom, and two more crystals raise the goal to seven.
const entities = [
  {
    id: "fixture-platform-a",
    label: "First moving platform",
    position: [0, 0.2, 3],
    color: "#eedda5",
    scale: [1.6, 0.6, 1.6],
    geometry: { kind: "platform", detail: "refined" },
    behavior: { type: "move", speed: 0.8, amplitude: 0.22, axis: "y" },
    stage: "ready",
  },
  {
    id: "fixture-platform-b",
    label: "Second moving platform",
    position: [0, 0.8, 0.3],
    color: "#efc79c",
    scale: [1.6, 0.7, 1.6],
    geometry: { kind: "platform", detail: "refined" },
    behavior: { type: "move", speed: 0.7, amplitude: 0.35, axis: "x" },
    stage: "ready",
  },
  {
    id: "fixture-platform-c",
    label: "Bouncy moving platform",
    position: [0, 1.4, -1.8],
    color: "#ddc4e9",
    scale: [1.7, 0.7, 1.7],
    geometry: { kind: "platform", detail: "refined" },
    behavior: { type: "bounce" },
    stage: "ready",
  },
  ...[
    [-1.5, 0.8, 4],
    [1.4, 0.8, 2.6],
    [-1.2, 0.8, 1.2],
    [1.4, 0.8, -0.5],
    [-1.2, 0.8, -2.8],
  ].map((position, index) => ({
    id: `fixture-crystal-${index + 1}`,
    label: `Crystal ${index + 1}`,
    position,
    color: "#a1f0d7",
    scale: [0.6, 0.6, 0.6],
    geometry: { kind: "crystal", detail: "refined" },
    behavior: { type: "collect" },
    stage: "ready",
  })),
  {
    id: "fixture-portal",
    label: "Sunlight portal",
    position: [0, 0, -5.2],
    color: "#eddbb7",
    scale: [1.4, 1.4, 1.1],
    geometry: { kind: "arch", detail: "refined" },
    behavior: { type: "portal" },
    stage: "ready",
  },
  {
    id: "fixture-mushroom",
    label: "Friendly mushroom",
    position: [-4, 0.7, 0],
    color: "#a1f0d7",
    scale: [0.9, 1.2, 0.9],
    geometry: { kind: "tree", detail: "refined" },
    stage: "ready",
  },
];

const platforms = entities.slice(0, 3);
const collectibles = entities.slice(3, 8);
const portal = entities[8];
const collectibleRules = collectibles.map((entity, index) => ({
  id: `collect-${index + 1}`,
  trigger: { type: "collect", entityId: entity.id },
  conditions: [],
  actions: [{ type: "add_score", amount: 1 }],
}));
const game = {
  variables: [],
  rules: [
    {
      id: "move-bounce-platform",
      trigger: { type: "start" },
      conditions: [],
      actions: [
        {
          type: "move_path",
          entityId: platforms[2].id,
          points: [
            [...platforms[2].position],
            [0.8, platforms[2].position[1], platforms[2].position[2]],
          ],
          duration: 2,
          loop: true,
        },
      ],
    },
    ...collectibleRules,
    {
      id: "portal-win",
      trigger: { type: "collision", entityId: portal.id },
      conditions: [{ operand: { type: "score" }, comparison: "gte", value: 5 }],
      actions: [{ type: "win" }],
    },
  ],
};

const addedCollectibles = [
  {
    id: "fixture-crystal-6",
    label: "Crystal 6",
    position: [0.8, 0.8, -3.4],
    color: "#a1f0d7",
    scale: [0.6, 0.6, 0.6],
    geometry: { kind: "crystal", detail: "refined" },
    behavior: { type: "collect" },
    stage: "ready",
  },
  {
    id: "fixture-crystal-7",
    label: "Crystal 7",
    position: [-0.2, 0.8, -4.3],
    color: "#a1f0d7",
    scale: [0.6, 0.6, 0.6],
    geometry: { kind: "crystal", detail: "refined" },
    behavior: { type: "collect" },
    stage: "ready",
  },
];

const goal7Game = {
  ...game,
  rules: [
    ...game.rules.slice(0, -1),
    ...addedCollectibles.map((entity, index) => ({
      id: `collect-${index + 6}`,
      trigger: { type: "collect", entityId: entity.id },
      conditions: [],
      actions: [{ type: "add_score", amount: 1 }],
    })),
    {
      ...game.rules.at(-1),
      conditions: [{ operand: { type: "score" }, comparison: "gte", value: 7 }],
    },
  ],
};

function reserveEntity(entity) {
  const { geometry: _geometry, stage: _stage, ...rest } = entity;
  return { type: "reserve_entity", entity: { ...rest, stage: "seed" } };
}

const fixtureCommands = [
  ...entities.flatMap((entity) => [
    reserveEntity(entity),
    { type: "set_geometry", id: entity.id, geometry: entity.geometry },
  ]),
  { type: "set_game", game },
  {
    type: "commit_revision",
    message:
      "Local fresh gameplay fixture ready: collect five crystals, use three moving platforms, reach the portal, then restart.",
  },
];
const mushroomEditCommands = [
  {
    type: "set_geometry",
    id: "fixture-mushroom",
    geometry: { kind: "mushroom", detail: "refined" },
  },
  { type: "set_material", id: "fixture-mushroom", color: "#ff44aa" },
  { type: "commit_revision", message: "Fixture mushroom revision committed." },
];
const goal7Commands = [
  ...addedCollectibles.flatMap((entity) => [
    reserveEntity(entity),
    { type: "set_geometry", id: entity.id, geometry: entity.geometry },
  ]),
  { type: "set_game", game: goal7Game },
  {
    type: "commit_revision",
    message: "Fixture seven-crystal revision committed.",
  },
];

const CREATE_PROMPT = "Create the local fresh gameplay fixture.";
const CREATED_MESSAGE = fixtureCommands.at(-1).message;
const MUSHROOM_PROMPT = "Make this a giant pink mushroom.";
const MUSHROOM_MESSAGE = mushroomEditCommands.at(-1).message;
const GOAL7_PROMPT =
  "Make the middle platform slower and add two more crystals.";
const GOAL7_MESSAGE = goal7Commands.at(-1).message;
const MUSHROOM_TARGET = { id: "fixture-mushroom", label: "Friendly mushroom" };
const PLATFORM_IDS = platforms.map((platform) => platform.id);
const SAVED_PROJECT_TIMEOUT_MS = 60000;
const SAVED_PROJECT_STABLE_READS = 4;

const readyCollectibles = (project) =>
  project.entities.filter(
    (entity) => entity.stage === "ready" && entity.behavior?.type === "collect",
  );
function freshStory(project) {
  return {
    platforms: PLATFORM_IDS.map((id) =>
      project.entities.find((entity) => entity.id === id),
    ),
    collectibles: readyCollectibles(project),
    portal: project.entities.find(
      (entity) => entity.behavior?.type === "portal",
    ),
  };
}
// The reply to the latest prompt. A build whose commit carries a
// verification suite gets a second assistant message once it is verified.
function answeredPrompt(project, prompt, reply) {
  const messages = project.messages ?? [];
  const promptIndex = messages.findLastIndex(
    (message) => message.role === "user",
  );
  return (
    promptIndex >= 0 &&
    messages[promptIndex].text === prompt &&
    messages
      .slice(promptIndex + 1)
      .some(
        (message) =>
          message.role === "assistant" && message.text.includes(reply),
      )
  );
}
// The committed project the editor saved, read from its local draft once it
// has stopped changing: a verified build saves again after its reply.
async function savedProject(page, predicate, label) {
  const deadline = Date.now() + SAVED_PROJECT_TIMEOUT_MS;
  let stableReads = 0;
  let previous = null;
  while (Date.now() < deadline) {
    const current = (await storageSnapshot(page, "__no-provider-key__"))
      .project;
    const matches = Boolean(current && predicate(current));
    stableReads =
      matches &&
      previous &&
      previous.id === current.id &&
      previous.revision === current.revision &&
      previous.messages?.length === current.messages?.length
        ? stableReads + 1
        : matches
          ? 1
          : 0;
    if (stableReads >= SAVED_PROJECT_STABLE_READS) return current;
    previous = current;
    await page.waitForTimeout(500);
  }
  throw new Error(`Timed out waiting for the saved ${label}.`);
}

function installSoftwareFallback(context) {
  return context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
      if (
        kind === "webgl2" ||
        kind === "webgl" ||
        kind === "experimental-webgl"
      )
        return null;
      return getContext.call(this, kind, attributes);
    };
  });
}

function summarizeGameplayRun(run) {
  if (!run || typeof run !== "object") return null;
  const inputTrace = Array.isArray(run.inputTrace) ? run.inputTrace : [];
  const keysUsed = [
    ...new Set(inputTrace.flatMap((entry) => entry.keys ?? [])),
  ].sort();
  return {
    projectId: run.projectId ?? null,
    revision: run.revision ?? null,
    renderer: run.renderer ?? null,
    expectedCollectibleIds: run.expectedCollectibleIds ?? [],
    collectedIds: run.collectedIds ?? [],
    score: run.score ?? null,
    elapsedMs: run.elapsedMs ?? null,
    movementDistance: run.movement?.distance ?? null,
    actualInput: {
      mode: run.inputMode ?? null,
      traceEntries: inputTrace.length,
      keysUsed,
    },
    platformEvidence: (run.platformEvidence ?? []).map((platform) => ({
      id: platform.id,
      behavior: platform.behavior,
      groundedFrames: platform.groundedFrames,
      bounceFrames: platform.bounceFrames,
      maximumDisplacement: platform.maximumDisplacement,
    })),
    win: run.win
      ? {
          projectId: run.win.projectId,
          revision: run.win.revision,
          score: run.win.score,
          status: run.win.status,
          portalId: run.win.portalId,
        }
      : null,
    reset: run.reset
      ? {
          projectId: run.reset.projectId,
          revision: run.reset.revision,
          scoreIdsCount: run.reset.scoreIds?.length ?? null,
          score: run.reset.score,
          status: run.reset.status,
          lifecycleAdvanced: run.reset.lifecycleAdvanced,
          playerPosition: run.reset.player?.position ?? null,
        }
      : null,
  };
}

function summarizePartialTraversal(partial, failure) {
  if (!partial) return null;
  const observation = partial.lastObservation ?? null;
  const inputTrace = Array.isArray(partial.inputTrace)
    ? partial.inputTrace
    : [];
  return {
    failure,
    observationCount: partial.observationCount ?? null,
    lastObservation: observation
      ? {
          projectId: observation.projectId,
          revision: observation.revision,
          renderer: observation.renderer,
          atMs: observation.atMs,
          playerPosition: observation.player?.position ?? null,
          playerVelocityY: observation.player?.velocityY ?? null,
        }
      : null,
    inputTraceTailEntries: inputTrace.length,
    platformEvidence: (partial.platformEvidence ?? []).map((platform) => ({
      id: platform.id,
      behavior: platform.behavior,
      groundedFrames: platform.groundedFrames,
      bounceFrames: platform.bounceFrames,
      maximumDisplacement: platform.maximumDisplacement,
    })),
  };
}

function summarizeFixtureFailureDetail(message) {
  const layoutLabels = [
    "desktop-playing",
    "phone-sheet-open",
    "phone-sheet-closed",
    "phone-landscape",
    "phone-landing",
    "phone-reopened",
  ];
  const lines = String(message)
    .split("\n")
    .slice(0, 3)
    .map((line) => line.slice(0, 240));
  const label = layoutLabels.find((candidate) =>
    lines.some((line) => line.includes(candidate)),
  );
  if (label) return { label, summary: lines.join(" ").slice(0, 600) };
  const stabilityTimeout = String(message).match(
    /([.#a-zA-Z0-9_-]+) did not settle within (\d+)ms while measuring the fixture layout\./,
  );
  if (stabilityTimeout) {
    return {
      label: "layout-stability",
      summary: `${stabilityTimeout[1]} exceeded ${stabilityTimeout[2]}ms while measuring layout stability.`,
    };
  }
  const firstLine = String(message)
    .split(/\r?\n/, 1)[0]
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^,\s;]+)/gi,
      "$1=[redacted]",
    )
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}\b/gi, "[redacted]")
    .replace(/https?:\/\/[^\s"']+/gi, "[url]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .slice(0, 240);
  return firstLine ? { label: "fixture-error", summary: firstLine } : null;
}

function summarizeSoftwareLayout(layout) {
  if (!layout) return null;
  const summarizeViewport = (metrics, editHitTest = false) =>
    metrics
      ? {
          viewport: metrics.viewport,
          interaction: metrics.interaction,
          composer: metrics.composer,
          sheetHandle: metrics.sheetHandle,
          documentScrollHeight: metrics.documentScrollHeight,
          horizontalOverflow: metrics.horizontalOverflow,
          verticalOverflow: metrics.verticalOverflow,
          editHitTest,
        }
      : null;
  return {
    phoneLandscapeMobileSheet: {
      status: coarsePointerFixture ? "checked" : "skipped",
      ...(coarsePointerFixture
        ? {
            closed: summarizeViewport(layout.phoneLandscapeClosed),
            open: summarizeViewport(
              layout.phoneLandscapeOpen,
              layout.phoneLandscapeOpen?.editHitTest ?? false,
            ),
          }
        : {
            reason:
              "Landscape mobile sheet rules require (pointer: coarse); this run uses a fine pointer.",
          }),
      editHitTest: coarsePointerFixture
        ? (layout.phoneLandscapeOpen?.editHitTest ?? false)
        : (layout.phoneLandscapeEditHitTest ?? false),
    },
  };
}

function summarizeRendererEvidence(evidence) {
  const phases = evidence.gameplayPhases ?? {};
  const movement = evidence.generationMovement;
  const failure = evidence.failure ?? null;
  const partial = evidence.partialTraversal ?? evidence.traversal;
  return {
    status: evidence.status ?? (failure ? "failed" : "passed"),
    renderer: evidence.renderer ?? null,
    pointerMode: coarsePointerFixture ? "coarse" : "fine",
    layout: summarizeSoftwareLayout(evidence.layout),
    generationRequests: evidence.generationRequests ?? null,
    projectId: evidence.projectId ?? null,
    revision: evidence.revision ?? null,
    generationMovement: movement
      ? {
          status: movement.status,
          projectId: movement.projectId,
          revisionBefore: movement.revisionBefore,
          revisionAfter: movement.revisionAfter,
          distance: movement.movementDistance ?? null,
          streamOpenBefore: movement.generationStreamOpenAtMovement,
          streamOpenAfter: movement.generationStreamOpenAfterMovement,
          inputMode: movement.inputMode,
        }
      : null,
    gameplayPhases: Object.fromEntries(
      Object.entries(phases).map(([name, phase]) => [
        name,
        summarizeGameplayRun(phase),
      ]),
    ),
    partialTraversal: summarizePartialTraversal(partial, failure),
    componentBoundary: evidence.componentBoundary ?? null,
    failure,
  };
}

async function readSoftwareWorldDiagnostics(page) {
  try {
    const snapshot = await page.evaluate(() => {
      const read = window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_READ__;
      return {
        diagnostics: typeof read === "function" ? read() : null,
        longTasks: Array.isArray(window.__ORBSIE_SOFTWARE_WORLD_LONG_TASKS__)
          ? window.__ORBSIE_SOFTWARE_WORLD_LONG_TASKS__.slice(-16)
          : [],
      };
    });
    const { diagnostics } = snapshot;
    if (!diagnostics) return { classification: "diagnostics-unavailable" };
    const classification =
      !diagnostics.mounted || !diagnostics.canvasConnected
        ? "component-unmounted"
        : diagnostics.runtimeError
          ? "raf-stopped-after-exception"
          : diagnostics.documentVisibility !== "visible"
            ? "page-hidden-or-paused"
            : diagnostics.frameScheduled &&
                diagnostics.lastFrameAgeMs !== null &&
                diagnostics.lastFrameAgeMs > 1000
              ? "raf-frame-delayed"
              : diagnostics.loopStopped
                ? "raf-stopped-without-error"
                : diagnostics.frameScheduled
                  ? "raf-running"
                  : "raf-state-incomplete";
    return { classification, ...diagnostics, longTasks: snapshot.longTasks };
  } catch (error) {
    return {
      classification: "diagnostic-read-failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function assertViewportBox(
  box,
  viewport,
  label,
  { allowPartial = false } = {},
) {
  assert(box, `${label} did not produce a layout box.`);
  assert(box.width > 0 && box.height > 0, `${label} is empty.`);
  if (allowPartial) {
    assert(
      box.right > -1 &&
        box.bottom > -1 &&
        box.left < viewport.width + 1 &&
        box.top < viewport.height + 1,
      `${label} is not visible in the viewport: ${JSON.stringify({ box, viewport })}.`,
    );
    return;
  }
  assert(
    box.left >= -1 && box.top >= -1,
    `${label} starts outside the viewport.`,
  );
  assert(
    box.right <= viewport.width + 1 && box.bottom <= viewport.height + 1,
    `${label} overflows the viewport: ${JSON.stringify({ box, viewport })}.`,
  );
}

async function activateFixtureControl(locator) {
  if (coarsePointerFixture) {
    await locator.tap();
    return;
  }
  await locator.click();
}

async function waitForStableBoundingBox(
  page,
  selector,
  // Headless SwiftShader has delayed RAF by up to 2.7s while the page's 50ms
  // heartbeat stayed responsive; leave a bounded margin for settling frames.
  { maxWaitMs = 5000, stableFrames = 2, requireInViewport = false } = {},
) {
  const startedAt = Date.now();
  const viewport = page.viewportSize();
  let previous;
  let stable = 0;
  while (Date.now() - startedAt <= maxWaitMs) {
    const box = await page.locator(selector).boundingBox();
    const inViewport =
      box &&
      viewport &&
      box.y >= -1 &&
      box.y + box.height <= viewport.height + 1;
    const isStable =
      box &&
      previous &&
      ["x", "y", "width", "height"].every(
        (key) => Math.abs(box[key] - previous[key]) < 0.5,
      );
    stable = isStable ? stable + 1 : 0;
    if (stable >= stableFrames && (!requireInViewport || inViewport))
      return { box, waitedMs: Date.now() - startedAt };
    previous = box;
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(resolve)),
    );
  }
  throw new Error(
    `${selector} did not settle within ${maxWaitMs}ms while measuring the fixture layout.`,
  );
}

async function measureSoftwareViewport(
  page,
  label,
  { allowClosedComposer = false, stabilityWaitMs = 5000 } = {},
) {
  const viewport = page.viewportSize();
  assert(viewport, "Fixture page did not expose a viewport.");
  const pageMode = await page
    .locator("main")
    .evaluate((main) =>
      main.classList.contains("is-landing")
        ? "landing"
        : main.classList.contains("is-workspace")
          ? "workspace"
          : null,
    );
  assert(pageMode, `${label} did not expose a landing or workspace mode.`);
  const composerSelector =
    pageMode === "landing"
      ? "main.is-landing .landing-composer"
      : "main.is-workspace .chat-panel";
  const composer = page.locator(composerSelector);
  await expect(composer).toBeVisible();
  await waitForStableBoundingBox(page, composerSelector, {
    maxWaitMs: stabilityWaitMs,
    requireInViewport: !allowClosedComposer,
  });
  const metrics = await page.evaluate((activeComposerSelector) => {
    const box = (selector) => {
      const element = document.querySelector(selector);
      const rect = element?.getBoundingClientRect();
      return rect
        ? {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          }
        : null;
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scene: box(".scene"),
      canvas: box(".software-world canvas"),
      composer: box(activeComposerSelector),
      sheetHandle: box(".sheet-handle"),
      hud: box(".game-hud"),
      advisory: box(".graphics-error.is-advisory"),
      toolbar: box(".play-toolbar"),
      heading: box(".workspace-heading h2"),
      interaction: {
        pointerCoarse: matchMedia("(pointer: coarse)").matches,
        anyPointerCoarse: matchMedia("(any-pointer: coarse)").matches,
        maxTouchPoints: navigator.maxTouchPoints,
      },
      documentScrollHeight: Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight,
      ),
      horizontalOverflow:
        document.documentElement.scrollWidth > window.innerWidth + 1 ||
        document.body.scrollWidth > window.innerWidth + 1,
      verticalOverflow:
        document.documentElement.scrollHeight > window.innerHeight + 1 ||
        document.body.scrollHeight > window.innerHeight + 1,
    };
  }, composerSelector);
  assert.equal(
    metrics.viewport.width,
    viewport.width,
    `${label} viewport width changed unexpectedly.`,
  );
  assert.equal(
    metrics.viewport.height,
    viewport.height,
    `${label} viewport height changed unexpectedly.`,
  );
  assert.equal(
    metrics.verticalOverflow,
    false,
    `${label} has vertical overflow: ${JSON.stringify({ viewport: metrics.viewport, documentScrollHeight: metrics.documentScrollHeight, composer: metrics.composer })}.`,
  );
  // The scene is a full-bleed visual layer. During the mobile sheet transition
  // its camera framing can intentionally leave part of that layer outside the
  // viewport; the canvas itself and the interactive overlays remain bounded.
  assertViewportBox(metrics.scene, viewport, `${label} scene`, {
    allowPartial: true,
  });
  // The software canvas follows the full-bleed scene framing and can be
  // intentionally clipped by the mobile sheet. Require a visible intersection
  // here; the sheet, HUD, and controls below remain fully bounded.
  assertViewportBox(metrics.canvas, viewport, `${label} canvas`, {
    allowPartial: true,
  });
  assertViewportBox(
    metrics.advisory,
    viewport,
    `${label} compatibility advice`,
  );
  if (coarsePointerFixture) {
    assert.equal(
      metrics.interaction.pointerCoarse,
      true,
      `${label} did not expose a coarse pointer in the touch fixture.`,
    );
    assert(
      metrics.interaction.maxTouchPoints > 0,
      `${label} did not expose touch points in the touch fixture.`,
    );
  }
  if (metrics.advisory && metrics.toolbar) {
    const overlaps =
      metrics.advisory.left < metrics.toolbar.right &&
      metrics.advisory.right > metrics.toolbar.left &&
      metrics.advisory.top < metrics.toolbar.bottom &&
      metrics.advisory.bottom > metrics.toolbar.top;
    assert.equal(
      overlaps,
      false,
      `${label} compatibility advice overlaps the play toolbar: ${JSON.stringify({ advisory: metrics.advisory, toolbar: metrics.toolbar })}.`,
    );
  }
  if (metrics.heading && metrics.toolbar) {
    const overlaps =
      metrics.heading.left < metrics.toolbar.right &&
      metrics.heading.right > metrics.toolbar.left &&
      metrics.heading.top < metrics.toolbar.bottom &&
      metrics.heading.bottom > metrics.toolbar.top;
    assert.equal(
      overlaps,
      false,
      `${label} project title overlaps the play toolbar: ${JSON.stringify({ heading: metrics.heading, toolbar: metrics.toolbar })}.`,
    );
  }
  if (metrics.composer && !allowClosedComposer)
    assertViewportBox(metrics.composer, viewport, `${label} composer`);
  if (allowClosedComposer)
    assertViewportBox(metrics.sheetHandle, viewport, `${label} sheet handle`);
  assert.equal(
    metrics.horizontalOverflow,
    false,
    `${label} has horizontal overflow.`,
  );
  return metrics;
}

async function captureSoftwareLayoutState(page, label) {
  return page.evaluate((stateLabel) => {
    const describe = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        tag: element.tagName.toLowerCase(),
        id: element.id || null,
        className:
          typeof element.className === "string" ? element.className : null,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
        position: style.position,
        transform: style.transform,
        overflow: style.overflow,
      };
    };
    const describeChain = (selector) => {
      const chain = [];
      let element = document.querySelector(selector);
      for (let depth = 0; element && depth < 6; depth += 1) {
        chain.push(describe(element));
        element = element.parentElement;
      }
      return chain;
    };
    const active = document.activeElement;
    return {
      label: stateLabel,
      window: {
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      },
      visualViewport: window.visualViewport
        ? {
            offsetLeft: window.visualViewport.offsetLeft,
            offsetTop: window.visualViewport.offsetTop,
            pageLeft: window.visualViewport.pageLeft,
            pageTop: window.visualViewport.pageTop,
            width: window.visualViewport.width,
            height: window.visualViewport.height,
          }
        : null,
      document: {
        documentElementScrollTop: document.documentElement.scrollTop,
        bodyScrollTop: document.body.scrollTop,
        scrollHeight: document.documentElement.scrollHeight,
        bodyScrollHeight: document.body.scrollHeight,
      },
      activeElement: active
        ? {
            tag: active.tagName.toLowerCase(),
            id: active.id || null,
            className:
              typeof active.className === "string" ? active.className : null,
          }
        : null,
      targets: {
        advisory: describeChain(".graphics-error.is-advisory"),
        composer: describeChain(".chat-panel"),
        scene: describeChain(".scene"),
      },
    };
  }, label);
}

async function waitForTwoAnimationFrames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

async function verifySoftwareWorkspaceLayout(page, evidenceDir) {
  const layout = {};
  try {
    return await verifySoftwareWorkspaceLayoutSteps(page, evidenceDir, layout);
  } catch (error) {
    if (error && typeof error === "object")
      error.softwareLayoutEvidence = layout;
    throw error;
  }
}

async function verifySoftwareWorkspaceLayoutSteps(page, evidenceDir, layout) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(150);
  await expect(page.locator("main")).toHaveClass(/is-workspace/);
  await expect(page.locator(".software-world canvas")).toBeVisible();
  await expect(page.locator(".graphics-error.is-advisory")).toBeVisible();
  await expect(page.locator(".game-hud")).toBeVisible();
  await expect(page.locator(".chat-panel textarea")).toBeVisible();
  layout.desktopPlaying = await measureSoftwareViewport(
    page,
    "desktop-playing",
  );
  await page.screenshot({
    path: resolve(evidenceDir, "software-desktop-playing.png"),
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  await expect(page.locator(".software-world canvas")).toBeVisible();
  const handle = page.locator(".sheet-handle");
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  await activateFixtureControl(handle);
  await expect(handle).toHaveAttribute("aria-expanded", "true");
  const composer = page.locator(".chat-panel textarea");
  await expect(composer).toBeVisible();
  layout.phoneSheetOpenSettle = await waitForStableBoundingBox(
    page,
    ".chat-panel",
    { requireInViewport: true },
  );
  layout.phoneSheetOpenDiagnostics = [
    await captureSoftwareLayoutState(page, "before-textarea-fill"),
  ];
  await composer.fill("Software transition layout check");
  await expect(composer).toHaveValue("Software transition layout check");
  layout.phoneSheetOpenDiagnostics.push(
    await captureSoftwareLayoutState(page, "immediately-after-textarea-fill"),
  );
  await waitForTwoAnimationFrames(page);
  layout.phoneSheetOpenDiagnostics.push(
    await captureSoftwareLayoutState(page, "after-two-animation-frames"),
  );
  await page.waitForTimeout(300);
  layout.phoneSheetOpenDiagnostics.push(
    await captureSoftwareLayoutState(page, "after-300ms"),
  );
  layout.phoneSheetOpen = await measureSoftwareViewport(
    page,
    "phone-sheet-open",
  );
  await page.screenshot({
    path: resolve(evidenceDir, "software-phone-sheet-open.png"),
    fullPage: true,
  });
  await activateFixtureControl(handle);
  await expect(handle).toHaveAttribute("aria-expanded", "false");
  layout.phoneSheetClosedSettle = await waitForStableBoundingBox(
    page,
    ".chat-panel",
  );
  layout.phoneSheetClosed = await measureSoftwareViewport(
    page,
    "phone-sheet-closed",
    { allowClosedComposer: true },
  );
  await page.screenshot({
    path: resolve(evidenceDir, "software-phone-sheet-closed.png"),
    fullPage: true,
  });

  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(150);
  await page.screenshot({
    path: resolve(evidenceDir, "software-phone-landscape-precheck.png"),
    fullPage: true,
  });
  if (coarsePointerFixture) {
    // The portrait sheet state persists across rotation. In landscape, assert
    // that the collapsed handle stays reachable, then open the sheet and measure
    // the full composer separately.
    const landscapeHandle = page.locator(".sheet-handle");
    await expect(landscapeHandle).toBeVisible();
    await expect(landscapeHandle).toHaveAttribute("aria-expanded", "false");
    layout.phoneLandscapeClosed = await measureSoftwareViewport(
      page,
      "phone-landscape-closed",
      { allowClosedComposer: true },
    );
    await page.screenshot({
      path: resolve(evidenceDir, "software-phone-landscape-closed.png"),
      fullPage: true,
    });
    await activateFixtureControl(landscapeHandle);
    await expect(landscapeHandle).toHaveAttribute("aria-expanded", "true");
    layout.phoneLandscapeOpenSettle = await waitForStableBoundingBox(
      page,
      ".chat-panel",
      { requireInViewport: true },
    );
    layout.phoneLandscapeOpen = await measureSoftwareViewport(
      page,
      "phone-landscape-open",
    );
    await page.screenshot({
      path: resolve(evidenceDir, "software-phone-landscape-open.png"),
      fullPage: true,
    });
  } else {
    layout.phoneLandscapeMobileSheetSkipped =
      "Landscape mobile sheet rules require (pointer: coarse); this run uses a fine pointer.";
  }
  await expect(
    page.getByRole("button", { name: "Edit", exact: true }),
  ).toBeVisible();
  await activateFixtureControl(
    page.getByRole("button", { name: "Edit", exact: true }),
  );
  if (coarsePointerFixture) layout.phoneLandscapeOpen.editHitTest = true;
  else layout.phoneLandscapeEditHitTest = true;
  await page.screenshot({
    path: resolve(evidenceDir, "software-phone-landscape.png"),
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);

  await activateFixtureControl(
    page.getByRole("button", { name: "Back to planet", exact: true }),
  );
  await expect(page.locator("main")).toHaveClass(/is-landing/);
  await expect(page.locator(".landing-composer")).toBeVisible();
  await page.waitForTimeout(1100);
  // Landing/reopen transitions advance at most 0.1s per frame; headless
  // SwiftShader can delay RAF by over 2s, so allow this composer up to 12s to
  // settle while retaining the two-frame stability and in-viewport checks.
  layout.landing = await measureSoftwareViewport(page, "phone-landing", {
    stabilityWaitMs: 12000,
  });
  await page.screenshot({
    path: resolve(evidenceDir, "software-phone-landing.png"),
    fullPage: true,
  });

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("main")).toHaveAttribute(
    "data-renderer-availability",
    "ready",
    { timeout: 30000 },
  );
  await expect(
    page.getByRole("button", {
      name: "Continue your saved world",
      exact: true,
    }),
  ).toBeVisible({ timeout: 10000 });
  await page
    .getByRole("button", { name: "Continue your saved world", exact: true })
    .click();
  await expect(page.locator("main")).toHaveClass(/is-workspace/);
  await expect(page.locator(".software-world canvas")).toBeVisible();
  await expect(page.locator(".chat-panel")).toBeVisible();
  await page.waitForTimeout(1100);
  layout.reopened = await measureSoftwareViewport(page, "phone-reopened", {
    stabilityWaitMs: 12000,
  });
  await page.screenshot({
    path: resolve(evidenceDir, "software-phone-reopened.png"),
    fullPage: true,
  });
  return layout;
}

async function readGameplayObservation(page) {
  return page.evaluate(() => {
    const read = window.__ORBSIE_GAMEPLAY_READ__;
    return typeof read === "function" ? read() : null;
  });
}

async function waitForFreshMatchingObservation(
  page,
  predicate,
  label,
  lastAtMs = -Infinity,
  maxWaitMs = 30000,
) {
  const startedAt = Date.now();
  let cursor = lastAtMs;
  let latest = null;
  while (Date.now() - startedAt < maxWaitMs) {
    const sample = await waitForFreshGameplayObservation(
      () => readGameplayObservation(page),
      (delayMs) => page.waitForTimeout(delayMs),
      {
        lastAtMs: cursor,
        maxWaitMs: Math.min(
          FRESH_GAMEPLAY_LIMITS.maxObservationWaitMs,
          maxWaitMs - (Date.now() - startedAt),
        ),
      },
    );
    if (!sample.observation) break;
    latest = sample.observation;
    cursor = latest.atMs;
    if (predicate(latest))
      return { observation: latest, waitedMs: Date.now() - startedAt };
  }
  throw new Error(
    `${label} did not produce a matching fresh observation: ${JSON.stringify({ latest, waitedMs: Date.now() - startedAt })}`,
  );
}

async function waitForGroundedBaseline(
  page,
  projectId,
  reset,
  lastAtMs,
  label,
) {
  const samples = [];
  let cursor = lastAtMs;
  const startedAt = Date.now();
  while (Date.now() - startedAt < 30000) {
    const sample = await waitForFreshGameplayObservation(
      () => readGameplayObservation(page),
      (delayMs) => page.waitForTimeout(delayMs),
      {
        lastAtMs: cursor,
        maxWaitMs: Math.min(1000, 30000 - (Date.now() - startedAt)),
      },
    );
    if (!sample.observation) break;
    const observation = sample.observation;
    cursor = observation.atMs;
    if (
      observation.projectId === projectId &&
      observation.reset === reset &&
      observation.playing === true &&
      Number.isFinite(observation.player.position[1]) &&
      Math.abs(observation.player.position[1] - 0.42) < 0.08 &&
      Number.isFinite(observation.player.velocityY) &&
      Math.abs(observation.player.velocityY) < 0.02
    ) {
      samples.push(observation);
      if (samples.length >= 3)
        return {
          observation,
          waitedMs: Date.now() - startedAt,
          stableFrames: samples.length,
        };
    } else samples.length = 0;
  }
  throw new Error(
    `${label} did not reach a stable grounded baseline: ${JSON.stringify({ latest: cursor, waitedMs: Date.now() - startedAt })}`,
  );
}

async function waitForJumpRise(page, baseline, projectId, reset, label) {
  const startedAt = Date.now();
  let cursor = baseline.atMs;
  let latest = null;
  const maxWaitMs = 1200;
  while (Date.now() - startedAt < maxWaitMs) {
    const sample = await waitForFreshGameplayObservation(
      () => readGameplayObservation(page),
      (delayMs) => page.waitForTimeout(delayMs),
      {
        lastAtMs: cursor,
        maxWaitMs: Math.min(250, maxWaitMs - (Date.now() - startedAt)),
      },
    );
    if (!sample.observation) break;
    latest = sample.observation;
    cursor = latest.atMs;
    const position = latest.player.position;
    if (
      latest.projectId === projectId &&
      latest.reset === reset &&
      latest.playing === true &&
      Number.isFinite(latest.player.velocityY) &&
      latest.player.velocityY > 0 &&
      Number.isFinite(position[1]) &&
      position[1] > baseline.player.position[1] + 0.02
    )
      return { observation: latest, waitedMs: Date.now() - startedAt };
  }
  throw new Error(
    `${label} did not show a fresh upward jump above the grounded baseline: ${JSON.stringify({ baseline, latest, waitedMs: Date.now() - startedAt })}`,
  );
}

async function verifyGameplayKeyboardFocus(page, project) {
  const evidence = { renderer: null, projectId: project.id, jumps: [] };
  let spaceHeld = false;
  try {
    const region = page.getByRole("region", {
      name: "Gameplay area",
      exact: true,
    });
    const play = page.getByRole("button", { name: "Play", exact: true });
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    const restart = page.getByRole("button", {
      name: "Restart game",
      exact: true,
    });
    const composer = page.locator("#prompt");
    await expect(region).toBeVisible();
    await expect(region).toBeFocused();
    evidence.initialFocus = true;

    const initial = await waitForFreshMatchingObservation(
      page,
      (observation) =>
        observation.projectId === project.id && observation.playing === true,
      "click-Play focus",
    );
    evidence.renderer = initial.observation.renderer;
    await restart.click();
    await expect(region).toBeFocused();
    evidence.restartFocus = true;
    const restartReset = await waitForFreshMatchingObservation(
      page,
      (observation) =>
        observation.projectId === project.id &&
        observation.reset > initial.observation.reset,
      "restart before restart-Space focus",
      initial.observation.atMs,
    );
    const restartBaseline = (
      await waitForGroundedBaseline(
        page,
        project.id,
        restartReset.observation.reset,
        restartReset.observation.atMs,
        "restart-Space baseline",
      )
    ).observation;
    await page.keyboard.down(" ");
    spaceHeld = true;
    const restartAfter = (
      await waitForJumpRise(
        page,
        restartBaseline,
        project.id,
        restartReset.observation.reset,
        "restart-Space",
      )
    ).observation;
    await page.keyboard.up(" ");
    spaceHeld = false;
    evidence.jumps.push({
      activation: "restart",
      before: restartBaseline,
      after: restartAfter,
    });

    await restart.click();
    const firstReset = await waitForFreshMatchingObservation(
      page,
      (observation) =>
        observation.projectId === project.id &&
        observation.reset > restartReset.observation.reset,
      "restart before click-Play focus",
      restartAfter.atMs,
    );
    await edit.click();
    await expect(edit).toBeFocused();
    await play.click();
    await expect(region).toBeFocused();
    const firstBaseline = (
      await waitForGroundedBaseline(
        page,
        project.id,
        firstReset.observation.reset,
        firstReset.observation.atMs,
        "click-Play baseline",
      )
    ).observation;
    await page.keyboard.down(" ");
    spaceHeld = true;
    const firstAfter = (
      await waitForJumpRise(
        page,
        firstBaseline,
        project.id,
        firstReset.observation.reset,
        "click-Play Space",
      )
    ).observation;
    await page.keyboard.up(" ");
    spaceHeld = false;
    evidence.jumps.push({
      activation: "click",
      before: firstBaseline,
      after: firstAfter,
    });

    await restart.click();
    const secondReset = await waitForFreshMatchingObservation(
      page,
      (observation) =>
        observation.projectId === project.id &&
        observation.reset > firstReset.observation.reset,
      "restart before keyboard Play",
      firstAfter.atMs,
    );
    await edit.click();
    await expect(edit).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(play).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(region).toBeFocused();
    evidence.keyboardActivationFocus = true;
    evidence.focusVisible = await region.evaluate((element) =>
      element.matches(":focus-visible"),
    );
    assert.equal(
      evidence.focusVisible,
      true,
      "Keyboard-activated Play did not leave a visible gameplay focus target.",
    );
    const secondBaseline = (
      await waitForGroundedBaseline(
        page,
        project.id,
        secondReset.observation.reset,
        secondReset.observation.atMs,
        "keyboard-activated Play baseline",
      )
    ).observation;
    await page.keyboard.down(" ");
    spaceHeld = true;
    const secondAfter = (
      await waitForJumpRise(
        page,
        secondBaseline,
        project.id,
        secondReset.observation.reset,
        "keyboard-activated Play Space",
      )
    ).observation;
    await page.keyboard.up(" ");
    spaceHeld = false;
    evidence.jumps.push({
      activation: "keyboard-enter",
      before: secondBaseline,
      after: secondAfter,
    });

    await restart.click();
    const typingReset = await waitForFreshMatchingObservation(
      page,
      (observation) =>
        observation.projectId === project.id &&
        observation.reset > secondReset.observation.reset,
      "restart before composer isolation",
      secondAfter.atMs,
    );
    const typingBaseline = (
      await waitForGroundedBaseline(
        page,
        project.id,
        typingReset.observation.reset,
        typingReset.observation.atMs,
        "composer isolation baseline",
      )
    ).observation;
    await composer.focus();
    await expect(composer).toBeFocused();
    await page.keyboard.type("wasd ");
    const typingAfter = (
      await waitForFreshMatchingObservation(
        page,
        (observation) =>
          observation.projectId === project.id &&
          observation.reset === typingReset.observation.reset &&
          observation.playing === true,
        "composer isolation observation",
        typingBaseline.atMs,
        1000,
      )
    ).observation;
    assert(
      Math.hypot(
        typingAfter.player.position[0] - typingBaseline.player.position[0],
        typingAfter.player.position[1] - typingBaseline.player.position[1],
        typingAfter.player.position[2] - typingBaseline.player.position[2],
      ) < 0.02 &&
        Math.abs(
          typingAfter.player.position[1] - typingBaseline.player.position[1],
        ) < 0.02 &&
        Math.abs(typingAfter.player.velocityY) < 0.02,
      `Composer typing moved gameplay: ${JSON.stringify({ typingBaseline, typingAfter })}`,
    );
    evidence.composerTyping = {
      focused: true,
      value: await composer.inputValue(),
      before: typingBaseline,
      after: typingAfter,
    };

    await region.focus({ preventScroll: true });
    let tabReachedEditor = false;
    for (let index = 0; index < 16; index += 1) {
      await page.keyboard.press("Tab");
      if (
        await edit.evaluate((element) => document.activeElement === element)
      ) {
        tabReachedEditor = true;
        break;
      }
    }
    assert.equal(
      tabReachedEditor,
      true,
      "Tab navigation did not return to Edit.",
    );
    evidence.tabReachedEditor = true;
    evidence.finalFocus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName.toLowerCase() ?? null,
      text: document.activeElement?.textContent?.trim() ?? null,
    }));
    return evidence;
  } catch (error) {
    if (error && typeof error === "object")
      error.gameplayFocusEvidence = evidence;
    throw error;
  } finally {
    if (spaceHeld) await page.keyboard.up(" ").catch(() => {});
  }
}

async function runRenderer(browser, renderer) {
  const generation = { requests: 0, bodies: [], firstRequestAtMs: null };
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "no-preference",
    ...(coarsePointerFixture ? { hasTouch: true, isMobile: true } : {}),
  });
  await context.addInitScript(() => {
    window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
  });
  await context.addInitScript((fixtureRenderer) => {
    if (fixtureRenderer === "software") {
      window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_REQUESTED__ = true;
      window.__ORBSIE_SOFTWARE_WORLD_LONG_TASKS__ = [];
      if (typeof PerformanceObserver === "function") {
        try {
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
              window.__ORBSIE_SOFTWARE_WORLD_LONG_TASKS__.push({
                startTime: entry.startTime,
                duration: entry.duration,
              });
            window.__ORBSIE_SOFTWARE_WORLD_LONG_TASKS__ =
              window.__ORBSIE_SOFTWARE_WORLD_LONG_TASKS__.slice(-32);
          }).observe({ type: "longtask", buffered: true });
        } catch {}
      }
    }
  }, renderer);
  if (renderer === "software") await installSoftwareFallback(context);
  const blockedExternalRequests = [];
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== appOrigin && url.protocol !== "data:") {
      blockedExternalRequests.push(url.href);
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith("/api/")) {
      await route.continue();
      return;
    }
    if (url.pathname === "/api/config") {
      await route.fulfill({
        json: { accounts: false, publishing: false, cloudRecovery: false },
      });
      return;
    }
    if (url.pathname === "/api/trial") {
      await route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } });
      return;
    }
    await route.fulfill({ json: {} });
  });
  // The first build stays open before its commit until the movement check
  // has run, so play during generation is measured deterministically.
  let releaseBuild;
  const buildHeld = new Promise((resolveBuild) => {
    releaseBuild = resolveBuild;
  });
  // Registered last, so its /api/generate and /api/trial handlers win. The
  // page sends its real POST /api/generate request; the browser context
  // continues it to the local fixture server, so the app's Next route
  // handler never runs and no model is reachable.
  await installFixtureGeneration(context, {
    stream: {
      create: fixtureCommands,
      edits: [mushroomEditCommands, goal7Commands],
      hold: buildHeld,
    },
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const requestFailures = [];
  const requestsSeen = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning")
      consoleErrors.push(`${message.type()}: ${message.text()}`);
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/") || url.origin !== appOrigin)
      requestsSeen.push(`${request.method()} ${request.url()}`);
    if (
      url.origin === appOrigin &&
      url.pathname === "/api/generate" &&
      request.method() === "POST"
    ) {
      generation.requests += 1;
      generation.firstRequestAtMs ??= Date.now();
      generation.bodies.push(request.postDataJSON());
    }
  });
  page.on("requestfailed", (request) =>
    requestFailures.push(
      `${request.method()} ${request.url()}: ${request.failure()?.errorText ?? "unknown"}`,
    ),
  );
  let generationMovement;
  let result;
  let goal7Gameplay;
  let undoGameplay;
  let stage = "open-page";
  let layout;
  let focusEvidence;
  let componentBoundary;
  try {
    await page.goto(appUrl, { waitUntil: "domcontentloaded" });
    await expect(page.locator("main")).toHaveAttribute(
      "data-renderer-availability",
      "ready",
      { timeout: 30000 },
    );
    const prompt = page.locator("#prompt");
    await prompt.fill(CREATE_PROMPT);
    await expect(prompt).toHaveValue(CREATE_PROMPT);
    const create = page.getByRole("button", { name: "Create", exact: true });
    await expect(create).toBeEnabled({ timeout: 30000 });
    await create.click();
    await expect
      .poll(() => generation.requests, {
        timeout: 30000,
        message: `Fixture generation did not start (requests=${JSON.stringify(requestsSeen)}, failures=${JSON.stringify(requestFailures)}, pageErrors=${JSON.stringify(pageErrors)}).`,
      })
      .toBe(1);
    const sourceProjectId = generation.bodies[0]?.project?.id;
    assert(
      typeof sourceProjectId === "string" && sourceProjectId,
      "The fixture generation request carried no source project ID.",
    );
    // The fixture streams the island object by object for several seconds,
    // so play and movement are checked while generation is still running.
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      page.getByRole("button", { name: "Stop", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    generationMovement = await observeFlagshipMovementDuringGeneration(
      page,
      {
        generationBodies: [{ projectId: sourceProjectId }],
        generationRequests: generation.requests,
        generationStatuses: [],
        generationRequestTimes: [{ atMs: generation.firstRequestAtMs }],
      },
      { projectId: sourceProjectId, inputMode: "keyboard" },
    );
    releaseBuild();
    // The persistent status region also announces the reply, so look for it
    // in the conversation log.
    await expect(
      page
        .getByRole("log", { name: "Conversation" })
        .getByText(CREATED_MESSAGE, { exact: false }),
    ).toBeVisible({ timeout: SAVED_PROJECT_TIMEOUT_MS });
    const project = await savedProject(
      page,
      (candidate) =>
        candidate.id === sourceProjectId &&
        candidate.revision > 0 &&
        answeredPrompt(candidate, CREATE_PROMPT, CREATED_MESSAGE),
      "created island",
    );
    const story = freshStory(project);
    if (focusOnly) {
      focusEvidence = await verifyGameplayKeyboardFocus(page, project);
      assert.equal(generation.requests, 1);
      assert.deepEqual(blockedExternalRequests, []);
      const expectedPageErrors =
        renderer === "software"
          ? pageErrors.filter(
              (message) =>
                message ===
                "THREE.WebGLRenderer: Error creating WebGL context.",
            )
          : [];
      const unexpectedPageErrors = pageErrors.filter(
        (message) => !expectedPageErrors.includes(message),
      );
      assert.deepEqual(unexpectedPageErrors, []);
      return {
        status: "passed",
        renderer,
        focusOnly: true,
        generationRequests: generation.requests,
        projectId: project.id,
        revision: project.revision,
        generationMovement,
        focus: focusEvidence,
        pageErrors,
        expectedPageErrors,
        blockedExternalRequests,
      };
    }
    if (layoutOnly) {
      await expect(page.locator("main")).toHaveClass(/is-workspace/);
      await activateFixtureControl(
        page.getByRole("button", { name: "Play", exact: true }),
      );
      await expect(page.locator(".game-hud")).toBeVisible({ timeout: 30000 });
      layout = await verifySoftwareWorkspaceLayout(page, evidenceDir);
      assert.equal(generation.requests, 1);
      assert.deepEqual(blockedExternalRequests, []);
      const expectedPageErrors = pageErrors.filter(
        (message) =>
          message === "THREE.WebGLRenderer: Error creating WebGL context.",
      );
      const unexpectedPageErrors = pageErrors.filter(
        (message) => !expectedPageErrors.includes(message),
      );
      assert.deepEqual(unexpectedPageErrors, []);
      return {
        status: "passed",
        renderer,
        layoutOnly: true,
        generationRequests: generation.requests,
        projectId: project.id,
        revision: project.revision,
        layout,
        pageErrors,
        expectedPageErrors,
        blockedExternalRequests,
      };
    }
    stage = "creation-five";
    result = await runFreshFlagshipGameplay(page, project, story, {
      inputMode: "keyboard",
    });
    assert.equal(result.renderer, renderer);
    assert.equal(result.collectedIds.length, 5);
    assert.equal(result.platformEvidence.length, 3);
    assert(
      result.platformEvidence.every(
        (entry) => entry.maximumDisplacement >= 0.05,
      ),
    );
    assert(
      result.platformEvidence.every(
        (entry) => entry.groundedFrames || entry.bounceFrames,
      ),
    );
    assert(result.platformEvidence.some((entry) => entry.bounceFrames > 0));
    assert.equal(result.win.status, "won");
    assert.equal(result.reset.scoreIds.length, 0);
    assert.equal(result.reset.projectId, project.id);
    stage = "mushroom-edit";

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    if (!(await page.locator(".object-list").isVisible()))
      await page
        .getByRole("button", { name: "Show objects", exact: true })
        .click();
    const mushroomRow = page
      .locator(".object-list button")
      .filter({ hasText: MUSHROOM_TARGET.label })
      .first();
    await expect(mushroomRow).toHaveCount(1);
    await mushroomRow.click();
    await expect(page.locator(".selection-chip")).toContainText(
      MUSHROOM_TARGET.label,
    );
    await page.locator("#prompt").fill(MUSHROOM_PROMPT);
    await page.getByRole("button", { name: /^(?:Change this|Send)$/ }).click();
    const mushroomRevision = await savedProject(
      page,
      (candidate) =>
        candidate.id === project.id &&
        candidate.revision > project.revision &&
        answeredPrompt(candidate, MUSHROOM_PROMPT, MUSHROOM_MESSAGE) &&
        candidate.entities.find((entity) => entity.id === MUSHROOM_TARGET.id)
          ?.geometry?.kind === "mushroom",
      "mushroom revision",
    );
    assert.equal(generation.requests, 2);
    assert.equal(generation.bodies[1]?.selected, MUSHROOM_TARGET.id);
    assert.equal(readyCollectibles(mushroomRevision).length, 5);

    await expect(
      page.getByRole("button", { name: "Clear selected object", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear selected object", exact: true })
      .click();
    await page.locator("#prompt").fill(GOAL7_PROMPT);
    await page.getByRole("button", { name: /^(?:Change this|Send)$/ }).click();
    const goal7Project = await savedProject(
      page,
      (candidate) =>
        candidate.id === project.id &&
        candidate.revision > mushroomRevision.revision &&
        answeredPrompt(candidate, GOAL7_PROMPT, GOAL7_MESSAGE) &&
        readyCollectibles(candidate).length === 7,
      "seven-crystal revision",
    );
    assert.equal(generation.requests, 3);
    assert.equal(
      generation.bodies[2]?.project?.entities?.find(
        (entity) => entity.id === MUSHROOM_TARGET.id,
      )?.geometry?.kind,
      "mushroom",
      "The seven-crystal edit did not begin from the selected mushroom revision.",
    );
    assert.equal(generation.bodies[2]?.selected ?? null, null);
    const goal7Story = freshStory(goal7Project);
    stage = "goal-seven";
    goal7Gameplay = await runFreshFlagshipGameplay(
      page,
      goal7Project,
      goal7Story,
      { inputMode: "keyboard", expectedCollectibleCount: 7 },
    );
    assert.equal(goal7Gameplay.renderer, renderer);
    assert.equal(goal7Gameplay.revision, goal7Project.revision);
    assert.equal(goal7Gameplay.collectedIds.length, 7);
    assert.equal(goal7Gameplay.win.status, "won");
    assert.equal(goal7Gameplay.reset.scoreIds.length, 0);

    stage = "ui-undo";
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page
      .getByRole("button", { name: "Undo last change", exact: true })
      .click();
    await expect(
      page.getByText("Previous change restored.", { exact: true }),
    ).toBeVisible({ timeout: 10000 });
    const undoneProject = await savedProject(
      page,
      (candidate) =>
        candidate.id === project.id &&
        candidate.revision > goal7Project.revision &&
        readyCollectibles(candidate).length === 5,
      "undone revision",
    );
    const undoneStory = freshStory(undoneProject);
    assert.equal(undoneStory.collectibles.length, 5);
    assert.equal(
      undoneProject.entities.find((entity) => entity.id === MUSHROOM_TARGET.id)
        ?.geometry?.kind,
      "mushroom",
    );
    stage = "undo-five";
    undoGameplay = await runFreshFlagshipGameplay(
      page,
      undoneProject,
      undoneStory,
      { inputMode: "keyboard", expectedCollectibleCount: 5 },
    );
    assert.equal(undoGameplay.renderer, renderer);
    assert.equal(undoGameplay.revision, undoneProject.revision);
    assert.equal(undoGameplay.collectedIds.length, 5);
    assert.equal(undoGameplay.win.status, "won");
    assert.equal(undoGameplay.reset.scoreIds.length, 0);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    assert.equal(generation.requests, 3);
    stage = "complete";
    assert.deepEqual(blockedExternalRequests, []);
    if (renderer === "software") {
      await enterFreshGameplayLayoutMode(page);
      await expect(page.locator(".game-hud")).toBeVisible({ timeout: 30000 });
      layout = await verifySoftwareWorkspaceLayout(page, evidenceDir);
    }
    // The software fixture deliberately blocks WebGL so the app exercises its
    // Canvas2D fallback. Three.js reports that expected initialization failure
    // as a page error; retain it in the report while failing on every other
    // renderer error.
    const expectedPageErrors =
      renderer === "software"
        ? pageErrors.filter(
            (message) =>
              message === "THREE.WebGLRenderer: Error creating WebGL context.",
          )
        : [];
    const unexpectedPageErrors = pageErrors.filter(
      (message) => !expectedPageErrors.includes(message),
    );
    assert.deepEqual(unexpectedPageErrors, []);
    await page.screenshot({
      path: resolve(evidenceDir, `${renderer}-reset.png`),
      fullPage: true,
    });
    return {
      status: "passed",
      renderer,
      generationRequests: generation.requests,
      projectId: project.id,
      revision: project.revision,
      generationMovement,
      focus: focusEvidence,
      gameplayPhases: {
        creationFive: result,
        goalSeven: goal7Gameplay,
        uiUndoFive: undoGameplay,
      },
      gameplay: result,
      layout,
      pageErrors,
      expectedPageErrors,
      blockedExternalRequests,
    };
  } catch (error) {
    if (renderer === "software")
      componentBoundary = await readSoftwareWorldDiagnostics(page);
    const errorTraversal =
      error && typeof error === "object"
        ? (error.freshGameplayEvidence ?? null)
        : null;
    const partialEvidence = {
      renderer,
      stage,
      generationRequests: generation.requests,
      projectId: generation.bodies[0]?.project?.id ?? null,
      generationMovement:
        generationMovement ??
        (error && typeof error === "object"
          ? (error.generationMovementEvidence ?? null)
          : null),
      traversal: errorTraversal ?? result ?? null,
      gameplayPhases: {
        creationFive: result,
        goalSeven: goal7Gameplay ?? null,
        uiUndoFive: undoGameplay ?? null,
      },
      focus:
        focusEvidence ??
        (error && typeof error === "object"
          ? (error.gameplayFocusEvidence ?? null)
          : null),
      layout:
        layout ??
        (error && typeof error === "object"
          ? (error.softwareLayoutEvidence ?? null)
          : null),
      componentBoundary: componentBoundary ?? null,
    };
    const message = error instanceof Error ? error.message : String(error);
    const code = /No observation/.test(message)
      ? "no-fresh-observation"
      : /could not recover|did not contact|could not reach/.test(message)
        ? "unreachable-target"
        : /toHaveCount|toBeVisible|Expected values/.test(message)
          ? "fixture-ui-assertion"
          : "gameplay-acceptance-failed";
    const target =
      message.match(
        /(?:approaching|contact platform|reach) ([A-Za-z0-9_-]+)/,
      )?.[1] ?? null;
    const detail = summarizeFixtureFailureDetail(message);
    partialEvidence.failure = {
      stage,
      code,
      target,
      ...(detail ? { detail } : {}),
    };
    const wrappedError = new Error(
      `${stage}: ${code}${target ? ` (${target})` : ""}`,
    );
    wrappedError.fixtureEvidence = partialEvidence;
    throw wrappedError;
  } finally {
    releaseBuild();
    await page
      .screenshot({
        path: resolve(evidenceDir, `${renderer}-final.png`),
        fullPage: true,
      })
      .catch(() => {});
    await page.close().catch(() => {});
    await context.close();
  }
}

const report = {
  passed: false,
  fixtureConfiguration: {
    generation: "scripts/fixture-generation.mjs caller stream (this course)",
    pointerMode: coarsePointerFixture ? "coarse" : "fine",
    layoutOnly,
  },
  scope:
    "Local deterministic browser fixture using the real Orbsie renderers, physics, input handlers, and opt-in observation bridge; no external provider/model/auth/network calls (local fixture HTTP only).",
  appUrl,
  renderers: {},
};
try {
  await mkdir(evidenceDir, { recursive: true });
  const renderers =
    requestedRenderer === "all" ? ["webgl", "software"] : [requestedRenderer];
  for (const renderer of renderers) {
    const browser = await chromium.launch({
      args: [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
    });
    try {
      report.renderers[renderer] = await runRenderer(browser, renderer);
    } catch (error) {
      if (error && typeof error === "object" && error.fixtureEvidence)
        report.renderers[renderer] = error.fixtureEvidence;
      throw error;
    } finally {
      await browser.close();
    }
  }
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await mkdir(evidenceDir, { recursive: true });
  const summaryReport = {
    ...report,
    renderers: Object.fromEntries(
      Object.entries(report.renderers).map(([renderer, evidence]) => [
        renderer,
        summarizeRendererEvidence(evidence),
      ]),
    ),
  };
  await writeFile(
    resolve(evidenceDir, "report.json"),
    `${JSON.stringify(summaryReport, null, 2)}\n`,
  );
  console.log(JSON.stringify(summaryReport, null, 2));
}
